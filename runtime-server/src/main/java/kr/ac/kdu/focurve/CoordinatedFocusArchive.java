package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import static kr.ac.kdu.focurve.MemberAuth.*;
import static kr.ac.kdu.focurve.MemberIntervals.*;

/** Operator-only archive of an expired, no-effect coordinated browser session. */
final class CoordinatedFocusArchive {
    private static final String SCOPE = "COORDINATED_ARCHIVE_SCOPE_MISMATCH";
    private static final String EVIDENCE = "COORDINATED_ARCHIVE_EVIDENCE_PRESENT";
    private static final String ERROR = LostFocusRetirement.ERROR;
    private static final Set<String> CONTENT = Set.of("keywords", "adult_domains", "image_blur", "usage_tracking");
    private static final Set<String> SNAPSHOT_FIELDS = Set.of("sites", "created_at", "executor_id", "owner_user_id",
        "content_policy", "format_version", "source_version", "policy_snapshot_id");

    record Grant(String operationId, long userId, String sessionId, String executorId, String successorId,
                 String snapshotId, long revision, String bindingId, long ownerEpoch, long generation,
                 String frozenHash, String endId, Instant notBefore, Instant notAfter) {}

    private CoordinatedFocusArchive() {}

    static ObjectNode archive(MemberAuth auth, MemberExecution execution, Grant grant, Instant now) {
        return archive(auth, execution, grant, now, false);
    }

    static ObjectNode archiveUnconfirmedStart(MemberAuth auth, MemberExecution execution, Grant grant, Instant now) {
        return archive(auth, execution, grant, now, true);
    }

    private static ObjectNode archive(MemberAuth auth, MemberExecution execution, Grant grant, Instant now,
                                      boolean quarantine) {
        AmvpBridgeSupport.transaction();
        check(!now.isBefore(grant.notBefore()) && now.isBefore(grant.notAfter()), 404, "NOT_FOUND");
        check(grant.userId() > 0 && grant.revision() > 0 && grant.ownerEpoch() > 0 && grant.generation() > 0
            && !grant.executorId().equals(grant.successorId()) && grant.frozenHash().matches("[0-9a-f]{64}"),
            409, SCOPE);
        for (String id : List.of(grant.operationId(), grant.sessionId(), grant.executorId(), grant.successorId(),
                grant.snapshotId(), grant.bindingId(), grant.endId())) uuid(id);

        var owner = new Identity(grant.userId(), null);
        execution.ownerLock(owner);
        check(auth.one("SELECT id FROM operations WHERE id=?", grant.operationId()) == null, 409, "RETIREMENT_ALREADY_USED");
        execution.executor(owner, grant.executorId());
        execution.executor(owner, grant.successorId());

        var old = auth.one("SELECT last_seen_at FROM extension_installations WHERE id=? AND current_user_id=? FOR UPDATE",
            grant.executorId(), grant.userId());
        check(old != null && old.get("last_seen_at") != null
            && !Instant.parse(instant(old.get("last_seen_at"))).isAfter(now.minusSeconds(300)),
            409, "ORIGINAL_INSTALLATION_NOT_STALE");
        requireBindings(auth, grant);

        var row = auth.one("""
            SELECT s.id,s.body FROM focus_sessions s
            JOIN active_execution_locks l ON l.session_id=s.id AND l.user_id=s.user_id
              AND l.executor_id=s.executor_id AND l.revision=s.desired_revision
            WHERE s.source_session_id=? AND s.user_id=? AND s.executor_id=? AND s.policy_snapshot_id=?
              AND s.desired_revision=? AND s.origin='MEMBER' AND s.source='MANUAL' AND s.execution_status='STARTING'
              AND s.started_at IS NULL AND s.planned_end_at IS NULL AND s.ended_at IS NULL
              AND s.policy_released_at IS NULL AND s.active_duration_ms=0 FOR UPDATE
            """, grant.sessionId(), grant.userId(), grant.executorId(), grant.snapshotId(), grant.revision());
        check(row != null, 409, SCOPE);
        long internal = ((Number) row.get("id")).longValue();
        var session = execution.parse(row.get("body"));
        check(MemberExecution.coordinated(session) && "MANUAL".equals(text(session, "source"))
            && "MEMBER".equals(text(session, "origin")) && "STARTING".equals(text(session, "execution_status"))
            && grant.sessionId().equals(text(session, "session_id")) && grant.snapshotId().equals(text(session, "policy_snapshot_id"))
            && grant.executorId().equals(text(session, "executor_id"))
            && Long.toString(grant.userId()).equals(text(session, "owner_user_id"))
            && session.path("desired_revision").asLong(-1) == grant.revision()
            && session.path("active_duration_ms").asLong(-1) == 0
            && !session.hasNonNull("started_at") && !session.hasNonNull("planned_end_at")
            && !session.hasNonNull("ended_at") && !session.hasNonNull("policy_released_at"), 409, SCOPE);
        verifyRun(auth, execution, grant, now, false, quarantine);
        verifyRemainingEvidence(auth, grant.sessionId(), internal);
        if (quarantine) {
            check("PENDING".equals(text(session, "record_status")), 409, SCOPE);
            quarantine(auth, grant, internal, now);
        }

        auth.db.update("""
            INSERT INTO operations (id,user_id,resource_id,status,created_at,error_code)
            VALUES(?,?,?,'FAILED',?,?)
            """, grant.operationId(), grant.userId(), grant.sessionId(), Timestamp.from(now), ERROR);
        auth.db.update("""
            UPDATE operations SET status='FAILED',error_code=?
            WHERE user_id=? AND resource_id=? AND status='PENDING'
            """, ERROR, grant.userId(), grant.sessionId());
        session.put("execution_status", LostFocusRetirement.STATUS).put("record_status", "PARTIAL")
            .put("last_error_code", ERROR);
        execution.save(session);
        check(auth.db.update("""
            UPDATE amvp_owner_bindings SET state='CLOSED',closed_at=?
            WHERE binding_id=? AND user_id=? AND executor_id=? AND owner_epoch=? AND state='ACTIVE' AND closed_at IS NULL
            """, Timestamp.from(now), grant.bindingId(), grant.userId(), grant.executorId(), grant.ownerEpoch()) == 1,
            409, SCOPE);
        check(auth.db.update("""
            DELETE FROM active_execution_locks WHERE session_id=? AND user_id=? AND executor_id=? AND revision=?
            """, internal, grant.userId(), grant.executorId(), grant.revision()) == 1, 409, SCOPE);
        if (!quarantine) {
            new MemberAccounts(auth).disconnect(owner, grant.executorId());
        }
        return auth.obj("operation_id", grant.operationId(), "session_id", grant.sessionId(),
            "status", LostFocusRetirement.STATUS, "policy_released", false);
    }

