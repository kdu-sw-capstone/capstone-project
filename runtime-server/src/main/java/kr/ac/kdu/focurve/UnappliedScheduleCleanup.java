package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.Duration;
import java.util.List;
import static kr.ac.kdu.focurve.MemberAuth.*;
import static kr.ac.kdu.focurve.MemberIntervals.*;

final class UnappliedScheduleCleanup {
    static final String ERROR = "SCHEDULE_APPLY_UNVERIFIED";
    private static final String SCOPE_MISMATCH = "SCHEDULE_CLEANUP_SCOPE_MISMATCH";
    private static final String EVIDENCE_PRESENT = "SCHEDULE_CLEANUP_EVIDENCE_PRESENT";
    static final String OBSERVATION = "SAME_INSTALLATION_NO_START_OBSERVED_1";

    record Grant(String operationId, long userId, String executorId, String sessionId,
                 String occurrenceId, String snapshotId, long revision,
                 Instant observedAt, Instant notBefore, Instant notAfter) {}

    private UnappliedScheduleCleanup() {}

    static void rejectLateExecution(JsonNode session) {
        check(!LostFocusRetirement.STATUS.equals(text(session, "execution_status"))
            || !ERROR.equals(text(session, "last_error_code")), 409, "SCHEDULE_START_ARCHIVED");
    }

