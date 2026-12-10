package kr.ac.kdu.focurve;

import java.util.LinkedHashSet;
import java.util.function.Consumer;
import org.slf4j.LoggerFactory;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.Binding;
import static kr.ac.kdu.focurve.MemberAuth.Identity;

/** Serializes writes to the local recovery host after the originating transactions commit. */
final class AmvpFocusRecoveryRegistrationQueue {
 record Request(Identity principal,Binding binding){}

 private final LinkedHashSet<Request> pending=new LinkedHashSet<>();
 private final Consumer<Request> register;
 private boolean running;

 AmvpFocusRecoveryRegistrationQueue(Consumer<Request> register){this.register=register;}

 synchronized void submit(Identity principal,Binding binding){
  pending.add(new Request(principal,binding));
  if(!running)startWorker();
 }

 private void startWorker(){
  Thread.startVirtualThread(this::drain);
  running=true;
 }

 private void drain(){
  try{
   while(true){
    Request request;
    synchronized(this){
     if(pending.isEmpty())return;
     // A notification during this write must recheck the current approval afterwards.
     request=pending.removeFirst();
    }
    try{register.accept(request);}
    catch(RuntimeException failure){
     LoggerFactory.getLogger(AmvpFocusRecoveryRegistrationQueue.class).warn("FOCUS_RECOVERY_REGISTRATION_UNCONFIRMED");
    }
   }
  }finally{
   synchronized(this){
    running=false;
    if(!pending.isEmpty())startWorker();
   }
  }
 }
}