    private static void quarantine(MemberAuth auth, Grant grant, long internal, Instant now) {
        var cutoff = Timestamp.from(now.minusSeconds(300));
        var nowSql = Timestamp.from(now);
        var end = auth.one("""
            SELECT execute_before FROM amvp_focus_controls WHERE operation_id=? AND session_uuid=?
              AND owner_binding_id=? AND execute_before<? FOR UPDATE
            """, grant.endId(), grant.sessionId(), grant.bindingId(), cutoff);
        check(end != null, 409, "END_GRACE_PERIOD_PENDING");
        check(auth.one("""
            SELECT executor_id FROM focus_executor_presence WHERE executor_id=? AND user_id=?
              AND observed_at>=? FOR UPDATE
            """, grant.executorId(), grant.userId(), cutoff) == null, 409, "ORIGINAL_INSTALLATION_NOT_STALE");
        check(auth.one("""
            SELECT id FROM extension_tokens WHERE executor_id=? AND user_id=? AND revoked_at IS NULL
              AND access_expires_at>? LIMIT 1 FOR UPDATE
            """, grant.executorId(), grant.userId(), nowSql) == null, 409, "ORIGINAL_AUTHENTICATION_RECENT");
        check(auth.one("""
            SELECT executor_id FROM focus_executor_presence WHERE executor_id=? AND user_id=?
              AND observed_at BETWEEN ? AND ? AND observed_at>? FOR UPDATE
            """, grant.successorId(), grant.userId(), cutoff, nowSql, end.get("execute_before")) != null,
            409, "SUCCESSOR_NOT_CURRENT");
        // Preserve the durable release obligation even though no START receipt is available.
        auth.db.update("""
            INSERT INTO focus_executor_retirements(executor_id,user_id,session_id,coordinated_end_id,release_revision,
                successor_executor_id,operation_id,retired_at) VALUES(?,?,?,?,?,?,?,?)
            """, grant.executorId(), grant.userId(), internal, grant.endId(), grant.revision(), grant.successorId(),
            grant.operationId(), nowSql);
        auth.db.update("""
            UPDATE extension_tokens SET revoked_at=? WHERE executor_id=? AND user_id=? AND revoked_at IS NULL
            """, nowSql, grant.executorId(), grant.userId());
    }

