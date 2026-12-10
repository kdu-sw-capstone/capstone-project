package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.*;
import java.time.temporal.ChronoUnit;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import static kr.ac.kdu.focurve.MemberAuth.*;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.*;

/** Real isolated JDBC/HTTP; all coordinated Core scope and effect producers are SYNTHETIC. */
@EnabledIfEnvironmentVariable(named="FOCURVE_AMVP_TEST_URL",matches="jdbc:mysql://127\\.0\\.0\\.1:[0-9]+/amvp_test_[a-f0-9]+.*")
@EnabledIfEnvironmentVariable(named="FOCURVE_AMVP_CADENCE_TESTS",matches="1")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AmvpCadenceMysqlTest {
 final AmvpRuntimeBridgeMysqlTest helper=new AmvpRuntimeBridgeMysqlTest();
 @BeforeAll void schema(){helper.schema();new ResourceDatabasePopulator(new ClassPathResource("amvp/cadence-bridge.sql"),
   new ClassPathResource("amvp/focus-preparations.sql"),new ClassPathResource("amvp/focus-recovery-observations.sql"))
   .execute(helper.base.db.getDataSource());}
 static class TestClock extends Clock{Instant at=Instant.now().truncatedTo(ChronoUnit.MILLIS);public Instant instant(){return at;}public ZoneId getZone(){return ZoneOffset.UTC;}public Clock withZone(ZoneId zone){return this;}}
 class Producer implements AmvpCadenceControl.Authority{
  long generation=7;boolean valid=true;String initialState="STARTING";
  public AmvpCadenceControl.Bootstrap inspect(Identity principal,Binding binding,ObjectNode frozen){return new AmvpCadenceControl.Bootstrap(generation,helper.base.auth.obj("operation_id",frozen.path("focus_ref").path("session_id"),"focus_ref",frozen.path("focus_ref"),"state",initialState,"confirmed_ms",0,"remaining_ms",frozen.path("cadence").path("focus_minutes").asLong()*60000,"runtime_policy_unchanged",true,"last_error_code",null));}
  public void verify(Identity principal,Binding binding,ObjectNode issued,ObjectNode frozen,AmvpCadenceControl.Receipt receipt){check(valid&&receipt.evidenceSha().equals(hash("SYNTHETIC:"+receipt.state().path("operation_id").asText())),409,"RELEASE_UNCONFIRMED");}
 }
 record Fixture(AmvpRuntimeBridgeMysqlTest.Harness base,AdditionalConfigStore store,ObjectNode config,String session,Producer producer,TestClock clock,AmvpCadenceControl control){}
 record Prepared(AmvpRuntimeBridgeMysqlTest.Harness base,AdditionalConfigStore store,ObjectNode config){}
 Prepared prepareAccount()throws Exception{
  return prepareAccount(25,5,3,false);
 }
 Prepared prepareAccount(int focusMinutes,int restMinutes,int cycles,boolean autoStart)throws Exception{
  var h=helper.fixture();var a=helper.base.auth;((ObjectNode)h.selection().path("selected")).put("FOCUS_CONTROL","AMVP_FOCUS_CONTROL_1");
  a.db.update("UPDATE amvp_capability_receipts SET selected_json=? WHERE receipt_id=?",AdditionalConfigContract.canonical(h.selection().path("selected")),h.selection().path("capability_receipt_id").asText());
  var store=new AdditionalConfigStore(a,helper.base.manager,new AmvpCadenceAdmission(a,h.publisher(),helper.source(h.selection())));var value=helper.example("CadenceConfig");value.put("enabled",true).put("focus_minutes",focusMinutes).put("rest_minutes",restMinutes).put("cycles",cycles).put("auto_start_next",autoStart).putNull("deadline_at");
  var config=store.put(h.fixture().identity(),id(),a.obj("executor_id",h.fixture().executor(),"value",value),null,"*",id());
  return new Prepared(h,store,config);
 }
 Fixture fixture()throws Exception{
  var account=prepareAccount();var h=account.base();var a=helper.base.auth;
  String sid=id(),snapshot=id();a.db.update("INSERT INTO policy_snapshots(id,user_id,executor_id,format_version,payload,payload_hash,created_at) VALUES(?,?,?,'1.1','{}',?,UTC_TIMESTAMP(3))",snapshot,h.fixture().identity().user(),h.fixture().executor(),hash("{}"));
  a.db.update("INSERT INTO focus_sessions(source_session_id,user_id,executor_id,policy_snapshot_id,execution_status,duration_minutes,desired_revision,body,source,origin,record_status) VALUES(?,?,?,?,'STARTING',25,1,'{}','MANUAL','MEMBER','PENDING')",sid,h.fixture().identity().user(),h.fixture().executor(),snapshot);
  var producer=new Producer();var clock=new TestClock();return new Fixture(h,account.store(),account.config(),sid,producer,clock,new AmvpCadenceControl(a,helper.base.manager,helper.source(h.selection()),producer,clock));
 }
 Identity principal(Fixture f){return helper.bearer(f.base);}
 AmvpCadenceControl.View view(Fixture f){return f.control.get(principal(f),f.session);}
 ObjectNode body(Fixture f,String action){var view=view(f);var context=view.context();return helper.base.auth.obj("stream","FOCUS_CONTROL","schema_version","AMVP_FOCUS_CONTROL_1","request_id",id(),"owner_binding_id",context.path("owner_binding_id"),"executor_id",context.path("executor_id"),"owner_epoch",context.path("owner_epoch"),"capability_receipt_id",context.path("capability_receipt_id"),"execute_before",utc(f.clock.instant().plusMillis(5000)),"command",helper.base.auth.obj("operation_id",id(),"focus_ref",view.state().path("focus_ref"),"action",action,"expected_version",view.version(),"attachment_id",context.path("attachment_id"),"duration_minutes",action.equals("START")?25:null));}
 AmvpCadenceControl.View command(Fixture f,String action){var body=body(f,action);return f.control.command(principal(f),f.session,body,"\""+body.path("command").path("expected_version").asLong()+"\"",id());}
 ObjectNode frozen(Fixture f){try{return (ObjectNode)helper.base.json.readTree(helper.base.auth.one("SELECT frozen_json FROM amvp_focus_runs WHERE session_uuid=?",f.session).get("frozen_json").toString());}catch(Exception e){throw new AssertionError(e);}}
 AmvpCadenceControl.Receipt receipt(Fixture f,String state,long sequence){var stateBody=view(f).state().deepCopy().put("state",state);if(state.equals("UNKNOWN"))stateBody.put("last_error_code","CORE_EFFECT_UNCONFIRMED");return new AmvpCadenceControl.Receipt(id(),7,sequence,f.clock.instant(),stateBody,frozen(f),hash("SYNTHETIC:"+stateBody.path("operation_id").asText()));}
 ObjectNode receive(Fixture f,AmvpCadenceControl.Receipt receipt){return f.control.receive(()->principal(f),f.session,receipt);}
 void started(Fixture f){command(f,"START");assertThat(receive(f,receipt(f,"RUNNING",1)).path("projected").asBoolean()).isTrue();}
 AmvpCadenceControl.View timed(Fixture f){
  var b=body(f,"END");
  return f.control.command(principal(f),f.session,b,"\""+b.path("command").path("expected_version").asLong()+"\"",id(),"TIME_LIMIT");
 }
 @Test void duplicateAutomaticRenewalDoesNotReplaceThePendingObligation()throws Exception{
  var f=fixture();started(f);
  var first=timed(f);
  f.clock.at=f.clock.at.plusSeconds(6);
  var b=body(f,"END");String key=id();String tag="\""+b.path("command").path("expected_version").asLong()+"\"";
  var retry=f.control.command(principal(f),f.session,b,tag,key,"TIME_LIMIT");
  assertThat(retry.version()).isEqualTo(first.version()+1);
  for(int i=0;i<19;i++){
   f.clock.at=f.clock.at.plusSeconds(6);
   assertThatThrownBy(()->timed(f)).isInstanceOf(Failure.class).hasMessage("TIMED_END_RETRY_DEFERRED");
   assertThat(view(f).state().path("operation_id").asText()).isEqualTo(retry.state().path("operation_id").asText());
  }
  assertThat(f.control.command(principal(f),f.session,b,tag,key,"TIME_LIMIT").version()).isEqualTo(retry.version());
  Integer rows=helper.base.db.queryForObject("SELECT COUNT(*) FROM amvp_focus_controls WHERE session_uuid=?",Integer.class,f.session);
  assertThat(rows).isEqualTo(3);
  var unrelated=fixture();started(unrelated);assertThat(timed(unrelated).state().path("state").asText()).isEqualTo("ENDING");
  f.clock.at=f.clock.at.plusSeconds(6);
  var later=timed(f);assertThat(later.version()).isEqualTo(retry.version()+1);
  f.clock.at=f.clock.at.plusSeconds(6);
  assertThat(command(f,"END").state().path("state").asText()).isEqualTo("ENDING");
 }

 @Test void preparationHttpDeliversOnlyToTheLinkedInstallationWithTheActiveSession()throws Exception{
  var f=fixture();
  var a=helper.base.auth;
  var who=principal(f);
  var source=helper.source(f.base.selection());
  var tx=new org.springframework.transaction.support.TransactionTemplate(helper.base.manager);
  var store=new AmvpFocusPreparationStore(a,f.clock);
  var stored=new java.util.concurrent.atomic.AtomicReference<AmvpFocusPreparationStore.Issued>();
  var coreReady=new java.util.concurrent.atomic.AtomicBoolean();
  var producer=new Producer(){
   @Override public void reserveStart(Identity p,Binding b,ObjectNode policy){
    stored.set(store.reserve(b,f.base.selection(),policy));
    generation=stored.get().generation();
   }
   @Override public AmvpCadenceControl.Bootstrap inspect(Identity p,Binding b,ObjectNode policy){
    return coreReady.get()?super.inspect(p,b,policy):null;
   }
  };
  var control=new AmvpCadenceControl(a,helper.base.manager,source,producer,f.clock);
  tx.executeWithoutResult(status->control.reserveFirstStart(new Identity(who.user(),null),f.session));
  var prepared=stored.get();
  String token=tx.execute(status->a.mint(who.executor(),who.user(),id(),1)).path("access_token").asText();
  var other=prepareAccount().base().fixture();
  String otherToken=tx.execute(status->a.mint(other.executor(),other.identity().user(),id(),1)).path("access_token").asText();
  var beans=new StaticListableBeanFactory();
  beans.addBean("source",source);
  beans.addBean("control",control);
  var mvc=MockMvcBuilders.standaloneSetup(new AmvpFocusPreparationApi(a,helper.base.manager,
    beans.getBeanProvider(CapabilitySource.class),beans.getBeanProvider(AmvpCadenceControl.class))).build();
  String path="/api/v1/amvp/focus/"+f.session+"/preparation";
  mvc.perform(get(path)).andExpect(status().isUnauthorized());
  mvc.perform(get(path).header("Authorization","Bearer "+token)).andExpect(status().isNotFound());
  a.db.update("INSERT INTO active_execution_locks SELECT user_id,executor_id,id,desired_revision FROM focus_sessions WHERE source_session_id=?",f.session);
  mvc.perform(get(path).header("Authorization","Bearer "+token)).andExpect(status().isOk())
    .andExpect(header().string("Cache-Control","no-store"))
    .andExpect(jsonPath("$.generation").value((int)prepared.generation()))
    .andExpect(jsonPath("$.frozen_sha256").value(prepared.frozenSha256()));
  mvc.perform(get(path).header("Authorization","Bearer "+otherToken)).andExpect(status().isForbidden())
    .andExpect(jsonPath("$.generation").doesNotExist());
  var session=a.obj("session_id",f.session,"executor_id",who.executor(),"execution_mode","COORDINATED",
    "execution_status","STARTING","duration_minutes",25,
    "policy_snapshot_id",a.one("SELECT policy_snapshot_id FROM focus_sessions WHERE source_session_id=?",f.session).get("policy_snapshot_id"));
  a.db.update("UPDATE focus_sessions SET body=? WHERE source_session_id=?",session.toString(),f.session);
  String operation=id();
  a.db.update("INSERT INTO operations(id,user_id,resource_id,status,created_at) VALUES(?,?,?,'PENDING',UTC_TIMESTAMP(3))",
    operation,who.user(),f.session);
  String ready=path+"/ready/"+operation;
  String fence=id();
  mvc.perform(post(ready).header("Authorization","Bearer "+token)
    .header("X-Focurve-Writer-Fence",fence).header("X-Focurve-Focus-Policy-Sha256",prepared.frozenSha256())
    .header("X-Focurve-Focus-Generation",prepared.generation())).andExpect(status().isServiceUnavailable());
  assertThat(a.one("SELECT operation_id FROM amvp_focus_controls WHERE operation_id=?",operation)).isNull();
  coreReady.set(true);
  mvc.perform(post(ready).header("Authorization","Bearer "+token)
    .header("X-Focurve-Writer-Fence",fence).header("X-Focurve-Focus-Policy-Sha256",prepared.frozenSha256())
    .header("X-Focurve-Focus-Generation",prepared.generation()+1)).andExpect(status().isConflict());
  for(int attempt=0;attempt<2;attempt++){
   mvc.perform(post(ready).header("Authorization","Bearer "+token)
     .header("X-Focurve-Writer-Fence",fence).header("X-Focurve-Focus-Policy-Sha256",prepared.frozenSha256())
     .header("X-Focurve-Focus-Generation",prepared.generation())).andExpect(status().isAccepted());
  }
  mvc.perform(post(ready).header("Authorization","Bearer "+token)
    .header("X-Focurve-Writer-Fence",id()).header("X-Focurve-Focus-Policy-Sha256",prepared.frozenSha256())
    .header("X-Focurve-Focus-Generation",prepared.generation())).andExpect(status().isConflict());
  mvc.perform(post(ready).header("Authorization","Bearer "+token)
    .header("X-Focurve-Writer-Fence",fence).header("X-Focurve-Focus-Policy-Sha256",hash("other-policy"))
    .header("X-Focurve-Focus-Generation",prepared.generation())).andExpect(status().isConflict());
  assertThat(a.db.queryForObject("SELECT COUNT(*) FROM amvp_focus_controls WHERE session_uuid=?",Integer.class,f.session)).isEqualTo(1);
 }
 @Test void freshBrowserSessionReservesOneMinuteWithoutSavedCadence()throws Exception{
  var f=fixture();
  var auth=helper.base.auth;
  var owner=principal(f);
  auth.db.update("DELETE FROM amvp_cadence_definitions WHERE owner_binding_id=?",f.base.selection().path("owner_binding_id").asText());
  auth.db.update("UPDATE focus_sessions SET duration_minutes=1,body=? WHERE source_session_id=?",
   "{\"execution_mode\":\"COORDINATED\"}",f.session);
  var bridge=new AmvpCadenceControl(auth,helper.base.manager,helper.source(f.base.selection()),
    new AmvpBrowserFocusAuthority(auth,helper.source(f.base.selection()),f.clock),f.clock);
  new org.springframework.transaction.support.TransactionTemplate(helper.base.manager).executeWithoutResult(tx->
    bridge.reserveFirstStart(owner,f.session));
  var row=auth.one("SELECT frozen_json FROM amvp_focus_preparations WHERE session_uuid=?",f.session);
  assertThat(row).isNotNull();
  var frozen=auth.json.readTree(row.get("frozen_json").toString());
  assertThat(frozen.path("cadence").path("focus_minutes").asInt()).isEqualTo(1);
  assertThat(frozen.path("cadence").path("cycles").asInt()).isEqualTo(1);
 }
 @Test void firstStartPreparationIsReusedAndConflictingPolicyIsRejected()throws Exception{
  var f=fixture();
  var auth=helper.base.auth;
  var caller=principal(f);
  var binding=new AmvpBridgeSupport(auth,helper.source(f.base.selection())).binding(caller,caller.executor(),false);
  var policy=auth.obj("focus_ref",view(f).state().path("focus_ref"),"snapshot_raw","{}",
    "cadence",auth.obj("focus_minutes",25));
  var approved=f.base.selection().deepCopy().put("expires_at",utc(f.clock.instant().plusSeconds(3600)));
  var tx=new org.springframework.transaction.support.TransactionTemplate(helper.base.manager);
  var store=new AmvpFocusPreparationStore(auth,f.clock);
  var issued=tx.execute(status->store.reserve(binding,approved,policy));
  assertThat(issued).isNotNull();
  assertThat(issued.generation()).isPositive();
  assertThat(issued.expiresAt()).isEqualTo(f.clock.instant().plusSeconds(1800));
  f.clock.at=f.clock.at.plusSeconds(5);
  org.junit.jupiter.api.Assertions.assertEquals(issued,tx.execute(status->store.reserve(binding,approved,policy)));
  var changed=policy.deepCopy().put("snapshot_raw","{\"changed\":true}");
  assertThatThrownBy(()->tx.execute(status->store.reserve(binding,approved,changed)))
    .isInstanceOfSatisfying(Failure.class,error->assertThat(error.code).isEqualTo("SOURCE_CONFLICT"));
  org.junit.jupiter.api.Assertions.assertEquals(issued,tx.execute(status->store.reserve(binding,approved,policy)));
 }
 @Test @EnabledIfEnvironmentVariable(named="FOCURVE_CHROME_FOCUS_EXCHANGE",matches=".+")
 void installedRulesFromIsolatedChromeReachMemberHttpAndMysql()throws Exception{
  AmvpChromeFocusExchange.run(this);
 }
 @Test void expiredEndRecoveryRequiresProtectedReleaseAndProjectsOnlyOnce(
     @org.junit.jupiter.api.io.TempDir java.nio.file.Path spool)throws Exception{
  storedRelease(spool,false);
 }
 @Test void signedReleaseSavedBeforeAnOlderDeploymentRetriedEndCanStillFinishOnce(
     @org.junit.jupiter.api.io.TempDir java.nio.file.Path spool)throws Exception{
  storedRelease(spool,true);
 }
 private void storedRelease(java.nio.file.Path spool,boolean oldRetry)throws Exception{
  var f=fixture();var auth=helper.base.auth;var who=principal(f);
  if(oldRetry){
   f.clock.at=f.clock.at.minusSeconds(45);
   f.producer.generation=auth.db.queryForObject("SELECT COALESCE(MAX(generation),0)+1 FROM amvp_focus_preparations",Long.class);
   String snapshot=auth.db.queryForObject("SELECT policy_snapshot_id FROM focus_sessions WHERE source_session_id=?",String.class,f.session);
   var rules=auth.obj("policy_snapshot_id",snapshot,"format_version","1.1","owner_user_id",Long.toString(who.user()),"executor_id",who.executor());
   rules.putArray("sites").addObject().put("canonical_host","example.test").put("include_subdomains",true).put("access_policy","BLOCK").putArray("feature_policies");
   var features=rules.putObject("content_policy");
   for(String k:List.of("keywords","adult_domains","image_blur","usage_tracking"))features.putObject(k).put("enabled",false);
   String raw=AdditionalConfigContract.canonical(rules);
   auth.db.update("UPDATE policy_snapshots SET payload=?,payload_hash=? WHERE id=?",raw,hash(raw),snapshot);
  }
  long generation=f.producer.generation;
  if(oldRetry){
   command(f,"START");
   var start=receipt(f,"RUNNING",1);
   assertThat(receive(f,new AmvpCadenceControl.Receipt(start.id(),generation,start.sequence(),start.observedAt(),
     start.state(),start.frozen(),start.evidenceSha())).path("projected").asBoolean()).isTrue();
  }else started(f);
  var row=auth.one("SELECT id,policy_snapshot_id FROM focus_sessions WHERE source_session_id=?",f.session);
  Object internal=row.get("id");
  var session=auth.obj("session_id",f.session,"executor_id",who.executor(),"execution_mode","COORDINATED","duration_minutes",25,
    "execution_status","RUNNING","policy_snapshot_id",row.get("policy_snapshot_id"),"desired_revision",1,"active_duration_ms",0,
    "source","MANUAL","origin","MEMBER","record_status","PENDING","version",1);
  auth.db.update("UPDATE focus_sessions SET execution_status='RUNNING',body=? WHERE id=?",session.toString(),internal);
  auth.db.update("INSERT INTO active_execution_locks VALUES(?,?,?,1)",who.user(),who.executor(),internal);

  var ending=command(f,"END").state();
  String operation=ending.path("operation_id").asText();
  var capabilities=helper.source(f.base.selection());
  var support=new AmvpBridgeSupport(auth,capabilities);
  var issued=support.parse(auth.one("SELECT command_json FROM amvp_focus_controls WHERE operation_id=?",operation).get("command_json"));
  f.clock.at=f.clock.at.plusSeconds(6);
  assertThat(view(f).state().path("state").asText()).isEqualTo("UNKNOWN");
  var state=ending.deepCopy().put("state","ENDED").put("confirmed_ms",1000);
  String receipt=id(),evidence=hash("isolated-release-fixture");
  var observations=new AmvpFocusRecoveryObservationStore(auth);
  var ingress=new AmvpExpiredFocusRecoveryIngress(auth,helper.base.manager,f.clock,capabilities,observations);
  var binding=support.binding(who,who.executor(),false);
  var proof=new AmvpExpiredFocusRecovery.Released(binding,operation,issued.path("capability_receipt_id").asText(),generation,
      hash(AdditionalConfigContract.canonical(issued)),hash(AdditionalConfigContract.canonical(frozen(f))),
      receipt,f.clock.instant(),evidence,state,true,true);
  assertThatThrownBy(()->ingress.receive(()->who,f.session,operation)).isInstanceOf(Failure.class);
  assertThat(auth.one("SELECT receipt_id FROM amvp_focus_receipts WHERE receipt_id=?",receipt)).isNull();
  assertThat(auth.one("SELECT session_id FROM active_execution_locks WHERE session_id=?",internal)).isNotNull();

  var tx=new org.springframework.transaction.support.TransactionTemplate(helper.base.manager);
  var invalid=new AmvpExpiredFocusRecovery.Released(binding,operation,proof.capabilityReceiptId(),generation,
    hash("different-command"),proof.frozenSha256(),receipt,proof.observedAt(),evidence,state,true,true);
  assertThatThrownBy(()->tx.executeWithoutResult(status->observations.recordVerified(who,binding,f.session,invalid)))
    .isInstanceOfSatisfying(Failure.class,error->assertThat(error.code).isEqualTo("SOURCE_CONFLICT"));
  String observationId=id();
  var ref=auth.obj("session_id",f.session,"executor_id",who.executor(),"owner_binding_id",binding.id(),
    "owner_epoch",binding.epoch(),"focus_generation",generation,"obligation_id",operation,
    "recovery_operation_id",operation,"observed_at",utc(proof.observedAt()));
  var observationNode=ref.deepCopy().put("observation_id",observationId);
  observationNode.putArray("observed_session_rule_ids").add(200001);
  String observation=AdditionalConfigContract.canonical(observationNode);
  var resultNode=ref.deepCopy().put("version","1").put("kind","FOCUS_SESSION_RELEASE_CONFIRMED");
  resultNode.set("release_observation_ref",auth.obj("observation_id",observationId,"canonical_sha256",hash(observation)));
  String result=AdditionalConfigContract.canonical(resultNode);
  var signed=auth.obj("kind","FOCURVE_EXPIRED_FOCUS_ORIGINAL_1","user_id",who.user(),
    "executor_id",who.executor(),"owner_binding_id",binding.id(),"owner_epoch",binding.epoch(),
    "session_id",f.session,"operation_id",operation,"observation",observation,"result",result,
    "focus_rule_ids",List.of(100000),"capability_receipt_id",proof.capabilityReceiptId(),"generation",generation,
    "issued_sha256",proof.issuedSha256(),"frozen_sha256",proof.frozenSha256(),"receipt_id",receipt,
    "observed_at",utc(proof.observedAt()),"state",state,"focus_rules_absent",true,"runtime_rules_unchanged",true);
  var keys=java.security.KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
  var signer=java.security.Signature.getInstance("Ed25519");
  String original=AdditionalConfigContract.canonical(signed);
  signer.initSign(keys.getPrivate());
  signer.update(original.getBytes(java.nio.charset.StandardCharsets.UTF_8));
  String signature=Base64.getEncoder().encodeToString(signer.sign());
  var file=spool.resolve(operation+".json");
  var verifier=new AmvpProtectedRecoveryObservationVerifier(auth,
    new AmvpSignedRecoveryOriginals(auth,spool,keys.getPublic(),who.executor()));
  java.nio.file.Files.writeString(file,auth.obj("original",original+" ","signature",signature).toString());
  assertThatThrownBy(()->verifier.verify(who,binding,f.session,operation,observation,result))
    .isInstanceOfSatisfying(Failure.class,error->assertThat(error.code).isEqualTo("RELEASE_UNCONFIRMED"));
  java.nio.file.Files.writeString(file,auth.obj("original",original,"signature",signature).toString());
  var verified=verifier.verify(who,binding,f.session,operation,observation,result);
  for(int attempt=0;attempt<2;attempt++)tx.executeWithoutResult(status->observations.recordVerified(who,binding,f.session,verified));
  if(oldRetry){
   // Recreate the ordering allowed on older deployments using the actual signed
   // observation row and a normally issued END, in this isolated test DB.
   var saved=auth.one("SELECT * FROM amvp_focus_recovery_observations WHERE operation_id=?",operation);
   auth.db.update("DELETE FROM amvp_focus_recovery_observations WHERE operation_id=?",operation);
   var retry=command(f,"END").state().path("operation_id").asText();
   auth.db.update("INSERT INTO amvp_focus_recovery_observations VALUES(?,?,?,?,?,?,?)",operation,f.session,
     saved.get("owner_binding_id"),saved.get("owner_epoch"),saved.get("actor_generation"),saved.get("payload_json"),saved.get("payload_sha256"));
   assertThatThrownBy(()->ingress.receive(()->who,f.session,operation)).isInstanceOf(Failure.class);
   f.clock.at=f.clock.at.plusSeconds(6);
   var outbox=auth.one("SELECT payload_sha256 FROM amvp_outbox WHERE item_id=?",retry);
   auth.db.update("UPDATE amvp_outbox SET payload_sha256=? WHERE item_id=?",hash("different retry"),retry);
   assertThatThrownBy(()->ingress.receive(()->who,f.session,operation)).isInstanceOf(Failure.class);
   auth.db.update("UPDATE amvp_outbox SET payload_sha256=? WHERE item_id=?",outbox.get("payload_sha256"),retry);
   assertThatThrownBy(()->ingress.receive(()->new Identity(who.user(),null),f.session,operation)).hasMessage("FORBIDDEN_EXECUTOR");
   assertThat(auth.one("SELECT session_id FROM active_execution_locks WHERE session_id=?",internal)).isNotNull();
   var frozenPolicy=frozen(f);
   auth.db.update("""
     INSERT INTO amvp_focus_preparations(generation,session_uuid,owner_binding_id,executor_id,owner_epoch,
       capability_receipt_id,frozen_sha256,frozen_json,expires_at,writer_fence_id)
     VALUES(?,?,?,?,?,?,?,?,?,?)
     """,generation,f.session,binding.id(),who.executor(),binding.epoch(),proof.capabilityReceiptId(),
     proof.frozenSha256(),AdditionalConfigContract.canonical(frozenPolicy),LocalDateTime.ofInstant(f.clock.at.minusSeconds(15),ZoneOffset.UTC),id());
   var beans=new StaticListableBeanFactory();
   beans.addBean("source",capabilities);
   beans.addBean("observations",observations);
   var api=new AmvpExpiredFocusRecoveryApi(auth,helper.base.manager,beans.getBeanProvider(CapabilitySource.class),
     beans.getBeanProvider(AmvpExpiredFocusRecoveryIngress.ProtectedSource.class));
   String origin="chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
   org.springframework.test.util.ReflectionTestUtils.setField(api,"verifier",verifier);
   org.springframework.test.util.ReflectionTestUtils.setField(api,"authorization",new AmvpExpiredReleaseAuthorization(auth,e->null,origin));
   String token=tx.execute(status->auth.mint(who.executor(),who.user(),id(),1)).path("access_token").asText();
   var mvc=MockMvcBuilders.standaloneSetup(api).build();
   String path="/api/v1/amvp/focus/"+f.session+"/expired-release";
   mvc.perform(post(path)).andExpect(status().isUnauthorized());
   var other=prepareAccount().base().fixture();
   String otherToken=tx.execute(status->auth.mint(other.executor(),other.identity().user(),id(),1)).path("access_token").asText();
   mvc.perform(post(path).header("Authorization","Bearer "+otherToken)).andExpect(status().isNotFound());
   assertThat(auth.one("SELECT session_id FROM active_execution_locks WHERE session_id=?",internal)).isNotNull();
   mvc.perform(post(path).header("Authorization","Bearer "+token)).andExpect(status().isServiceUnavailable());
   // Failure to sign a new reservation must not undo an authenticated past release.
   assertThat(view(f).state().path("state").asText()).isEqualTo("ENDED");
   assertThat(auth.one("SELECT session_id FROM active_execution_locks WHERE session_id=?",internal)).isNull();
   org.springframework.test.util.ReflectionTestUtils.setField(api,"authorization",new AmvpExpiredReleaseAuthorization(auth,keys.getPrivate(),origin));
   mvc.perform(post(path).header("Authorization","Bearer "+token)).andExpect(status().isOk())
     .andExpect(jsonPath("$.recovery_operation_id").value(operation)).andExpect(jsonPath("$.observation_authority.signature").isString());
   tx.executeWithoutResult(txState->observations.recordVerified(who,binding,f.session,verified));
  }else{
   assertThatThrownBy(()->command(f,"END")).hasMessage("RELEASE_UNCONFIRMED");
   assertThat(ingress.receive(()->who,f.session,operation).path("duplicate").asBoolean()).isFalse();
  }
  assertThat(ingress.receive(()->who,f.session,operation).path("duplicate").asBoolean()).isTrue();
  assertThat(auth.one("SELECT session_id FROM active_execution_locks WHERE session_id=?",internal)).isNull();
  var run=auth.one("SELECT current_operation_id,state_json,last_receipt_seq,first_failure_json FROM amvp_focus_runs WHERE session_uuid=?",f.session);
  assertThat(run.get("current_operation_id")).isEqualTo(operation);
  assertThat(view(f).state().path("state").asText()).isEqualTo("ENDED");
  assertThat(((Number)run.get("last_receipt_seq")).longValue()).isEqualTo(2);
  assertThat(support.parse(run.get("state_json")).path("state").asText()).isEqualTo("ENDED");
  assertThat(support.parse(run.get("first_failure_json")).path("last_error_code").asText()).isEqualTo("FOCUS_COMMAND_EXPIRED");
 }

 @Test void deploymentsWithoutTheOptionalObservationTableCanRetryExpiredEnd()throws Exception{
  var f=fixture();
  started(f);
  command(f,"END");
  f.clock.at=f.clock.at.plusSeconds(6);
  var db=helper.base.auth.db;
  // This test class only executes in its own generated loopback test database.
  db.execute("RENAME TABLE amvp_focus_recovery_observations TO amvp_test_saved_observations");
  try{
   assertThat(command(f,"END").state().path("state").asText()).isEqualTo("ENDING");
  }finally{
   db.execute("RENAME TABLE amvp_test_saved_observations TO amvp_focus_recovery_observations");
  }
 }

 @Test void roundedOverrunIsExcludedFromConfirmedActiveIntervals()throws Exception{
  var f=fixture();
  var auth=helper.base.auth;
  started(f);
  long sessionId=auth.db.queryForObject("SELECT id FROM focus_sessions WHERE source_session_id=?",Long.class,f.session);
  Instant start=f.clock.instant(),released=start.plusMillis(1_204_904);
  var record=auth.obj("session_id",f.session,"started_at",start.toString(),"ended_at",released.toString(),
    "active_duration_ms",1_200_000,"overrun_ms",4_905);
  var terminal=new CoordinatedFocusIntervals.Transition("END","ENDED",released.toEpochMilli(),1_204_905);
  var execution=new MemberExecution(auth,auth.json);
  new org.springframework.transaction.support.TransactionTemplate(helper.base.manager).executeWithoutResult(tx->
    assertThat(CoordinatedFocusIntervals.store(execution,sessionId,record,terminal)).isTrue());
  assertThat(record.path("active_duration_ms").asLong()).isEqualTo(1_200_000);
  assertThat(record.path("overrun_ms").asLong()).isEqualTo(4_904);
  assertThat(terminal.confirmed()).isEqualTo(1_204_905);
  assertThat(auth.db.queryForObject("SELECT SUM(duration_ms) FROM session_intervals WHERE session_id=?",Long.class,sessionId))
    .isEqualTo(1_200_000);
  assertThat(auth.db.queryForObject("SELECT SUM(TIMESTAMPDIFF(MICROSECOND,start_at,confirmed_until)) FROM session_intervals WHERE session_id=?",Long.class,sessionId))
    .isEqualTo(1_200_000_000);
 }
 @Test void chromeCompletionCommitsOneLockAndOneSequencePerVerifiedTransition()throws Exception{
  chromeTransitions(false,false,false,false);
 }
 @Test void originalChromeEndReconcilesAfterExpiredRetries()throws Exception{
  chromeTransitions(true,false,false,false);
 }
 @Test void originalChromeEndReconcilesAfterOverlappingExpiredRetries()throws Exception{
  chromeTransitions(true,false,false,true);
 }
 @Test void originalUnprojectedChromeEndReconcilesAfterExpiredRetries()throws Exception{
  chromeTransitions(true,true,false,true);
 }
 @Test void unconfirmedTerminalClockReleasesTheLockWithoutCompletingTheRecord()throws Exception{
  chromeTransitions(false,false,true,false);
 }
 @Test void onTimeChromeEffectsCanReachTheServerAfterExpiryAndResumeAPreviouslySavedReceipt()throws Exception{
  chromeTransitions(false,false,false,false,true);
 }
 private void configureGoal(long user,Instant at){
  var day=at.atZone(ZoneOffset.UTC).toLocalDate();
  var db=helper.base.db;
  db.update("INSERT INTO daily_focus_goals VALUES(?,45,'UTC',1,?,?)",user,java.sql.Date.valueOf(day),java.sql.Timestamp.from(at));
  db.update("INSERT INTO daily_focus_timezones VALUES(?,1,'UTC',?)",user,java.sql.Timestamp.from(day.atStartOfDay(ZoneOffset.UTC).toInstant()));
 }
 private ObjectNode dailyGoal(long user,Instant at,AmvpCadenceControl control){
  return new org.springframework.transaction.support.TransactionTemplate(helper.base.manager).execute(tx->
    new DailyFocusGoal(helper.base.auth).today(user,at,control));
 }
 private void chromeTransitions(boolean retryEnd,boolean originalSaved,boolean unconfirmedClock,boolean overlappingRetries)throws Exception{
  chromeTransitions(retryEnd,originalSaved,unconfirmedClock,overlappingRetries,false);
 }
 private void chromeTransitions(boolean retryEnd,boolean originalSaved,boolean unconfirmedClock,boolean overlappingRetries,boolean delayedTransitions)throws Exception{
  var f=fixture();var auth=helper.base.auth;var db=auth.db;var who=principal(f);
  var original=auth.one("SELECT id,policy_snapshot_id FROM focus_sessions WHERE source_session_id=?",f.session);
  String snapshotId=original.get("policy_snapshot_id").toString();long internal=((Number)original.get("id")).longValue();
  var snap=auth.obj("policy_snapshot_id",snapshotId,"format_version","1.1","owner_user_id",Long.toString(who.user()),"executor_id",who.executor());
  snap.putArray("sites").addObject().put("canonical_host","example.test").put("include_subdomains",true)
    .put("access_policy","BLOCK").putArray("feature_policies");
  var policy=snap.putObject("content_policy");
  for(String key:List.of("keywords","adult_domains","image_blur","usage_tracking"))policy.putObject(key).put("enabled",false);
  String raw=AdditionalConfigContract.canonical(snap);
  db.update("UPDATE policy_snapshots SET payload=?,payload_hash=? WHERE id=?",raw,hash(raw),snapshotId);
  var session=auth.obj("session_id",f.session,"executor_id",who.executor(),"execution_mode","COORDINATED","duration_minutes",25,
    "execution_status","STARTING","policy_snapshot_id",snapshotId,"desired_revision",1,"active_duration_ms",0,
    "source","MANUAL","origin","MEMBER","record_status","PENDING","version",1);
  db.update("UPDATE focus_sessions SET body=? WHERE id=?",session.toString(),internal);
  db.update("INSERT INTO active_execution_locks VALUES(?,?,?,1)",who.user(),who.executor(),internal);
  // A second account's lock must remain after the first session ends.
  var foreign=fixture();long foreignId=db.queryForObject("SELECT id FROM focus_sessions WHERE source_session_id=?",Long.class,foreign.session);
  db.update("INSERT INTO active_execution_locks VALUES(?,?,?,1)",principal(foreign).user(),principal(foreign).executor(),foreignId);
  configureGoal(who.user(),f.clock.instant());
  var verifies=new java.util.concurrent.atomic.AtomicInteger();
  var authorize=new Producer(){
   @Override public void verify(Identity p,Binding b,ObjectNode issued,ObjectNode frozen,AmvpCadenceControl.Receipt receipt){
    assertThat(receipt.chromeOperation()).isNotNull();
    assertThat(receipt.chromeOperation().path("envelope")).isEqualTo(issued);
    assertThat(receipt.chromeOperation().path("completion").path("evidence_sha256").asText()).isEqualTo(receipt.evidenceSha());
    check(valid,409,"RELEASE_UNCONFIRMED");verifies.incrementAndGet();
   }
  };
  var control=new AmvpCadenceControl(auth,helper.base.manager,helper.source(f.base.selection()),authorize,f.clock);
  String origin=AmvpChromeFocusCompletionApiTest.ORIGIN;
  long seq=0;ObjectNode first=null;
  long stepMs=delayedTransitions?6100:1000;
  long totalMs=2*stepMs+4328;
  for(String action:List.of("START","PAUSE","RESUME","END")){
   f.clock.at=f.clock.at.plusMillis(1000);
   var issued=body(f,action);String op=issued.path("command").path("operation_id").asText();
   var pending=control.command(who,f.session,issued,"\""+issued.path("command").path("expected_version").asLong()+"\"",id());
   var protectedSource=control.readCurrentIssued(()->who,f.session,action);
   assertThat(AdditionalConfigContract.canonical(protectedSource.issued())).isEqualTo(AdditionalConfigContract.canonical(issued));
   var frozen=protectedSource.frozen();
   String ruleHash=AmvpChromeFocusRules.digest(snap,frozen,who,origin);
   boolean applied=action.equals("START")||action.equals("RESUME");
   var state=pending.state().deepCopy().put("state",applied?"RUNNING":action.equals("PAUSE")?"PAUSED":"ENDED");
   long confirmed=switch(action){case "START"->0;case "PAUSE","RESUME"->stepMs;default->2*stepMs;};
   state.put("confirmed_ms",confirmed).put("remaining_ms",1500000-confirmed);
   var evidence=auth.obj("action",action,"focus_sha256",ruleHash,"session_rules_sha256",applied?ruleHash:hash("[]"),
     "unrelated_rules_sha256",hash("SYNTHETIC protected unchanged readback"));
   var deadline=Instant.parse(protectedSource.issued().path("execute_before").asText());
   var observedAt=action.equals("END")?deadline.minusMillis(672):f.clock.instant();
   // END is observed after the command is issued; include that actual focused time.
   if(action.equals("END")){
    long confirmedEnd=totalMs+(originalSaved?1:0);
    state.put("confirmed_ms",confirmedEnd).put("remaining_ms",1500000-confirmedEnd);
    if(unconfirmedClock)state.put("last_error_code","FOCUS_TIME_UNCONFIRMED");
   }
   var operation=auth.obj("envelope",protectedSource.issued(),"result",state,"status","COMPLETED","completion",auth.obj("state",state,
     "generation",7,"clock",auth.obj("boot_id",f.session,"mono_ms",seq*1000,"observed_at",utc(observedAt)),
     "frozen_sha256",hash(AdditionalConfigContract.canonical(frozen)),"evidence",evidence,
     "evidence_sha256",hash(AdditionalConfigContract.canonical(evidence))));
   if(action.equals("START")){
    var beforeIssue=operation.deepCopy();
    ((ObjectNode)beforeIssue.path("completion").path("clock")).put("observed_at",utc(deadline.minusSeconds(10)));
    assertThatThrownBy(()->control.receiveChrome(()->who,f.session,op,beforeIssue,origin))
      .hasMessage("FOCUS_OBSERVATION_BEFORE_ISSUE");
   }
   boolean savedTransition=delayedTransitions&&action.equals("RESUME");
   if(delayedTransitions&&!action.equals("END")){
    f.clock.at=deadline.plusMillis(100);
    var expired=control.get(who,f.session).state();
    assertThat(expired.path("last_error_code").asText()).isEqualTo("FOCUS_COMMAND_EXPIRED");
    var tooLate=operation.deepCopy();
    ((ObjectNode)tooLate.path("completion").path("clock")).put("observed_at",utc(deadline));
    assertThatThrownBy(()->control.receiveChrome(()->who,f.session,op,tooLate,origin)).hasMessage("RELEASE_UNCONFIRMED");
    if(savedTransition){
     var completion=AmvpChromeFocusCompletion.decode(new AdditionalConfigContract(auth.json),operation,protectedSource.issued(),frozen);
     db.update("INSERT INTO amvp_focus_receipts VALUES(?,?,?,?,?,?,?,?,FALSE)",completion.receiptId(),op,f.session,7,seq+1,
       completion.state().toString(),completion.evidenceHash(),LocalDateTime.ofInstant(observedAt,ZoneOffset.UTC));
     db.update("UPDATE amvp_focus_runs SET first_failure_json=?,last_receipt_seq=? WHERE session_uuid=?",expired.toString(),seq+1,f.session);
     String competing=id();
     db.update("INSERT INTO amvp_focus_receipts VALUES(?,?,?,?,?,?,?,?,FALSE)",competing,first.path("result").path("operation_id").asText(),f.session,7,seq+2,
       expired.toString(),hash("isolated competing receipt"),LocalDateTime.ofInstant(observedAt,ZoneOffset.UTC));
     assertThatThrownBy(()->control.receiveChrome(()->who,f.session,op,operation,origin)).hasMessage("SOURCE_CONFLICT");
     db.update("DELETE FROM amvp_focus_receipts WHERE receipt_id=?",competing);
    }
   }
   if(action.equals("END")){
    // Match a Chrome effect completed before expiry and received after expiry.
    f.clock.at=deadline.plusMillis(100);
    assertThat(control.get(who,f.session).state().path("state").asText()).isEqualTo("UNKNOWN");
    var afterDeadline=operation.deepCopy();
    ((ObjectNode)afterDeadline.path("completion").path("clock")).put("observed_at",utc(deadline));
    assertThatThrownBy(()->control.receiveChrome(()->who,f.session,op,afterDeadline,origin)).hasMessage("RELEASE_UNCONFIRMED");
    authorize.valid=false;
    assertThatThrownBy(()->control.receiveChrome(()->who,f.session,op,operation,origin)).hasMessage("RELEASE_UNCONFIRMED");
    authorize.valid=true;
    assertThat(db.queryForObject("SELECT COUNT(*) FROM active_execution_locks WHERE session_id=?",Integer.class,internal)).isOne();
    assertThat(db.queryForObject("SELECT last_receipt_seq FROM amvp_focus_runs WHERE session_uuid=?",Long.class,f.session)).isEqualTo(seq);
   }
   if(action.equals("END")&&retryEnd){
    assertThat(control.get(who,f.session).state().path("last_error_code").asText()).isEqualTo("FOCUS_COMMAND_EXPIRED");
    assertThat(db.queryForMap("SELECT execution_status,record_status FROM focus_sessions WHERE id=?",internal))
      .containsEntry("execution_status","RUNNING").containsEntry("record_status","PENDING");
    var uncertain=dailyGoal(who.user(),f.clock.instant(),control);
    assertThat(uncertain.path("has_unconfirmed_session").booleanValue()).isTrue();
    assertThat(uncertain.path("confirmed_ms").longValue()).isZero();
    assertThat(dailyGoal(who.user(),f.clock.instant().plus(1,ChronoUnit.DAYS),control).path("has_unconfirmed_session").booleanValue()).isTrue();
    if(originalSaved){
     var completion=AmvpChromeFocusCompletion.decode(new AdditionalConfigContract(auth.json),operation,protectedSource.issued(),frozen);
     db.update("INSERT INTO amvp_focus_receipts VALUES(?,?,?,?,?,?,?,?,FALSE)",completion.receiptId(),op,f.session,7,seq+1,
       completion.state().toString(),completion.evidenceHash(),LocalDateTime.ofInstant(observedAt,ZoneOffset.UTC));
    }
    Instant firstRetryAt=f.clock.instant();
    String firstRetry=command(f,"END").state().path("operation_id").asText();
    assertThatThrownBy(()->command(f,"END")).hasMessage("RELEASE_UNCONFIRMED");
    f.clock.at=f.clock.at.plusSeconds(6);
    var retry=command(f,"END");
    String retryId=retry.state().path("operation_id").asText();
    // A live successor could still be executing. Do not acknowledge the predecessor.
    assertThatThrownBy(()->control.receiveChrome(()->who,f.session,op,operation,origin)).hasMessage("SOURCE_CONFLICT");
    f.clock.at=f.clock.at.plusSeconds(6);
    assertThatThrownBy(()->control.receiveChrome(()->principal(foreign),f.session,op,operation,origin)).hasMessage("RESOURCE_NOT_FOUND");
    var stored=auth.one("SELECT command_json FROM amvp_focus_controls WHERE operation_id=?",retryId);
    var retryCommand=(ObjectNode)auth.json.readTree(stored.get("command_json").toString());
    if(overlappingRetries){
     // Represent pre-fix rows: the persisted first failure allowed the second retry
     // 100ms into its predecessor's 5s window, with no Chrome receipt for either.
     Instant secondAt=firstRetryAt.plusMillis(100);
     retryCommand.put("execute_before",utc(secondAt.plusSeconds(5)));
     setControlAndOutbox(f,retryId,retryCommand);
     db.update("UPDATE amvp_focus_controls SET issued_at=?,execute_before=? WHERE operation_id=?",
       LocalDateTime.ofInstant(secondAt,ZoneOffset.UTC),LocalDateTime.ofInstant(secondAt.plusSeconds(5),ZoneOffset.UTC),retryId);
     db.update("UPDATE amvp_focus_controls SET issued_at=? WHERE operation_id=?",LocalDateTime.ofInstant(deadline.minusMillis(1),ZoneOffset.UTC),firstRetry);
     assertThatThrownBy(()->control.receiveChrome(()->who,f.session,op,operation,origin)).hasMessage("SOURCE_CONFLICT");
     db.update("UPDATE amvp_focus_controls SET issued_at=? WHERE operation_id=?",LocalDateTime.ofInstant(firstRetryAt,ZoneOffset.UTC),firstRetry);
     db.update("UPDATE amvp_focus_controls SET issued_at=? WHERE operation_id=?",LocalDateTime.ofInstant(firstRetryAt.minusMillis(1),ZoneOffset.UTC),retryId);
     assertThatThrownBy(()->control.receiveChrome(()->who,f.session,op,operation,origin)).hasMessage("SOURCE_CONFLICT");
     db.update("UPDATE amvp_focus_controls SET issued_at=? WHERE operation_id=?",LocalDateTime.ofInstant(secondAt,ZoneOffset.UTC),retryId);
    }
    var different=retryCommand.deepCopy();
    ((ObjectNode)different.path("command")).put("action","RESUME");
    setControlAndOutbox(f,retryId,different);
    assertThatThrownBy(()->control.receiveChrome(()->who,f.session,op,operation,origin)).hasMessage("SOURCE_CONFLICT");
    var otherAuthority=retryCommand.deepCopy().put("owner_epoch",retryCommand.path("owner_epoch").asLong()+1);
    setControlAndOutbox(f,retryId,otherAuthority);
    assertThatThrownBy(()->control.receiveChrome(()->who,f.session,op,operation,origin)).hasMessage("SOURCE_CONFLICT");
    setControlAndOutbox(f,retryId,retryCommand);
    String conflictingReceipt=id();
    db.update("INSERT INTO amvp_focus_receipts VALUES(?,?,?,?,?,?,?,?,FALSE)",conflictingReceipt,retryId,f.session,7,seq+2,
      retry.state().toString(),hash("isolated successor observation"),LocalDateTime.ofInstant(f.clock.at,ZoneOffset.UTC));
    assertThatThrownBy(()->control.receiveChrome(()->who,f.session,op,operation,origin)).hasMessage("SOURCE_CONFLICT");
    db.update("DELETE FROM amvp_focus_receipts WHERE receipt_id=?",conflictingReceipt);
    db.update("INSERT INTO amvp_focus_recovery_observations VALUES(?,?,?,?,?,?,?)",retryId,f.session,
      issued.path("owner_binding_id").asText(),issued.path("owner_epoch").asLong(),7,"{}",hash("{}"));
    assertThatThrownBy(()->control.receiveChrome(()->who,f.session,op,operation,origin)).hasMessage("SOURCE_CONFLICT");
    db.update("DELETE FROM amvp_focus_recovery_observations WHERE operation_id=?",retryId);
    assertThat(db.queryForObject("SELECT COUNT(*) FROM active_execution_locks WHERE session_id=?",Integer.class,internal)).isOne();
    assertThat(control.get(who,f.session).state().path("state").asText()).isEqualTo("UNKNOWN");
   }
   var ack=control.receiveChrome(()->who,f.session,op,operation,origin);
   assertThat(ack.path("projected").asBoolean()).isTrue();assertThat(ack.path("duplicate").asBoolean()).isEqualTo(savedTransition||originalSaved&&action.equals("END"));
   assertThat(control.receiveChrome(()->who,f.session,op,operation,origin).path("duplicate").asBoolean()).isTrue();
   if(first==null)first=operation;
   if(!action.equals("END")){
    assertThat(dailyGoal(who.user(),f.clock.instant(),control).path("has_unconfirmed_session").booleanValue()).isFalse();
   }
   assertThat(db.queryForObject("SELECT last_receipt_seq FROM amvp_focus_runs WHERE session_uuid=?",Long.class,f.session)).isEqualTo(++seq);
   assertThat(db.queryForObject("SELECT COUNT(*) FROM active_execution_locks WHERE session_id=?",Integer.class,internal)).isEqualTo(action.equals("END")?0:1);
   assertThat(control.get(who,f.session).state().path("state")).isEqualTo(state.path("state"));
  }
  f.clock.at=f.clock.at.plusSeconds(12);
  var replay=control.receiveChrome(()->who,f.session,first.path("result").path("operation_id").asText(),first,origin);
  assertThat(replay.path("duplicate").asBoolean()).isTrue();
  assertThat(control.get(who,f.session).state().path("state").asText()).isEqualTo("ENDED");
  assertThat(db.queryForObject("SELECT COUNT(*) FROM amvp_focus_receipts WHERE session_uuid=?",Integer.class,f.session)).isEqualTo(4);
  var finalGoal=dailyGoal(who.user(),f.clock.instant(),control);
  // Another member still has a pending START on this day. The original END counts once.
  assertThat(finalGoal.path("has_unconfirmed_session").booleanValue()).isFalse();
  assertThat(finalGoal.path("confirmed_ms").longValue()).isEqualTo(unconfirmedClock?0:totalMs);
  var nextDay=dailyGoal(who.user(),f.clock.instant().plus(1,ChronoUnit.DAYS),control);
  assertThat(nextDay.path("has_unconfirmed_session").booleanValue()).isFalse();
  assertThat(nextDay.path("confirmed_ms").longValue()).isZero();
  assertThat(db.queryForObject("SELECT active_duration_ms FROM focus_sessions WHERE id=?",Long.class,internal)).isEqualTo(totalMs);
  assertThat(db.queryForObject("SELECT record_status FROM focus_sessions WHERE id=?",String.class,internal)).isEqualTo(unconfirmedClock?"PARTIAL":"COMPLETE");
  assertThat(db.queryForObject("SELECT COALESCE(SUM(duration_ms),0) FROM session_intervals WHERE session_id=?",Long.class,internal)).isEqualTo(unconfirmedClock?0:totalMs);
  assertThat(db.queryForObject("SELECT COUNT(*) FROM session_intervals WHERE session_id=? AND end_at>(SELECT ended_at FROM focus_sessions WHERE id=?)",Integer.class,internal,internal)).isZero();
  assertThat(db.queryForObject("SELECT JSON_EXTRACT(state_json,'$.confirmed_ms') FROM amvp_focus_receipts WHERE session_uuid=? ORDER BY receipt_seq DESC LIMIT 1",Long.class,f.session)).isEqualTo(totalMs+(originalSaved?1:0));
  assertThat(db.queryForObject("SELECT COUNT(*) FROM active_execution_locks WHERE session_id=?",Integer.class,foreignId)).isOne();
  int retryVerifications=retryEnd?5:0;
  int timestampVerifications=overlappingRetries?2:0;
  assertThat(verifies.get()).isEqualTo(9+retryVerifications+timestampVerifications+(delayedTransitions?1:0));
 }
 private void setControlAndOutbox(Fixture f,String operation,ObjectNode command){
  String raw=AdditionalConfigContract.canonical(command);
  helper.base.db.update("UPDATE amvp_focus_controls SET command_json=? WHERE session_uuid=? AND operation_id=?",raw,f.session,operation);
  helper.base.db.update("UPDATE amvp_outbox SET payload_json=?,payload_sha256=? WHERE item_id=?",raw,hash(raw),operation);
 }
 @Test void editedDeadlineIsPersistedButDoesNotReplaceTheRunningFrozenDeadline()throws Exception{
  var f=fixture();String first=utc(f.clock.instant().plusSeconds(3600)),second=utc(f.clock.instant().plusSeconds(7200));var value=f.config.path("value").deepCopy();((ObjectNode)value).put("deadline_at",first);
  f.store.put(f.base.fixture().identity(),f.config.path("config_id").asText(),helper.base.auth.obj("executor_id",f.base.fixture().executor(),"value",value),"\"1\"",null,id());started(f);var original=frozen(f);
  assertThat(original.path("cadence").path("deadline_at").asText()).isEqualTo(first);((ObjectNode)value).put("deadline_at",second);
  var saved=f.store.put(f.base.fixture().identity(),f.config.path("config_id").asText(),helper.base.auth.obj("executor_id",f.base.fixture().executor(),"value",value),"\"2\"",null,id());assertThat(saved.path("value").path("deadline_at").asText()).isEqualTo(second);
  command(f,"PAUSE");receive(f,receipt(f,"PAUSED",2));command(f,"RESUME");receive(f,receipt(f,"RUNNING",3));assertThat(frozen(f)).isEqualTo(original);
 }
 @Test void savedCadenceIsSeparateFromRuntimePackageAndReadDoesNotCreateExecution()throws Exception{
  var f=fixture();assertThat(f.config.path("runtime_apply_state").asText()).isEqualTo("PENDING");assertThat(view(f).context().path("start_allowed").asBoolean()).isTrue();view(f);
  assertThat(helper.base.db.queryForObject("SELECT COUNT(*) FROM amvp_focus_runs WHERE session_uuid=?",Integer.class,f.session)).isZero();
  assertThat(helper.base.db.queryForObject("SELECT COUNT(*) FROM amvp_outbox WHERE owner_binding_id=?",Integer.class,f.base.fixture().binding())).isEqualTo(1);
 }
 @Test void focusOnlyCapabilityCanSaveCadenceButCannotPublishARuntimePackage()throws Exception{
  var f=fixture();((ObjectNode)f.base.selection().path("selected")).remove("RUNTIME_POLICY");helper.base.db.update("UPDATE amvp_capability_receipts SET selected_json=? WHERE receipt_id=?",AdditionalConfigContract.canonical(f.base.selection().path("selected")),f.base.selection().path("capability_receipt_id").asText());
  var saved=f.store.put(f.base.fixture().identity(),f.config.path("config_id").asText(),helper.base.auth.obj("executor_id",f.base.fixture().executor(),"value",f.config.path("value")),"\"1\"",null,id());assertThat(saved.path("version").asLong()).isEqualTo(2);
  var value=f.base.policy().deepCopy().put("policy_id",id());assertThatThrownBy(()->f.store.put(f.base.fixture().identity(),value.path("policy_id").asText(),helper.base.auth.obj("executor_id",f.base.fixture().executor(),"value",value),null,"*",id())).hasMessage("CAPABILITY_NOT_VERIFIED");
 }
 @Test void bootstrapScopeInspectionCannotPretendThatRuntimeWasApplied()throws Exception{
  var f=fixture();f.producer.initialState="RUNNING";assertThatThrownBy(()->view(f)).hasMessage("CAPABILITY_NOT_VERIFIED");assertThat(helper.base.db.queryForObject("SELECT COUNT(*) FROM amvp_focus_runs WHERE session_uuid=?",Integer.class,f.session)).isZero();
 }
 @Test void commandsWaitForVerifiedEffectsAndPauseResumeEndKeepFrozenInputs()throws Exception{
  var f=fixture();command(f,"START");assertThat(view(f).state().path("state").asText()).isEqualTo("STARTING");var original=frozen(f);
  f.producer.valid=false;assertThatThrownBy(()->receive(f,receipt(f,"RUNNING",1))).hasMessage("RELEASE_UNCONFIRMED");f.producer.valid=true;
  receive(f,receipt(f,"RUNNING",1));command(f,"PAUSE");receive(f,receipt(f,"PAUSED",2));assertThat(view(f).state().path("state").asText()).isEqualTo("PAUSED");
  command(f,"RESUME");receive(f,receipt(f,"RUNNING",3));command(f,"END");receive(f,receipt(f,"ENDED",4));assertThat(view(f).state().path("state").asText()).isEqualTo("ENDED");assertThat(frozen(f)).isEqualTo(original);
  assertThat(helper.base.db.queryForObject("SELECT execution_status FROM focus_sessions WHERE source_session_id=?",String.class,f.session)).isEqualTo("STARTING"); // no legacy actor mutation
 }
 @Test void duplicateRequestIgnoresOnlyTransportIdAndRejectsChangedIntent()throws Exception{
  var f=fixture();var body=body(f,"START");String key=id();var first=f.control.command(principal(f),f.session,body,"\"1\"",key);
  assertThat(f.control.command(principal(f),f.session,body.deepCopy().put("request_id",id()),"\"1\"",key).state()).isEqualTo(first.state());
  var changed=body.deepCopy();((ObjectNode)changed.path("command")).put("duration_minutes",26);assertThatThrownBy(()->f.control.command(principal(f),f.session,changed,"\"1\"",key)).hasMessage("IDEMPOTENCY_CONFLICT");
  assertThat(helper.base.db.queryForObject("SELECT COUNT(*) FROM amvp_focus_controls WHERE session_uuid=?",Integer.class,f.session)).isEqualTo(1);
 }
 @Test void sequenceGapAndDuplicateReceiptSurviveReceiverRecreation()throws Exception{
  var f=fixture();command(f,"START");var second=receipt(f,"RUNNING",2);assertThat(receive(f,second).path("projected").asBoolean()).isFalse();
  receive(f,receipt(f,"RUNNING",1));var recreated=new AmvpCadenceControl(helper.base.auth,helper.base.manager,helper.source(f.base.selection()),f.producer,f.clock);
  assertThat(recreated.receive(()->principal(f),f.session,second).path("projected").asBoolean()).isTrue();assertThat(receive(f,second).path("duplicate").asBoolean()).isTrue();
 }
 @Test void lateReceiptCannotConvertUnknownIntoSuccess()throws Exception{
  var f=fixture();command(f,"START");var proof=receipt(f,"RUNNING",1);f.clock.at=f.clock.at.plusMillis(5001);assertThat(view(f).state().path("state").asText()).isEqualTo("UNKNOWN");assertThat(receive(f,proof).path("projected").asBoolean()).isFalse();
  assertThat(view(f).state().path("state").asText()).isEqualTo("UNKNOWN");assertThat(helper.base.auth.one("SELECT first_failure_json FROM amvp_focus_runs WHERE session_uuid=?",f.session).get("first_failure_json")).isNotNull();
 }
 @Test void delayedGenericEndCannotConvertUnknownIntoSuccess()throws Exception{
  var f=fixture();
  started(f);
  command(f,"END");
  var proof=receipt(f,"ENDED",2);
  f.clock.at=f.clock.at.plusMillis(5001);
  assertThat(view(f).state().path("state").asText()).isEqualTo("UNKNOWN");
  assertThat(receive(f,proof).path("projected").asBoolean()).isFalse();
  assertThat(view(f).state().path("state").asText()).isEqualTo("UNKNOWN");
 }
 @Test void unknownIsStickyWhileVerifiedEndRetainsFirstFailure()throws Exception{
  var f=fixture();command(f,"START");receive(f,receipt(f,"UNKNOWN",1));var first=helper.base.auth.one("SELECT first_failure_json FROM amvp_focus_runs WHERE session_uuid=?",f.session).get("first_failure_json").toString();
  assertThatThrownBy(()->command(f,"RESUME")).hasMessage("RELEASE_UNCONFIRMED");command(f,"END");receive(f,receipt(f,"ENDED",2));assertThat(view(f).state().path("state").asText()).isEqualTo("ENDED");
  assertThat(helper.base.auth.one("SELECT first_failure_json FROM amvp_focus_runs WHERE session_uuid=?",f.session).get("first_failure_json").toString()).isEqualTo(first);
 }
 @Test void laterRuntimeFailureIsNotMistakenForAnExpiredInitialAck()throws Exception{
  var f=fixture();started(f);f.clock.at=f.clock.at.plusSeconds(30);assertThat(receive(f,receipt(f,"RUNNING",2)).path("projected").asBoolean()).isTrue();
  assertThat(receive(f,receipt(f,"UNKNOWN",3)).path("projected").asBoolean()).isTrue();assertThat(view(f).state().path("last_error_code").asText()).isEqualTo("CORE_EFFECT_UNCONFIRMED");
 }
 @Test void endCannotProjectUntilTheOriginalServerLockWasNormallyReleased()throws Exception{
  var f=fixture();started(f);long internal=helper.base.db.queryForObject("SELECT id FROM focus_sessions WHERE source_session_id=?",Long.class,f.session);helper.base.db.update("INSERT INTO active_execution_locks VALUES(?,?,?,1)",f.base.fixture().identity().user(),f.base.fixture().executor(),internal);
  command(f,"END");var proof=receipt(f,"ENDED",2);assertThat(receive(f,proof).path("projected").asBoolean()).isFalse();assertThat(view(f).state().path("state").asText()).isEqualTo("ENDING");
  helper.base.db.update("DELETE FROM active_execution_locks WHERE session_id=? AND user_id=? AND executor_id=?",internal,f.base.fixture().identity().user(),f.base.fixture().executor()); // SYNTHETIC normal release producer in this fresh isolated DB only
  assertThat(receive(f,proof).path("projected").asBoolean()).isTrue();assertThat(view(f).state().path("state").asText()).isEqualTo("ENDED");
 }
 @Test void positiveAttachmentAndExplicitAbsenceAreFrozenSeparately()throws Exception{
  var f=fixture();var attachment=helper.example("FocusAttachment");attachment.put("owner_binding_id",f.base.fixture().binding()).put("executor_id",f.base.fixture().executor()).put("capability_receipt_id",f.base.selection().path("capability_receipt_id").asText()).set("focus_ref",view(f).state().path("focus_ref"));seal(attachment);new AdditionalConfigContract(helper.base.json).validate("FocusAttachment",attachment);
  helper.base.db.update("INSERT INTO amvp_focus_attachments VALUES(?,?,?,?,?,?,?)",attachment.path("attachment_id").asText(),f.base.fixture().binding(),f.session,attachment.path("focus_ref").path("snapshot_sha256").asText(),f.base.selection().path("capability_receipt_id").asText(),AdditionalConfigContract.canonical(attachment),attachment.path("payload_sha256").asText());
  started(f);var original=frozen(f);command(f,"PAUSE");receive(f,receipt(f,"PAUSED",2));command(f,"RESUME");assertThat(frozen(f)).isEqualTo(original);
  var absent=fixture();started(absent);var other=attachment.deepCopy().put("attachment_id",id()).put("owner_binding_id",absent.base.fixture().binding()).put("executor_id",absent.base.fixture().executor()).put("capability_receipt_id",absent.base.selection().path("capability_receipt_id").asText());other.set("focus_ref",view(absent).state().path("focus_ref"));seal(other);
  helper.base.db.update("INSERT INTO amvp_focus_attachments VALUES(?,?,?,?,?,?,?)",other.path("attachment_id").asText(),absent.base.fixture().binding(),absent.session,other.path("focus_ref").path("snapshot_sha256").asText(),absent.base.selection().path("capability_receipt_id").asText(),AdditionalConfigContract.canonical(other),other.path("payload_sha256").asText());assertThatThrownBy(()->view(absent)).hasMessage("SOURCE_CONFLICT");
 }
 @Test void editedOrDeletedSettingsDoNotRefreshAnExistingFrozenRun()throws Exception{
  var f=fixture();started(f);var original=frozen(f);var value=f.config.path("value").deepCopy();((ObjectNode)value).put("focus_minutes",40);
  f.store.put(f.base.fixture().identity(),f.config.path("config_id").asText(),helper.base.auth.obj("executor_id",f.base.fixture().executor(),"value",value),"\"1\"",null,id());f.store.delete(f.base.fixture().identity(),f.config.path("config_id").asText(),"\"2\"",id());
  command(f,"PAUSE");receive(f,receipt(f,"PAUSED",2));command(f,"RESUME");assertThat(frozen(f)).isEqualTo(original);
 }
 @Test void changedSnapshotGenerationOrAttachmentIsRejected()throws Exception{
  var f=fixture();started(f);f.producer.generation=8;assertThatThrownBy(()->view(f)).hasMessage("STALE_OWNER");f.producer.generation=7;
  helper.base.db.update("UPDATE policy_snapshots SET payload='{\"changed\":true}',payload_hash=? WHERE id=?",hash("{\"changed\":true}"),view(f).state().path("focus_ref").path("snapshot_id").asText());assertThatThrownBy(()->view(f)).hasMessage("SOURCE_CONFLICT");
 }
 @Test void wrongScopeVersionAndPhaseAreRejectedWithoutIssuingControls()throws Exception{
  var f=fixture();var wrong=body(f,"START").put("owner_epoch",99);assertThatThrownBy(()->f.control.command(principal(f),f.session,wrong,"\"1\"",id())).hasMessage("FORBIDDEN_EXECUTOR");
  var valid=body(f,"START");assertThatThrownBy(()->f.control.command(principal(f),f.session,valid,"\"2\"",id())).hasMessage("VERSION_CONFLICT");assertThatThrownBy(()->command(f,"PAUSE")).hasMessage("RELEASE_UNCONFIRMED");
 }
 @Test void outboxFailureRollsBackTheRunAndCommandTogether()throws Exception{
  var f=fixture();var body=body(f,"START");String collision=helper.base.db.queryForObject("SELECT item_id FROM amvp_outbox WHERE owner_binding_id=? LIMIT 1",String.class,f.base.fixture().binding());((ObjectNode)body.path("command")).put("operation_id",collision);
  assertThatThrownBy(()->f.control.command(principal(f),f.session,body,"\"1\"",id())).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
  assertThat(helper.base.db.queryForObject("SELECT COUNT(*) FROM amvp_focus_runs WHERE session_uuid=?",Integer.class,f.session)).isZero();assertThat(helper.base.db.queryForObject("SELECT COUNT(*) FROM amvp_focus_controls WHERE session_uuid=?",Integer.class,f.session)).isZero();
 }
 @Test void concurrentVersionOneStartsHaveOneWinner()throws Exception{
  var f=fixture();var first=body(f,"START");var second=body(f,"START");var pool=java.util.concurrent.Executors.newFixedThreadPool(2);
  try{var one=pool.submit(()->attempt(f,first));var two=pool.submit(()->attempt(f,second));assertThat(List.of(one.get(),two.get())).containsExactlyInAnyOrder("STARTING","VERSION_CONFLICT");}finally{pool.shutdownNow();}
  assertThat(helper.base.db.queryForObject("SELECT COUNT(*) FROM amvp_focus_controls WHERE session_uuid=?",Integer.class,f.session)).isEqualTo(1);
 }
 String attempt(Fixture f,ObjectNode body){try{return f.control.command(principal(f),f.session,body,"\"1\"",id()).state().path("state").asText();}catch(Failure failure){return failure.code;}}
 @Test void failureWithMissingPredecessorIsVisibleImmediatelyAndDeadlineCannotStart()throws Exception{
  var f=fixture();command(f,"START");receive(f,receipt(f,"UNKNOWN",2));assertThat(view(f).state().path("state").asText()).isEqualTo("UNKNOWN");
  var expired=fixture();var value=(ObjectNode)expired.config.path("value").deepCopy();value.put("deadline_at",utc(expired.clock.at.minusMillis(1)));expired.store.put(expired.base.fixture().identity(),expired.config.path("config_id").asText(),helper.base.auth.obj("executor_id",expired.base.fixture().executor(),"value",value),"\"1\"",null,id());assertThat(view(expired).context().path("start_allowed").asBoolean()).isFalse();assertThatThrownBy(()->command(expired,"START")).hasMessage("RELEASE_UNCONFIRMED");
 }
 @Test void publicHttpUsesExistingFocusSchemasAndRequiresVerifiedProvider()throws Exception{
  var f=fixture();var a=helper.base.auth;String token=new org.springframework.transaction.support.TransactionTemplate(helper.base.manager).execute(tx->a.mint(f.base.fixture().executor(),f.base.fixture().identity().user(),id(),1)).path("access_token").asText();
  var beans=new StaticListableBeanFactory();beans.addBean("source",helper.source(f.base.selection()));beans.addBean("authority",f.producer);
  var mvc=MockMvcBuilders.standaloneSetup(new AmvpCadenceApi(a,helper.base.manager,beans.getBeanProvider(CapabilitySource.class),beans.getBeanProvider(AmvpCadenceControl.Authority.class))).build();
  mvc.perform(get("/api/v1/amvp/focus/"+f.session+"/state").header("Authorization","Bearer "+token)).andExpect(status().isOk()).andExpect(header().string("ETag","\"1\"")).andExpect(jsonPath("$.state").value("STARTING"));
  mvc.perform(post("/api/v1/amvp/focus/"+f.session+"/commands").header("Authorization","Bearer "+token).header("If-Match","\"1\"").header("Idempotency-Key",id()).contentType("application/json").content(body(f,"START").toString())).andExpect(status().isAccepted()).andExpect(jsonPath("$.state").value("STARTING"));
  var none=new StaticListableBeanFactory();var unavailable=MockMvcBuilders.standaloneSetup(new AmvpCadenceApi(a,helper.base.manager,none.getBeanProvider(CapabilitySource.class),none.getBeanProvider(AmvpCadenceControl.Authority.class))).build();unavailable.perform(get("/api/v1/amvp/focus/"+f.session+"/state").header("Authorization","Bearer "+token)).andExpect(status().isServiceUnavailable());
 }
}
