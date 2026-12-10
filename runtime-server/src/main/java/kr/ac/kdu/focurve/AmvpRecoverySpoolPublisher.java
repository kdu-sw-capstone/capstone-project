package kr.ac.kdu.focurve;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.GeneralSecurityException;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.interfaces.EdECPrivateKey;
import java.util.Base64;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.Binding;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Publishes only an observation obtained from the protected recovery producer. */
final class AmvpRecoverySpoolPublisher {
 private final MemberAuth auth;
 private final Path spool;
 private final PrivateKey key;
 private final AmvpProtectedRecoveryObservationVerifier.Originals producer;

 AmvpRecoverySpoolPublisher(MemberAuth auth,Path spool,PrivateKey key,
     AmvpProtectedRecoveryObservationVerifier.Originals producer) {
  check(key instanceof EdECPrivateKey ed&&"Ed25519".equals(ed.getParams().getName()),503,"CAPABILITY_NOT_VERIFIED");
  this.auth=auth;
  this.spool=spool.toAbsolutePath().normalize();
  this.key=key;
  this.producer=java.util.Objects.requireNonNull(producer);
 }

 void publish(Identity executor,Binding binding,String sessionId,String operationId) {
  MemberIntervals.uuid(sessionId);
  MemberIntervals.uuid(operationId);
  check(executor.user()==binding.user()&&binding.executor().equals(executor.executor()),403,"FORBIDDEN_EXECUTOR");
  var original=producer.current(executor,binding,sessionId,operationId);
  check(original!=null,409,"RELEASE_UNCONFIRMED");
  // Reuse the verifier before signing, with this immutable captured original.
  var validator=new AmvpProtectedRecoveryObservationVerifier(auth,(p,b,s,o)->original);
  var proof=validator.verify(executor,binding,sessionId,operationId,original.observation(),original.result());
  var payload=auth.obj("kind","FOCURVE_EXPIRED_FOCUS_ORIGINAL_1","user_id",binding.user(),
    "executor_id",binding.executor(),"owner_binding_id",binding.id(),"owner_epoch",binding.epoch(),
    "session_id",sessionId,"operation_id",operationId,"observation",original.observation(),"result",original.result(),
    "focus_rule_ids",original.focusRuleIds().stream().sorted().toList(),"state",proof.state(),
    "generation",proof.generation(),"capability_receipt_id",proof.capabilityReceiptId(),
    "issued_sha256",proof.issuedSha256(),"frozen_sha256",proof.frozenSha256(),"receipt_id",proof.receiptId(),
    "observed_at",proof.observedAt().toString(),"focus_rules_absent",proof.focusRulesAbsent(),
    "runtime_rules_unchanged",proof.runtimeRulesUnchanged());
  String bytes=AdditionalConfigContract.canonical(payload);
  Path temp=null;
  try {
   var signer=Signature.getInstance("Ed25519");
   signer.initSign(key);
   signer.update(bytes.getBytes(StandardCharsets.UTF_8));
   String envelope=AdditionalConfigContract.canonical(auth.obj("original",bytes,
     "signature",Base64.getEncoder().encodeToString(signer.sign())));
   check(envelope.getBytes(StandardCharsets.UTF_8).length<=65536,413,"TOO_LARGE");
   Path target=spool.resolve(operationId+".json");
   temp=Files.createTempFile(spool,"recovery-",".tmp");
   Files.writeString(temp,envelope,StandardCharsets.UTF_8,StandardOpenOption.WRITE,StandardOpenOption.TRUNCATE_EXISTING);
   try {
    // A hard link publishes complete bytes and atomically refuses replacement.
    Files.createLink(target,temp);
   }catch(FileAlreadyExistsException replay) {
    try(var committed=Files.newInputStream(target,StandardOpenOption.READ,LinkOption.NOFOLLOW_LINKS)){
     byte[] existing=committed.readNBytes(65537);
     check(java.security.MessageDigest.isEqual(existing,envelope.getBytes(StandardCharsets.UTF_8)),409,"SOURCE_CONFLICT");
    }
   }
  }catch(IOException | GeneralSecurityException | UnsupportedOperationException unavailable){
   throw new Failure(503,"STORE_UNCONFIRMED");
  }finally{
   if(temp!=null)try{Files.deleteIfExists(temp);}catch(IOException ignored){}
  }
 }
}
