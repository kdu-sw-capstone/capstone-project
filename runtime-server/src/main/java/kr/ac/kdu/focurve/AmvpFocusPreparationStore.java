package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.Binding;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** The server side of first-start preparation. Chrome must independently acquire its writer lease. */
final class AmvpFocusPreparationStore {
 record Issued(long generation,String sessionId,String frozenSha256,Instant expiresAt) {}

 private final MemberAuth auth;
 private final Clock clock;

 AmvpFocusPreparationStore(MemberAuth auth,Clock clock) {
  this.auth=auth;
  this.clock=clock;
 }

 Issued reserve(Binding binding,ObjectNode approvedSelection,ObjectNode frozen) {
  check(TransactionSynchronizationManager.isActualTransactionActive(),409,"FOCUS_TRANSACTION_REQUIRED");
  String sessionId=frozen.path("focus_ref").path("session_id").asText();
  String receipt=approvedSelection.path("capability_receipt_id").asText();
  var contract=new AdditionalConfigContract(auth.json);
  contract.validate("Uuid",auth.json.valueToTree(sessionId));
  contract.validate("Uuid",auth.json.valueToTree(receipt));
  Instant now=clock.instant();
  Instant approvalExpiry=Instant.parse(approvedSelection.path("expires_at").asText());
  check(approvalExpiry.isAfter(now),503,"CAPABILITY_NOT_VERIFIED");
  long focusMinutes=frozen.path("cadence").path("focus_minutes").asLong();
  check(focusMinutes>=1&&focusMinutes<=180,422,"VALIDATION_FAILED");
  Instant sessionExpiry=now.plus(focusMinutes+5,ChronoUnit.MINUTES);
  Instant expiry=(approvalExpiry.isBefore(sessionExpiry)?approvalExpiry:sessionExpiry).truncatedTo(ChronoUnit.MILLIS);
  var session=auth.one("""
    SELECT policy_snapshot_id FROM focus_sessions
    WHERE source_session_id=? AND user_id=? AND executor_id=? FOR UPDATE
    """,sessionId,binding.user(),binding.executor());
  check(session!=null&&frozen.path("focus_ref").path("snapshot_id").asText().equals(session.get("policy_snapshot_id")),
    409,"SOURCE_CONFLICT");
  String raw=AdditionalConfigContract.canonical(frozen);
  String sha=hash(raw);
  LocalDateTime expiryUtc=LocalDateTime.ofInstant(expiry,ZoneOffset.UTC);
  var stored=auth.one("SELECT * FROM amvp_focus_preparations WHERE session_uuid=? FOR UPDATE",sessionId);
  if(stored==null){
   auth.db.update("""
     INSERT INTO amvp_focus_preparations
       (session_uuid,owner_binding_id,executor_id,owner_epoch,capability_receipt_id,frozen_sha256,frozen_json,expires_at)
       VALUES(?,?,?,?,?,?,?,?)
     """,sessionId,binding.id(),binding.executor(),binding.epoch(),receipt,sha,raw,expiryUtc);
  }
  stored=auth.one("SELECT * FROM amvp_focus_preparations WHERE session_uuid=? FOR UPDATE",sessionId);
  check(stored!=null&&binding.id().equals(stored.get("owner_binding_id"))
    &&binding.executor().equals(stored.get("executor_id"))
    &&binding.epoch()==((Number)stored.get("owner_epoch")).longValue()
    &&receipt.equals(stored.get("capability_receipt_id"))&&sha.equals(stored.get("frozen_sha256"))
    &&raw.equals(stored.get("frozen_json")),
    409,"SOURCE_CONFLICT");
  long generation=((Number)stored.get("generation")).longValue();
  check(generation>0&&generation<=AdditionalConfigContract.MAX_VERSION,409,"SOURCE_CONFLICT");
  Instant storedExpiry=Instant.parse(instant(stored.get("expires_at")));
  check(storedExpiry.isAfter(now)&&!storedExpiry.isAfter(approvalExpiry),409,"SOURCE_CONFLICT");
  return new Issued(generation,sessionId,sha,storedExpiry);
 }

 void recordReadiness(String sessionId,String operationId,long generation,String fence,String policyHash) {
  check(TransactionSynchronizationManager.isActualTransactionActive(),409,"FOCUS_TRANSACTION_REQUIRED");
  var row=auth.one("""
    SELECT ready_operation_id,writer_fence_id,frozen_sha256
    FROM amvp_focus_preparations WHERE session_uuid=? AND generation=? FOR UPDATE
    """,sessionId,generation);
  check(row!=null&&policyHash.equals(row.get("frozen_sha256")),409,"SOURCE_CONFLICT");
  if(row.get("ready_operation_id")==null){
   check(row.get("writer_fence_id")==null,409,"SOURCE_CONFLICT");
   auth.db.update("UPDATE amvp_focus_preparations SET ready_operation_id=?,writer_fence_id=? WHERE session_uuid=? AND generation=?",
     operationId,fence,sessionId,generation);
  }else check(operationId.equals(row.get("ready_operation_id"))&&fence.equals(row.get("writer_fence_id")),
    409,"SOURCE_CONFLICT");
 }

 ObjectNode read(Binding binding,ObjectNode approvedSelection,String sessionId) {
  return read(binding,approvedSelection,sessionId,true);
 }

 ObjectNode readForAuthority(Binding binding,ObjectNode approvedSelection,String sessionId) {
  return read(binding,approvedSelection,sessionId,false);
 }

 private ObjectNode read(Binding binding,ObjectNode approvedSelection,String sessionId,boolean requireActive) {
  check(TransactionSynchronizationManager.isActualTransactionActive(),409,"FOCUS_TRANSACTION_REQUIRED");
  var row=auth.one("""
    SELECT p.generation,p.frozen_json,p.frozen_sha256,p.capability_receipt_id,p.expires_at
    FROM amvp_focus_preparations p
    JOIN focus_sessions s ON s.source_session_id=p.session_uuid AND s.executor_id=p.executor_id
    LEFT JOIN active_execution_locks l ON l.session_id=s.id AND l.user_id=s.user_id AND l.executor_id=s.executor_id
    WHERE p.session_uuid=? AND s.user_id=? AND p.executor_id=? AND p.owner_binding_id=? AND p.owner_epoch=?
      AND p.capability_receipt_id=? AND p.expires_at<=? AND (?=FALSE OR l.session_id IS NOT NULL)
    """,sessionId,binding.user(),binding.executor(),binding.id(),binding.epoch(),
    approvedSelection.path("capability_receipt_id").asText(),
    LocalDateTime.ofInstant(Instant.parse(approvedSelection.path("expires_at").asText()),ZoneOffset.UTC),requireActive);
  check(row!=null,404,"RESOURCE_NOT_FOUND");
  String frozen=row.get("frozen_json").toString();
  check(hash(frozen).equals(row.get("frozen_sha256")),409,"SOURCE_CONFLICT");
  long generation=((Number)row.get("generation")).longValue();
  check(generation>0&&generation<=AdditionalConfigContract.MAX_VERSION,409,"SOURCE_CONFLICT");
  return auth.obj("session_id",sessionId,"executor_id",binding.executor(),"owner_binding_id",binding.id(),
    "owner_epoch",binding.epoch(),"capability_receipt_id",row.get("capability_receipt_id"),
    "generation",generation,"frozen_sha256",row.get("frozen_sha256"),"frozen_json",frozen,
    "expires_at",AmvpBridgeSupport.utc(Instant.parse(instant(row.get("expires_at")))));
 }
}
