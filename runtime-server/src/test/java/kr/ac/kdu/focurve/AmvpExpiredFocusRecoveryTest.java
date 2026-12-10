package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Instant;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.Binding;
import static kr.ac.kdu.focurve.MemberAuth.*;

class AmvpExpiredFocusRecoveryTest {
 private final ObjectMapper json=new ObjectMapper();
 private final Instant expiry=Instant.parse("2026-11-23T02:00:00Z");
 private final Binding binding=new Binding("binding","executor",7,2);
 private final Identity executor=new Identity(7,"executor");
 private final ObjectNode ref=json.createObjectNode().put("session_id","session");
 private final ObjectNode frozen=json.createObjectNode().set("focus_ref",ref);
 private final ObjectNode issued=json.createObjectNode().put("owner_binding_id",binding.id())
  .put("executor_id",binding.executor()).put("owner_epoch",binding.epoch())
  .put("capability_receipt_id","capability").put("execute_before",expiry.toString());
 private final ObjectNode state=json.createObjectNode().put("state","ENDED")
  .put("runtime_policy_unchanged",true).put("operation_id","operation").set("focus_ref",ref);
 private final String evidence="a".repeat(64);

 AmvpExpiredFocusRecoveryTest(){
  issued.putObject("command").put("action","END").put("operation_id","operation").set("focus_ref",ref);
 }

 private AmvpExpiredFocusRecovery.Released proof(long generation,Instant observed,boolean absent,boolean unchanged){
  return new AmvpExpiredFocusRecovery.Released(binding,"operation","capability",generation,
    hash(AdditionalConfigContract.canonical(issued)),hash(AdditionalConfigContract.canonical(frozen)),
    "receipt",observed,evidence,state,absent,unchanged);
 }

 private void verify(Identity identity,AmvpExpiredFocusRecovery.Released proof){
  var receipt=new AmvpCadenceControl.Receipt("receipt",9,1,expiry.plusSeconds(1),state,frozen,evidence);
  AmvpExpiredFocusRecovery.verify(identity,binding,issued,frozen,receipt,proof,expiry.plusSeconds(2));
 }

 @Test void verifiesExactEndAfterCommandDeadline(){
  assertDoesNotThrow(()->verify(executor,proof(9,expiry.plusSeconds(1),true,true)));
 }

 @Test void rejectsWrongInstallationAndActorGeneration(){
  var proof=proof(9,expiry.plusSeconds(1),true,true);
  assertEquals(403,assertThrows(Failure.class,()->verify(new Identity(7,"other"),proof)).status);
  assertEquals(409,assertThrows(Failure.class,()->verify(executor,proof(10,expiry.plusSeconds(1),true,true))).status);
 }

 @Test void requiresObservedReleaseAndPreservation(){
  assertThrows(Failure.class,()->verify(executor,null));
  assertThrows(Failure.class,()->verify(executor,proof(9,expiry,true,true)));
  assertThrows(Failure.class,()->verify(executor,proof(9,expiry.plusSeconds(1),false,true)));
  assertThrows(Failure.class,()->verify(executor,proof(9,expiry.plusSeconds(1),true,false)));
  ((ObjectNode)issued.get("command")).put("action","PAUSE");
  assertThrows(Failure.class,()->verify(executor,proof(9,expiry.plusSeconds(1),true,true)));
 }
}
