package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.function.Supplier;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.*;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Candidate internal ingress. Its protected source must authenticate the independent
 * Chrome readback. There is no controller, production bean, or body-asserted proof. */
final class AmvpExpiredFocusRecoveryIngress {
 interface ProtectedSource {
  AmvpExpiredFocusRecovery.Released read(Identity executor,Binding binding,String sessionId,String operationId);
 }

 private final AmvpBridgeSupport support;
 private final TransactionTemplate transaction;
 private final Clock clock;
 private final ProtectedSource source;

 AmvpExpiredFocusRecoveryIngress(MemberAuth auth,PlatformTransactionManager manager,Clock clock,CapabilitySource capabilities,ProtectedSource source) {
  this.support=new AmvpBridgeSupport(auth,capabilities);
  this.transaction=new TransactionTemplate(manager);
  this.clock=clock;
  this.source=java.util.Objects.requireNonNull(source);
 }

 void confirmStoredBeforeReservation(Supplier<Identity> authenticate,Binding binding,String sessionId) {
  check(org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive(),
    409,"FOCUS_TRANSACTION_REQUIRED");
  var actor=authenticate.get();
  check(binding.executor().equals(actor.executor())&&binding.user()==actor.user(),403,"FORBIDDEN_EXECUTOR");
  // The extension already holds the binding lock in the reservation transaction.
  // It may have lost the confirmation response and returns here with its original outbox.
  var stored=support.auth.db.queryForList("""
    SELECT o.operation_id FROM amvp_focus_recovery_observations o
    JOIN amvp_focus_runs r ON r.session_uuid=o.session_uuid AND r.owner_binding_id=o.owner_binding_id
      AND r.owner_epoch=o.owner_epoch AND r.actor_generation=o.actor_generation
    WHERE r.session_uuid=? AND r.owner_binding_id=? AND r.executor_id=? AND r.owner_epoch=?
      AND JSON_UNQUOTE(JSON_EXTRACT(r.state_json,'$.state')) IN ('ENDING','UNKNOWN')
    LIMIT 2
    """,String.class,sessionId,binding.id(),binding.executor(),binding.epoch());
  check(stored.size()<=1,409,"SOURCE_CONFLICT");
  if(!stored.isEmpty())receive(authenticate,sessionId,stored.getFirst(),true);
 }

 ObjectNode receive(Supplier<Identity> authenticate,String sessionId,String operationId) {
  return receive(authenticate,sessionId,operationId,false);
 }

