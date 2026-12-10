package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.*;
import java.util.*;
import java.util.function.Function;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.*;
import org.springframework.transaction.support.*;
import static org.assertj.core.api.Assertions.*;
import static kr.ac.kdu.focurve.AmvpC2Registry.*;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.*;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** LOCAL synthetic auth/SQL/registry/source authority only. Never starts a DB,
 * HTTP server, Spring application, Native or operating capability producer.
 */
public class AmvpC2RegistryLocalTest {
 static UUID id(int n){return UUID.fromString("00000000-0000-4000-8000-"+String.format("%012d",n));}
 static class Time extends Clock {Instant value=Instant.now().truncatedTo(java.time.temporal.ChronoUnit.MILLIS);public ZoneId getZone(){return ZoneOffset.UTC;}public Clock withZone(ZoneId z){return this;}public Instant instant(){return value;}}
 static class Db extends JdbcTemplate {
  final Map<String,Map<String,Object>> receipts=new HashMap<>();long user=1,epoch=1;String binding=id(1).toString();boolean active=true;
  @Override public List<Map<String,Object>> queryForList(String sql,Object... args){
   if(sql.contains("FROM amvp_owner_bindings"))return active?List.of(Map.of("binding_id",binding,"owner_epoch",epoch)):List.of();
   throw new AssertionError("Unexpected synthetic SQL: "+sql);
  }
  @Override public int update(String sql,Object... args){
   if(!sql.startsWith("INSERT INTO amvp_capability_receipts"))throw new AssertionError("Unexpected write: "+sql);
   receipts.put((String)args[0],Map.of("receipt_id",args[0],"owner_binding_id",args[1],"verified_artifact_sha256",args[2],"selected_json",args[3],"verification_ref",args[4],"expires_at",args[5]));return 1;
  }
 }
 static class Auth extends MemberAuth {
  final Db fake;
  Auth(Db db){this(db,"");}
  Auth(Db db,String callbacks){super(db,new ObjectMapper(),"https://fixture.invalid",Base64.getEncoder().encodeToString(new byte[32]),callbacks);fake=db;}
  @Override Map<String,Object> one(String sql,Object... args){
   if(sql.startsWith("SELECT id FROM extension_installations"))return Map.of("id",AmvpC2RegistryLocalTest.id(2).toString());
   if(sql.contains("FROM extension_installations"))return Map.of("current_user_id",fake.user);
   if(sql.contains("FROM amvp_capability_receipts")){var row=fake.receipts.get(args[0]);return row!=null&&(args.length==1||Objects.equals(row.get("owner_binding_id"),args[1]))?row:null;}
   throw new AssertionError("Unexpected synthetic query: "+sql);
  }
 }
 static class Memory implements Repository,Tx {
  final Map<UUID,Entry> approvals=new LinkedHashMap<>();final Map<UUID,Event> events=new LinkedHashMap<>();final Map<UUID,Link> links=new LinkedHashMap<>();
  final Db db;final Map<String,Object> obligations=new LinkedHashMap<>(Map.of("cleanup_pending",true,"restore",List.of("original"),"outbox",List.of("unacked")));
  final PlatformTransactionManager manager;
  Memory(Db db){this.db=db;manager=new AbstractPlatformTransactionManager(){
   protected Object doGetTransaction(){return new Object[]{new LinkedHashMap<>(approvals),new LinkedHashMap<>(events),new LinkedHashMap<>(links),new HashMap<>(db.receipts)};}
   protected void doBegin(Object t,TransactionDefinition d){}protected void doCommit(DefaultTransactionStatus s){}
   @SuppressWarnings("unchecked") protected void doRollback(DefaultTransactionStatus s){Object[] b=(Object[])s.getTransaction();approvals.clear();approvals.putAll((Map<UUID,Entry>)b[0]);events.clear();events.putAll((Map<UUID,Event>)b[1]);links.clear();links.putAll((Map<UUID,Link>)b[2]);db.receipts.clear();db.receipts.putAll((Map<String,Map<String,Object>>)b[3]);}
  };}
  public <T>T own(boolean write,Function<Tx,T> f){if(TransactionSynchronizationManager.isActualTransactionActive())throw deny("FIXTURE_UNKNOWN_OUTER");return new TransactionTemplate(manager).execute(s->f.apply(this));}
  public <T>T enlisted(boolean write,Function<Tx,T> f){if(!TransactionSynchronizationManager.isActualTransactionActive())throw deny("FIXTURE_TRANSACTION_REQUIRED");return f.apply(this);}
  public Binding ownerOf(UUID id){return approvals.containsKey(id)?approvals.get(id).approval().binding():null;}
  public Entry entry(UUID id){return approvals.get(id);}public List<Entry> entries(Binding b){return approvals.values().stream().filter(e->e.approval().binding().equals(b)).toList();}
  public Event event(UUID op){return events.get(op);}
  public Event approvalEvent(UUID id,long revision){
   return events.values().stream().filter(e->e.approval().equals(id)&&e.revision()==revision).findFirst().orElse(null);
  }
  public void insert(Entry e,Event ev){if(approvals.putIfAbsent(e.approval().id(),e)!=null||events.putIfAbsent(ev.operation(),ev)!=null)throw deny("FIXTURE_DUPLICATE");}
  public void advance(Entry a,Entry b,Event e){if(!approvals.replace(a.approval().id(),a,b))throw deny("FIXTURE_CAS");events.put(e.operation(),e);}
  public Link link(UUID p){return links.get(p);}public void insertLink(Link l){if(links.putIfAbsent(l.preparation(),l)!=null)throw deny("FIXTURE_DUPLICATE_LINK");}
 }
 static class F {
  final Time time=new Time();final Db db=new Db();final Auth auth=new Auth(db);final Memory repo=new Memory(db);
  final Binding binding=new Binding(id(1).toString(),id(2).toString(),1,1);final Identity principal=new Identity(1,id(2).toString());
  final Object operator=new Object(),member=new Object();final Approval approval;final ObjectNode selection;
  final Map<String,Object> obligations=new HashMap<>(repo.obligations);int authCalls;boolean wrongWriter,failFinal;Runnable onSource;
  AmvpP1ServerConnection.SourceRead source;AmvpC2Registry service;
  F()throws Exception{
   selection=(ObjectNode)auth.json.readTree(AmvpC2RegistryLocalTest.class.getResourceAsStream("/amvp/rc2/examples.json")).path("definitions").path("CapabilitySelection").deepCopy();
   selection.put("executor_id",binding.executor()).put("owner_binding_id",binding.id()).put("owner_epoch",1).put("expires_at",utc(time.value.plusSeconds(600)));
   String evidence=AdditionalConfigContract.canonical(auth.obj("artifact",auth.obj("sha256",selection.path("verified_artifact_sha256"),"proof","SYNTHETIC_ONLY"),
    "license",auth.obj("proof","SYNTHETIC_ONLY"),"profiles",auth.obj("proof","SYNTHETIC_ONLY")));
   approval=new Approval(id(3),binding,AdditionalConfigContract.canonical(selection),evidence,time.value.minusSeconds(30),time.value.plusSeconds(600));
   var raw=auth.obj("reference",id(4).toString(),"executor",binding.executor(),"user","1","requestId",id(5).toString(),"requestDigest",hash("creation NOT read"),
    "binding",auth.obj("bindingId",binding.id(),"epoch",1),"snapshot",auth.obj("format","AMVP_P1_SETTINGS_SOURCE_1","bytes","{}","settingsVersion",7),
    "policyId","FIXTURE_ONLY","createdAt",time.value.toString(),"expiresAt",time.value.plusSeconds(300).toString());
   String bytes=AdditionalConfigContract.canonical(raw);source=new AmvpP1ServerConnection.SourceRead(id(4).toString(),1,bytes,hash(bytes),time.value.plusSeconds(300).toEpochMilli(),binding.id(),1,binding.executor());
   service=build(true,true,true);
  }
  AmvpC2Registry build(boolean writer,boolean reader,boolean prep){return new AmvpC2Registry(auth,repo,time,
   writer?(trusted,action,h)->{authCalls++;if(trusted!=operator||failFinal&&authCalls%2==0)throw deny("C2_WRITER_UNAUTHENTICATED");return new Writer("SYNTHETIC_OPERATOR",wrongWriter?"OTHER":RESPONSIBLE,action,h,time.value.minusSeconds(1),time.value.plusSeconds(60));}:null,
   reader?(trusted,e)->{if(trusted!=member||!e.toString().equals(binding.executor()))throw deny("C2_READER_UNAUTHENTICATED");return principal;}:null,
   prep?(t,p,b,r,v)->{if(t!=member||!p.equals(principal)||!b.equals(binding))throw deny("C2_PREPARATION_UNCONFIRMED");if(onSource!=null)onSource.run();return source;}:null,null);}
  Event approve(){return service.approve(operator,id(6),approval);}
  CapabilitySource authority(){return service.authority();}
  ObjectNode selected(){return repo.own(false,tx->authority().verifiedSelection(principal,binding,"ADDITIONAL_CONTENT"));}
  AmvpPreparedCapabilitySource receipts(){return new AmvpPreparedCapabilitySource(auth,authority(),time);}
  Link bind(){return repo.own(true,tx->service.bindInTransaction(member,principal,binding,id(3),1,id(4),1,receipts(),"ADDITIONAL_CONTENT"));}
  Observation read(){return service.readPreparationApproval(member,id(2),id(4),1,"ADDITIONAL_CONTENT");}
  void preserved(){assertThat(repo.obligations).isEqualTo(obligations);}
 }
 @Test void deploymentEnrollmentMatchesExactBindingAndCannotReviveRevokedApproval()throws Exception{
  verifyEnrollment(false);
 }
 @Test void protectedFirstLinkEnrollmentBindsToActualEpochOneAndCannotReviveApproval()throws Exception{
  verifyEnrollment(true);
 }
 @Test void verifiedInstallationIssuesSeparateApprovalForSecondAccount()throws Exception{
  verifyEnrollment(false,true);
 }
 @Test void nativeRegistrarAcceptsDerivedFirstLinkAndRejectsChangedEvidence()throws Exception{
  verifyEnrollment(true,true);
 }
 private void verifyEnrollment(boolean firstLink)throws Exception{
  verifyEnrollment(firstLink,false);
 }
 private void verifyEnrollment(boolean firstLink,boolean switchAccount)throws Exception{
  var f=new F();
  String extension="a".repeat(32);
  var auth=new Auth(f.db,"chrome-extension://"+extension+"/popup/popup.html");
  var artifact=auth.obj("extension_id",extension,"version","1.0","files",
    List.of(Map.of("path","manifest.json","sha256","c".repeat(64))));
  if(firstLink)artifact.put("origin",auth.origin);
  String digest=hash(AdditionalConfigContract.canonical(artifact));
  artifact.put("sha256",digest);
  var selection=f.selection.deepCopy();
  selection.put("verified_artifact_sha256",digest);
  selection.putObject("selected").put("FOCUS_CONTROL","AMVP_FOCUS_CONTROL_1");
  selection.putArray("selected_feature_ids");
  var evidence=auth.obj("artifact",artifact,"license",Map.of("ref","fixture"),"profiles",Map.of("ref","fixture"));
  var template=firstLink?new Binding("00000000-0000-4000-8000-000000000000",
    f.binding.executor(),f.binding.user(),1):f.binding;
  selection.put("owner_binding_id",template.id());
  var approval=new Approval(id(10),template,AdditionalConfigContract.canonical(selection),
    AdditionalConfigContract.canonical(evidence),f.approval.notBefore(),f.approval.expiresAt());
  var service=new AmvpC2Registry(auth,f.repo,f.time,
    (trusted,action,h)->new Writer("fixture",RESPONSIBLE,action,h,f.approval.notBefore(),f.approval.expiresAt()),
    null,null,null,Set.of(digest)).withEnrollment(new Enrollment(id(11),"fixture-release",approval)).withFirstLinkEnrollment(firstLink);
  var other=new Binding(template.id(),id(20).toString(),template.user(),template.epoch());
  var otherApproval=new Approval(id(21),other,AdditionalConfigContract.canonical(selection.deepCopy().put("executor_id",other.executor())),approval.evidenceJson(),approval.notBefore(),approval.expiresAt());
  var deploymentRecord=new Enrollment(id(22),"other-fixture-release",otherApproval);
  service.withDeploymentEnrollments(executor->executor.equals(other.executor())?deploymentRecord:null);
  assertThat(service.hasEnrollment(other.executor())).isTrue();
  assertThat(service.hasEnrollment(id(23).toString())).isFalse();
  service.withEnrollment(deploymentRecord);
  assertThatThrownBy(()->service.withEnrollment(new Enrollment(id(24),"duplicate",otherApproval)))
    .hasMessage("C2_ENROLLMENT_CONFIGURATION_INVALID");
  f.repo.own(true,tx->{service.enroll(new Binding(f.binding.id(),f.binding.executor(),1,2));return null;});
  assertThat(f.repo.approvals).isEmpty();
  for(int attempt=0;attempt<2;attempt++)
   f.repo.own(true,tx->{service.enroll(f.binding);return null;});
  assertThat(f.repo.approvals).hasSize(1);
  assertThat(f.repo.approvals.get(approval.id()).approval().binding()).isEqualTo(f.binding);
  var pinned=new Enrollment(id(11),"fixture-release",approval);
  java.util.function.BiPredicate<Enrollment,Approval> matches=(source,actual)->
   f.repo.own(false,tx->service.matchesPinnedRecoveryEnrollment(source,actual));
  assertThat(matches.test(pinned,f.repo.entries(f.binding).getFirst().approval())).isTrue();
  assertThat(matches.test(new Enrollment(id(31),pinned.reference(),pinned.approval()),
    f.repo.entries(f.binding).getFirst().approval())).isFalse();
  assertThat(matches.test(new Enrollment(pinned.operation(),"wrong-issuer",pinned.approval()),
    f.repo.entries(f.binding).getFirst().approval())).isFalse();
  assertThat(f.repo.events).hasSize(1);
  service.revoke(f.operator,id(12),approval.id(),1,"fixture");
  f.repo.own(true,tx->{service.enroll(f.binding);return null;});
  assertThat(f.repo.approvals.get(approval.id()).state()).isEqualTo(State.REVOKED);
  assertThat(f.repo.events).hasSize(2);
  if(switchAccount){
   service.withVerifiedInstallationEnrollment(true);
   f.db.user=2;
   f.db.epoch=2;
   f.db.binding=id(25).toString();
   var next=new Binding(f.db.binding,f.binding.executor(),2,2);
   for(int attempt=0;attempt<2;attempt++)
    f.repo.own(true,tx->{service.enroll(next);return null;});
   var enrolled=f.repo.entries(next).getFirst().approval();
   assertThat(enrolled.id()).isNotEqualTo(approval.id());
   assertThat(enrolled.evidenceJson()).isEqualTo(approval.evidenceJson());
   var chosen=(ObjectNode)auth.json.readTree(enrolled.selectionJson());
   assertThat(chosen.path("owner_binding_id").asText()).isEqualTo(next.id());
   assertThat(chosen.path("owner_epoch").asLong()).isEqualTo(2);
   assertThat(chosen.path("capability_receipt_id")).isNotEqualTo(selection.path("capability_receipt_id"));
   String scope="installed-focus:"+approval.id()+":"+next.id()+":";
   Function<String,UUID> expectedId=kind->UUID.nameUUIDFromBytes((scope+kind).getBytes(java.nio.charset.StandardCharsets.UTF_8));
   assertThat(enrolled.id()).isEqualTo(expectedId.apply("approval"));
   assertThat(f.repo.events.get(expectedId.apply("operation")).approval()).isEqualTo(enrolled.id());
   assertThat(chosen.path("negotiation_id").asText()).isEqualTo(expectedId.apply("negotiation").toString());
   assertThat(chosen.path("capability_receipt_id").asText()).isEqualTo(expectedId.apply("receipt").toString());
   assertThat(matches.test(pinned,enrolled)).isTrue();
   assertThat(matches.test(pinned,new Approval(enrolled.id(),next,
     AdditionalConfigContract.canonical(chosen.deepCopy().put("capability_receipt_id",id(31).toString())),
     enrolled.evidenceJson(),enrolled.notBefore(),enrolled.expiresAt()))).isFalse();
   assertThat(matches.test(pinned,new Approval(enrolled.id(),next,
     enrolled.selectionJson(),"{}",enrolled.notBefore(),enrolled.expiresAt()))).isFalse();
   assertThat(matches.test(pinned,new Approval(enrolled.id(),next,
     enrolled.selectionJson(),enrolled.evidenceJson(),enrolled.notBefore().minusSeconds(1),enrolled.expiresAt()))).isFalse();
   assertThat(matches.test(new Enrollment(id(30),pinned.reference(),approval),enrolled)).isFalse();
   var foreign=new Binding(next.id(),id(42).toString(),next.user(),next.epoch());
   assertThat(matches.test(pinned,new Approval(enrolled.id(),foreign,
     enrolled.selectionJson(),enrolled.evidenceJson(),enrolled.notBefore(),enrolled.expiresAt()))).isFalse();
   assertThat(f.repo.approvals).hasSize(2);
   assertThat(f.repo.events).hasSize(3);
   assertThat(f.repo.approvals.get(approval.id()).state()).isEqualTo(State.REVOKED);
  }
 }
 @Test void renewedFocusEnrollmentTakesOverWhenOriginalExpires()throws Exception{
  var f=new F();
  String extension="a".repeat(32);
  var auth=new Auth(f.db,"chrome-extension://"+extension+"/popup/popup.html");
  var artifact=auth.obj("extension_id",extension,"version","1.0","files",
    List.of(Map.of("path","manifest.json","sha256","c".repeat(64))));
  String artifactHash=hash(AdditionalConfigContract.canonical(artifact));
  artifact.put("sha256",artifactHash);
  var evidence=AdditionalConfigContract.canonical(auth.obj("artifact",artifact,"license",Map.of("ref","fixture"),"profiles",Map.of("ref","fixture")));
  var firstSelection=f.selection.deepCopy().put("verified_artifact_sha256",artifactHash);
  firstSelection.putObject("selected").put("FOCUS_CONTROL","AMVP_FOCUS_CONTROL_1");
  firstSelection.putArray("selected_feature_ids");
  var initial=new Approval(id(10),f.binding,AdditionalConfigContract.canonical(firstSelection),
   evidence,f.approval.notBefore(),f.approval.expiresAt());
  var extendedEnd=initial.expiresAt().plusSeconds(3600);
  var nextSelection=firstSelection.deepCopy().put("expires_at",utc(extendedEnd))
   .put("capability_receipt_id",id(12).toString()).put("negotiation_id",id(13).toString());
  var renewal=new Approval(id(15),f.binding,AdditionalConfigContract.canonical(nextSelection),
   evidence,f.time.instant(),extendedEnd);
  var prior=new AmvpC2Registry(auth,f.repo,f.time,null,null,null,null,Set.of(artifactHash))
   .withEnrollment(new Enrollment(id(11),"initial-fixture",initial));
  var next=new AmvpC2Registry(auth,f.repo,f.time,null,null,null,null,Set.of(artifactHash))
   .withEnrollment(new Enrollment(id(16),"renewal-fixture",renewal));
  f.repo.own(true,tx->{prior.enroll(f.binding);return null;});
  var receipt=new AmvpPreparedCapabilitySource(auth,next.authority(),f.time);
  f.repo.own(true,tx->{
   next.enroll(f.binding);
   assertThat(receipt.recordVerified(f.principal,f.binding,"FOCUS_CONTROL")).isEqualTo(firstSelection);
   assertThat(f.repo.approvals).containsOnlyKeys(initial.id());
   return null;
  });
  f.time.value=initial.expiresAt();
  f.repo.own(true,tx->{
   next.enroll(f.binding);
   assertThat(receipt.recordVerified(f.principal,f.binding,"FOCUS_CONTROL")).isEqualTo(nextSelection);
   assertThat(f.repo.approvals.get(initial.id()).approval()).isEqualTo(initial);
   assertThat(f.repo.approvals).containsOnlyKeys(initial.id(),renewal.id());
   return null;
  });
 }

