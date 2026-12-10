package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.transaction.support.TransactionTemplate;
import static org.assertj.core.api.Assertions.*;
import static kr.ac.kdu.focurve.MemberAuth.*;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.*;

/** Reuses PR25's empty isolated MySQL fixture; authority/clock producers are explicitly synthetic. */
@EnabledIfEnvironmentVariable(named="FOCURVE_AMVP_TEST_URL",matches="jdbc:mysql://127\\.0\\.0\\.1:[0-9]+/amvp_test_[a-f0-9]+.*")
@EnabledIfEnvironmentVariable(named="FOCURVE_AMVP_BRIDGE_TESTS",matches="1")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AmvpRuntimeBridgeMysqlTest {
 final AdditionalConfigMysqlTest base=new AdditionalConfigMysqlTest();
 @BeforeAll void schema(){base.schema();}
 ObjectNode example(String type)throws Exception{return (ObjectNode)base.json.readTree(getClass().getResourceAsStream("/amvp/rc2/examples.json")).path("definitions").path(type).deepCopy();}
 record Harness(AdditionalConfigMysqlTest.Fixture fixture,ObjectNode selection,AmvpPolicyPublisher publisher,AdditionalConfigStore configs,ObjectNode policy){}
 Harness fixture()throws Exception{
  var f=base.fixture();ObjectNode selected=example("CapabilitySelection");selected.put("executor_id",f.executor()).put("owner_binding_id",f.binding()).put("capability_receipt_id",id()).put("expires_at",utc(Instant.now().plusSeconds(3600)));
  base.db.update("INSERT INTO amvp_capability_receipts(receipt_id,owner_binding_id,verified_artifact_sha256,selected_json,verification_ref,expires_at) VALUES(?,?,?,?,?,?)",selected.path("capability_receipt_id").asText(),f.binding(),selected.path("verified_artifact_sha256").asText(),AdditionalConfigContract.canonical(selected.path("selected")),selected.path("verification_ref").asText(),Timestamp.from(Instant.parse(selected.path("expires_at").asText())));
  base.db.update("INSERT INTO amvp_timezone_states VALUES(?,'UTC',1,'UTC',1,UTC_TIMESTAMP(3),'synthetic-test')",f.executor());
  base.db.update("INSERT INTO amvp_clock_anchors(anchor_id,owner_binding_id,executor_id,clock_epoch,boot_id,anchor_mono_ms,anchor_utc,verification_state,proof_sha256) VALUES(?,?,?,'clock-fixture',?,0,'2026-10-29 00:00:00.000','VERIFIED',?)",f.binding(),f.binding(),f.executor(),f.binding(),hash("synthetic-clock-fixture:"+f.binding()));
  var publisher=new AmvpPolicyPublisher(base.auth,source(selected),Clock.fixed(Instant.parse("2026-10-29T00:00:00Z"),ZoneOffset.UTC));var store=new AdditionalConfigStore(base.auth,base.manager,publisher);
  ObjectNode policy=example("SiteTimePolicy");policy.put("policy_id",id()).put("enabled",true).put("daily_limit_ms",60000);((ObjectNode)policy.path("scope")).put("host","example.org").put("include_subdomains",true);policy.putArray("windows");
  var body=base.auth.obj("executor_id",f.executor(),"value",policy);store.put(f.identity(),policy.path("policy_id").asText(),body,null,"*",id());return new Harness(f,selected,publisher,store,policy);
 }
 CapabilitySource source(ObjectNode selected){return new CapabilitySource(){public ObjectNode verifiedSelection(Identity principal,Binding binding,String stream){return selected.deepCopy();}public void verifyContentProfiles(Binding binding,com.fasterxml.jackson.databind.JsonNode content,ObjectNode selection){throw new Failure(503,"UNSUPPORTED_CONTRACT");}};}
 ObjectNode current(Harness h){return new TransactionTemplate(base.manager).execute(tx->h.publisher.current(h.fixture.identity(),h.fixture.executor()));}
 Identity bearer(Harness h){return new Identity(h.fixture.identity().user(),h.fixture.executor());}
 AmvpUsageReceiver receiver(Harness h,boolean counted){return new AmvpUsageReceiver(base.auth,base.manager,source(h.selection),(principal,binding,segment,previous)->new AmvpUsageReceiver.VerifiedCapture(counted,Map.of(h.policy.path("policy_id").asText(),0L)));}
 ObjectNode segment(Harness h,long sequence,ObjectNode predecessor)throws Exception{
  var item=example("ClockedUsageSegment");var pack=current(h);item.put("segment_id",id()).put("owner_binding_id",h.fixture.binding()).put("executor_id",h.fixture.executor()).put("collector_epoch",h.fixture.binding()).put("local_usage_seq",sequence).put("package_id",pack.path("package_id").asText()).put("runtime_revision",pack.path("runtime_revision").asLong()).put("actual_host","example.org").put("enforcement_day_chain_id",h.fixture.binding());
  if(predecessor==null)item.putNull("previous_segment_sha256");else item.put("previous_segment_sha256",predecessor.path("payload_sha256").asText());
  long lo=(sequence-1)*5000,hi=sequence*5000;Instant anchor=Instant.parse("2026-10-29T00:00:00Z");item.put("start_at",utc(anchor.plusMillis(lo))).put("end_at",utc(anchor.plusMillis(hi)));
  var clock=(ObjectNode)item.path("clock");clock.put("anchor_id",h.fixture.binding()).put("boot_id",h.fixture.binding()).put("mono_start_ms",lo).put("mono_end_ms",hi).put("observed_wall_start_at",item.path("start_at").asText()).put("observed_wall_end_at",item.path("end_at").asText());
  item.putArray("policy_attributions").add(base.auth.obj("policy_id",h.policy.path("policy_id").asText(),"policy_version",1,"matched_policy_host","example.org"));seal(item);return item;
 }
 ObjectNode batch(Harness h,ObjectNode...items){var body=base.auth.obj("stream","RUNTIME_USAGE","schema_version","AMVP_BROWSER_USAGE_2","batch_id",id(),"executor_id",h.fixture.executor());var array=body.putArray("segments");for(var item:items)array.add(item);return body;}
 ObjectNode send(Harness h,AmvpUsageReceiver r,ObjectNode...items){return r.batch(()->bearer(h),batch(h,items));}
 long budget(Harness h){return base.db.queryForObject("SELECT COALESCE(SUM(confirmed_ms),0) FROM amvp_day_budgets WHERE executor_id=?",Long.class,h.fixture.executor());}
 @Test void configCreatesCanonicalPackageCurrentPointerAndOutboxAtomically()throws Exception{
  var h=fixture();var pack=current(h);new AdditionalConfigContract(base.json).validate("RuntimePackage",pack);hashMatches(pack);
  assertThat(pack.path("runtime_policies").size()).isEqualTo(1);assertThat(pack.path("focus_defaults").isNull()).isTrue();assertThat(pack.path("runtime_revision").asLong()).isEqualTo(1);
  assertThat(base.db.queryForObject("SELECT COUNT(*) FROM amvp_outbox WHERE owner_binding_id=? AND payload_sha256=?",Integer.class,h.fixture.binding(),pack.path("payload_sha256").asText())).isEqualTo(1);
 }
 @Test void missingCapabilityAndUnsupportedCarrierRollbackConfigAndPackage()throws Exception{
  var h=fixture();var before=current(h);var cadence=base.auth.obj("executor_id",h.fixture.executor(),"value",example("CadenceConfig"));assertThatThrownBy(()->h.configs.put(h.fixture.identity(),id(),cadence,null,"*",id())).hasMessage("UNSUPPORTED_CONTRACT");
  assertThat(current(h)).isEqualTo(before);assertThat(base.db.queryForObject("SELECT COUNT(*) FROM amvp_configs WHERE owner_binding_id=?",Integer.class,h.fixture.binding())).isEqualTo(1);
  h.selection.put("expires_at","2000-01-01T00:00:00.000Z");assertThatThrownBy(()->current(h)).hasMessage("CAPABILITY_NOT_VERIFIED");
 }

 @Test void grayscaleWriteRequiresTheVerifiedProfileBeforePublishingToItsInstallation()throws Exception{
  var h=fixture();
  var f=h.fixture();
  h.selection().putArray("selected_feature_ids").add("YT-09");
  var profileVerifier=new java.util.concurrent.atomic.AtomicReference<AmvpGrayscaleProfileVerifier>();
  var evidence=AdditionalConfigContract.canonical(base.auth.obj(
   "artifact",base.auth.obj("sha256",h.selection().path("verified_artifact_sha256")),
   "license",base.auth.obj("ref","test-license"),
   "profiles",base.auth.obj("YT-09",base.auth.obj("ref","test-profile"))));
  var authority=new CapabilitySource(){
   public ObjectNode verifiedSelection(Identity principal,Binding binding,String stream){
    return binding.id().equals(f.binding())?h.selection().deepCopy():null;
   }
   public void verifyContentProfiles(Binding binding,com.fasterxml.jackson.databind.JsonNode content,ObjectNode selection){
    var verifier=profileVerifier.get();
    if(verifier==null)throw new AmvpC2Registry.Rejected("C2_PROFILE_UNCONFIRMED");
    verifier.verify(binding,content,selection,evidence);
    assertThat(binding.id()).isEqualTo(f.binding());
    assertThat(content.path("features").get(0).path("feature_id").asText()).isEqualTo("YT-09");
    assertThat(selection).isEqualTo(h.selection());
   }
  };
  var publisher=new AmvpPolicyPublisher(base.auth,authority);
  var beans=new StaticListableBeanFactory();
  beans.addBean("admission",publisher);
  beans.addBean("capability",authority);
  var http=MockMvcBuilders.standaloneSetup(
   new AdditionalConfigApi(base.auth,base.manager,beans.getBeanProvider(AdditionalConfigStore.Admission.class)),
   new AmvpRuntimeBridgeApi(base.auth,base.manager,beans.getBeanProvider(CapabilitySource.class),
    beans.getBeanProvider(AmvpUsageReceiver.ClockProof.class),beans.getBeanProvider(AmvpFocusAttachments.FrozenFocusProof.class))
  ).build();

  String csrf=id(),cookie=id();
  base.db.update("INSERT INTO web_sessions(id_hash,user_id,csrf_hash,expires_at,auth_version) VALUES(?,?,?,?,1)",
   hash(cookie),f.identity().user(),hash(csrf),Timestamp.from(Instant.now().plusSeconds(600)));
  var content=example("ContentConfig");
  content.putArray("features").addObject().put("feature_id","YT-09").put("enabled",true).put("required",true);
  var body=base.auth.obj("executor_id",f.executor(),"value",content);
  String config=id(),idempotency=id();
  var write=put("/api/v1/amvp/configs/"+config).cookie(new jakarta.servlet.http.Cookie("FOCURVE_WEB",cookie))
   .header("Origin",base.auth.origin).header("X-CSRF-Token",csrf).header("If-None-Match","*")
   .header("Idempotency-Key",idempotency).contentType("application/json").content(body.toString());
  var before=current(h);
  http.perform(write).andExpect(status().isServiceUnavailable())
   .andExpect(jsonPath("$.error.code").value("CAPABILITY_NOT_VERIFIED"));
  assertThat(current(h)).isEqualTo(before);
  assertThat(base.db.queryForObject("SELECT COUNT(*) FROM amvp_configs WHERE config_id=?",Integer.class,config)).isZero();

  // Use the production verifier with an evidence pin belonging to this isolated fixture.
  profileVerifier.set(new AmvpGrayscaleProfileVerifier(base.auth,hash(evidence)));
  http.perform(write).andExpect(status().isOk()).andExpect(jsonPath("$.runtime_apply_state").value("PENDING"));
  var token=new TransactionTemplate(base.manager).execute(tx->base.auth.mint(f.executor(),f.identity().user(),id(),1))
   .path("access_token").asText();
  var delivered=http.perform(get("/api/v1/amvp/runtime-packages/current")
    .header("Authorization","Bearer "+token).param("executor_id",f.executor()))
   .andExpect(status().isOk()).andExpect(jsonPath("$.capability_receipt_id").value(h.selection().path("capability_receipt_id").asText()))
   .andExpect(jsonPath("$.focus_defaults.features[0].feature_id").value("YT-09"))
   .andExpect(jsonPath("$.focus_defaults.features[0].enabled").value(true)).andReturn();
  var pack=(ObjectNode)base.json.readTree(delivered.getResponse().getContentAsByteArray());
  hashMatches(pack);
  assertThat(base.db.queryForObject("SELECT COUNT(*) FROM amvp_outbox WHERE owner_binding_id=? AND payload_sha256=?",
   Integer.class,f.binding(),pack.path("payload_sha256").asText())).isEqualTo(1);
 }
 @Test @EnabledIfEnvironmentVariable(named="FOCURVE_AMVP_C2_SCHEMA",matches=".+")
 void grayscaleReleaseNegotiatesAndPersistsBeforeServingTheSavedPolicy()throws Exception {
  verifyGrayscaleRelease(false);
 }
 @Test @EnabledIfEnvironmentVariable(named="FOCURVE_AMVP_C2_SCHEMA",matches=".+")
 void linkedGrayscaleReleaseSavesWithoutOperatorApproval()throws Exception {
  verifyGrayscaleRelease(true);
 }
 private void installC2Schema(){
  if(base.db.queryForObject("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='amvp_c2_approvals'",Integer.class)==0){
   var migration=new org.springframework.core.io.FileSystemResource(System.getenv("FOCURVE_AMVP_C2_SCHEMA"));
   new org.springframework.jdbc.datasource.init.ResourceDatabasePopulator(migration).execute(base.db.getDataSource());
  }
 }

 @Test @EnabledIfEnvironmentVariable(named="FOCURVE_AMVP_C2_SCHEMA",matches=".+")
 void protectedFocusEnrollmentExportReadsTheExistingCanonicalMysqlApproval(@org.junit.jupiter.api.io.TempDir java.nio.file.Path dir)throws Exception {
  installC2Schema();
  var installed=base.fixture();
  var operator=base.fixture();
  var binding=new Binding(installed.binding(),installed.executor(),installed.identity().user(),1);
  Instant now=Instant.now().truncatedTo(java.time.temporal.ChronoUnit.MILLIS);
  var artifact=base.auth.obj("extension_id","a".repeat(32),"version","1",
    "files",List.of(Map.of("path","manifest.json","sha256","1".repeat(64))));
  String artifactHash=hash(AdditionalConfigContract.canonical(artifact));
  artifact.put("sha256",artifactHash);
  String receipt=id();
  var selection=example("CapabilitySelection").put("executor_id",binding.executor()).put("owner_binding_id",binding.id())
    .put("owner_epoch",binding.epoch()).put("capability_receipt_id",receipt).put("negotiation_id",id())
    .put("verified_artifact_sha256",artifactHash).put("expires_at",utc(now.plusSeconds(600)));
  selection.putObject("selected").put("FOCUS_CONTROL","AMVP_FOCUS_CONTROL_1");
  selection.putArray("selected_feature_ids");
  var evidence=base.auth.obj("artifact",artifact,"license",Map.of("reference","test-license"),
    "profiles",Map.of("reference","test-profiles"));
  var approval=new AmvpC2Registry.Approval(UUID.randomUUID(),binding,AdditionalConfigContract.canonical(selection),
    AdditionalConfigContract.canonical(evidence),now.minusSeconds(10),now.plusSeconds(600));
  UUID issuance=UUID.randomUUID(),operation=UUID.randomUUID();
  var body=base.auth.obj("binding_id",binding.id(),"executor_id",binding.executor(),"owner_epoch",binding.epoch(),
    "user_id",binding.user(),"capability_receipt_id",receipt);
  String pin=hash(AdditionalConfigContract.canonical(base.auth.obj("operation",operation,
    "action",AmvpC2Registry.Action.EXPORT_FOCUS_ENROLLMENT.name(),"original",body)));
  String proof=id();
  var registry=AmvpC2WebWriterAuthority.composeProtectedConfiguration(base.auth,
    new AmvpC2JdbcRepository(base.db,base.manager,base.json),Clock.systemUTC(),
    Map.of("user",Long.toString(operator.identity().user()),"subject","fixture-export-operator",
     "action","EXPORT_FOCUS_ENROLLMENT","requestSha256",pin,"credentialSha256",hash(proof),
     "notBefore",approval.notBefore().toString(),"expiresAt",approval.expiresAt().toString()),
    null,null,null,Set.of(artifactHash)).withEnrollment(new AmvpC2Registry.Enrollment(issuance,"fixture-installation",approval));
  new TransactionTemplate(base.manager).executeWithoutResult(tx->{
   registry.enroll(binding);
   new AmvpPreparedCapabilitySource(base.auth,registry.authority(),Clock.systemUTC())
     .recordVerified(new Identity(binding.user(),binding.executor()),binding,"FOCUS_CONTROL");
  });
  var priorApproval=base.db.queryForMap("SELECT * FROM amvp_c2_approvals WHERE approval_id=?",approval.id().toString());
  var priorHead=base.db.queryForMap("SELECT * FROM amvp_c2_current WHERE approval_id=?",approval.id().toString());
  var priorEvent=base.db.queryForMap("SELECT * FROM amvp_c2_events WHERE approval_id=? AND revision=1",approval.id().toString());
  var priorReceipt=base.db.queryForMap("SELECT * FROM amvp_capability_receipts WHERE receipt_id=?",receipt);
  String csrf=id(),cookie=id(),foreignCookie=id();
  base.db.update("INSERT INTO web_sessions(id_hash,user_id,csrf_hash,expires_at,auth_version) VALUES(?,?,?,?,1)",
    hash(cookie),operator.identity().user(),hash(csrf),Timestamp.from(now.plusSeconds(600)));
  base.db.update("INSERT INTO web_sessions(id_hash,user_id,csrf_hash,expires_at,auth_version) VALUES(?,?,?,?,1)",
    hash(foreignCookie),installed.identity().user(),hash(csrf),Timestamp.from(now.plusSeconds(600)));
  var beans=new StaticListableBeanFactory();
  beans.addBean("registry",registry);
  var http=MockMvcBuilders.standaloneSetup(
    new AmvpFocusApprovalApi(base.auth,beans.getBeanProvider(AmvpC2Registry.class),"")).build();
  String path="/api/v1/amvp/focus-approvals/"+operation+"/export";
  for(String rejectedCookie:List.of(foreignCookie,cookie)){
   var denied=post(path).cookie(new jakarta.servlet.http.Cookie("FOCURVE_WEB",rejectedCookie))
     .header("Origin",base.auth.origin)
     .header("X-CSRF-Token",rejectedCookie.equals(cookie)?"incorrect-csrf":csrf)
     .header(AmvpC2WebWriterAuthority.HEADER,proof).contentType("application/json").content(body.toString());
   http.perform(denied).andExpect(status().isForbidden());
  }
  var response=http.perform(post(path).cookie(new jakarta.servlet.http.Cookie("FOCURVE_WEB",cookie))
    .header("Origin",base.auth.origin).header("X-CSRF-Token",csrf)
    .header(AmvpC2WebWriterAuthority.HEADER,proof).contentType("application/json").content(body.toString()))
    .andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store"))
    .andExpect(jsonPath("$.operation_id").value(issuance.toString()))
    .andExpect(jsonPath("$.approval_reference").value("fixture-installation"))
    .andExpect(jsonPath("$.owner_epoch").value(1)).andReturn().getResponse();
  var exported=base.json.readTree(response.getContentAsByteArray());
  assertThat(AdditionalConfigContract.canonical(exported.path("selection"))).isEqualTo(approval.selectionJson());
  assertThat(exported.path("evidence")).isEqualTo(evidence);
  // A second scoped operator in this isolated fixture is the installation owner.
  // Test the same database approval with a real member cookie and CSRF, including
  // the case where the configured writer belongs to the other logged-in account.
  var local=new MemberAuth(base.db,base.json,"https://localhost:18449",Base64.getEncoder().encodeToString(new byte[32]),
    "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/popup/popup.html");
  String ownerProof=id();
  var ownerOperation=UUID.randomUUID();
  String ownerRequest=hash(AdditionalConfigContract.canonical(local.obj("operation",ownerOperation,
    "action","EXPORT_FOCUS_ENROLLMENT","original",body)));
  var ownerRegistry=AmvpC2WebWriterAuthority.composeProtectedConfiguration(local,new AmvpC2JdbcRepository(base.db,base.manager,base.json),
    Clock.systemUTC(),Map.of("user",Long.toString(binding.user()),"subject","isolated-enrollment-owner","action","EXPORT_FOCUS_ENROLLMENT",
      "requestSha256",ownerRequest,"credentialSha256",hash(ownerProof),"notBefore",approval.notBefore().toString(),"expiresAt",approval.expiresAt().toString()),
    null,null,null,Set.of(artifactHash));
  var localBeans=new StaticListableBeanFactory();localBeans.addBean("registry",ownerRegistry);
  var ownerApi=new AmvpFocusApprovalApi(local,localBeans.getBeanProvider(AmvpC2Registry.class),"");
  AmvpFocusExportClientApiTest.privateDir(dir);
  var destination=dir.resolve("isolated-original.json");
  var ownerHttp=MockMvcBuilders.standaloneSetup(new AmvpFocusExportClientApi(local,ownerApi,
    localBeans.getBeanProvider(AmvpC2Registry.class),destination.toString())).build();
  String ownerBase="https://localhost:18449/api/v1/amvp/focus-approvals/"+ownerOperation+"/export";
  var handoff=local.obj("original",body,"request_sha256",ownerRequest,"credential_sha256",hash(ownerProof));
  for(String sessionCookie:List.of(cookie,foreignCookie)){
   // foreignCookie belongs to the installation owner (the other original test account).
   var request=post(ownerBase+"/designation").secure(true).header("Origin",local.origin).header("X-CSRF-Token",csrf)
     .cookie(new jakarta.servlet.http.Cookie("FOCURVE_WEB",sessionCookie)).contentType("application/json").content(handoff.toString());
   ownerHttp.perform(request).andExpect(sessionCookie.equals(foreignCookie)?status().isOk():status().isNotFound());
  }
  for(String provided:List.of("wrong-synthetic-proof",ownerProof)){
   var request=post(ownerBase+"/retain").secure(true).header("Origin",local.origin).header("X-CSRF-Token",csrf)
     .cookie(new jakarta.servlet.http.Cookie("FOCURVE_WEB",foreignCookie)).header(AmvpC2WebWriterAuthority.HEADER,provided)
     .contentType("application/json").content(body.toString());
   if(!provided.equals(ownerProof)){
    ownerHttp.perform(request).andExpect(status().isForbidden());assertThat(destination).doesNotExist();
   }else{
    ownerHttp.perform(request).andExpect(status().isOk()).andExpect(jsonPath("$.retained").value(true))
      .andExpect(jsonPath("$.evidence").doesNotExist());
   }
  }
  assertThat(base.json.readTree(java.nio.file.Files.readAllBytes(destination))).isEqualTo(exported);
  assertThat(base.db.queryForMap("SELECT * FROM amvp_c2_approvals WHERE approval_id=?",approval.id().toString())).isEqualTo(priorApproval);
  assertThat(base.db.queryForMap("SELECT * FROM amvp_c2_current WHERE approval_id=?",approval.id().toString())).isEqualTo(priorHead);
  assertThat(base.db.queryForMap("SELECT * FROM amvp_c2_events WHERE approval_id=? AND revision=1",approval.id().toString())).isEqualTo(priorEvent);
  assertThat(base.db.queryForMap("SELECT * FROM amvp_capability_receipts WHERE receipt_id=?",receipt)).isEqualTo(priorReceipt);
  assertThat(base.db.queryForObject("SELECT COUNT(*) FROM amvp_c2_events WHERE approval_id=?",Integer.class,approval.id().toString())).isEqualTo(1);
 }


 @Test @EnabledIfEnvironmentVariable(named="FOCURVE_AMVP_C2_SCHEMA",matches=".+")
 void publicBetaReplacesExpiredManualGrantOnlyForTheMatchingLinkedBuild()throws Exception {
  installC2Schema();
  var admitted=base.fixture();
  var outdated=base.fixture();
  var binding=new Binding(admitted.binding(),admitted.executor(),admitted.identity().user(),1);
  var now=Instant.now().truncatedTo(java.time.temporal.ChronoUnit.MILLIS);
  String extension="a".repeat(32);
  String callback="chrome-extension://"+extension+"/popup/popup.html";
  var files=base.json.createArrayNode();
  for(String path:List.of("background/member-a1-core.bundle.js","content/always-grayscale.js","content/grayscale.mjs",
    "integration/member-a1-bootstrap.js","manifest.json"))
   files.add(base.auth.obj("path",path,"sha256","1".repeat(64)));
  var artifact=base.auth.obj("extension_id",extension,"version","1","origin",base.auth.origin,"files",files);
  var digest=hash(AdditionalConfigContract.canonical(artifact));
  artifact.put("sha256",digest);
  var evidence=AdditionalConfigContract.canonical(base.auth.obj("artifact",artifact,
   "license",base.auth.obj("reference","isolated-test"),"profiles",base.auth.obj("focus",base.auth.obj("source","test"))));
  var selection=example("CapabilitySelection").put("executor_id",admitted.executor()).put("owner_binding_id",admitted.binding())
   .put("owner_epoch",1).put("verified_artifact_sha256",digest).put("capability_receipt_id",id()).put("negotiation_id",id());
  selection.putObject("selected").put("FOCUS_CONTROL","AMVP_FOCUS_CONTROL_1");
  selection.putArray("selected_feature_ids");
  var expired=new AmvpC2Registry.Enrollment(UUID.randomUUID(),"expired isolated manual registration",
   new AmvpC2Registry.Approval(UUID.randomUUID(),binding,AdditionalConfigContract.canonical(
    selection.deepCopy().put("expires_at",utc(now.minusSeconds(1)))),evidence,now.minusSeconds(600),now.minusSeconds(1)));
  var release=new AmvpC2Registry.Enrollment(UUID.randomUUID(),"isolated public release",
   new AmvpC2Registry.Approval(UUID.randomUUID(),binding,AdditionalConfigContract.canonical(
    selection.deepCopy().put("expires_at",utc(now.plusSeconds(600)))),evidence,now.minusSeconds(1),now.plusSeconds(600)));
  var registry=new AmvpC2Registry(base.auth,new AmvpC2JdbcRepository(base.db,base.manager,base.json),
   Clock.fixed(now,ZoneOffset.UTC),null,null,null,null,Set.of(digest))
   .withEnrollment(expired).withAutomaticGrayscaleDeployment(expired)
   .withAutomaticGrayscale(true).withPublicBetaRelease(release);
  for(var f:List.of(admitted,outdated)){
   base.db.update("UPDATE extension_installations SET client_version=? WHERE id=?",f==admitted?"1":"0.9",f.executor());
   base.db.update("""
    INSERT INTO link_requests(id,executor_id,approved_user_id,code_challenge,callback_uri,state_hash,expires_at,consumed_at)
    VALUES(?,?,?,?,?,?,?,?)
    """,id(),f.executor(),f.identity().user(),"0".repeat(43),callback,"0".repeat(64),
     Timestamp.from(now.plusSeconds(300)),Timestamp.from(now));
   var tx=new TransactionTemplate(base.manager);
   tx.executeWithoutResult(s->registry.prepareFocusForLinkedInstallation(f.identity().user(),f.executor()));
   tx.executeWithoutResult(s->registry.prepareFocusForLinkedInstallation(f.identity().user(),f.executor()));
  }
  assertThat(base.db.queryForObject("SELECT COUNT(*) FROM amvp_capability_receipts WHERE owner_binding_id=?",
    Integer.class,admitted.binding())).isEqualTo(2);
  assertThat(base.db.queryForObject("SELECT COUNT(*) FROM amvp_capability_receipts WHERE owner_binding_id=?",
    Integer.class,outdated.binding())).isZero();
 }

 private void verifyGrayscaleRelease(boolean automatic)throws Exception{
  installC2Schema();
  var f=base.fixture();
  var binding=new Binding(f.binding(),f.executor(),f.identity().user(),1);
  Instant installedAt=Instant.now().truncatedTo(java.time.temporal.ChronoUnit.MILLIS);
  var files=base.json.createArrayNode();
  for(String path:List.of("background/member-a1-core.bundle.js","content/always-grayscale.js","content/grayscale.mjs",
    "integration/member-a1-bootstrap.js","manifest.json"))
   files.add(base.auth.obj("path",path,"sha256","1".repeat(64)));
  var artifact=base.auth.obj("extension_id","a".repeat(32),"version","1","files",files);
  var digest=hash(AdditionalConfigContract.canonical(artifact));
  artifact.put("sha256",digest);
  var upgraded=artifact.deepCopy();
  upgraded.remove("sha256");
  var paths=new java.util.TreeSet<String>();
  files.forEach(file->paths.add(file.path("path").asText()));
  paths.addAll(List.of("content/always-youtube-home.js","content/always-internal.bundle.js"));
  for(String feature:AmvpGrayscaleProfileVerifier.INTERNAL_IDS)paths.add("content/always-options/"+feature+".js");
  var upgradedFiles=upgraded.putArray("files");
  paths.forEach(path->upgradedFiles.add(base.auth.obj("path",path,"sha256","2".repeat(64))));
  var upgradedDigest=hash(AdditionalConfigContract.canonical(upgraded));
  upgraded.put("sha256",upgradedDigest);
  var selection=example("CapabilitySelection").put("executor_id",f.executor()).put("owner_binding_id",f.binding())
   .put("verified_artifact_sha256",digest).put("capability_receipt_id",id()).put("negotiation_id",id())
   .put("expires_at",utc(installedAt.plusSeconds(900)));
  selection.putObject("selected").put("RUNTIME_POLICY","AMVP_RUNTIME_PACKAGE_1").put("ADDITIONAL_CONTENT","AMVP_CONTENT_2");
  selection.putArray("selected_feature_ids").add("YT-09");
  var evidence=AdditionalConfigContract.canonical(base.auth.obj("artifact",artifact,
   "license",base.auth.obj("reference","isolated-test"),
   "profiles",base.auth.obj("YT-09",base.auth.obj("initial_timezone","Asia/Seoul"))));
  var approval=new AmvpC2Registry.Approval(UUID.randomUUID(),binding,AdditionalConfigContract.canonical(selection),evidence,
   installedAt.minusSeconds(30),installedAt.plusSeconds(900));
  var operation=UUID.randomUUID();
  var proof=id();
  var original=base.auth.obj("approval",approval.id(),"responsible",AmvpC2Registry.RESPONSIBLE,
   "owner",Long.toString(binding.user()),"executor",binding.executor(),"binding",binding.id(),"epoch",binding.epoch(),
   "selection",selection,"evidence",base.json.readTree(evidence),"notBefore",approval.notBefore().toString(),
   "expiresAt",approval.expiresAt().toString());
  var requestHash=hash(AdditionalConfigContract.canonical(base.auth.obj(
   "operation",operation,"action","APPROVE","original",original)));
  var registry=AmvpC2WebWriterAuthority.composeProtectedConfiguration(
   base.auth,new AmvpC2JdbcRepository(base.db,base.manager,base.json),Clock.systemUTC(),
   Map.of("user",Long.toString(binding.user()),"subject","isolated-operator","action","APPROVE","requestSha256",requestHash,
    "credentialSha256",hash(proof),"notBefore",approval.notBefore().toString(),"expiresAt",approval.expiresAt().toString()),
   null,null,new AmvpGrayscaleProfileVerifier(base.auth,hash(evidence)),Set.of(digest,upgradedDigest));
  if(automatic){
   var focusSelection=selection.deepCopy().put("negotiation_id",id()).put("capability_receipt_id",id());
   focusSelection.putObject("selected").put("FOCUS_CONTROL","AMVP_FOCUS_CONTROL_1");
   focusSelection.putArray("selected_feature_ids");
   var focus=new AmvpC2Registry.Approval(UUID.randomUUID(),binding,AdditionalConfigContract.canonical(focusSelection),
    evidence,approval.notBefore(),approval.expiresAt());
   var other=new Binding(id(),id(),binding.user(),binding.epoch());
   var otherSelection=focusSelection.deepCopy().put("owner_binding_id",other.id()).put("executor_id",other.executor())
    .put("negotiation_id",id()).put("capability_receipt_id",id());
   var otherRelease=new AmvpC2Registry.Approval(UUID.randomUUID(),other,AdditionalConfigContract.canonical(otherSelection),
    evidence,approval.notBefore(),approval.expiresAt());
   registry.withEnrollment(new AmvpC2Registry.Enrollment(UUID.randomUUID(),"installed focus release",focus))
    .withAutomaticGrayscaleDeployment(new AmvpC2Registry.Enrollment(UUID.randomUUID(),"other installation content",otherRelease))
    .withAutomaticGrayscale(true);
  }
  var bridge=new AmvpC2AuthenticatedCapabilityBridge(base.auth,registry,Clock.systemUTC());
  var capabilities=new AmvpPreparedCapabilitySource(base.auth,registry.authority(),Clock.systemUTC());
  var beans=new StaticListableBeanFactory();
  beans.addBean("bridge",bridge);
  beans.addBean("registry",registry);
  beans.addBean("admission",new AmvpPolicyPublisher(base.auth,capabilities));
  beans.addBean("capability",capabilities);
  var http=MockMvcBuilders.standaloneSetup(
   new AmvpFocusCapabilityNegotiationApi(base.auth,beans.getBeanProvider(AmvpC2AuthenticatedCapabilityBridge.class),true),
   new AmvpFocusApprovalApi(base.auth,beans.getBeanProvider(AmvpC2Registry.class),hash(evidence)),
   new AdditionalConfigApi(base.auth,base.manager,beans.getBeanProvider(AdditionalConfigStore.Admission.class)),
   new AmvpRuntimeBridgeApi(base.auth,base.manager,beans.getBeanProvider(CapabilitySource.class),
    beans.getBeanProvider(AmvpUsageReceiver.ClockProof.class),beans.getBeanProvider(AmvpFocusAttachments.FrozenFocusProof.class))
  ).build();

  String csrf=id(),cookie=id();
  base.db.update("INSERT INTO web_sessions(id_hash,user_id,csrf_hash,expires_at,auth_version) VALUES(?,?,?,?,1)",
   hash(cookie),f.identity().user(),hash(csrf),Timestamp.from(installedAt.plusSeconds(600)));
  var write=example("ContentConfig");
  write.putArray("features").addObject().put("feature_id","YT-09").put("enabled",true).put("required",true);
  var path="/api/v1/amvp/configs/"+id();
  var save=put(path).cookie(new jakarta.servlet.http.Cookie("FOCURVE_WEB",cookie))
   .header("Origin",base.auth.origin).header("X-CSRF-Token",csrf).header("If-None-Match","*")
   .header("Idempotency-Key",id()).contentType("application/json")
   .content(base.auth.obj("executor_id",f.executor(),"value",write).toString());
  http.perform(save).andExpect(status().isServiceUnavailable()).andExpect(jsonPath("$.error.code").value("CAPABILITY_NOT_VERIFIED"));

  if(!automatic){
   var issuance=base.auth.obj("approval_id",approval.id(),"binding_id",binding.id(),"executor_id",binding.executor(),
   "user_id",binding.user(),"owner_epoch",binding.epoch(),"selection",selection,"evidence",base.json.readTree(evidence),
   "not_before",approval.notBefore().toString(),"expires_at",approval.expiresAt().toString());
  var issue=post("/api/v1/amvp/grayscale-approvals/"+operation)
   .cookie(new jakarta.servlet.http.Cookie("FOCURVE_WEB",cookie)).header("Origin",base.auth.origin)
   .header("X-CSRF-Token",csrf).contentType("application/json").content(issuance.toString());
  http.perform(issue).andExpect(status().isUnauthorized());
  issue.header(AmvpC2WebWriterAuthority.HEADER,proof);
  var issued=http.perform(issue).andExpect(status().isOk())
   .andExpect(jsonPath("$.operation_id").value(operation.toString()))
   .andExpect(jsonPath("$.approval_reference").value("isolated-operator")).andReturn().getResponse();
  assertThat(base.json.readTree(issued.getContentAsByteArray()).path("selection")).isEqualTo(selection);
   registry.withGrayscaleEnrollment(new AmvpC2Registry.Enrollment(operation,"isolated-operator",approval),hash(evidence));
  }else{
   new TransactionTemplate(base.manager).executeWithoutResult(tx->registry.prepareFocusForLinkedInstallation(binding.user(),binding.executor()));
   http.perform(save).andExpect(status().isOk());
  }

  var token=new TransactionTemplate(base.manager).execute(tx->base.auth.mint(f.executor(),f.identity().user(),id(),1))
   .path("access_token").asText();
  var offer=example("CapabilityOffer").put("executor_id",f.executor()).put("artifact_sha256",digest)
   .put("negotiation_id",selection.path("negotiation_id").asText());
  offer.putObject("supported").putArray("RUNTIME_POLICY").add("AMVP_RUNTIME_PACKAGE_1");
  ((ObjectNode)offer.path("supported")).putArray("ADDITIONAL_CONTENT").add("AMVP_CONTENT_2");
  offer.putArray("supported_feature_ids").add("YT-09");
  var negotiate=(automatic?post("/api/v1/amvp/capabilities/grayscale/"+f.executor())
   :post("/api/v1/amvp/capabilities/negotiations").contentType("application/json").content(offer.toString()))
   .header("Authorization","Bearer "+token);
  var negotiated=http.perform(negotiate).andExpect(status().isOk()).andReturn().getResponse();
  var effective=(ObjectNode)base.json.readTree(negotiated.getContentAsByteArray());
  if(!automatic)assertThat(effective).isEqualTo(selection);
  assertThat(effective.path("selected_feature_ids").get(0).asText()).isEqualTo("YT-09");
  assertThat(base.db.queryForObject("SELECT applied_zone FROM amvp_timezone_states WHERE executor_id=?",String.class,f.executor()))
   .isEqualTo("Asia/Seoul");
  base.db.update("UPDATE amvp_timezone_states SET desired_zone='UTC',desired_version=2 WHERE executor_id=?",f.executor());
  http.perform(negotiate).andExpect(status().isOk());
  assertThat(base.db.queryForObject("SELECT desired_zone FROM amvp_timezone_states WHERE executor_id=?",String.class,f.executor()))
   .isEqualTo("UTC");

  http.perform(save).andExpect(status().isOk()).andExpect(jsonPath("$.runtime_apply_state").value("PENDING"));
  var response=http.perform(get("/api/v1/amvp/runtime-packages/current")
   .header("Authorization","Bearer "+token).param("executor_id",f.executor()))
   .andExpect(status().isOk()).andExpect(jsonPath("$.timezone").value("Asia/Seoul"))
   .andExpect(jsonPath("$.focus_defaults.features[0].feature_id").value("YT-09"))
   .andExpect(jsonPath("$.focus_defaults.features[0].enabled").value(true)).andReturn().getResponse();
  var published=(ObjectNode)base.json.readTree(response.getContentAsByteArray());
  hashMatches(published);
  if("1".equals(System.getenv("FOCURVE_AMVP_CHROMIUM_SMOKE")))
   receiveInChromium(http,f,token,effective,published,automatic);

  ((ObjectNode)write.path("features").get(0)).put("enabled",false);
  http.perform(put(path).cookie(new jakarta.servlet.http.Cookie("FOCURVE_WEB",cookie))
   .header("Origin",base.auth.origin).header("X-CSRF-Token",csrf)
   .header("If-Match","\"1\"").header("Idempotency-Key",id()).contentType("application/json")
   .content(base.auth.obj("executor_id",f.executor(),"value",write).toString()))
   .andExpect(status().isOk()).andExpect(jsonPath("$.version").value(2));
  var disabledResponse=http.perform(get("/api/v1/amvp/runtime-packages/current")
   .header("Authorization","Bearer "+token).param("executor_id",f.executor()))
   .andExpect(status().isOk()).andExpect(jsonPath("$.focus_defaults.features[0].enabled").value(false))
   .andReturn().getResponse();
  var disabled=(ObjectNode)base.json.readTree(disabledResponse.getContentAsByteArray());
  hashMatches(disabled);
  if("1".equals(System.getenv("FOCURVE_AMVP_CHROMIUM_SMOKE")))
   receiveInChromium(http,f,token,effective,disabled,automatic);
  if(automatic){
   var predecessor=UUID.fromString(base.db.queryForObject(
    """
    SELECT a.approval_id FROM amvp_c2_approvals a JOIN amvp_c2_current c ON c.approval_id=a.approval_id
    WHERE a.owner_binding_id=? AND c.state='ACTIVE'
     AND JSON_UNQUOTE(JSON_EXTRACT(JSON_UNQUOTE(JSON_EXTRACT(a.approval_json,'$.selectionJson')),'$.verification_ref'))='installed-yt09'
    """,
    String.class,binding.id()));
   var nextSelection=selection.deepCopy().put("negotiation_id",id()).put("capability_receipt_id",id())
    .put("verified_artifact_sha256",upgradedDigest);
   nextSelection.putObject("selected").put("FOCUS_CONTROL","AMVP_FOCUS_CONTROL_1");
   nextSelection.putArray("selected_feature_ids");
   var nextEvidence=((ObjectNode)base.json.readTree(evidence)).set("artifact",upgraded);
   var next=new AmvpC2Registry.Approval(UUID.randomUUID(),binding,AdditionalConfigContract.canonical(nextSelection),
    AdditionalConfigContract.canonical(nextEvidence),approval.notBefore(),approval.expiresAt());
   registry.withAutomaticGrayscaleDeployment(new AmvpC2Registry.Enrollment(UUID.randomUUID(),"installed content update",next))
    .withAutomaticGrayscalePredecessor(predecessor);
   http.perform(negotiate).andExpect(status().isOk()).andExpect(jsonPath("$.selected_feature_ids.length()").value(16));
   http.perform(negotiate).andExpect(status().isOk());
   http.perform(get("/api/v1/amvp/runtime-packages/current")
    .header("Authorization","Bearer "+token).param("executor_id",f.executor()))
    .andExpect(status().isOk()).andExpect(jsonPath("$.focus_defaults.features[0].enabled").value(false));
   assertThat(base.db.queryForObject("SELECT state FROM amvp_c2_current WHERE approval_id=?",String.class,predecessor.toString()))
    .isEqualTo("REVOKED");

   String findContentApproval="""
    SELECT a.approval_id FROM amvp_c2_approvals a JOIN amvp_c2_current c ON c.approval_id=a.approval_id
    WHERE a.owner_binding_id=? AND c.state='ACTIVE'
     AND JSON_UNQUOTE(JSON_EXTRACT(JSON_UNQUOTE(JSON_EXTRACT(a.approval_json,'$.selectionJson')),'$.verification_ref'))='installed-yt09'
    """;
   var installedContent=UUID.fromString(base.db.queryForObject(findContentApproval,String.class,binding.id()));
   registry.withAutomaticGrayscalePredecessor(installedContent);
   var replaySelection=nextSelection.deepCopy().put("negotiation_id",id()).put("capability_receipt_id",id());
   var replay=new AmvpC2Registry.Approval(UUID.randomUUID(),binding,AdditionalConfigContract.canonical(replaySelection),
    next.evidenceJson(),next.notBefore(),next.expiresAt());
   registry.withAutomaticGrayscaleDeployment(new AmvpC2Registry.Enrollment(UUID.randomUUID(),"non-renewing content replay",replay));
   http.perform(negotiate).andExpect(status().isServiceUnavailable());
   assertThat(base.db.queryForObject(findContentApproval,String.class,binding.id())).isEqualTo(installedContent.toString());

   var renewedEnd=next.expiresAt().plusSeconds(1800);
   var renewalSelection=replaySelection.deepCopy().put("negotiation_id",id()).put("capability_receipt_id",id())
    .put("expires_at",utc(renewedEnd));
   var renewal=new AmvpC2Registry.Approval(UUID.randomUUID(),binding,AdditionalConfigContract.canonical(renewalSelection),
    next.evidenceJson(),next.notBefore(),renewedEnd);
   registry.withAutomaticGrayscaleDeployment(new AmvpC2Registry.Enrollment(UUID.randomUUID(),"renewed installed content",renewal));
   http.perform(negotiate).andExpect(status().isOk()).andExpect(jsonPath("$.expires_at").value(utc(renewedEnd)))
    .andExpect(jsonPath("$.verified_artifact_sha256").value(upgradedDigest));
   http.perform(negotiate).andExpect(status().isOk());
   http.perform(get("/api/v1/amvp/runtime-packages/current")
    .header("Authorization","Bearer "+token).param("executor_id",f.executor()))
    .andExpect(status().isOk()).andExpect(jsonPath("$.focus_defaults.features[0].enabled").value(false));
   assertThat(base.db.queryForObject("SELECT state FROM amvp_c2_current WHERE approval_id=?",String.class,installedContent.toString()))
    .isEqualTo("REVOKED");
  }
 }
 private void receiveInChromium(org.springframework.test.web.servlet.MockMvc http,AdditionalConfigMysqlTest.Fixture f,
   String token,ObjectNode selection,ObjectNode published,boolean automatic)throws Exception{
  var server=com.sun.net.httpserver.HttpServer.create(new java.net.InetSocketAddress("127.0.0.1",0),0);
  var calls=new java.util.concurrent.atomic.AtomicInteger();
  server.createContext("/api/v1/amvp/",exchange->{
   try(exchange){
    var uri=exchange.getRequestURI();
    var method=exchange.getRequestMethod();
    var bearer=exchange.getRequestHeaders().getFirst("Authorization");
    org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder request;
    if(uri.getPath().equals("/api/v1/amvp/capabilities/negotiations")&&method.equals("POST")){
     var body=exchange.getRequestBody().readNBytes(32769);
     request=post(uri).contentType("application/json").content(body);
    }else if(uri.getPath().equals("/api/v1/amvp/capabilities/grayscale/"+f.executor())&&method.equals("POST")){
     request=post(uri);
    }else if(uri.getPath().equals("/api/v1/amvp/runtime-packages/current")&&method.equals("GET")){
     request=get(uri);
    }else{
     exchange.sendResponseHeaders(404,-1);
     return;
    }
    var result=http.perform(request.header("Authorization",bearer)).andReturn().getResponse();
    if(result.getStatus()==200)calls.incrementAndGet();
    if(result.getContentType()!=null)exchange.getResponseHeaders().set("Content-Type",result.getContentType());
    var bytes=result.getContentAsByteArray();
    exchange.sendResponseHeaders(result.getStatus(),bytes.length);
    exchange.getResponseBody().write(bytes);
   }catch(Exception failure){
    throw new java.io.IOException("Isolated API request failed",failure);
   }
  });
  server.start();
  Process chrome=null;
  try{
   var starting=new ProcessBuilder("python","src/test/resources/amvp/grayscale-chromium-smoke.py");
   starting.inheritIO();
   var env=starting.environment();
   env.put("FOCURVE_SMOKE_ORIGIN","http://127.0.0.1:"+server.getAddress().getPort()+"/api/v1");
   env.put("FOCURVE_SMOKE_SELECTION",selection.toString());
   env.put("FOCURVE_SMOKE_AUTOMATIC",automatic?"1":"0");
   env.put("FOCURVE_SMOKE_OWNER",Long.toString(f.identity().user()));
   env.put("FOCURVE_SMOKE_TOKEN",token);
   env.put("FOCURVE_SMOKE_PAYLOAD",published.path("payload_sha256").asText());
   env.put("FOCURVE_SMOKE_ENABLED",published.path("focus_defaults").path("features").get(0).path("enabled").asText());
   chrome=starting.start();
   assertThat(chrome.waitFor(60,TimeUnit.SECONDS)).as("isolated Chromium exits").isTrue();
   assertThat(chrome.exitValue()).isZero();
   assertThat(calls.get()).isEqualTo(2);
  }finally{
   if(chrome!=null&&chrome.isAlive())chrome.destroy();
   server.stop(0);
  }
 }
 @Test void immutableReplayAndConcurrentDuplicatesCountOnce()throws Exception{
  var h=fixture();var item=segment(h,1,null);var pool=Executors.newFixedThreadPool(2);
  try{var a=pool.submit(()->send(h,receiver(h,true),item));var b=pool.submit(()->send(h,receiver(h,true),item));assertThat(List.of(a.get().path("items").get(0).path("status").asText(),b.get().path("items").get(0).path("status").asText())).containsExactlyInAnyOrder("ACCEPTED","DUPLICATE");}finally{pool.shutdownNow();}
  assertThat(budget(h)).isEqualTo(5000);var recreated=receiver(h,true);assertThat(recreated.knownStatus(()->bearer(h),h.fixture.executor(),item.path("segment_id").asText()).orElseThrow().path("measurement_state").asText()).isEqualTo("COUNTED");
  var changed=item.deepCopy().put("quality","PARTIAL");seal(changed);assertThat(send(h,recreated,changed).path("items").get(0).path("error_code").asText()).isEqualTo("SOURCE_CONFLICT");assertThat(budget(h)).isEqualTo(5000);
 }
 @Test void gapReservationSurvivesReceiverRecreationAndRejectsPositionReuse()throws Exception{
  var h=fixture();var first=segment(h,1,null);var second=segment(h,2,first);assertThat(send(h,receiver(h,true),second).path("items").get(0).path("status").asText()).isEqualTo("PENDING_DEPENDENCY");
  var duplicatePosition=second.deepCopy().put("segment_id",id());seal(duplicatePosition);assertThat(send(h,receiver(h,true),duplicatePosition).path("items").get(0).path("error_code").asText()).isEqualTo("SEQUENCE_REUSE");
  assertThat(receiver(h,true).knownStatus(()->bearer(h),h.fixture.executor(),second.path("segment_id").asText()).orElseThrow().path("status").asText()).isEqualTo("PENDING_DEPENDENCY");
  send(h,receiver(h,true),first);assertThat(send(h,receiver(h,true),second).path("items").get(0).path("status").asText()).isEqualTo("ACCEPTED");assertThat(budget(h)).isEqualTo(10000);
 }
 @Test void trustedLabelAloneIsQuarantinedAndDoesNotDebitQuota()throws Exception{
  var h=fixture();var item=segment(h,1,null);assertThat(send(h,receiver(h,false),item).path("items").get(0).path("measurement_state").asText()).isEqualTo("QUARANTINED");assertThat(budget(h)).isZero();
  assertThat(send(h,receiver(h,true),item).path("items").get(0).path("measurement_state").asText()).isEqualTo("QUARANTINED");assertThat(budget(h)).isZero();
 }
 @Test void attributionOwnershipHashAndGeometryFailuresDoNotCommit()throws Exception{
  var h=fixture();var item=segment(h,1,null);var wrong=item.deepCopy().put("owner_binding_id",id());seal(wrong);assertThat(send(h,receiver(h,true),wrong).path("items").get(0).path("error_code").asText()).isEqualTo("FORBIDDEN_EXECUTOR");
  var attribution=item.deepCopy();attribution.putArray("policy_attributions");seal(attribution);assertThat(send(h,receiver(h,true),attribution).path("items").get(0).path("error_code").asText()).isEqualTo("POLICY_ATTRIBUTION_MISMATCH");
  var geometry=item.deepCopy().put("confirmed_ms",4999);seal(geometry);assertThat(send(h,receiver(h,true),geometry).path("items").get(0).path("error_code").asText()).isEqualTo("DURATION_MISMATCH");
  var hash=item.deepCopy().put("quality","PARTIAL");assertThat(send(h,receiver(h,true),hash).path("items").get(0).path("error_code").asText()).isEqualTo("HASH_MISMATCH");assertThat(budget(h)).isZero();
 }
 @Test void perItemFailureDoesNotDiscardAnotherItemOrAcceptOverlap()throws Exception{
  var h=fixture();var first=segment(h,1,null);var second=segment(h,2,first);second.put("confirmed_ms",1);seal(second);var result=send(h,receiver(h,true),first,second);assertThat(result.path("items").get(0).path("status").asText()).isEqualTo("ACCEPTED");assertThat(result.path("items").get(1).path("status").asText()).isEqualTo("REJECTED");assertThat(budget(h)).isEqualTo(5000);
  var overlap=segment(h,1,null);overlap.put("collector_epoch",id());seal(overlap);assertThat(send(h,receiver(h,true),overlap).path("items").get(0).path("error_code").asText()).isEqualTo("MONOTONIC_OVERLAP");
 }
 @Test void closedOwnerCannotReadReceiptsAndUnknownStatusDoesNotInventHash()throws Exception{
  var h=fixture();assertThat(receiver(h,false).knownStatus(()->bearer(h),h.fixture.executor(),id())).isEmpty();base.db.update("UPDATE amvp_owner_bindings SET state='CLOSED',closed_at=UTC_TIMESTAMP(3) WHERE binding_id=?",h.fixture.binding());assertThatThrownBy(()->current(h)).hasMessage("STALE_OWNER");assertThatThrownBy(()->receiver(h,false).knownStatus(()->bearer(h),h.fixture.executor(),id())).hasMessage("STALE_OWNER");
 }
 @Test void projectionConflictRollsBackRawInsertAndReceipt()throws Exception{
  var h=fixture();var first=segment(h,1,null);send(h,receiver(h,true),first);var second=segment(h,2,first);second.put("enforcement_day_chain_id",id());seal(second);
  assertThat(send(h,receiver(h,true),second).path("items").get(0).path("error_code").asText()).isEqualTo("DAY_PROJECTION_CONFLICT");assertThat(budget(h)).isEqualTo(5000);assertThat(receiver(h,true).knownStatus(()->bearer(h),h.fixture.executor(),second.path("segment_id").asText())).isEmpty();assertThat(base.db.queryForObject("SELECT COUNT(*) FROM amvp_usage_segments WHERE segment_id=?",Integer.class,second.path("segment_id").asText())).isZero();
 }
 @Test void packageDependencyAndUnverifiedCarryStayExplicit()throws Exception{
  var h=fixture();var item=segment(h,1,null);item.put("package_id",id());seal(item);assertThat(send(h,receiver(h,true),item).path("items").get(0).path("status").asText()).isEqualTo("PENDING_DEPENDENCY");assertThat(budget(h)).isZero();
  var nextFixture=fixture();var next=segment(nextFixture,1,null);var noCarry=new AmvpUsageReceiver(base.auth,base.manager,source(nextFixture.selection),(principal,binding,segment,previous)->new AmvpUsageReceiver.VerifiedCapture(true,Map.of()));assertThat(send(nextFixture,noCarry,next).path("items").get(0).path("measurement_state").asText()).isEqualTo("COUNTED");assertThat(budget(nextFixture)).isZero();
 }
 @Test void immutableAttachmentUsesIssuedContentAndRefusesRebinding()throws Exception{
  var h=fixture();var content=example("ContentConfig");content.putArray("features");for(String field:List.of("keyword","adult","blur"))((ObjectNode)content.path(field)).put("enabled",false);
  String contentId=id();h.configs.put(h.fixture.identity(),contentId,base.auth.obj("executor_id",h.fixture.executor(),"value",content),null,"*",id());
  var request=example("FocusAttachmentRequest");request.put("executor_id",h.fixture.executor()).put("config_revision",2);var expected=request.path("focus_ref").deepCopy();
  var factory=new AmvpFocusAttachments(base.auth,base.manager,source(h.selection),(principal,binding,ref)->check(ref.equals(expected),409,"SNAPSHOT_MISMATCH"));String key=id();var attached=factory.issue(h.fixture.identity(),request,key);
  assertThat(attached.path("config_revision").asLong()).isEqualTo(2);hashMatches(attached);
  h.configs.put(h.fixture.identity(),contentId,base.auth.obj("executor_id",h.fixture.executor(),"value",content),"\"1\"",null,id());assertThat(AdditionalConfigContract.canonical(factory.issue(h.fixture.identity(),request,key))).isEqualTo(AdditionalConfigContract.canonical(attached));assertThat(AdditionalConfigContract.canonical(factory.issue(h.fixture.identity(),request,id()))).isEqualTo(AdditionalConfigContract.canonical(attached));
  var replacement=request.deepCopy().put("config_revision",3);assertThatThrownBy(()->factory.issue(h.fixture.identity(),replacement,key)).hasMessage("IDEMPOTENCY_CONFLICT");assertThatThrownBy(()->factory.issue(h.fixture.identity(),replacement,id())).hasMessage("SOURCE_CONFLICT");
  assertThat(base.db.queryForObject("SELECT COUNT(*) FROM amvp_focus_attachments WHERE owner_binding_id=?",Integer.class,h.fixture.binding())).isEqualTo(1);
 }
 @Test void realBearerTransportDoesNotSuspendItsOwnLockAndRejectsRevocation()throws Exception{
  var h=fixture();var another=fixture();var token=new TransactionTemplate(base.manager).execute(tx->base.auth.mint(h.fixture.executor(),h.fixture.identity().user(),id(),1)).path("access_token").asText();
  var beans=new StaticListableBeanFactory();beans.addBean("capability",new CapabilitySource(){
   public ObjectNode verifiedSelection(Identity principal,Binding binding,String stream){
    return binding.id().equals(h.fixture.binding())?h.selection.deepCopy():another.selection.deepCopy();
   }
   public void verifyContentProfiles(Binding binding,com.fasterxml.jackson.databind.JsonNode content,ObjectNode selection){
    throw new Failure(503,"UNSUPPORTED_CONTRACT");
   }
  });beans.addBean("clock",(AmvpUsageReceiver.ClockProof)(principal,binding,item,previous)->new AmvpUsageReceiver.VerifiedCapture(true,Map.of(h.policy.path("policy_id").asText(),0L)));
  var http=MockMvcBuilders.standaloneSetup(new AmvpRuntimeBridgeApi(base.auth,base.manager,beans.getBeanProvider(CapabilitySource.class),beans.getBeanProvider(AmvpUsageReceiver.ClockProof.class),beans.getBeanProvider(AmvpFocusAttachments.FrozenFocusProof.class))).build();
  http.perform(get("/api/v1/amvp/runtime-packages/current").header("Authorization","Bearer "+token).param("executor_id",h.fixture.executor())).andExpect(status().isOk()).andExpect(jsonPath("$.owner_binding_id").value(h.fixture.binding()));
  var first=segment(h,1,null);var second=segment(h,2,first);http.perform(post("/api/v1/amvp/usage/batch").header("Authorization","Bearer "+token).contentType("application/json").content(batch(h,first,second).toString())).andExpect(status().isOk()).andExpect(jsonPath("$.items[0].status").value("ACCEPTED")).andExpect(jsonPath("$.items[1].status").value("ACCEPTED"));assertThat(budget(h)).isEqualTo(10000);
  var otherToken=new TransactionTemplate(base.manager).execute(tx->base.auth.mint(another.fixture.executor(),another.fixture.identity().user(),id(),1)).path("access_token").asText();
  String request=base.auth.obj("item_ids",List.of(first.path("segment_id").asText(),id())).toString();
  http.perform(post("/api/v1/amvp/usage/status").header("Authorization","Bearer "+token).contentType("application/json").content(request))
   .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1))
   .andExpect(jsonPath("$.items[0].payload_sha256").value(first.path("payload_sha256").asText()))
   .andExpect(jsonPath("$.items[0].measurement_state").value("COUNTED"));
  http.perform(post("/api/v1/amvp/usage/status").header("Authorization","Bearer "+otherToken).contentType("application/json").content(request))
   .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(0));
  String duplicate=base.auth.obj("item_ids",List.of(first.path("segment_id").asText(),first.path("segment_id").asText())).toString();
  http.perform(post("/api/v1/amvp/usage/status").header("Authorization","Bearer "+token).contentType("application/json").content(duplicate))
   .andExpect(status().isUnprocessableEntity());
  assertThat(budget(h)).isEqualTo(10000);
  base.db.update("UPDATE extension_tokens SET revoked_at=UTC_TIMESTAMP(3) WHERE executor_id=?",h.fixture.executor());http.perform(get("/api/v1/amvp/runtime-packages/current").header("Authorization","Bearer "+token).param("executor_id",h.fixture.executor())).andExpect(status().isUnauthorized());assertThat(budget(h)).isEqualTo(10000);
 }
 @Test void signedClockRegistrationCountsOnceAndRevocationQuarantinesNextCapture()throws Exception {
  var h=fixture();
  var binding=new Binding(h.fixture.binding(),h.fixture.executor(),h.fixture.identity().user(),1);
  var token=new TransactionTemplate(base.manager).execute(tx->base.auth.mint(binding.executor(),binding.user(),id(),1))
   .path("access_token").asText();
  var request=new org.springframework.mock.web.MockHttpServletRequest();
  request.addHeader("Authorization","Bearer "+token);
  var d=base.auth;
  // A disposable schema and key exercise the real verifier. Neither is an operating profile.
  base.db.execute("""
   CREATE TABLE amvp_clock_registration_pending(
    request_id CHAR(36) PRIMARY KEY, owner_binding_id CHAR(36) NOT NULL, executor_id CHAR(36) NOT NULL,
    owner_epoch BIGINT NOT NULL, user_id BIGINT NOT NULL, pending_json LONGTEXT NOT NULL,
    pending_sha256 CHAR(64) NOT NULL, source_sha256 CHAR(64) NOT NULL)
   """);
  base.db.execute("""
   CREATE TABLE amvp_clock_registration_heads(
    request_id CHAR(36) PRIMARY KEY, pending_sha256 CHAR(64) NOT NULL,
    anchor_id CHAR(36) NOT NULL UNIQUE, state VARCHAR(12) NOT NULL,
    revision BIGINT NOT NULL, proof_sha256 CHAR(64) NOT NULL)
   """);
  base.db.execute("""
   CREATE TABLE amvp_clock_registration_events(
    proof_sha256 CHAR(64) PRIMARY KEY, request_id CHAR(36) NOT NULL, revision BIGINT NOT NULL,
    action VARCHAR(12) NOT NULL, original_json LONGTEXT NOT NULL, signature CHAR(86) NOT NULL,
    UNIQUE(request_id,revision))
   """);
  var keys=java.security.KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
  Instant instant=Instant.parse("2026-10-29T00:00:00Z");
  var trust=new AmvpClockCalibrationRegistrar.Trust("isolated-clock","isolated-key",keys.getPublic(),
   hash("isolated-artifact"),hash("isolated-calibration-profile"),binding,"isolated-physical-boot",
   instant.minusSeconds(20),instant.plusSeconds(600),4,10);
  var authority=new AmvpClockCalibrationRegistrar(d,base.manager,Clock.fixed(instant.plusSeconds(20),ZoneOffset.UTC),
   new java.util.concurrent.atomic.AtomicReference<>(trust));

  String requestId=id(),boot=id(),epoch=id(),anchor=id();
  var raw=d.obj("contract","DRAFT_CLOCK_CANDIDATE_1","request_id",requestId,"owner_binding_id",binding.id(),
   "executor_id",binding.executor(),"proposed_identity",d.obj("boot_id",boot,"clock_epoch",epoch,"anchor_id",anchor),
   "observations",d.obj("origin_before_ms",1,"origin_after_ms",1,"mono_before_ms",0,"mono_after_ms",0,
    "observed_wall_utc",utc(instant)),
   "quality","UNKNOWN","calibrated",false,"restart_verified",false,"predecessor",d.json.createObjectNode(),
   "anomalies",d.json.createArrayNode());
  var qualification=d.json.createObjectNode();
  for(String name:List.of("calibration_profile_ref","approved_tolerance_ms","anchor_utc","anchor_mono_ms",
    "proof_sha256","restart_proof_ref","day_allocation_ref")) qualification.putNull(name);
  String rawHash=hash(AdditionalConfigContract.canonical(raw));
  var pending=d.obj("key","amvp:draft-clock-registration:"+requestId,"phase","PENDING",
   "source",d.obj("owner_binding_id",binding.id(),"executor_id",binding.executor()),
   "input",d.obj("contract","DRAFT_CLOCK_REGISTRATION_INPUT_1","request_id",requestId,
    "requested_verification_state","PENDING","ready_for_registration",false,"qualification",qualification,
    "original",raw,"source_sha256",rawHash));
  var statement=d.obj("format",AmvpClockCalibrationRegistrar.FORMAT,"action","REGISTER","issuer",trust.issuer(),
   "key_id",trust.keyId(),"artifact_sha256",trust.artifactSha256(),"profile_sha256",trust.profileSha256(),
   "request_id",requestId,"pending_sha256",hash(AdditionalConfigContract.canonical(pending)),
   "source_sha256",rawHash,"user",Long.toString(binding.user()),"owner_binding_id",binding.id(),
   "owner_epoch",binding.epoch(),"executor_id",binding.executor(),"physical_boot_id",trust.physicalBootId(),
   "boot_id",boot,"clock_epoch",epoch,"anchor_id",anchor,"anchor_utc",utc(instant),"anchor_mono_ms",0,
   "not_before",utc(instant.minusSeconds(5)),"expires_at",utc(instant.plusSeconds(300)));
  statement.putNull("previous_proof_sha256");
  var signing=java.security.Signature.getInstance("Ed25519");
  String original=AdditionalConfigContract.canonical(statement);
  signing.initSign(keys.getPrivate());
  signing.update(original.getBytes(java.nio.charset.StandardCharsets.UTF_8));
  String signature=Base64.getUrlEncoder().withoutPadding().encodeToString(signing.sign());
  String wrong=(signature.startsWith("A")?"B":"A")+signature.substring(1);
  assertThatThrownBy(()->authority.accept(request,pending,original,wrong)).hasMessage("CLOCK_SIGNATURE_INVALID");
  assertThat(base.db.queryForObject("SELECT COUNT(*) FROM amvp_clock_anchors WHERE anchor_id=?",Integer.class,anchor)).isZero();
  var registered=authority.accept(request,pending,original,signature);
  assertThat(registered.state()).isEqualTo("VERIFIED");
  assertThat(authority.accept(request,pending,original,signature)).isEqualTo(registered);
  assertThat(authority.lookup(request,requestId)).isEqualTo(registered);

  var receiver=new AmvpUsageReceiver(d,base.manager,source(h.selection),authority);
  var first=segment(h,1,null);
  ((ObjectNode)first.path("clock")).put("anchor_id",anchor).put("boot_id",boot).put("clock_epoch",epoch);
  seal(first);
  assertThat(send(h,receiver,first).path("items").get(0).path("measurement_state").asText()).isEqualTo("COUNTED");
  assertThat(send(h,receiver,first).path("items").get(0).path("status").asText()).isEqualTo("DUPLICATE");
  var statistics=new AdditionalUsageStatistics(d,base.manager,h.publisher);
  var range=new AdditionalUsageStatistics.Range("INSTALLATION",binding.executor(),LocalDate.of(2026,10,29),LocalDate.of(2026,10,29));
  assertThat(statistics.query(h.fixture.identity(),range).path("browser_ms").asLong()).isEqualTo(5000);

  var revoked=statement.deepCopy().put("action","REVOKE").put("previous_proof_sha256",registered.proofSha256());
  String withdrawal=AdditionalConfigContract.canonical(revoked);
  signing.initSign(keys.getPrivate());
  signing.update(withdrawal.getBytes(java.nio.charset.StandardCharsets.UTF_8));
  String withdrawalSignature=Base64.getUrlEncoder().withoutPadding().encodeToString(signing.sign());
  assertThat(authority.accept(request,pending,withdrawal,withdrawalSignature).state()).isEqualTo("REVOKED");
  var next=segment(h,2,first);
  ((ObjectNode)next.path("clock")).put("anchor_id",anchor).put("boot_id",boot).put("clock_epoch",epoch);
  seal(next);
  assertThat(send(h,receiver,next).path("items").get(0).path("measurement_state").asText()).isEqualTo("QUARANTINED");
  assertThat(statistics.query(h.fixture.identity(),range).path("browser_ms").asLong()).isEqualTo(5000);
 }


 @Test void allMatchingQuotaCountsEachConstraintButStatisticsCountsTheCaptureOnlyOnce()throws Exception{
  var h=fixture();var second=h.policy.deepCopy().put("policy_id",id());h.configs.put(h.fixture.identity(),second.path("policy_id").asText(),base.auth.obj("executor_id",h.fixture.executor(),"value",second),null,"*",id());
  var item=segment(h,1,null);((com.fasterxml.jackson.databind.node.ArrayNode)item.path("policy_attributions")).add(base.auth.obj("policy_id",second.path("policy_id").asText(),"policy_version",1,"matched_policy_host","example.org"));seal(item);
  var receiver=new AmvpUsageReceiver(base.auth,base.manager,source(h.selection),(principal,binding,segment,previous)->new AmvpUsageReceiver.VerifiedCapture(true,Map.of(h.policy.path("policy_id").asText(),0L,second.path("policy_id").asText(),0L)));
  assertThat(send(h,receiver,item).path("items").get(0).path("measurement_state").asText()).isEqualTo("COUNTED");assertThat(budget(h)).isEqualTo(10000);
  var statistics=new AdditionalUsageStatistics(base.auth,base.manager,h.publisher);var range=new AdditionalUsageStatistics.Range("INSTALLATION",h.fixture.executor(),LocalDate.of(2026,10,29),LocalDate.of(2026,10,29));assertThat(statistics.query(h.fixture.identity(),range).path("browser_ms").asLong()).isEqualTo(5000);
  base.db.update("UPDATE amvp_owner_bindings SET state='CLOSED',closed_at=UTC_TIMESTAMP(3) WHERE binding_id=?",h.fixture.binding());base.db.update("UPDATE extension_installations SET current_user_id=NULL WHERE id=?",h.fixture.executor());assertThat(statistics.query(h.fixture.identity(),range).path("browser_ms").asLong()).isEqualTo(5000);
 }
 @Test void missingServerAnchorCannotBeReplacedByTrustedTextOrVerifierBoolean()throws Exception{
  var h=fixture();var item=segment(h,1,null);((ObjectNode)item.path("clock")).put("anchor_id",id());seal(item);assertThat(send(h,receiver(h,true),item).path("items").get(0).path("measurement_state").asText()).isEqualTo("QUARANTINED");assertThat(budget(h)).isZero();
 }
}
