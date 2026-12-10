package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import static kr.ac.kdu.focurve.MemberAuth.*;
import static kr.ac.kdu.focurve.MemberIntervals.*;

/** Preserve a lost Chrome's measured START and its cleanup scope while releasing only the member's lock. */
final class AppliedFocusRetirement {
    private static final String MISMATCH = "APPLIED_RETIREMENT_SCOPE_MISMATCH";
    private AppliedFocusRetirement() {}

    static ObjectNode retire(MemberAuth auth, MemberExecution execution, CoordinatedFocusArchive.Grant g, Instant now) {
        AmvpBridgeSupport.transaction();
        check(!now.isBefore(g.notBefore()) && now.isBefore(g.notAfter()), 404, "NOT_FOUND");
        check(g.userId() > 0 && g.revision() > 0 && g.ownerEpoch() > 0 && g.generation() > 0
            && !g.executorId().equals(g.successorId()) && g.frozenHash().matches("[0-9a-f]{64}"), 409, MISMATCH);
        for (var id : List.of(g.operationId(),g.sessionId(),g.executorId(),g.successorId(),g.snapshotId(),
                g.bindingId(),g.endId())) uuid(id);
        var owner = new Identity(g.userId(), null);
        execution.ownerLock(owner);
        execution.executor(owner,g.executorId());
        execution.executor(owner,g.successorId());
        var cutoff = Timestamp.from(now.minusSeconds(300));
        check(auth.one("SELECT id FROM extension_installations WHERE id=? AND current_user_id=?"
            + " AND last_seen_at<? FOR UPDATE",g.executorId(),g.userId(),cutoff) != null,409,"ORIGINAL_INSTALLATION_NOT_STALE");
        var latestEnd = auth.one("SELECT issued_at,execute_before FROM amvp_focus_controls WHERE operation_id=?"
            + " AND session_uuid=? AND owner_binding_id=? AND execute_before<? FOR UPDATE",g.endId(),g.sessionId(),g.bindingId(),cutoff);
        check(latestEnd!=null,409,"END_GRACE_PERIOD_PENDING");
        // Access tokens last 900 seconds. A still-valid original token is a reason to prefer its normal release.
        check(auth.one("SELECT id FROM extension_tokens WHERE executor_id=? AND user_id=? AND revoked_at IS NULL"
            + " AND access_expires_at>? LIMIT 1 FOR UPDATE",g.executorId(),g.userId(),Timestamp.from(now))==null,
            409,"ORIGINAL_AUTHENTICATION_RECENT");
        check(auth.one("SELECT executor_id FROM focus_executor_presence WHERE executor_id=? AND user_id=?"
            + " AND observed_at>=? FOR UPDATE",g.executorId(),g.userId(),cutoff)==null,409,"ORIGINAL_INSTALLATION_NOT_STALE");
        check(auth.one("SELECT executor_id FROM focus_executor_presence WHERE executor_id=? AND user_id=?"
            + " AND observed_at BETWEEN ? AND ? AND observed_at>? FOR UPDATE",g.successorId(),g.userId(),cutoff,
            Timestamp.from(now),latestEnd.get("execute_before"))!=null,409,"SUCCESSOR_NOT_CURRENT");
        CoordinatedFocusArchive.requireBindings(auth,g);
        var row = auth.one("""
            SELECT s.id,s.body,s.started_at,s.planned_end_at,s.active_duration_ms,s.overrun_ms FROM focus_sessions s
            JOIN active_execution_locks l ON l.session_id=s.id AND l.user_id=s.user_id
              AND l.executor_id=s.executor_id AND l.revision=s.desired_revision
            WHERE s.source_session_id=? AND s.user_id=? AND s.executor_id=? AND s.policy_snapshot_id=?
              AND s.desired_revision=? AND s.origin='MEMBER' AND s.source='MANUAL' AND s.execution_status='RUNNING'
              AND s.record_status='PENDING' AND s.started_at IS NOT NULL AND s.planned_end_at<?
              AND s.ended_at IS NULL AND s.policy_released_at IS NULL FOR UPDATE
            """,g.sessionId(),g.userId(),g.executorId(),g.snapshotId(),g.revision(),Timestamp.from(now));
        check(row != null,409,MISMATCH);
        long internal = ((Number)row.get("id")).longValue();
        var session = execution.parse(row.get("body"));
        check(MemberExecution.coordinated(session) && "MANUAL".equals(text(session,"source"))
            && "MEMBER".equals(text(session,"origin")) && "RUNNING".equals(text(session,"execution_status"))
            && "PENDING".equals(text(session,"record_status")) && g.sessionId().equals(text(session,"session_id"))
            && g.snapshotId().equals(text(session,"policy_snapshot_id")) && g.executorId().equals(text(session,"executor_id"))
            && Long.toString(g.userId()).equals(text(session,"owner_user_id")) && session.path("desired_revision").asLong(-1)==g.revision()
            && session.path("active_duration_ms").asLong(-1)==((Number)row.get("active_duration_ms")).longValue()
            && session.path("overrun_ms").asLong(-1)==((Number)row.get("overrun_ms")).longValue()
            && instant(row.get("started_at")).equals(text(session,"started_at"))
            && instant(row.get("planned_end_at")).equals(text(session,"planned_end_at"))
            && !session.hasNonNull("ended_at") && !session.hasNonNull("policy_released_at"),409,MISMATCH);
        CoordinatedFocusArchive.verifyRun(auth,execution,g,now,true);
        var receipts = auth.db.queryForList("""
            SELECT operation_id,state_json,evidence_sha256,observed_at,actor_generation,receipt_seq,projected
            FROM amvp_focus_receipts WHERE session_uuid=? FOR UPDATE
            """,g.sessionId());
        check(receipts.size()==1,409,MISMATCH);
        var receipt = receipts.getFirst();
        var running = execution.parse(receipt.get("state_json"));
        var start = text(session,"operation_id");
        var prep = auth.one("SELECT ready_operation_id,frozen_json FROM amvp_focus_preparations WHERE session_uuid=? AND generation=?",
            g.sessionId(),g.generation());
        check(prep != null && start.equals(prep.get("ready_operation_id")) && start.equals(receipt.get("operation_id"))
            && ((Number)receipt.get("actor_generation")).longValue()==g.generation() && ((Number)receipt.get("receipt_seq")).longValue()==1
            && Boolean.TRUE.equals(receipt.get("projected")) && receipt.get("evidence_sha256").toString().matches("[0-9a-f]{64}")
            && "RUNNING".equals(text(running,"state")) && start.equals(text(running,"operation_id"))
            && running.path("focus_ref").equals(execution.parse(prep.get("frozen_json")).path("focus_ref"))
            && !running.hasNonNull("last_error_code")
            && running.path("confirmed_ms").asLong(-1)==session.path("active_duration_ms").asLong()+session.path("overrun_ms").asLong()
            && instant(receipt.get("observed_at")).equals(text(session,"started_at")),409,MISMATCH);
        check(auth.one("SELECT operation_id FROM amvp_focus_recovery_observations WHERE session_uuid=? LIMIT 1 FOR UPDATE",
            g.sessionId())==null && auth.one("SELECT session_uuid FROM amvp_focus_attachments WHERE session_uuid=? LIMIT 1 FOR UPDATE",
            g.sessionId())==null && auth.one("SELECT id FROM execution_commands WHERE session_id=? LIMIT 1 FOR UPDATE",internal)==null
            && auth.one("SELECT id FROM execution_reports WHERE session_id=? LIMIT 1 FOR UPDATE",internal)==null,409,MISMATCH);
        var nowSql = Timestamp.from(now);
        auth.db.update("""
            INSERT INTO focus_executor_retirements(executor_id,user_id,session_id,coordinated_end_id,release_revision,
                successor_executor_id,operation_id,retired_at) VALUES(?,?,?,?,?,?,?,?)
            """,g.executorId(),g.userId(),internal,g.endId(),g.revision(),g.successorId(),g.operationId(),nowSql);
        auth.db.update("INSERT INTO operations(id,user_id,resource_id,status,created_at,error_code) VALUES(?,?,?,'FAILED',?,?)",
            g.operationId(),g.userId(),g.sessionId(),nowSql,LostFocusRetirement.ERROR);
        auth.db.update("UPDATE operations SET status='FAILED',error_code=? WHERE user_id=? AND resource_id=? AND status='PENDING'",
            LostFocusRetirement.ERROR,g.userId(),g.sessionId());
        session.put("execution_status",LostFocusRetirement.STATUS).put("record_status","PARTIAL").put("last_error_code",LostFocusRetirement.ERROR);
        execution.save(session);
        check(auth.db.update("""
            UPDATE amvp_owner_bindings SET state='CLOSED',closed_at=? WHERE binding_id=? AND executor_id=? AND user_id=?
            AND owner_epoch=? AND state='ACTIVE' AND closed_at IS NULL
            """,nowSql,g.bindingId(),g.executorId(),g.userId(),g.ownerEpoch())==1,409,MISMATCH);
        check(auth.db.update("DELETE FROM active_execution_locks WHERE session_id=? AND user_id=? AND executor_id=? AND revision=?",
            internal,g.userId(),g.executorId(),g.revision())==1,409,MISMATCH);
        return auth.obj("operation_id",g.operationId(),"session_id",g.sessionId(),"status",LostFocusRetirement.STATUS,
            "policy_released",false);
    }

