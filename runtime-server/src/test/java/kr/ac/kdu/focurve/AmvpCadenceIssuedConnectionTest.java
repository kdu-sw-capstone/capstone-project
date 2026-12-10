package kr.ac.kdu.focurve;
import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.*;
import java.sql.Timestamp;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.transaction.*;
import org.springframework.transaction.support.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static kr.ac.kdu.focurve.MemberAuth.*;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.*;

/** Real E identity/scope/current locator/private read code; recording SQL and authority fixtures. */
class AmvpCadenceIssuedConnectionTest {
 static final String EX="00000000-0000-0000-0000-000000000001",B="00000000-0000-0000-0000-000000000002",S="00000000-0000-0000-0000-000000000003",OP="00000000-0000-0000-0000-000000000004",SN="00000000-0000-0000-0000-000000000005",CAP="00000000-0000-0000-0000-000000000006";
 static class Manager extends AbstractPlatformTransactionManager {
  protected Object doGetTransaction(){return new Object();}
  // The local fake does not model physical connection locks or SQL rollback.
  protected void doBegin(Object t,TransactionDefinition d){}
  protected void doCommit(DefaultTransactionStatus s){} protected void doRollback(DefaultTransactionStatus s){}
 }
 static class Data extends JdbcTemplate {
  final ObjectMapper json=new ObjectMapper();final Instant now=Instant.now().truncatedTo(java.time.temporal.ChronoUnit.MILLIS);
  boolean token=true,owner=true,revokeAfterRead=false,replaceAfterRead=false;int writes=0,identities=0,effectVerifications=0;boolean acceptReceipt=false;
  ObjectNode projectedState;
  Map<String,Object> savedReceipt;
  final ObjectNode ref,issued,frozen,selection,state;final Map<String,Object> run=new HashMap<>(),row=new HashMap<>(),outbox=new HashMap<>();
  Data(){
   ref=json.createObjectNode().put("session_id",S).put("snapshot_id",SN).put("snapshot_format","1.1").put("snapshot_sha256",hash("{}")).put("desired_revision",1);
   state=json.createObjectNode().put("operation_id",OP).put("state","PAUSING").put("confirmed_ms",60000).put("remaining_ms",120000).put("runtime_policy_unchanged",true).putNull("last_error_code");state.set("focus_ref",ref);
   frozen=json.createObjectNode().put("snapshot_raw","{}").putNull("attachment");frozen.set("focus_ref",ref);frozen.putObject("cadence").put("focus_minutes",25).putNull("deadline_at");
   issued=json.createObjectNode().put("stream","FOCUS_CONTROL").put("schema_version","AMVP_FOCUS_CONTROL_1").put("request_id",CAP).put("owner_binding_id",B).put("executor_id",EX).put("owner_epoch",7).put("capability_receipt_id",CAP).put("execute_before",utc(now.plusSeconds(5)));
   var cmd=issued.putObject("command").put("operation_id",OP).put("action","PAUSE").put("expected_version",3).putNull("attachment_id").putNull("duration_minutes");cmd.set("focus_ref",ref);
   selection=json.createObjectNode().put("negotiation_id",CAP).put("executor_id",EX).put("owner_binding_id",B).put("owner_epoch",7).put("result","SELECTED_VERIFIED").put("capability_receipt_id",CAP).put("verified_artifact_sha256",hash("fixture-artifact")).put("verification_ref","fixture-not-operational").put("expires_at",utc(now.plusSeconds(3600)));selection.putArray("selected_feature_ids");selection.putObject("selected").put("FOCUS_CONTROL","AMVP_FOCUS_CONTROL_1");
   run.put("last_receipt_seq",0L);
   run.putAll(Map.of("current_operation_id",OP,"version",4L,"owner_binding_id",B,"executor_id",EX,"owner_epoch",7L,"actor_generation",9L,"frozen_json",AdditionalConfigContract.canonical(frozen),"frozen_sha256",hash(AdditionalConfigContract.canonical(frozen)),"state_json",state.toString()));
   row.putAll(Map.of("operation_id",OP,"expected_version",3L,"command_json",issued.toString(),"execute_before",Timestamp.from(now.plusSeconds(5))));
   row.put("issued_at",Timestamp.from(now.minusSeconds(1)));
   row.put("response_json",state.toString());
   outbox.putAll(Map.of("item_id",OP,"owner_binding_id",B,"stream","FOCUS_CONTROL","state","CONTROL_EXPOSED","payload_json",AdditionalConfigContract.canonical(issued),"payload_sha256",hash(AdditionalConfigContract.canonical(issued))));
  }
  @Override public List<Map<String,Object>> queryForList(String sql,Object...args){
   if(sql.contains("FROM extension_tokens")){identities++;return token&&hash("fixture-only-not-a-token").equals(args[0])?List.of(Map.of("user_id",1L,"executor_id",EX)):List.of();}
   if(sql.contains("FROM focus_sessions"))return owner&&S.equals(args[0])&&((Number)args[1]).longValue()==1&&EX.equals(args[2])?List.of(Map.of("source_session_id",S,"policy_snapshot_id",SN,"executor_id",EX,"desired_revision",1L)):List.of();
   if(sql.contains("FROM extension_installations"))return List.of(Map.of("current_user_id",1L));
   if(sql.contains("FROM amvp_owner_bindings"))return List.of(Map.of("binding_id",B,"owner_epoch",7L));
   if(sql.contains("FROM amvp_capability_receipts"))return List.of(Map.of("expires_at",Timestamp.from(now.plusSeconds(3600)),"verified_artifact_sha256",selection.path("verified_artifact_sha256").asText(),"verification_ref","fixture-not-operational","selected_json",selection.path("selected").toString()));
   if(sql.contains("FROM amvp_focus_runs"))return List.of(run);
   if(sql.contains("FROM policy_snapshots"))return List.of(Map.of("payload",frozen.path("snapshot_raw").asText(),"payload_hash",ref.path("snapshot_sha256").asText(),"format_version",ref.path("snapshot_format").asText()));
   if(sql.contains("FROM amvp_focus_attachments"))return List.of();
   if(sql.contains("FROM amvp_focus_controls"))return OP.equals(args[0])?List.of(row):List.of();
   if(sql.contains("FROM amvp_focus_receipts"))return savedReceipt==null?List.of():List.of(savedReceipt);
   if(sql.contains("FROM amvp_outbox")){if(revokeAfterRead)token=false;if(replaceAfterRead)run.put("current_operation_id",CAP);return List.of(outbox);}
   throw new AssertionError("Unexpected read "+sql);
  }
  @Override public int update(String sql,Object...args){
   writes++;
   if(!acceptReceipt)throw new AssertionError("Read-only bridge must not write");
   if(sql.startsWith("INSERT INTO amvp_focus_receipts")){
    assertEquals(OP,args[1]);
    savedReceipt=Map.of("receipt_id",args[0],"operation_id",args[1],"receipt_seq",args[4],
      "state_json",args[5],"evidence_sha256",args[6],"observed_at",args[7],"projected",args[8]);
   }
   else if(sql.startsWith("UPDATE amvp_focus_runs SET last_receipt_seq"))assertEquals(1L,args[0]);
   else if(sql.startsWith("UPDATE amvp_focus_runs SET state_json")){
    try{projectedState=(ObjectNode)json.readTree((String)args[0]);}
    catch(com.fasterxml.jackson.core.JsonProcessingException error){throw new AssertionError(error);}
   }
   else throw new AssertionError("Unexpected write "+sql);
   return 1;
  }
 }
 static class Fixture {
  Data data=new Data();MemberAuth auth=new MemberAuth(data,data.json,"http://fixture.invalid",Base64.getEncoder().encodeToString(new byte[32]),"");
  Manager manager=new Manager();AmvpCadenceControl control;
  Fixture(){
   CapabilitySource caps=new CapabilitySource(){public ObjectNode verifiedSelection(Identity p,Binding b,String s){return data.selection.deepCopy();}public void verifyContentProfiles(Binding b,JsonNode c,ObjectNode s){throw new AssertionError("No content effect");}};
   var authority=new AmvpCadenceControl.Authority(){public AmvpCadenceControl.Bootstrap inspect(Identity p,Binding b,ObjectNode f){return new AmvpCadenceControl.Bootstrap(9,data.state.deepCopy());}public void verify(Identity p,Binding b,ObjectNode i,ObjectNode f,AmvpCadenceControl.Receipt r){if(!data.acceptReceipt)throw new AssertionError("No receipt/effect");
    data.effectVerifications++;
    assertEquals(data.issued,i);
    assertEquals(data.frozen,f);
    if(r.chromeOperation()==null)assertEquals(hash("verified fixture evidence"),r.evidenceSha());
    else assertEquals(hash(AdditionalConfigContract.canonical(r.chromeOperation().path("completion").path("evidence"))),r.evidenceSha());
   }};
   control=new AmvpCadenceControl(auth,manager,caps,authority,Clock.fixed(data.now,ZoneOffset.UTC));
  }
  MockHttpServletRequest request(){var r=new MockHttpServletRequest("GET","/private-not-registered");r.addHeader("Authorization","Bearer fixture-only-not-a-token");return r;}
  AmvpCadenceControl.IssuedSource read(){return AmvpCadenceIssuedBridge.prepare(auth,manager,control).readCurrent(request(),S,"PAUSE");}
 }
 @Test void authenticatedCurrentLocatorReadsExactOriginalWithoutWrites(){var f=new Fixture();var r=f.read();assertEquals(f.data.issued,r.issued());assertEquals(f.data.frozen,r.frozen());assertEquals(9,r.generation());assertEquals(4,r.currentVersion());assertEquals(3,r.issued().path("command").path("expected_version").asLong());assertTrue(f.data.identities>=3);assertEquals(0,f.data.writes);}
 @Test void webCookieNeverSubstitutesForEAndMissingProviderDenies(){var f=new Fixture();var r=f.request();r.removeHeader("Authorization");r.setCookies(new jakarta.servlet.http.Cookie("FOCURVE_WEB","fixture-only"));assertThrows(Failure.class,()->AmvpCadenceIssuedBridge.prepare(f.auth,f.manager,f.control).readCurrent(r,S,"PAUSE"));assertEquals(0,f.data.identities);assertThrows(Failure.class,()->AmvpCadenceIssuedBridge.prepare(f.auth,f.manager,null).readCurrent(f.request(),S,"PAUSE"));}
 @Test void foreignSessionAndWrongActionRejectWithoutReissuing(){var f=new Fixture();f.data.owner=false;assertThrows(Failure.class,f::read);f.data.owner=true;assertThrows(Failure.class,()->AmvpCadenceIssuedBridge.prepare(f.auth,f.manager,f.control).readCurrent(f.request(),S,"RESUME"));assertEquals(0,f.data.writes);}
 @Test void finalEReauthenticationRejectsRevokedFixture(){var f=new Fixture();f.data.revokeAfterRead=true;var error=assertThrows(Failure.class,f::read);assertEquals(401,error.status);assertEquals(0,f.data.writes);}
 @Test void replacedCurrentOperationRejectsBeforeReturn(){var f=new Fixture();f.data.replaceAfterRead=true;assertThrows(Failure.class,f::read);assertEquals(0,f.data.writes);}
 @Test void bodyQueryAndNonReadMethodRejectBeforeAuthentication(){var f=new Fixture();var b=AmvpCadenceIssuedBridge.prepare(f.auth,f.manager,f.control);for(String method:List.of("POST","PUT")){var r=f.request();r.setMethod(method);assertThrows(Failure.class,()->b.readCurrent(r,S,"PAUSE"));}var r=f.request();r.setContent("{}".getBytes());assertThrows(Failure.class,()->b.readCurrent(r,S,"PAUSE"));r.setContent(new byte[0]);r.setQueryString("operation_id=fake");assertThrows(Failure.class,()->b.readCurrent(r,S,"PAUSE"));assertEquals(0,f.data.identities);}
 @Test void expiredSourceResultCannotPassFinalAuthenticationBoundary(){var f=new Fixture();var issued=f.data.issued.deepCopy().put("execute_before",utc(Instant.EPOCH));var result=new AmvpCadenceControl.IssuedSource(issued,f.data.frozen.deepCopy(),9,4);var bridge=new AmvpCadenceIssuedBridge(f.auth,new TransactionTemplate(f.manager),(authenticate,session,action)->{authenticate.get();return result;});assertThrows(Failure.class,()->bridge.readCurrent(f.request(),S,"PAUSE"));assertEquals(0,f.data.writes);}
 @Test void completedReceiptRequiresExactExecutorAndOperation() {
  var f=new Fixture();
  var executor=new Identity(1L,EX);
  var notAnExecutor=assertThrows(Failure.class,()->f.control.receiveFromExecutor(
    ()->new Identity(1L,null),S,OP,(principal,binding,session,operation)->{
     fail("A Web principal may not read a Core result");return null;
    }));
  assertEquals(403,notAnExecutor.status);
  var missingSource=assertThrows(Failure.class,()->f.control.receiveFromExecutor(()->executor,S,OP,null));
  assertEquals(503,missingSource.status);
  var wrongOperation=assertThrows(Failure.class,()->f.control.receiveFromExecutor(
    ()->executor,S,OP,(principal,binding,session,operation)->{
     assertEquals(executor,principal);
     assertEquals(EX,binding.executor());
     assertEquals(S,session);
     assertEquals(OP,operation);
     return new AmvpCadenceControl.Receipt(CAP,9,1,f.data.now,
       f.data.state.deepCopy().put("operation_id",CAP),f.data.frozen,hash("fixture"));
    }));
  assertEquals("SOURCE_CONFLICT",wrongOperation.code);
  assertEquals(0,f.data.writes);
 }

