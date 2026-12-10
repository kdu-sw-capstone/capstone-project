package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.Set;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.Binding;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Reserves an END that can only be completed through expired-release verification. */
final class AmvpExpiredFocusRelease {
 private final MemberAuth auth;
 private final AdditionalConfigContract contract;
 private final Clock clock;

 AmvpExpiredFocusRelease(MemberAuth auth,Clock clock) {
  this.auth=auth;
  this.clock=clock;
  contract=new AdditionalConfigContract(auth.json);
 }

 ObjectNode reserve(Binding binding,String sessionId) {
  var run=auth.one("""
    SELECT * FROM amvp_focus_runs
    WHERE session_uuid=? AND owner_binding_id=? AND executor_id=? AND owner_epoch=? FOR UPDATE
    """,sessionId,binding.id(),binding.executor(),binding.epoch());
  check(run!=null,404,"RESOURCE_NOT_FOUND");
  long generation=((Number)run.get("actor_generation")).longValue();
  var preparation=auth.one("""
    SELECT p.capability_receipt_id,p.writer_fence_id,p.frozen_sha256,p.expires_at
    FROM amvp_focus_preparations p JOIN focus_sessions s
      ON s.source_session_id=p.session_uuid AND s.executor_id=p.executor_id
    WHERE p.session_uuid=? AND p.owner_binding_id=? AND p.executor_id=? AND p.owner_epoch=?
      AND p.generation=? AND s.user_id=?
    """,sessionId,binding.id(),binding.executor(),binding.epoch(),generation,binding.user());
  check(preparation!=null&&preparation.get("writer_fence_id")!=null&&
    run.get("frozen_sha256").equals(preparation.get("frozen_sha256")),409,"RELEASE_UNCONFIRMED");
  Instant expiry=Instant.parse(instant(preparation.get("expires_at")));
  check(clock.instant().isAfter(expiry),409,"RELEASE_UNCONFIRMED");
  String capability=preparation.get("capability_receipt_id").toString();
  var state=parse(run.get("state_json"));
  var current=auth.one("""
    SELECT command_json,response_json FROM amvp_focus_controls
    WHERE operation_id=? AND session_uuid=? AND owner_binding_id=?
    """,run.get("current_operation_id"),sessionId,binding.id());
  check(current!=null,409,"RELEASE_UNCONFIRMED");
  var issued=parse(current.get("command_json"));
  var pendingState=parse(current.get("response_json"));
  if(!"END".equals(issued.path("command").path("action").asText())) {
   check(Set.of("STARTING","RUNNING","PAUSING","PAUSED","RESUMING","UNKNOWN")
     .contains(state.path("state").asText()),409,"RELEASE_UNCONFIRMED");
   var frozen=parse(run.get("frozen_json"));
   check(hash(AdditionalConfigContract.canonical(frozen)).equals(run.get("frozen_sha256"))
     &&frozen.path("attachment").isNull(),409,"SOURCE_CONFLICT");
   long version=((Number)run.get("version")).longValue();
   String operation=id();
   var command=auth.obj("operation_id",operation,"focus_ref",frozen.path("focus_ref"),
     "action","END","expected_version",version,"attachment_id",null,"duration_minutes",null);
   issued=auth.obj("stream","FOCUS_CONTROL","schema_version","AMVP_FOCUS_CONTROL_1","request_id",id(),
     "owner_binding_id",binding.id(),"executor_id",binding.executor(),"owner_epoch",binding.epoch(),
     "capability_receipt_id",capability,"execute_before",AmvpBridgeSupport.utc(expiry),"command",command);
   contract.validate("FocusControl",issued);
   var pending=state.deepCopy().put("operation_id",operation).put("state","ENDING").putNull("last_error_code");
   pendingState=pending;
   contract.validate("FocusState",pending);
   String raw=AdditionalConfigContract.canonical(issued);
   var deadline=LocalDateTime.ofInstant(expiry,ZoneOffset.UTC);
   auth.db.update("INSERT INTO amvp_focus_controls VALUES(?,?,?,?,?,?,?,?,?,?)",
     operation,binding.id(),sessionId,operation,hash(raw),version,raw,
     LocalDateTime.ofInstant(clock.instant(),ZoneOffset.UTC),deadline,pending.toString());
   auth.db.update("INSERT INTO amvp_outbox VALUES(?,?,'FOCUS_CONTROL',?,?,'PENDING',0,?)",
     operation,binding.id(),raw,hash(raw),now());
   auth.db.update("UPDATE amvp_focus_runs SET version=?,state_json=?,current_operation_id=? WHERE session_uuid=?",
     AdditionalConfigContract.next(version),pending.toString(),operation,sessionId);
  }
  String operation=issued.path("command").path("operation_id").asText();
  check(capability.equals(issued.path("capability_receipt_id").asText())&&
    Instant.parse(issued.path("execute_before").asText()).isBefore(clock.instant()),409,"RELEASE_UNCONFIRMED");
  return auth.obj("session_id",sessionId,"executor_id",binding.executor(),"owner_binding_id",binding.id(),
    "owner_epoch",binding.epoch(),"focus_generation",generation,"writer_fence_id",preparation.get("writer_fence_id"),
    "obligation_id",operation,"recovery_operation_id",operation,"issued",issued,
    "frozen_sha256",run.get("frozen_sha256"),"confirmed_ms",pendingState.path("confirmed_ms"));
 }

 private ObjectNode parse(Object value) {
  try {
   var node=auth.json.readTree(value.toString());
   check(node instanceof ObjectNode,409,"SOURCE_CONFLICT");
   return (ObjectNode)node;
  } catch(java.io.IOException invalid) {
   throw new Failure(409,"SOURCE_CONFLICT");
  }
 }
}