    static ObjectNode cleanup(MemberAuth auth, MemberExecution execution, Identity principal, String executor) {
        uuid(executor);
        check(executor.equals(principal.executor()),403,"EXECUTOR_MISMATCH");
        var retirement = auth.one("""
            SELECT r.operation_id,r.coordinated_end_id,s.source_session_id FROM focus_executor_retirements r
            JOIN focus_sessions s ON s.id=r.session_id AND s.user_id=r.user_id AND s.executor_id=r.executor_id
            WHERE r.executor_id=? AND r.user_id=? AND r.coordinated_end_id IS NOT NULL AND r.release_confirmed_at IS NULL
             AND s.execution_status='RELEASE_UNVERIFIED' AND s.policy_released_at IS NULL
            """,executor,principal.user());
        if (retirement==null) return null;
        var pending = auth.one("""
            SELECT generation,owner_epoch,owner_binding_id,writer_fence_id,capability_receipt_id,ready_operation_id,frozen_sha256,frozen_json
            FROM amvp_focus_preparations WHERE session_uuid=? AND executor_id=?
            """,retirement.get("source_session_id"),executor);
        check(pending!=null && pending.get("writer_fence_id")!=null
            && hash(pending.get("frozen_json").toString()).equals(pending.get("frozen_sha256")),409,MISMATCH);
        var ref=execution.parse(pending.get("frozen_json")).path("focus_ref");
        return auth.obj("contract","FOCURVE_COORDINATED_RETIRED_CLEANUP_1","retirement_id",retirement.get("operation_id"),
            "executor_id",executor,"owner_user_id",Long.toString(principal.user()),"owner_binding_id",pending.get("owner_binding_id"),
            "owner_epoch",pending.get("owner_epoch"),"generation",pending.get("generation"),"frozen_sha256",pending.get("frozen_sha256"),
            "focus_ref",ref,"start_operation_id",pending.get("ready_operation_id"),"end_operation_id",retirement.get("coordinated_end_id"),
            "writer_fence_id",pending.get("writer_fence_id"),"capability_receipt_id",pending.get("capability_receipt_id"));
    }
}