    static ObjectNode archive(MemberAuth auth, MemberExecution execution, Grant grant, Instant now) {
        if (now.isBefore(grant.notBefore()) || !now.isBefore(grant.notAfter())) throw new Failure(404, "NOT_FOUND");
        check(grant.userId() > 0 && grant.revision() == 1
            && !grant.observedAt().isBefore(grant.notBefore()) && !grant.observedAt().isAfter(now),
            409, SCOPE_MISMATCH);
        for (String id : List.of(grant.operationId(), grant.executorId(), grant.sessionId(),
            grant.occurrenceId(), grant.snapshotId())) uuid(id);

        var owner = new Identity(grant.userId(), null);
        execution.ownerLock(owner);
        execution.executor(owner, grant.executorId());
        check(auth.one("SELECT id FROM operations WHERE id=?", grant.operationId()) == null, 409, "RETIREMENT_ALREADY_USED");
        var row = auth.one("""
            SELECT s.id,s.body
            FROM focus_sessions s JOIN active_execution_locks l
              ON l.session_id=s.id AND l.user_id=s.user_id AND l.executor_id=s.executor_id AND l.revision=s.desired_revision
            WHERE s.source_session_id=? AND s.user_id=? AND s.executor_id=? AND s.policy_snapshot_id=?
              AND s.desired_revision=? AND s.origin='MEMBER' AND s.source='SCHEDULE'
              AND s.execution_status='STARTING' AND s.started_at IS NULL AND s.ended_at IS NULL
              AND s.policy_released_at IS NULL AND s.active_duration_ms=0
            FOR UPDATE
            """, grant.sessionId(), grant.userId(), grant.executorId(), grant.snapshotId(), grant.revision());
        check(row != null, 409, SCOPE_MISMATCH);
        long internal = ((Number)row.get("id")).longValue();
        var session = execution.parse(row.get("body"));
        check("SCHEDULE".equals(text(session,"source")) && "MEMBER".equals(text(session,"origin"))
            && "STARTING".equals(text(session,"execution_status")) && !MemberExecution.coordinated(session)
            && grant.sessionId().equals(text(session,"session_id")) && grant.executorId().equals(text(session,"executor_id"))
            && Long.toString(grant.userId()).equals(text(session,"owner_user_id"))
            && grant.snapshotId().equals(text(session,"policy_snapshot_id"))
            && session.path("desired_revision").asLong(-1) == grant.revision()
            && !session.hasNonNull("started_at") && !session.hasNonNull("ended_at") && !session.hasNonNull("policy_released_at")
            && session.path("active_duration_ms").asLong(-1) == 0, 409, SCOPE_MISMATCH);

        var occurrence = auth.one("""
            SELECT o.scheduled_end_at FROM schedule_occurrences o JOIN schedules s ON s.id=o.schedule_id
            WHERE o.id=? AND o.session_id=? AND o.status='STARTING' AND s.user_id=? AND s.executor_id=?
            FOR UPDATE
            """, grant.occurrenceId(), internal, grant.userId(), grant.executorId());
        check(occurrence != null, 409, SCOPE_MISMATCH);
        Instant fixedEnd = Instant.parse(instant(occurrence.get("scheduled_end_at")));
        check(fixedEnd.equals(Instant.parse(text(session,"planned_end_at"))) && !fixedEnd.isAfter(grant.observedAt()),
            409, SCOPE_MISMATCH);
        var command = auth.one("""
            SELECT id,payload,execute_before FROM execution_commands
            WHERE session_id=? AND executor_id=? AND desired_revision=? AND kind='APPLY_POLICY' AND status='PENDING' FOR UPDATE
            """, internal, grant.executorId(), grant.revision());
        check(command != null && command.get("execute_before") != null, 409, SCOPE_MISMATCH);
        String commandId = command.get("id").toString();
        var payload = execution.parse(command.get("payload"));
        Instant deadline = Instant.parse(instant(command.get("execute_before")));
        Instant payloadDeadline = Instant.parse(text(payload,"execute_before"));
        var snapshot = auth.one("SELECT payload FROM policy_snapshots WHERE id=? AND user_id=? AND executor_id=?",
            grant.snapshotId(), grant.userId(), grant.executorId());
        check(commandId.equals(text(payload,"command_id")) && "APPLY_POLICY".equals(text(payload,"type"))
            && grant.sessionId().equals(text(payload,"session_id")) && grant.executorId().equals(text(payload,"executor_id"))
            && payload.path("desired_revision").asLong(-1) == grant.revision()
            && Duration.between(payloadDeadline,deadline).abs().compareTo(Duration.ofMillis(1)) <= 0
            && !deadline.isAfter(grant.observedAt()) && !payloadDeadline.isAfter(grant.observedAt()) && snapshot != null
            && payload.path("snapshot").equals(execution.parse(snapshot.get("payload")))
            && grant.snapshotId().equals(text(payload.path("snapshot"),"policy_snapshot_id")), 409, SCOPE_MISMATCH);
        check(auth.one("SELECT id FROM execution_commands WHERE session_id=? AND id<>? LIMIT 1", internal, commandId) == null
            && auth.one("SELECT id FROM execution_reports WHERE session_id=? LIMIT 1", internal) == null
            && auth.one("SELECT id FROM session_intervals WHERE session_id=? LIMIT 1", internal) == null
            && auth.one("SELECT id FROM local_execution_actions WHERE session_id=? LIMIT 1", internal) == null
            && auth.one("SELECT event_id FROM event_receipts WHERE resolved_session_id=? LIMIT 1", internal) == null
            && auth.one("SELECT command_id FROM browser_focus_apply_tickets WHERE command_id=? LIMIT 1", commandId) == null,
            409, EVIDENCE_PRESENT);

        // This records the operator's no-apply observation and consumes the single-use grant.
        // It carries no assertion that Chrome released a rule or completed a session.
        auth.db.update("""
            INSERT INTO operations(id,user_id,resource_id,status,created_at,error_code)
            VALUES(?,?,?,'FAILED',?,?)
            """, grant.operationId(), grant.userId(), grant.sessionId(), Timestamp.from(now), ERROR);
        auth.db.update("""
            UPDATE operations SET status='FAILED',error_code=? WHERE user_id=? AND resource_id=? AND status='PENDING'
            """, ERROR, grant.userId(), grant.sessionId());
        check(auth.db.update("UPDATE execution_commands SET status='SUPERSEDED' WHERE id=? AND status='PENDING'",
            commandId) == 1, 409, SCOPE_MISMATCH);
        check(auth.db.update("""
            UPDATE schedule_occurrences SET status='SKIPPED',reason='EVIDENCE_UNCONFIRMED'
            WHERE id=? AND session_id=? AND status='STARTING'
            """, grant.occurrenceId(), internal) == 1, 409, SCOPE_MISMATCH);
        session.put("execution_status", LostFocusRetirement.STATUS).put("record_status","PARTIAL").put("last_error_code",ERROR);
        execution.save(session);
        check(auth.db.update("""
            DELETE FROM active_execution_locks WHERE session_id=? AND user_id=? AND executor_id=? AND revision=?
            """, internal, grant.userId(), grant.executorId(), grant.revision()) == 1, 409, SCOPE_MISMATCH);
        return auth.obj("operation_id",grant.operationId(),"session_id",grant.sessionId(),
            "status",LostFocusRetirement.STATUS,"policy_released",false);
    }
}