    static void requireBindings(MemberAuth auth, Grant grant) {
        check(auth.one("""
            SELECT binding_id FROM amvp_owner_bindings
            WHERE binding_id=? AND user_id=? AND executor_id=? AND owner_epoch=? AND state='ACTIVE' AND closed_at IS NULL
            FOR UPDATE
            """, grant.bindingId(), grant.userId(), grant.executorId(), grant.ownerEpoch()) != null, 409, SCOPE);
        check(auth.one("""
            SELECT binding_id FROM amvp_owner_bindings
            WHERE user_id=? AND executor_id=? AND state='ACTIVE' AND closed_at IS NULL FOR UPDATE
            """, grant.userId(), grant.successorId()) != null, 409, SCOPE);
    }

    static void verifyRun(MemberAuth auth, MemberExecution execution, Grant grant, Instant now, boolean applied) {
        verifyRun(auth, execution, grant, now, applied, applied);
    }

    private static void verifyRun(MemberAuth auth, MemberExecution execution, Grant grant, Instant now,
                                  boolean applied, boolean policyMayHaveApplied) {
        var run = auth.one("""
            SELECT frozen_json,state_json FROM amvp_focus_runs
            WHERE session_uuid=? AND owner_binding_id=? AND executor_id=? AND owner_epoch=? AND actor_generation=?
              AND current_operation_id=? AND frozen_sha256=? AND last_receipt_seq=? FOR UPDATE
            """, grant.sessionId(), grant.bindingId(), grant.executorId(), grant.ownerEpoch(), grant.generation(),
            grant.endId(), grant.frozenHash(), applied ? 1 : 0);
        check(run != null, 409, SCOPE);
        var frozen = execution.parse(run.get("frozen_json"));
        var ref = frozen.path("focus_ref");
        var state = execution.parse(run.get("state_json"));
        check(hash(AdditionalConfigContract.canonical(frozen)).equals(grant.frozenHash())
            && frozen.path("attachment").isNull() && grant.sessionId().equals(ref.path("session_id").asText())
            && grant.snapshotId().equals(ref.path("snapshot_id").asText())
            && ref.path("desired_revision").asLong(-1) == grant.revision()
            && "ENDING".equals(state.path("state").asText()) && state.path("confirmed_ms").asLong(-1) == 0
            && grant.endId().equals(state.path("operation_id").asText()) && ref.equals(state.path("focus_ref")), 409, SCOPE);
        var prep = auth.one("""
            SELECT frozen_json,ready_operation_id FROM amvp_focus_preparations
            WHERE session_uuid=? AND generation=? AND owner_binding_id=? AND executor_id=? AND owner_epoch=?
              AND frozen_sha256=? AND ready_operation_id IS NOT NULL AND writer_fence_id IS NOT NULL
              AND expires_at<? FOR UPDATE
            """, grant.sessionId(), grant.generation(), grant.bindingId(), grant.executorId(), grant.ownerEpoch(),
            grant.frozenHash(), Timestamp.from(now));
        check(prep != null && hash(prep.get("frozen_json").toString()).equals(grant.frozenHash())
            && frozen.equals(execution.parse(prep.get("frozen_json"))), 409, SCOPE);
        var controls = auth.db.queryForList("""
            SELECT operation_id,command_json,execute_before FROM amvp_focus_controls
            WHERE session_uuid=? AND owner_binding_id=? ORDER BY issued_at,operation_id FOR UPDATE
            """, grant.sessionId(), grant.bindingId());
        check(controls.size() >= 2 && grant.endId().equals(controls.getLast().get("operation_id"))
            && prep.get("ready_operation_id").equals(controls.getFirst().get("operation_id")), 409, SCOPE);
        for (var control : controls) {
            var envelope = execution.parse(control.get("command_json"));
            var command = envelope.path("command");
            String expectedAction = control == controls.getFirst() ? "START" : "END";
            check(expectedAction.equals(command.path("action").asText()) && ref.equals(command.path("focus_ref"))
                && command.path("operation_id").asText().equals(control.get("operation_id"))
                && grant.bindingId().equals(envelope.path("owner_binding_id").asText())
                && grant.executorId().equals(envelope.path("executor_id").asText())
                && envelope.path("owner_epoch").asLong(-1) == grant.ownerEpoch()
                && !Instant.parse(instant(control.get("execute_before"))).isAfter(now)
                && !Instant.parse(envelope.path("execute_before").asText()).isAfter(now), 409, SCOPE);
        }
        verifySnapshot(auth, execution, grant, frozen, ref, policyMayHaveApplied);
    }

