package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Instant;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.Binding;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Private store for an observation produced by the protected Chrome verifier. */
final class AmvpFocusRecoveryObservationStore implements AmvpExpiredFocusRecoveryIngress.ProtectedSource {
 private final MemberAuth auth;
 private final AdditionalConfigContract contract;

 AmvpFocusRecoveryObservationStore(MemberAuth auth) {
  this.auth=auth;
  this.contract=new AdditionalConfigContract(auth.json);
 }

 static boolean installed(MemberAuth auth) {
  return auth.db.queryForObject("""
    SELECT EXISTS(SELECT 1 FROM information_schema.tables
      WHERE table_schema=DATABASE() AND table_name='amvp_focus_recovery_observations')
    """,Integer.class)==1;
 }

 void recordVerified(Identity executor,Binding binding,String sessionId,AmvpExpiredFocusRecovery.Released proof) {
  scoped(executor,binding);
  check(proof!=null&&proof.state()!=null&&proof.observedAt()!=null&&proof.issuedSha256()!=null&&
    proof.frozenSha256()!=null&&proof.evidenceSha256()!=null&&proof.evidenceSha256().matches("[a-f0-9]{64}")&&
    binding.equals(proof.binding())&&proof.focusRulesAbsent()&&proof.runtimeRulesUnchanged(),
    409,"RELEASE_UNCONFIRMED");
  var state=proof.state().deepCopy();
  contract.validate("FocusState",state);
  contract.validate("Uuid",auth.json.valueToTree(proof.receiptId()));
  String operation=proof.operationId();
  check(sessionId.equals(state.path("focus_ref").path("session_id").asText())&&
    operation.equals(state.path("operation_id").asText())&&"ENDED".equals(state.path("state").asText()),
    409,"SOURCE_CONFLICT");
  var run=auth.one("""
    SELECT actor_generation,frozen_sha256,current_operation_id FROM amvp_focus_runs
    WHERE session_uuid=? AND owner_binding_id=? AND executor_id=? AND owner_epoch=? FOR UPDATE
    """,sessionId,binding.id(),binding.executor(),binding.epoch());
  check(run!=null&&operation.equals(run.get("current_operation_id"))&&
    proof.generation()==((Number)run.get("actor_generation")).longValue()&&
    proof.frozenSha256().equals(run.get("frozen_sha256")),409,"SOURCE_CONFLICT");
  var issued=auth.one("""
    SELECT command_json FROM amvp_focus_controls
    WHERE operation_id=? AND session_uuid=? AND owner_binding_id=?
    """,operation,sessionId,binding.id());
  check(issued!=null,409,"SOURCE_CONFLICT");
  try {
   var command=auth.json.readTree(issued.get("command_json").toString());
   check("END".equals(command.path("command").path("action").asText())&&
     proof.issuedSha256().equals(hash(AdditionalConfigContract.canonical(command)))&&
     command.path("capability_receipt_id").asText().equals(proof.capabilityReceiptId())&&
     proof.observedAt().isAfter(Instant.parse(command.path("execute_before").asText())),409,"SOURCE_CONFLICT");
  }catch(java.io.IOException | java.time.DateTimeException invalid){
   throw new Failure(409,"SOURCE_CONFLICT");
  }
  String payload=AdditionalConfigContract.canonical(auth.obj("capability_receipt_id",proof.capabilityReceiptId(),
    "issued_sha256",proof.issuedSha256(),"frozen_sha256",proof.frozenSha256(),"receipt_id",proof.receiptId(),
    "observed_at",proof.observedAt().toString(),"evidence_sha256",proof.evidenceSha256(),"state",state));
  var existing=auth.one("SELECT payload_json,payload_sha256 FROM amvp_focus_recovery_observations WHERE operation_id=?",operation);
  if(existing!=null) {
   check(payload.equals(existing.get("payload_json"))&&hash(payload).equals(existing.get("payload_sha256")),409,"SOURCE_CONFLICT");
   return;
  }
  auth.db.update("""
    INSERT INTO amvp_focus_recovery_observations
    (operation_id,session_uuid,owner_binding_id,owner_epoch,actor_generation,payload_json,payload_sha256)
    VALUES(?,?,?,?,?,?,?)
    """,operation,sessionId,binding.id(),binding.epoch(),proof.generation(),payload,hash(payload));
 }

 @Override public AmvpExpiredFocusRecovery.Released read(Identity executor,Binding binding,String sessionId,String operation) {
  scoped(executor,binding);
  var row=auth.one("""
    SELECT o.actor_generation,o.payload_json,o.payload_sha256 FROM amvp_focus_recovery_observations o
    JOIN amvp_focus_runs r ON r.session_uuid=o.session_uuid AND r.actor_generation=o.actor_generation
    WHERE o.operation_id=? AND o.session_uuid=? AND o.owner_binding_id=? AND o.owner_epoch=?
      AND r.owner_binding_id=o.owner_binding_id AND r.owner_epoch=o.owner_epoch AND r.executor_id=?
    """,operation,sessionId,binding.id(),binding.epoch(),binding.executor());
  if(row==null)return null;
  String raw=row.get("payload_json").toString();
  check(hash(raw).equals(row.get("payload_sha256")),409,"SOURCE_CONFLICT");
  try {
   var body=auth.json.readTree(raw);
   return new AmvpExpiredFocusRecovery.Released(binding,operation,body.path("capability_receipt_id").asText(),
     ((Number)row.get("actor_generation")).longValue(),body.path("issued_sha256").asText(),
     body.path("frozen_sha256").asText(),body.path("receipt_id").asText(),Instant.parse(body.path("observed_at").asText()),
     body.path("evidence_sha256").asText(),(ObjectNode)body.path("state"),true,true);
  } catch(java.io.IOException | java.time.DateTimeException | ClassCastException invalid) {
   throw new Failure(409,"SOURCE_CONFLICT");
  }
 }

 private static void scoped(Identity executor,Binding binding) {
  check(TransactionSynchronizationManager.isActualTransactionActive(),409,"FOCUS_TRANSACTION_REQUIRED");
  check(executor.user()==binding.user()&&binding.executor().equals(executor.executor()),403,"FORBIDDEN_EXECUTOR");
 }
}
