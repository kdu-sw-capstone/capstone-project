package kr.ac.kdu.focurve;

import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.Binding;
import static kr.ac.kdu.focurve.MemberAuth.Identity;
import static org.junit.jupiter.api.Assertions.*;

class AmvpFocusRecoveryRegistrationQueueTest {
 private static final Identity FIRST=new Identity(1,"first-executor");
 private static final Identity SECOND=new Identity(2,"second-executor");
 private static final Binding FIRST_BINDING=new Binding("first-binding",FIRST.executor(),FIRST.user(),1);
 private static final Binding SECOND_BINDING=new Binding("second-binding",SECOND.executor(),SECOND.user(),1);
 private static final Binding NEXT_EPOCH=new Binding("first-binding",FIRST.executor(),FIRST.user(),2);

 private static void waitAtGate(CountDownLatch gate){
  try{
   if(!gate.await(10,TimeUnit.SECONDS))throw new IllegalStateException("gate timed out");
  }catch(InterruptedException e){
   Thread.currentThread().interrupt();
   throw new IllegalStateException(e);
  }
 }

 @Test void distinctBindingsAndEpochsQueuedDuringOneWriteAreServedInOrder()throws Exception{
  var started=new CountDownLatch(1);
  var release=new CountDownLatch(1);
  var completed=new CountDownLatch(3);
  var calls=new CopyOnWriteArrayList<AmvpFocusRecoveryRegistrationQueue.Request>();
  var active=new AtomicInteger();
  var peak=new AtomicInteger();
  var queue=new AmvpFocusRecoveryRegistrationQueue(request->{
   peak.accumulateAndGet(active.incrementAndGet(),Math::max);
   try{
    calls.add(request);
    if(request.binding().equals(FIRST_BINDING)){
     started.countDown();
     waitAtGate(release);
    }
   }finally{
    active.decrementAndGet();
    completed.countDown();
   }
  });
  queue.submit(FIRST,FIRST_BINDING);
  try{
   assertTrue(started.await(5,TimeUnit.SECONDS));
   for(int i=0;i<40;i++)queue.submit(SECOND,SECOND_BINDING);
   queue.submit(FIRST,NEXT_EPOCH);
  }finally{release.countDown();}
  assertTrue(completed.await(5,TimeUnit.SECONDS));
  assertEquals(1,peak.get());
  assertEquals(List.of(new AmvpFocusRecoveryRegistrationQueue.Request(FIRST,FIRST_BINDING),
    new AmvpFocusRecoveryRegistrationQueue.Request(SECOND,SECOND_BINDING),
    new AmvpFocusRecoveryRegistrationQueue.Request(FIRST,NEXT_EPOCH)),calls);
 }

 @Test void inFlightFailureDoesNotLoseTheNextNotificationForThatScopeOrOtherScopes()throws Exception{
  var started=new CountDownLatch(1);
  var release=new CountDownLatch(1);
  var completed=new CountDownLatch(3);
  var calls=new CopyOnWriteArrayList<Binding>();
  var attempts=new AtomicInteger();
  var queue=new AmvpFocusRecoveryRegistrationQueue(request->{
   try{
    calls.add(request.binding());
    if(request.binding().equals(FIRST_BINDING)&&attempts.incrementAndGet()==1){
     started.countDown();
     waitAtGate(release);
     throw new IllegalStateException("registration temporarily unavailable");
    }
   }finally{completed.countDown();}
  });
  queue.submit(FIRST,FIRST_BINDING);
  try{
   assertTrue(started.await(5,TimeUnit.SECONDS));
   for(int i=0;i<40;i++)queue.submit(FIRST,FIRST_BINDING);
   queue.submit(SECOND,SECOND_BINDING);
  }finally{release.countDown();}
  assertTrue(completed.await(5,TimeUnit.SECONDS));
  assertEquals(List.of(FIRST_BINDING,FIRST_BINDING,SECOND_BINDING),calls);
 }

 @Test void registrySubmitsOnlyAfterCommitAndRetriesTheSameApprovedRegistrationAfterFailure()throws Exception{
  var fixture=new AmvpC2AuthenticatedCapabilityBridgeTest.F();
  fixture.approve();
  var principal=new Identity(fixture.binding.user(),fixture.binding.executor());
  var firstAttempt=new CountDownLatch(1);
  var release=new CountDownLatch(1);
  var successful=new CountDownLatch(1);
  var approvals=new CopyOnWriteArrayList<AmvpC2Registry.Approval>();
  fixture.registry.withLocalRecoveryRegistrar(approval->{
   approvals.add(approval);
   if(approvals.size()==1){
    firstAttempt.countDown();
    waitAtGate(release);
    throw new IllegalStateException("registration temporarily unavailable");
   }
   successful.countDown();
  });
  assertThrows(IllegalStateException.class,()->fixture.repo.own(true,tx->{
   fixture.registry.registerRecoveryAfterCommit(principal,fixture.binding);
   throw new IllegalStateException("rollback");
  }));
  fixture.repo.own(true,tx->{
   fixture.registry.registerRecoveryAfterCommit(principal,fixture.binding);
   assertTrue(approvals.isEmpty());
   return null;
  });
  try{
   assertTrue(firstAttempt.await(5,TimeUnit.SECONDS));
   fixture.repo.own(true,tx->{
    fixture.registry.registerRecoveryAfterCommit(principal,fixture.binding);
    return null;
   });
  }finally{release.countDown();}
  assertTrue(successful.await(5,TimeUnit.SECONDS));
  assertEquals(List.of(fixture.approval,fixture.approval),approvals);
  fixture.preserved();
 }
}