 private ObjectNode receive(Supplier<Identity> authenticate,String sessionId,String operationId,boolean fromStored) {
  return transaction.execute(status->{
   var principal=authenticate.get();
   check(principal.executor()!=null,403,"FORBIDDEN_EXECUTOR");
   var auth=support.auth;
   support.contract.validate("Uuid",auth.json.valueToTree(sessionId));
   support.contract.validate("Uuid",auth.json.valueToTree(operationId));
   var binding=support.binding(principal,principal.executor(),true);
   var run=auth.one("SELECT * FROM amvp_focus_runs WHERE session_uuid=? FOR UPDATE",sessionId);
   check(run!=null&&binding.id().equals(run.get("owner_binding_id"))
     &&binding.executor().equals(run.get("executor_id"))
     &&binding.epoch()==((Number)run.get("owner_epoch")).longValue(),409,"STALE_OWNER");
   boolean current=operationId.equals(run.get("current_operation_id"));
   var issuedRow=auth.one("SELECT * FROM amvp_focus_controls WHERE operation_id=? AND session_uuid=? AND owner_binding_id=?",
     operationId,sessionId,binding.id());
   check(issuedRow!=null,404,"RESOURCE_NOT_FOUND");
   var issued=support.parse(issuedRow.get("command_json"));
   support.contract.validate("FocusControl",issued);
   var outbox=auth.one("SELECT * FROM amvp_outbox WHERE item_id=? AND owner_binding_id=? AND stream='FOCUS_CONTROL'",
     operationId,binding.id());
   String issuedCanonical=AdditionalConfigContract.canonical(issued);
   check(outbox!=null&&hash(issuedCanonical).equals(outbox.get("payload_sha256"))
     &&issuedCanonical.equals(AdditionalConfigContract.canonical(support.parse(outbox.get("payload_json"))))
     &&Instant.parse(instant(issuedRow.get("execute_before"))).equals(Instant.parse(issued.path("execute_before").asText())),409,"SOURCE_CONFLICT");
   var frozen=support.parse(run.get("frozen_json"));
   check(hash(AdditionalConfigContract.canonical(frozen)).equals(run.get("frozen_sha256"))
     &&sessionId.equals(frozen.path("focus_ref").path("session_id").asText())
     &&operationId.equals(issued.path("command").path("operation_id").asText()),409,"SOURCE_CONFLICT");

   var proof=source.read(principal,binding,sessionId,operationId);
   check(principal.equals(authenticate.get()),401,"UNAUTHENTICATED");
   check(proof!=null&&proof.state()!=null,409,"RELEASE_UNCONFIRMED");
   if(fromStored||!current)
    check(proof.equals(new AmvpFocusRecoveryObservationStore(auth).read(principal,binding,sessionId,operationId)),
      409,"SOURCE_CONFLICT");
   var state=proof.state().deepCopy();
   support.contract.validate("FocusState",state);
   support.contract.validate("Uuid",auth.json.valueToTree(proof.receiptId()));
   long generation=((Number)run.get("actor_generation")).longValue();
   long lastSequence=((Number)run.get("last_receipt_seq")).longValue();
   var receipt=new AmvpCadenceControl.Receipt(proof.receiptId(),generation,lastSequence,stateTime(proof),
     state,frozen,proof.evidenceSha256());
   AmvpExpiredFocusRecovery.verify(principal,binding,issued,frozen,receipt,proof,clock.instant());

   var prior=auth.one("SELECT * FROM amvp_focus_receipts WHERE receipt_id=?",receipt.id());
   if(prior!=null){
    check(current&&sessionId.equals(prior.get("session_uuid"))&&operationId.equals(prior.get("operation_id"))
      &&((Number)prior.get("actor_generation")).longValue()==generation
      &&((Number)prior.get("receipt_seq")).longValue()==lastSequence
      &&instant(prior.get("observed_at")).equals(receipt.observedAt().toString())
      &&receipt.evidenceSha().equals(prior.get("evidence_sha256"))
      &&AdditionalConfigContract.canonical(state).equals(AdditionalConfigContract.canonical(support.parse(prior.get("state_json"))))
      &&Boolean.TRUE.equals(prior.get("projected"))
      &&"ENDED".equals(support.parse(run.get("state_json")).path("state").asText()),409,"SOURCE_CONFLICT");
    return auth.obj("duplicate",true,"projected",true,"session_id",sessionId,"operation_id",operationId,"generation",generation);
   }

   var previous=support.parse(run.get("state_json"));
   var pending=support.parse(issuedRow.get("response_json"));
   check(java.util.Set.of("ENDING","UNKNOWN").contains(previous.path("state").asText())
     &&state.path("confirmed_ms").asLong()>=pending.path("confirmed_ms").asLong()
     &&state.path("confirmed_ms").asLong()>=previous.path("confirmed_ms").asLong()
     &&lastSequence<AdditionalConfigContract.MAX_VERSION,409,"SOURCE_CONFLICT");
   var session=auth.one("SELECT * FROM focus_sessions WHERE source_session_id=? AND user_id=? AND executor_id=?",
     sessionId,principal.user(),principal.executor());
   check(session!=null&&MemberExecution.coordinated(support.parse(session.get("body"))),409,"RELEASE_UNCONFIRMED");
   if(!current){
    // A legacy retry could supersede the END between the installation's verified
    // observation and this confirmation. Require that exact stored proof, and no
    // competing observations or receipts, before considering the retry history.
    var recorded=auth.db.queryForList("SELECT operation_id FROM amvp_focus_recovery_observations WHERE session_uuid=?",String.class,sessionId);
    check(recorded.size()==1&&recorded.getFirst().equals(operationId)
      &&auth.one("SELECT receipt_id FROM amvp_focus_receipts WHERE session_uuid=? AND operation_id=? LIMIT 1",
        sessionId,operationId)==null,409,"SOURCE_CONFLICT");
    AmvpCadenceControl.verifyExpiredEndRetryChain(support,binding,session,run,issuedRow,clock.instant(),proof.observedAt());
   }
   MemberExecution.acceptCoordinatedProjection(auth,principal,session,issued,state,receipt.observedAt(),pending.path("end_reason").asText(null),false);
   check(auth.one("SELECT session_id FROM active_execution_locks WHERE session_id=?",session.get("id"))==null,
     409,"RELEASE_UNCONFIRMED");
   long sequence=lastSequence+1;
   auth.db.update("INSERT INTO amvp_focus_receipts VALUES(?,?,?,?,?,?,?,?,?)",receipt.id(),operationId,sessionId,
     generation,sequence,state.toString(),receipt.evidenceSha(),LocalDateTime.ofInstant(receipt.observedAt(),ZoneOffset.UTC),true);
   var failure=previous.put("state","UNKNOWN").put("last_error_code","FOCUS_COMMAND_EXPIRED");
   auth.db.update("UPDATE amvp_focus_runs SET state_json=?,current_operation_id=?,version=?,last_receipt_seq=?,first_failure_json=COALESCE(first_failure_json,?) WHERE session_uuid=?",
     state.toString(),operationId,AdditionalConfigContract.next(((Number)run.get("version")).longValue()),sequence,failure.toString(),sessionId);
   return auth.obj("duplicate",false,"projected",true,"session_id",sessionId,"operation_id",operationId,"generation",generation);
  });
 }

 private static Instant stateTime(AmvpExpiredFocusRecovery.Released proof) {
  Instant observed=proof.observedAt();
  check(observed!=null&&observed.getNano()%1000000==0,422,"VALIDATION_FAILED");
  return observed;
 }
}