 @Test void protectedFocusEnrollmentExportPreservesApprovalAndRejectsChangedOperatorScope()throws Exception {
  var f=new F();
  String extension="a".repeat(32);
  var auth=new Auth(f.db,"chrome-extension://"+extension+"/popup/popup.html"){
   @Override Identity identity(jakarta.servlet.http.HttpServletRequest request,boolean mutation){
    check(mutation&&"fixture-csrf".equals(request.getHeader("X-CSRF-Token")),403,"CSRF_REQUIRED");
    return new Identity(2,null);
   }
  };
  var artifact=auth.obj("extension_id",extension,"version","1.0","files",
    List.of(Map.of("path","manifest.json","sha256","c".repeat(64))));
  String digest=hash(AdditionalConfigContract.canonical(artifact));
  artifact.put("sha256",digest);
  var selection=f.selection.deepCopy().put("verified_artifact_sha256",digest);
  selection.putObject("selected").put("FOCUS_CONTROL","AMVP_FOCUS_CONTROL_1");
  selection.putArray("selected_feature_ids");
  var evidence=auth.obj("artifact",artifact,"license",Map.of("ref","fixture"),"profiles",Map.of("ref","fixture"));
  var approval=new Approval(id(10),f.binding,AdditionalConfigContract.canonical(selection),
    AdditionalConfigContract.canonical(evidence),f.approval.notBefore(),f.approval.expiresAt());
  UUID issuance=id(11),operation=id(12);
  var scope=auth.obj("binding_id",f.binding.id(),"executor_id",f.binding.executor(),"owner_epoch",f.binding.epoch(),
    "user_id",f.binding.user(),"capability_receipt_id",selection.path("capability_receipt_id").asText());
  String pinnedRequest=hash(AdditionalConfigContract.canonical(auth.obj("operation",operation,
    "action","EXPORT_FOCUS_ENROLLMENT","original",scope)));
  String proof="fixture-writer-proof";
  var service=AmvpC2WebWriterAuthority.composeProtectedConfiguration(auth,f.repo,f.time,
    Map.of("user","2","subject","fixture-export-operator","action","EXPORT_FOCUS_ENROLLMENT","requestSha256",pinnedRequest,
      "credentialSha256",hash(proof),"notBefore",approval.notBefore().toString(),"expiresAt",approval.expiresAt().plusSeconds(60).toString()),
    null,null,null,Set.of(digest)).withEnrollment(new Enrollment(issuance,"fixture-release",approval));
  f.repo.own(true,tx->{
   service.enroll(f.binding);
   new AmvpPreparedCapabilitySource(auth,service.authority(),f.time).recordVerified(f.principal,f.binding,"FOCUS_CONTROL");
   return null;
  });
  var approvals=Map.copyOf(f.repo.approvals);
  var events=Map.copyOf(f.repo.events);
  var receipts=Map.copyOf(f.db.receipts);
  var beans=new org.springframework.beans.factory.support.StaticListableBeanFactory();
  beans.addBean("registry",service);
  var controller=new AmvpFocusApprovalApi(auth,beans.getBeanProvider(AmvpC2Registry.class),"");
  var request=new org.springframework.mock.web.MockHttpServletRequest("POST","/export");
  request.addHeader("X-CSRF-Token","fixture-csrf");
  request.setContent(auth.json.writeValueAsBytes(scope));
  assertThat(controller.exportFocusEnrollment(request,operation.toString()).getStatusCode().value()).isEqualTo(401);
  request.addHeader(AmvpC2WebWriterAuthority.HEADER,proof);
  assertThat(controller.exportFocusEnrollment(request,id(13).toString()).getStatusCode().value()).isEqualTo(403);
  var changed=scope.deepCopy().put("capability_receipt_id",id(14).toString());
  request.setContent(auth.json.writeValueAsBytes(changed));
  assertThat(controller.exportFocusEnrollment(request,operation.toString()).getStatusCode().value()).isEqualTo(403);
  request.setContent(auth.json.writeValueAsBytes(scope));
  request.addHeader("Authorization","Bearer fixture");
  assertThat(controller.exportFocusEnrollment(request,operation.toString()).getStatusCode().value()).isEqualTo(401);
  request.removeHeader("Authorization");
  var response=controller.exportFocusEnrollment(request,operation.toString());
  assertThat(response.getStatusCode().value()).isEqualTo(200);
  assertThat(response.getHeaders().getCacheControl()).isEqualTo("no-store");
  var exported=(ObjectNode)response.getBody();
  assertThat(exported.size()).isEqualTo(11);
  assertThat(exported.path("approval_id").asText()).isEqualTo(approval.id().toString());
  assertThat(exported.path("operation_id").asText()).isEqualTo(issuance.toString());
  assertThat(exported.path("approval_reference").asText()).isEqualTo("fixture-release");
  assertThat(exported.path("selection")).isEqualTo(selection);
  assertThat(exported.path("evidence")).isEqualTo(evidence);
  f.db.epoch=2;
  request.setContent(auth.json.writeValueAsBytes(scope));
  assertThat(controller.exportFocusEnrollment(request,operation.toString()).getStatusCode().value()).isEqualTo(409);
  f.db.epoch=f.binding.epoch();
  f.time.value=approval.expiresAt().plusSeconds(1);
  request.setContent(auth.json.writeValueAsBytes(scope));
  assertThat(controller.exportFocusEnrollment(request,operation.toString()).getStatusCode().value()).isEqualTo(409);
  assertThat(f.repo.approvals).isEqualTo(approvals);
  assertThat(f.repo.events).isEqualTo(events);
  assertThat(f.db.receipts).isEqualTo(receipts);
  f.preserved();
 }
 @Test void missingWriterAndMemberBearerCannotApprove()throws Exception{
  var f=new F();assertThatThrownBy(()->f.build(false,true,true).approve(f.operator,id(6),f.approval)).hasMessage("C2_WRITER_UNAUTHENTICATED");
  assertThatThrownBy(()->f.service.approve(f.member,id(6),f.approval)).hasMessage("C2_WRITER_UNAUTHENTICATED");assertThat(f.repo.events).isEmpty();f.preserved();
 }
 @Test void explicitApproverAndFinalWriterRevalidationRollback()throws Exception{
  var f=new F();f.wrongWriter=true;assertThatThrownBy(f::approve).hasMessage("C2_WRITER_UNAUTHENTICATED");assertThat(f.repo.approvals).isEmpty();
  f.wrongWriter=false;f.authCalls=0;f.failFinal=true;assertThatThrownBy(f::approve).hasMessage("C2_WRITER_UNAUTHENTICATED");assertThat(f.repo.approvals).isEmpty();assertThat(f.repo.events).isEmpty();f.preserved();
 }
 @Test void authenticatedWriterDigestIncludesOperationActionAndFullOriginal()throws Exception{
  var f=new F();var event=f.approve();JsonNode recorded=f.auth.json.readTree(event.original());
  String expected=hash(AdditionalConfigContract.canonical(f.auth.obj("operation",id(6),"action","APPROVE","original",recorded.path("request"))));
  assertThat(recorded.path("writerRequestSha256").asText()).isEqualTo(expected);
  var bad=new AmvpC2Registry(f.auth,f.repo,f.time,(t,a,h)->new Writer("SYNTHETIC_OPERATOR",RESPONSIBLE,a,"0".repeat(64),f.time.value.minusSeconds(1),f.time.value.plusSeconds(10)),null,null,null);
  assertThatThrownBy(()->bad.revoke(f.operator,id(7),id(3),1,"fixture")).hasMessage("C2_WRITER_UNAUTHENTICATED");assertThat(f.repo.events).hasSize(1);f.preserved();
 }
 @Test void approvalReplayReadOnlySelectionAndExistingImmutableReceiptWriter()throws Exception{
  var f=new F();var first=f.approve();assertThat(f.approve()).isEqualTo(first);assertThat(f.repo.events).hasSize(1);
  assertThat(f.selected()).isEqualTo(f.selection);assertThat(f.db.receipts).isEmpty();
  var one=f.repo.own(true,tx->f.receipts().recordVerified(f.principal,f.binding,"ADDITIONAL_CONTENT"));
  ObjectNode replay=f.repo.own(true,tx->f.receipts().recordVerified(f.principal,f.binding,"ADDITIONAL_CONTENT"));assertThat(replay).isEqualTo(one);assertThat(f.db.receipts).hasSize(1);f.preserved();
 }
 @Test void changedOriginalAndOperationOrApprovalIdReuseReject()throws Exception{
  var f=new F();f.approve();ObjectNode evidence=(ObjectNode)f.auth.json.readTree(f.approval.evidenceJson());((ObjectNode)evidence.path("license")).put("changed",true);
  var changed=new Approval(f.approval.id(),f.binding,f.approval.selectionJson(),AdditionalConfigContract.canonical(evidence),f.approval.notBefore(),f.approval.expiresAt());
  assertThatThrownBy(()->f.service.approve(f.operator,id(6),changed)).hasMessage("C2_OPERATION_CONFLICT");
  assertThatThrownBy(()->f.service.approve(f.operator,id(7),changed)).hasMessage("C2_APPROVAL_ID_REUSE");assertThat(f.repo.events).hasSize(1);f.preserved();
 }
 @Test void missingLicenseEvidenceOrDifferentArtifactRejectBeforeWriterOrStorage()throws Exception{
  var f=new F();ObjectNode e=(ObjectNode)f.auth.json.readTree(f.approval.evidenceJson());e.remove("license");
  var missing=new Approval(id(9),f.binding,f.approval.selectionJson(),AdditionalConfigContract.canonical(e),f.approval.notBefore(),f.approval.expiresAt());
  assertThatThrownBy(()->f.service.approve(f.operator,id(8),missing)).hasMessage("C2_APPROVAL_EVIDENCE_REQUIRED");
  e=(ObjectNode)f.auth.json.readTree(f.approval.evidenceJson());String h=f.selection.path("verified_artifact_sha256").asText();
  ((ObjectNode)e.path("artifact")).put("sha256",(h.charAt(0)=='0'?'1':'0')+h.substring(1));
  var wrong=new Approval(id(9),f.binding,f.approval.selectionJson(),AdditionalConfigContract.canonical(e),f.approval.notBefore(),f.approval.expiresAt());
  assertThatThrownBy(()->f.service.approve(f.operator,id(8),wrong)).hasMessage("C2_APPROVAL_EVIDENCE_REQUIRED");assertThat(f.authCalls).isZero();assertThat(f.repo.approvals).isEmpty();f.preserved();
 }
 @Test void preparationAssociationAndAuthenticatedObservationPreserveOriginals()throws Exception{
  var f=new F();f.approve();var l=f.bind();var before=Map.copyOf(f.db.receipts);assertThat(f.bind()).isEqualTo(l);var o=f.read();
  assertThat(o.preparation()).isEqualTo(l);assertThat(o.approvalRevision()).isEqualTo(1);assertThat(hash(o.approvalOriginal())).isEqualTo(o.approvalSha256());
  assertThat(o.expiresAt()).isEqualTo(Instant.ofEpochMilli(f.source.expiresAt()));
  assertThat(o.selectionJson()).isEqualTo(f.approval.selectionJson());assertThat(f.db.receipts).isEqualTo(before);assertThat(f.repo.links).hasSize(1);f.preserved();
 }
 @Test void wrongPreparationHashRollsBackReceiptAndLink()throws Exception{
  var f=new F();f.approve();var s=f.source;f.source=new AmvpP1ServerConnection.SourceRead(s.sourceRef(),1,s.raw(),"0".repeat(64),s.expiresAt(),s.bindingId(),1,s.executorId());
  assertThatThrownBy(f::bind).hasMessage("C2_PREPARATION_CONFLICT");assertThat(f.repo.links).isEmpty();assertThat(f.db.receipts).isEmpty();assertThat(f.repo.events).hasSize(1);f.preserved();
 }
 @Test void ownerChangeDuringAssociationRollsBackWithoutDeletingObligations()throws Exception{
  var f=new F();f.approve();f.onSource=()->f.db.active=false;
  assertThatThrownBy(f::bind).isInstanceOf(RuntimeException.class);assertThat(f.repo.links).isEmpty();assertThat(f.db.receipts).isEmpty();f.preserved();
 }
 @Test void revokedScopeRejectsReaderButKeepsReceiptLinkAndEventHistory()throws Exception{
  var f=new F();f.approve();f.bind();var receipts=Map.copyOf(f.db.receipts);var links=Map.copyOf(f.repo.links);
  assertThatThrownBy(()->f.service.revoke(f.operator,id(7),id(3),2,"test only")).hasMessage("C2_REVISION_CONFLICT");assertThat(f.repo.events).hasSize(1);
  var r=f.service.revoke(f.operator,id(7),id(3),1,"test only");assertThat(r.revision()).isEqualTo(2);
  assertThat(f.service.revoke(f.operator,id(7),id(3),1,"test only")).isEqualTo(r);
  assertThatThrownBy(f::read).hasMessage("C2_CAPABILITY_UNCONFIRMED");assertThat(f.repo.events).hasSize(2);assertThat(f.db.receipts).isEqualTo(receipts);assertThat(f.repo.links).isEqualTo(links);f.preserved();
 }
 @Test void oldOwnerRevocationIsNegativeOnlyAndNeverReopensApproval()throws Exception{
  var f=new F();f.approve();f.db.user=2;f.db.active=false;
  assertThat(f.service.revoke(f.operator,id(7),id(3),1,"old scope retirement").revision()).isEqualTo(2);
  assertThatThrownBy(f::selected).isInstanceOf(RuntimeException.class);assertThat(f.db.receipts).isEmpty();f.preserved();
 }
 @Test void exactExpiryNoDefaultTtlAndNoClockTolerance()throws Exception{
  var f=new F();f.approve();f.time.value=f.approval.expiresAt().minusNanos(1);assertThat(f.selected()).isEqualTo(f.selection);
  f.time.value=f.approval.expiresAt();assertThatThrownBy(f::selected).hasMessage("C2_CAPABILITY_UNCONFIRMED");
  f.time.value=f.time.value.plusNanos(1);assertThatThrownBy(f::selected).hasMessage("C2_CAPABILITY_UNCONFIRMED");assertThat(f.repo.events).hasSize(1);
  var missing=new Approval(id(8),f.binding,f.approval.selectionJson(),f.approval.evidenceJson(),null,f.approval.expiresAt());assertThatThrownBy(()->f.service.approve(f.operator,id(9),missing)).hasMessage("C2_EXPLICIT_LIFETIME_REQUIRED");
 }
 @Test void missingMemberPreparationOrProfileProviderDefaultsToReject()throws Exception{
  var f=new F();f.approve();f.bind();
  assertThatThrownBy(()->f.build(true,false,true).readPreparationApproval(f.member,id(2),id(4),1,"ADDITIONAL_CONTENT")).hasMessage("C2_READER_UNAUTHENTICATED");
  assertThatThrownBy(()->f.build(true,true,false).readPreparationApproval(f.member,id(2),id(4),1,"ADDITIONAL_CONTENT")).hasMessage("C2_PREPARATION_UNCONFIRMED");
  assertThatThrownBy(()->f.repo.own(false,tx->{f.authority().verifyContentProfiles(f.binding,f.auth.obj(),f.selection);return null;})).hasMessage("C2_PROFILE_UNCONFIRMED");f.preserved();
 }
 @Test void changedCreationDigestAndCurrentVersionRejectWithoutAlteringStoredLink()throws Exception{
  var f=new F();f.approve();f.bind();var links=Map.copyOf(f.repo.links);var s=f.source;ObjectNode raw=(ObjectNode)f.auth.json.readTree(s.raw());raw.put("requestDigest",hash("OTHER_CREATION"));String bytes=AdditionalConfigContract.canonical(raw);
  f.source=new AmvpP1ServerConnection.SourceRead(s.sourceRef(),1,bytes,hash(bytes),s.expiresAt(),s.bindingId(),1,s.executorId());
  assertThatThrownBy(f::read).hasMessage("C2_APPROVAL_LINK_CONFLICT");
  assertThatThrownBy(()->f.service.readPreparationApproval(f.member,id(2),id(4),2,"ADDITIONAL_CONTENT")).hasMessage("C2_APPROVAL_LINK_STALE");assertThat(f.repo.links).isEqualTo(links);f.preserved();
 }
 @Test void jdbcEnlistmentRejectsAbsentDatasourceAndUnknownOuterWithoutSql()throws Exception{
  var f=new F();var jdbc=new AmvpC2JdbcRepository(f.db,f.repo.manager,f.auth.json);
  assertThatThrownBy(()->jdbc.enlisted(false,tx->null)).hasMessage("C2_STORE_UNCONFIRMED");
  assertThatThrownBy(()->f.repo.own(false,tx->jdbc.own(false,x->null))).hasMessage("C2_STORE_UNCONFIRMED");
  assertThatThrownBy(()->f.repo.own(false,tx->jdbc.enlisted(false,x->null))).hasMessage("C2_STORE_UNCONFIRMED");f.preserved();
 }
 @Test void coreUnsafeSourceVersionRejectsBeforeAnyReaderOrRegistryMutation()throws Exception{
  var f=new F();assertThatThrownBy(()->f.service.readPreparationApproval(f.member,id(2),id(4),Long.MAX_VALUE,"ADDITIONAL_CONTENT")).hasMessage("C2_SOURCE_VERSION_INVALID");
  assertThat(f.repo.events).isEmpty();assertThat(f.db.receipts).isEmpty();f.preserved();
 }
 public static void main(String[] args)throws Exception{
  int passed=0;var methods=Arrays.stream(AmvpC2RegistryLocalTest.class.getDeclaredMethods()).filter(m->m.isAnnotationPresent(Test.class)).sorted(Comparator.comparing(java.lang.reflect.Method::getName)).toList();
  for(var m:methods){try{m.invoke(new AmvpC2RegistryLocalTest());System.out.println("PASS "+m.getName());passed++;}
   catch(java.lang.reflect.InvocationTargetException e){System.out.println("FAIL "+m.getName());e.getCause().printStackTrace();System.exit(1);}}
  System.out.println("LOCAL_ASSERTION_HARNESS PASS="+passed+" FAIL=0 SKIP=0; synthetic auth/SQL only; NOT a JUnit platform or real DB/HTTP run");
 }
}
