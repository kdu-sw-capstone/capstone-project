package kr.ac.kdu.focurve;
import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.transaction.support.TransactionTemplate;
import static org.junit.jupiter.api.Assertions.*;
import static kr.ac.kdu.focurve.AmvpC2Registry.*;
import static kr.ac.kdu.focurve.AmvpC2RegistryLocalTest.id;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.*;
import static kr.ac.kdu.focurve.MemberAuth.*;
/** Real MemberAuth/registry/prepared Receipt code; SQL, operator and evidence are explicit fixtures. */
class AmvpC2AuthenticatedCapabilityBridgeTest {
 static class Db extends AmvpC2RegistryLocalTest.Db {
  boolean token=true,denyFinal=false;int tokenReads,writes;Runnable onToken;
  @Override public List<Map<String,Object>> queryForList(String sql,Object...args){
   if(sql.contains("FROM extension_tokens")){tokenReads++;if(onToken!=null){var f=onToken;onToken=null;f.run();}
    if(!token||user!=1||denyFinal&&tokenReads>=2||!hash("synthetic-extension-only").equals(args[0]))return List.of();
    return List.of(Map.of("user_id",1L,"executor_id",id(2).toString()));}
   if(sql.contains("FROM extension_installations"))return List.of(Map.of("id",id(2).toString(),"current_user_id",user));
   if(sql.contains("FROM amvp_capability_receipts")){var row=receipts.get(args[0]);return row!=null&&(args.length==1||Objects.equals(args[1],row.get("owner_binding_id")))?List.of(row):List.of();}
   return super.queryForList(sql,args);
  }
  @Override public int update(String sql,Object...args){writes++;return super.update(sql,args);}
 }
 static class Memory extends AmvpC2RegistryLocalTest.Memory {
  final javax.sql.DataSource ownedSource;
  Memory(Db db){super(db);ownedSource=db.getDataSource();}
  @Override public <T>T own(boolean write,java.util.function.Function<Tx,T> work){return super.own(write,tx->{
   org.springframework.transaction.support.TransactionSynchronizationManager.bindResource(ownedSource,new Object());
   try{return work.apply(tx);}finally{org.springframework.transaction.support.TransactionSynchronizationManager.unbindResource(ownedSource);}
  });}
 }
 static class F {
  final AmvpC2RegistryLocalTest.Time time=new AmvpC2RegistryLocalTest.Time();final Db db=new Db();
  final MemberAuth auth=new MemberAuth(db,new ObjectMapper(),"https://fixture.invalid",Base64.getEncoder().encodeToString(new byte[32]),"");
  final Memory repo=memory(db);
  static Memory memory(Db db){db.setDataSource(org.mockito.Mockito.mock(javax.sql.DataSource.class));return new Memory(db);}
  final Binding binding=new Binding(id(1).toString(),id(2).toString(),1,1);final Object operator=new Object();
  final ObjectNode selection,content;final Approval approval;final AmvpC2Registry registry;final AmvpC2AuthenticatedCapabilityBridge bridge;int profileCalls;
  Runnable onProfile;String profileObserved;
  F(boolean operatorEnabled,boolean profileEnabled,boolean selectedFeature)throws Exception{
   this(operatorEnabled,profileEnabled,selectedFeature,ignored->{});
  }
  F(boolean operatorEnabled,boolean profileEnabled,boolean selectedFeature,java.util.function.Consumer<ObjectNode> prepareSelection)throws Exception{
   var examples=auth.json.readTree(getClass().getResourceAsStream("/amvp/rc2/examples.json")).path("definitions");
   selection=(ObjectNode)examples.path("CapabilitySelection").deepCopy();selection.put("executor_id",binding.executor()).put("owner_binding_id",binding.id()).put("owner_epoch",1).put("expires_at",utc(time.value.plusSeconds(600)));
   selection.putArray("selected_feature_ids");if(selectedFeature)selection.withArray("selected_feature_ids").add("YT-03");
   content=(ObjectNode)examples.path("ContentConfig").deepCopy();content.withArray("features").addObject().put("feature_id","YT-03").put("enabled",true).put("required",true);
   prepareSelection.accept(selection);
   var evidence=auth.obj("artifact",auth.obj("sha256",selection.path("verified_artifact_sha256"),"proof","SYNTHETIC_ONLY"),"license",auth.obj("proof","SYNTHETIC_ONLY"),"profiles",auth.obj("proof","SYNTHETIC_ONLY"));
   approval=new Approval(id(3),binding,AdditionalConfigContract.canonical(selection),AdditionalConfigContract.canonical(evidence),time.value.minusSeconds(30),time.value.plusSeconds(600));
   registry=new AmvpC2Registry(auth,repo,time,operatorEnabled?(t,a,h)->{if(t!=operator)throw deny("C2_WRITER_UNAUTHENTICATED");return new Writer("SYNTHETIC_OPERATOR",RESPONSIBLE,a,h,time.value.minusSeconds(1),time.value.plusSeconds(60));}:null,null,null,
    profileEnabled?(b,c,s,raw)->{profileCalls++;profileObserved=AdditionalConfigContract.canonical(c);assertEquals(selection,s);assertEquals(approval.evidenceJson(),raw);if(onProfile!=null)onProfile.run();}:null);
   bridge=new AmvpC2AuthenticatedCapabilityBridge(auth,registry,time);
  }
  F()throws Exception{this(true,true,true);}
  void approve(){registry.approve(operator,id(6),approval);}
  MockHttpServletRequest request(){var r=new MockHttpServletRequest();r.addHeader("Authorization","Bearer synthetic-extension-only");return r;}
  ObjectNode record(){return bridge.recordVerified(request(),id(2),"ADDITIONAL_CONTENT");}
  ObjectNode read(){return bridge.readVerified(request(),id(2),"ADDITIONAL_CONTENT");}
  void preserved(){assertEquals(Map.of("cleanup_pending",true,"restore",List.of("original"),"outbox",List.of("unacked")),repo.obligations);}
 }
 @Test void unsupportedEnabledFeatureRejectsBeforeProfileVerifier()throws Exception{
  var f=new F(true,true,false);f.approve();f.record();
  assertThrows(Failure.class,()->f.bridge.verifyContentProfiles(f.request(),id(2),f.content));assertEquals(0,f.profileCalls);f.preserved();
 }
 @Test void actualEAuthenticationIsRequiredAndCannotSupplyApproval()throws Exception{
  var f=new F(false,false,true);var absent=new MockHttpServletRequest();absent.setCookies(new jakarta.servlet.http.Cookie("FOCURVE_WEB","synthetic"));
  assertEquals(401,assertThrows(Failure.class,()->f.bridge.recordVerified(absent,id(2),"ADDITIONAL_CONTENT")).status);assertEquals(0,f.db.tokenReads);
  assertThrows(RuntimeException.class,f::record);assertTrue(f.repo.approvals.isEmpty());assertTrue(f.db.receipts.isEmpty());
  assertEquals(403,assertThrows(Failure.class,()->f.bridge.readVerified(f.request(),id(9),"ADDITIONAL_CONTENT")).status);f.preserved();
 }
 @Test void readNeverMintsReceiptAndExplicitWriterThenReadUsesSameImmutableSelection()throws Exception{
  var f=new F();f.approve();assertThrows(RuntimeException.class,f::read);assertEquals(0,f.db.writes);
  var saved=f.record();assertEquals(f.selection,saved);assertEquals(1,f.db.writes);var receipt=new HashMap<>(f.db.receipts);
  var response=f.read();response.put("verification_ref","caller-mutated");assertEquals(f.selection,f.read());assertEquals(receipt,f.db.receipts);assertEquals(1,f.db.writes);assertEquals(1,f.repo.events.size());f.preserved();
 }
 @Test void focusControlReceiptRequiresPriorApprovalAndExactInstallation()throws Exception{
  var f=new F();var stream="FOCUS_CONTROL";
  assertEquals("AMVP_FOCUS_CONTROL_1",f.selection.path("selected").path(stream).asText());
  assertThrows(RuntimeException.class,()->f.bridge.recordVerified(f.request(),id(2),stream));
  assertTrue(f.db.receipts.isEmpty());
  f.approve();
  assertThrows(RuntimeException.class,()->f.bridge.readVerified(f.request(),id(2),stream));
  assertTrue(f.db.receipts.isEmpty());
  assertEquals(f.selection,f.bridge.recordVerified(f.request(),id(2),stream));
  assertEquals(f.selection,f.bridge.readVerified(f.request(),id(2),stream));
  assertEquals(403,assertThrows(Failure.class,()->f.bridge.readVerified(f.request(),id(9),stream)).status);
  f.registry.revoke(f.operator,id(7),id(3),1,"synthetic revocation");
  assertThrows(RuntimeException.class,()->f.bridge.readVerified(f.request(),id(2),stream));
  assertEquals(1,f.db.writes);assertEquals(1,f.db.receipts.size());f.preserved();
 }
 @Test void finalTokenRevocationRollsBackNewReceipt()throws Exception{
  var f=new F();f.approve();f.db.denyFinal=true;
  assertEquals(401,assertThrows(Failure.class,f::record).status);assertTrue(f.db.receipts.isEmpty());assertEquals(1,f.db.writes);assertEquals(1,f.repo.approvals.size());assertEquals(1,f.repo.events.size());f.preserved();
 }
 @Test void registryRevocationRejectsCurrentReadButRetainsHistoricalReceiptAndObligations()throws Exception{
  var f=new F();f.approve();f.record();var receipt=new HashMap<>(f.db.receipts);
  f.registry.revoke(f.operator,id(7),id(3),1,"synthetic revocation");assertThrows(RuntimeException.class,f::read);
  assertEquals(State.REVOKED,f.repo.approvals.get(id(3)).state());assertEquals(2,f.repo.approvals.get(id(3)).revision());assertEquals(receipt,f.db.receipts);f.preserved();
 }
 @Test void missingProfileProofDeniesButExplicitFixtureProofIsBoundAndInputFrozenBeforeAuth()throws Exception{
  var denied=new F(true,false,true);denied.approve();denied.record();assertThrows(RuntimeException.class,()->denied.bridge.verifyContentProfiles(denied.request(),id(2),denied.content));denied.preserved();
  var f=new F();f.approve();f.record();String original=AdditionalConfigContract.canonical(f.content);f.db.onToken=()->f.content.withArray("features").removeAll();
  f.bridge.verifyContentProfiles(f.request(),id(2),f.content);assertEquals(original,f.profileObserved);assertEquals(1,f.profileCalls);assertEquals(1,f.db.writes);f.preserved();
 }
 @Test void revocationDuringProfileLookupRejectsWithoutDeletingReceipt()throws Exception{
  var f=new F();f.approve();f.record();var receipt=new HashMap<>(f.db.receipts);f.onProfile=()->{var before=f.repo.approvals.get(id(3));f.repo.approvals.put(id(3),new Entry(before.approval(),before.original(),before.sha256(),2,State.REVOKED,before.eventSha256()));};
  assertThrows(RuntimeException.class,()->f.bridge.verifyContentProfiles(f.request(),id(2),f.content));assertEquals(receipt,f.db.receipts);f.preserved();
 }
 @Test void ownerTransferExpiryAndUnknownOuterTransactionStillDeny()throws Exception{
  var f=new F();f.approve();f.record();var receipt=new HashMap<>(f.db.receipts);f.db.user=2;assertThrows(Failure.class,f::read);f.db.user=1;
  f.time.value=f.time.value.plusSeconds(601);assertThrows(RuntimeException.class,f::read);assertEquals(receipt,f.db.receipts);
  assertThrows(RuntimeException.class,()->new TransactionTemplate(f.repo.manager).execute(s->f.read()));f.preserved();
 }
 @Test void differentAuthenticationSourceCannotWriteThroughAnotherRegistryTransaction()throws Exception{
  var f=new F();f.approve();var otherDb=new Db();
  var foreignAuth=new MemberAuth(otherDb,new ObjectMapper(),"https://fixture.invalid",Base64.getEncoder().encodeToString(new byte[32]),"");
  var mixed=new AmvpC2AuthenticatedCapabilityBridge(foreignAuth,f.registry,f.time);
  assertThrows(RuntimeException.class,()->mixed.recordVerified(f.request(),id(2),"ADDITIONAL_CONTENT"));
  assertTrue(otherDb.receipts.isEmpty());assertTrue(f.db.receipts.isEmpty());f.preserved();
 }

 @Test void authenticationDataSourceMustBeEnlistedBeforeAnyQueryOrReceiptWrite()throws Exception{
  var f=new F();f.approve();f.db.setDataSource(org.mockito.Mockito.mock(javax.sql.DataSource.class));
  assertThrows(RuntimeException.class,f::record);assertEquals(0,f.db.tokenReads);assertEquals(0,f.db.writes);assertTrue(f.db.receipts.isEmpty());f.preserved();
 }

}
