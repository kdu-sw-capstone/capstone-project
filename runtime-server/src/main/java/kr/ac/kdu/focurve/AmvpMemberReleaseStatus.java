package kr.ac.kdu.focurve;

import org.springframework.dao.DataAccessException;

/** Optional metadata on an authenticated member read. No release evidence leaves its owning store. */
final class AmvpMemberReleaseStatus {
 private AmvpMemberReleaseStatus() {}

 static void annotate(MemberAuth auth,MemberAuth.Identity member,String session,AmvpCadenceControl.View view) {
  var state=view.state();
  if(member.executor()!=null||!"UNKNOWN".equals(state.path("state").asText())||
     !"FOCUS_COMMAND_EXPIRED".equals(state.path("last_error_code").asText())||
     !session.equals(state.path("focus_ref").path("session_id").asText()))return;
  var context=view.context();
  try {
   var row=auth.one("""
    SELECT CASE WHEN EXISTS (
     SELECT 1 FROM amvp_focus_recovery_observations o
     JOIN amvp_focus_controls prior_end ON prior_end.operation_id=o.operation_id
      AND prior_end.session_uuid=o.session_uuid AND prior_end.owner_binding_id=o.owner_binding_id
     WHERE o.session_uuid=r.session_uuid AND o.owner_binding_id=r.owner_binding_id
      AND o.owner_epoch=r.owner_epoch AND o.actor_generation=r.actor_generation
      AND prior_end.command_json->>'$.command.action'='END'
      AND (o.operation_id=c.operation_id OR (
       o.operation_id=r.first_failure_json->>'$.operation_id'
       AND r.first_failure_json->>'$.last_error_code'='FOCUS_COMMAND_EXPIRED'
       AND prior_end.expected_version<c.expected_version
       AND NOT EXISTS (
        SELECT 1 FROM amvp_focus_controls between_ends
        WHERE between_ends.session_uuid=r.session_uuid AND between_ends.owner_binding_id=r.owner_binding_id
         AND between_ends.expected_version>prior_end.expected_version
         AND between_ends.expected_version<=c.expected_version
         AND between_ends.command_json->>'$.command.action'<>'END'
       )
      ))
    ) THEN 'RECEIVED' ELSE 'AWAITING' END AS release_status
    FROM amvp_focus_runs r
    JOIN amvp_owner_bindings b ON b.binding_id=r.owner_binding_id AND b.executor_id=r.executor_id AND b.owner_epoch=r.owner_epoch
    JOIN amvp_focus_controls c ON c.operation_id=r.current_operation_id AND c.session_uuid=r.session_uuid
     AND c.owner_binding_id=r.owner_binding_id
    WHERE b.user_id=? AND r.session_uuid=? AND r.owner_binding_id=? AND r.executor_id=? AND r.owner_epoch=?
     AND c.operation_id=? AND c.command_json->>'$.command.action'='END'
     AND r.state_json->>'$.state' IN ('ENDING','UNKNOWN')
    """,member.user(),session,context.path("owner_binding_id").asText(),context.path("executor_id").asText(),
    context.path("owner_epoch").asLong(),state.path("operation_id").asText());
   if(row!=null)context.put("release_observation",row.get("release_status").toString());
  } catch(DataAccessException unavailable) {
   // Older installations may have the recovery feature enabled without its optional observation table.
  }
 }
}