 @Test void executorChangeDuringCoreReadPreventsReceiptProjection() {
  var f=new Fixture();
  var principal=new java.util.concurrent.atomic.AtomicReference<>(new Identity(1L,EX));
  var error=assertThrows(Failure.class,()->f.control.receiveFromExecutor(principal::get,S,OP,
    (identity,binding,session,operation)->{
     principal.set(new Identity(2L,EX));
     return new AmvpCadenceControl.Receipt(CAP,9,1,f.data.now,f.data.state,f.data.frozen,hash("fixture"));
    }));
  assertEquals(401,error.status);
  assertEquals(0,f.data.writes);
 }

 @Test void verifiedPauseProjectsAndAcknowledgesTheSameOperation() {
  var f=new Fixture();
  f.data.acceptReceipt=true;
  var receipt=new AmvpCadenceControl.Receipt(CAP,9,1,f.data.now,
    f.data.state.deepCopy().put("state","PAUSED"),f.data.frozen,hash("verified fixture evidence"));
  var ack=f.control.receiveFromExecutor(()->new Identity(1L,EX),S,OP,(identity,binding,session,operation)->receipt);
  assertEquals(1,f.data.effectVerifications);
  assertEquals(3,f.data.writes);
  assertEquals("PAUSED",f.data.projectedState.path("state").asText());
  assertEquals(S,ack.path("session_id").asText());
  assertEquals(OP,ack.path("operation_id").asText());
  assertTrue(ack.path("projected").asBoolean());
  assertFalse(ack.path("duplicate").asBoolean());
 }

}