    private static void verifySnapshot(MemberAuth auth, MemberExecution execution, Grant grant,
                                       ObjectNode frozen, JsonNode ref, boolean policyMayHaveApplied) {
        var stored = auth.one("""
            SELECT payload,payload_hash,format_version FROM policy_snapshots
            WHERE id=? AND user_id=? AND executor_id=? FOR UPDATE
            """, grant.snapshotId(), grant.userId(), grant.executorId());
        String raw = frozen.path("snapshot_raw").textValue();
        check(stored != null && raw != null && hash(raw).equals(stored.get("payload_hash"))
            && hash(raw).equals(ref.path("snapshot_sha256").asText())
            && ref.path("snapshot_format").asText().equals(stored.get("format_version")), 409, SCOPE);
        var snapshot = execution.parse(raw);
        check(snapshot.equals(execution.parse(stored.get("payload"))) && snapshot.path("sites").isArray()
            && (policyMayHaveApplied ? knownFocusSites(snapshot) : snapshot.path("sites").isEmpty())
            && grant.snapshotId().equals(snapshot.path("policy_snapshot_id").asText())
            && grant.executorId().equals(snapshot.path("executor_id").asText())
            && Long.toString(grant.userId()).equals(snapshot.path("owner_user_id").asText())
            && ref.path("snapshot_format").asText().equals(snapshot.path("format_version").asText()), 409, SCOPE);
        snapshot.fieldNames().forEachRemaining(field -> check(SNAPSHOT_FIELDS.contains(field)
            || policyMayHaveApplied && "site_match_strategy".equals(field), 409, SCOPE));
        var policy = snapshot.path("content_policy");
        check(policy.isObject(), 409, SCOPE);
        policy.fieldNames().forEachRemaining(field -> check("version".equals(field) || CONTENT.contains(field), 409, SCOPE));
        for (String name : CONTENT) {
            var enabled = policy.path(name).path("enabled");
            check(enabled.isBoolean() && !enabled.booleanValue(), 409, SCOPE);
        }
    }

    private static boolean knownFocusSites(JsonNode snapshot) {
        var sites = snapshot.path("sites");
        String format = snapshot.path("format_version").asText();
        if (!Set.of("1.1","1.2","1.3").contains(format) || sites.isEmpty()) return false;
        if ("1.1".equals(format) ? snapshot.has("site_match_strategy") :
                !"MOST_SPECIFIC_HOST".equals(snapshot.path("site_match_strategy").asText())) return false;
        boolean hasFocus = false;
        for (var site : sites) {
            String policy = site.path("access_policy").asText();
            if (!Set.of("BLOCK","ALLOW","RECORD").contains(policy) || !site.path("feature_policies").isArray()) return false;
            if ("BLOCK".equals(policy) && "1.3".equals(format)) {
                String timing = site.path("block_timing").asText();
                if (!Set.of("FOCUS","ALWAYS").contains(timing)) return false;
                hasFocus |= "FOCUS".equals(timing);
            } else {
                if (site.has("block_timing")) return false;
                hasFocus |= "BLOCK".equals(policy);
            }
            for (var feature : site.path("feature_policies")) if (feature.path("enabled").asBoolean(true)) return false;
        }
        return hasFocus;
    }

    private static void verifyRemainingEvidence(MemberAuth auth, String sessionId, long internal) {
        check(auth.one("SELECT receipt_id FROM amvp_focus_receipts WHERE session_uuid=? LIMIT 1", sessionId) == null
            && auth.one("SELECT operation_id FROM amvp_focus_recovery_observations WHERE session_uuid=? LIMIT 1", sessionId) == null
            && auth.one("SELECT session_uuid FROM amvp_focus_attachments WHERE session_uuid=? LIMIT 1", sessionId) == null
            && auth.one("SELECT id FROM execution_commands WHERE session_id=? LIMIT 1", internal) == null
            && auth.one("SELECT id FROM execution_reports WHERE session_id=? LIMIT 1", internal) == null
            && auth.one("SELECT id FROM session_intervals WHERE session_id=? LIMIT 1", internal) == null
            && auth.one("SELECT id FROM local_execution_actions WHERE session_id=? LIMIT 1", internal) == null
            && auth.one("SELECT event_id FROM event_receipts WHERE resolved_session_id=? LIMIT 1", internal) == null,
            409, EVIDENCE);
    }
}

