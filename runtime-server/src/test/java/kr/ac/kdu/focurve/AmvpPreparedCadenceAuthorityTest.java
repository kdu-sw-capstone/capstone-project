package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.Binding;
import static kr.ac.kdu.focurve.AmvpPreparedCadenceAuthority.*;
import static kr.ac.kdu.focurve.MemberAuth.*;

class AmvpPreparedCadenceAuthorityTest {
 private static final Instant NOW=Instant.parse("2026-11-23T02:00:00Z");
 private static final String SESSION="00000000-0000-4000-8000-000000000001";
 private static final String OPERATION="00000000-0000-4000-8000-000000000002";
 private static final String CAPABILITY="00000000-0000-4000-8000-000000000003";
 private static final String RECEIPT="00000000-0000-4000-8000-000000000004";
 private static final String EVIDENCE="a".repeat(64);

 private static String sha(ObjectNode node) {return hash(AdditionalConfigContract.canonical(node));}

 private static final class Fixture {
  final ObjectMapper json=new ObjectMapper();
  final Binding binding=new Binding("binding","executor",7,2);
  final Identity executor=new Identity(7,"executor");
  final AmvpBridgeSupport support=mock(AmvpBridgeSupport.class);
  final ProtectedSource source=mock(ProtectedSource.class);
  final AmvpPreparedCadenceAuthority authority=new AmvpPreparedCadenceAuthority(support,source,Clock.fixed(NOW,ZoneOffset.UTC));
  final ObjectNode ref=json.createObjectNode().put("session_id",SESSION);
  final ObjectNode frozen=json.createObjectNode().set("focus_ref",ref);
  final ObjectNode initial=json.createObjectNode().set("focus_ref",ref);
  final ObjectNode state=json.createObjectNode().put("state","PAUSED");
  final ObjectNode issued=json.createObjectNode().put("owner_binding_id",binding.id()).put("executor_id",binding.executor())
    .put("owner_epoch",binding.epoch()).put("capability_receipt_id",CAPABILITY);
  final Prepared prepared=new Prepared(binding,CAPABILITY,sha(frozen),9,NOW.plusSeconds(40),initial);
  final AmvpCadenceControl.Receipt receipt;
  final Observation observation;

  Fixture(){
   initial.put("state","STARTING");
   state.set("focus_ref",ref);
   issued.putObject("command").put("operation_id",OPERATION).set("focus_ref",ref);
   when(support.capability(executor,binding,"FOCUS_CONTROL"))
     .thenReturn(json.createObjectNode().put("capability_receipt_id",CAPABILITY));
   when(source.current(binding,SESSION)).thenReturn(prepared);
   receipt=new AmvpCadenceControl.Receipt(RECEIPT,9,1,NOW,frozenState(),frozen,EVIDENCE);
   observation=new Observation(binding,CAPABILITY,sha(issued),RECEIPT,9,NOW,EVIDENCE,frozenState());
  }
  private ObjectNode frozenState(){return state.deepCopy();}
  void verifyReceipt(){authority.verify(executor,binding,issued,frozen,receipt);}
 }

 @Test void firstStartPassesOnlyTheVerifiedCapabilityToThePreparationSource() {
  var f=new Fixture();
  var owner=new Identity(7,null);
  when(f.support.capability(owner,f.binding,"FOCUS_CONTROL"))
    .thenReturn(f.json.createObjectNode().put("capability_receipt_id",CAPABILITY));
  doAnswer(call->{call.<ObjectNode>getArgument(2).removeAll();return null;})
    .when(f.source).prepareStart(eq(f.binding),eq(CAPABILITY),any(ObjectNode.class),isNull());
  f.authority.prepareStart(owner,f.binding,f.frozen);
  verify(f.source).prepareStart(eq(f.binding),eq(CAPABILITY),any(ObjectNode.class),isNull());
  assertEquals(SESSION,f.frozen.path("focus_ref").path("session_id").asText());
  assertEquals(403,assertThrows(Failure.class,
    ()->f.authority.prepareStart(f.executor,f.binding,f.frozen)).status);
 }

 @Test void admitsExactOriginalAndChecksAuthenticObservation() {
  var f=new Fixture();
  var bootstrap=f.authority.inspect(f.executor,f.binding,f.frozen);
  assertEquals(9,bootstrap.generation());
  bootstrap.state().put("state","UNKNOWN");
  assertEquals("STARTING",f.initial.path("state").asText());
  when(f.source.observed(f.binding,SESSION,OPERATION)).thenReturn(f.observation);
  assertDoesNotThrow(f::verifyReceipt);
 }

 @Test void requiresCurrentPreparedProofAndValidatedExistingCapability() {
  var f=new Fixture();
  when(f.source.current(f.binding,SESSION)).thenReturn(null);
  assertEquals(503,assertThrows(Failure.class,()->f.authority.inspect(f.executor,f.binding,f.frozen)).status);
  when(f.source.current(f.binding,SESSION))
    .thenReturn(new Prepared(f.binding,"other",sha(f.frozen),9,NOW.plusSeconds(40),f.initial));
  assertEquals(409,assertThrows(Failure.class,()->f.authority.inspect(f.executor,f.binding,f.frozen)).status);
  when(f.source.current(f.binding,SESSION))
    .thenReturn(new Prepared(f.binding,CAPABILITY,sha(f.frozen),9,NOW,f.initial));
  assertEquals(503,assertThrows(Failure.class,()->f.authority.inspect(f.executor,f.binding,f.frozen)).status);
  assertEquals(403,assertThrows(Failure.class,()->f.authority.inspect(new Identity(7,"foreign"),f.binding,f.frozen)).status);
 }

 @Test void callerCompletionCannotReplaceOriginalOrOutliveItsGeneration() {
  var f=new Fixture();
  assertEquals(503,assertThrows(Failure.class,f::verifyReceipt).status);
  var mismatched=new Observation(f.binding,CAPABILITY,sha(f.issued),RECEIPT,9,NOW,"b".repeat(64),f.state);
  when(f.source.observed(f.binding,SESSION,OPERATION)).thenReturn(mismatched);
  assertEquals(409,assertThrows(Failure.class,f::verifyReceipt).status);
  when(f.source.observed(f.binding,SESSION,OPERATION)).thenAnswer(call->{
   when(f.source.current(f.binding,SESSION))
     .thenReturn(new Prepared(f.binding,CAPABILITY,sha(f.frozen),10,NOW.plusSeconds(40),f.initial));
   return f.observation;
  });
  assertEquals("STALE_OWNER",assertThrows(Failure.class,f::verifyReceipt).code);
 }

 @Test void expiredGenerationDoesNotTurnEndReceiptIntoRecoveryAuthority() {
  var f=new Fixture();
  f.issued.withObject("/command").put("action","END");
  when(f.source.current(f.binding,SESSION))
    .thenReturn(new Prepared(f.binding,CAPABILITY,sha(f.frozen),9,NOW,f.initial));
  assertEquals(503,assertThrows(Failure.class,f::verifyReceipt).status);
  verify(f.source,never()).observed(f.binding,SESSION,OPERATION);
 }
}
