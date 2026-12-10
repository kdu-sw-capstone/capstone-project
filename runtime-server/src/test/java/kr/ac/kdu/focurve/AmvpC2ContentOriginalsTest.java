package kr.ac.kdu.focurve;
import org.junit.jupiter.api.Test;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
import static kr.ac.kdu.focurve.AmvpC2Registry.*;
import static kr.ac.kdu.focurve.AmvpC2RegistryLocalTest.id;
import static kr.ac.kdu.focurve.MemberAuth.*;
class AmvpC2ContentOriginalsTest {
 @Test void qualifiedOriginalsAreExactImmutableReadOnlyPair()throws Exception{
  var f=new AmvpC2AuthenticatedCapabilityBridgeTest.F();f.approve();f.record();var receipts=new HashMap<>(f.db.receipts);int writes=f.db.writes;
  var value=f.bridge.readContentOriginals(f.request(),id(2),f.content);
  assertEquals(f.approval.selectionJson(),value.selectionJson());assertEquals(f.approval.evidenceJson(),value.profileEvidenceJson());
  assertEquals(f.repo.approvals.get(id(3)).original(),value.approvalOriginal());assertEquals(hash(value.approvalOriginal()),value.approvalSha256());
  assertEquals(1,value.approvalRevision());assertEquals(f.approval.expiresAt(),value.expiresAt());assertEquals(1,f.profileCalls);
  assertEquals(receipts,f.db.receipts);assertEquals(writes,f.db.writes);assertEquals(1,f.repo.events.size());f.preserved();
 }
 @Test void absentReceiptAndMissingTrustedProfileVerifierDenyWithoutMinting()throws Exception{
  var missing=new AmvpC2AuthenticatedCapabilityBridgeTest.F();missing.approve();assertThrows(RuntimeException.class,()->missing.bridge.readContentOriginals(missing.request(),id(2),missing.content));assertEquals(0,missing.db.writes);missing.preserved();
  var f=new AmvpC2AuthenticatedCapabilityBridgeTest.F(true,false,true);f.approve();f.record();var receipts=new HashMap<>(f.db.receipts);
  assertThrows(RuntimeException.class,()->f.bridge.readContentOriginals(f.request(),id(2),f.content));assertEquals(receipts,f.db.receipts);f.preserved();
 }
 @Test void profileCallbackRevisionChangeRejectsEvenEqualActiveSelection()throws Exception{
  var f=new AmvpC2AuthenticatedCapabilityBridgeTest.F();f.approve();f.record();var receipts=new HashMap<>(f.db.receipts);
  f.onProfile=()->{var e=f.repo.approvals.get(id(3));f.repo.approvals.put(id(3),new Entry(e.approval(),e.original(),e.sha256(),2,State.ACTIVE,e.eventSha256()));};
  assertThrows(RuntimeException.class,()->f.bridge.readContentOriginals(f.request(),id(2),f.content));assertEquals(receipts,f.db.receipts);f.preserved();
 }
 @Test void finalAuthenticationCallbackRevisionChangeAlsoRejects()throws Exception{
  var f=new AmvpC2AuthenticatedCapabilityBridgeTest.F();f.approve();f.record();var receipts=new HashMap<>(f.db.receipts);
  f.onProfile=()->f.db.onToken=()->{var e=f.repo.approvals.get(id(3));f.repo.approvals.put(id(3),new Entry(e.approval(),e.original(),e.sha256(),2,State.ACTIVE,e.eventSha256()));};
  assertThrows(RuntimeException.class,()->f.bridge.readContentOriginals(f.request(),id(2),f.content));assertEquals(receipts,f.db.receipts);f.preserved();
 }
 @Test void tokenOwnerExpiryChangesAndExecutorMismatchDeny()throws Exception{
  for(int mode=0;mode<3;mode++){
   var f=new AmvpC2AuthenticatedCapabilityBridgeTest.F();f.approve();f.record();var receipts=new HashMap<>(f.db.receipts);final int m=mode;
   f.onProfile=()->{if(m==0)f.db.token=false;else if(m==1)f.db.user=2;else f.time.value=f.time.value.plusSeconds(601);};
   assertThrows(RuntimeException.class,()->f.bridge.readContentOriginals(f.request(),id(2),f.content));assertEquals(receipts,f.db.receipts);f.preserved();
  }
  var f=new AmvpC2AuthenticatedCapabilityBridgeTest.F();f.approve();f.record();assertEquals(403,assertThrows(Failure.class,()->f.bridge.readContentOriginals(f.request(),id(9),f.content)).status);assertEquals(0,f.profileCalls);f.preserved();
 }
 @Test void contentIsFrozenBeforeAuthenticationAndUnsupportedFeatureDenied()throws Exception{
  var f=new AmvpC2AuthenticatedCapabilityBridgeTest.F();f.approve();f.record();var expected=AdditionalConfigContract.canonical(f.content);f.db.onToken=()->f.content.withArray("features").removeAll();
  f.bridge.readContentOriginals(f.request(),id(2),f.content);assertEquals(expected,f.profileObserved);f.preserved();
  var unsupported=new AmvpC2AuthenticatedCapabilityBridgeTest.F(true,true,false);unsupported.approve();unsupported.record();assertThrows(Failure.class,()->unsupported.bridge.readContentOriginals(unsupported.request(),id(2),unsupported.content));assertEquals(0,unsupported.profileCalls);unsupported.preserved();
 }
}
