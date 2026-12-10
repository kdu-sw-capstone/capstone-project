package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Set;
import static kr.ac.kdu.focurve.MemberAuth.*;
import static kr.ac.kdu.focurve.MemberIntervals.*;

final class LostFocusRetirement {
    static final String STATUS = "RELEASE_UNVERIFIED";
    static final String ERROR = "ORIGINAL_RELEASE_NOT_VERIFIED";
    private static final Set<String> CONTENT_FIELDS =
        Set.of("version", "keywords", "adult_domains", "image_blur", "usage_tracking");

    record Grant(String operationId, long userId, String sessionId, String executorId,
                 String successorExecutorId, String snapshotId, long revision,
                 String releaseCommandId, Instant notBefore, Instant notAfter, String secretSha256) {}

    record Scope(long sessionId, String commandId, long revision, boolean pending) {}

    private LostFocusRetirement() {}

    static ObjectNode retire(MemberAuth a, MemberExecution e, Grant g, Instant now) {
        check(!now.isBefore(g.notBefore()) && now.isBefore(g.notAfter()), 404, "NOT_FOUND");
        check(g.userId() > 0 && g.revision() > 1 && !g.executorId().equals(g.successorExecutorId()), 409,
            "RETIREMENT_SCOPE_MISMATCH");
        for (String id : new String[]{g.operationId(), g.sessionId(), g.executorId(), g.successorExecutorId(),
            g.snapshotId()}) uuid(id);
        if (g.releaseCommandId() != null) uuid(g.releaseCommandId());

        var actor = new Identity(g.userId(), null);
        e.ownerLock(actor);
        check(a.one("SELECT executor_id FROM focus_executor_retirements WHERE operation_id=? OR executor_id=?",
            g.operationId(), g.executorId()) == null, 409, "RETIREMENT_ALREADY_USED");
        var oldInstall = a.one("SELECT id,client_version,last_seen_at FROM extension_installations"
            + " WHERE id=? AND current_user_id=? FOR UPDATE", g.executorId(), g.userId());
        var originalVersion = oldInstall == null ? null : oldInstall.get("client_version");
        boolean allowOnlyLegacy = "0.1.34".equals(originalVersion);
        check(oldInstall != null && ("0.1.25".equals(originalVersion) || allowOnlyLegacy)
            && oldInstall.get("last_seen_at") != null
            && !Instant.parse(instant(oldInstall.get("last_seen_at"))).isAfter(now.minusSeconds(300)),
            409, "ORIGINAL_INSTALLATION_NOT_STALE");
        e.executor(actor, g.successorExecutorId());

        var row = a.one("SELECT id,body FROM focus_sessions WHERE source_session_id=? AND user_id=?"
            + " AND executor_id=? AND policy_snapshot_id=? AND desired_revision=? AND origin='MEMBER'"
            + " AND source='MANUAL' AND execution_status='ENDING' FOR UPDATE",
            g.sessionId(), g.userId(), g.executorId(), g.snapshotId(), g.revision());
        check(row != null, 409, "RETIREMENT_SCOPE_MISMATCH");
        long sessionId = ((Number)row.get("id")).longValue();
        ObjectNode session = e.parse(row.get("body"));
        check("MEMBER".equals(text(session, "origin")) && "MANUAL".equals(text(session, "source"))
            && "ENDING".equals(text(session, "execution_status"))
            && g.sessionId().equals(text(session, "session_id"))
            && g.executorId().equals(text(session, "executor_id"))
            && Long.toString(g.userId()).equals(text(session, "owner_user_id"))
            && g.snapshotId().equals(text(session, "policy_snapshot_id"))
            && session.path("desired_revision").longValue() == g.revision()
            && !session.hasNonNull("execution_mode") && !session.hasNonNull("basic_focus_transition")
            && !session.hasNonNull("native_transition_contract") && !session.hasNonNull("dom_transition_contract")
            && session.path("automatic_recovery_supported").isBoolean()
            && !session.path("automatic_recovery_supported").booleanValue()
            && !session.hasNonNull("ended_at") && !session.hasNonNull("policy_released_at")
            && session.hasNonNull("started_at") && session.path("duration_minutes").isIntegralNumber()
            && session.path("duration_minutes").asInt() >= 1 && session.path("duration_minutes").asInt() <= 180
            && !Instant.parse(text(session, "started_at"))
                .plusSeconds(60L * session.path("duration_minutes").asInt()).isAfter(now)
            && (!session.hasNonNull("planned_end_at")
                || !Instant.parse(text(session, "planned_end_at")).isAfter(now)),
            409, "RETIREMENT_SCOPE_MISMATCH");

        var lock = a.one("SELECT session_id FROM active_execution_locks WHERE user_id=? AND executor_id=?"
            + " AND session_id=? AND revision=? FOR UPDATE", g.userId(), g.executorId(), sessionId, g.revision());
        check(lock != null, 409, "RETIREMENT_SCOPE_MISMATCH");
        var snapshot = a.one("SELECT payload FROM policy_snapshots WHERE id=? AND user_id=? AND executor_id=?",
            g.snapshotId(), g.userId(), g.executorId());
        check(snapshot != null && noEffects(e.parse(snapshot.get("payload")), g, allowOnlyLegacy), 409, "RETIREMENT_POLICY_PRESENT");

        var command = a.one("SELECT id,payload FROM execution_commands WHERE session_id=? AND executor_id=?"
            + " AND desired_revision=? AND kind='RELEASE_POLICY' AND status='PENDING' FOR UPDATE",
            sessionId, g.executorId(), g.revision());
        check(command != null, 409, "RETIREMENT_RELEASE_NOT_PENDING");
        String releaseId = command.get("id").toString();
        var release = e.parse(command.get("payload"));
        check((g.releaseCommandId() == null || g.releaseCommandId().equals(releaseId))
            && "RELEASE_POLICY".equals(text(release, "type")) && g.sessionId().equals(text(release, "session_id"))
            && g.executorId().equals(text(release, "executor_id")) && releaseId.equals(text(release, "command_id"))
            && release.path("desired_revision").asLong(-1) == g.revision(), 409, "RETIREMENT_RELEASE_NOT_PENDING");
        check(a.one("SELECT id FROM execution_commands WHERE session_id=? AND status='PENDING' AND id<>? LIMIT 1",
            sessionId, releaseId) == null, 409, "RETIREMENT_RELEASE_NOT_PENDING");
        check(a.one("SELECT id FROM operations WHERE user_id=? AND resource_id=? AND status='PENDING' LIMIT 1",
            g.userId(), g.sessionId()) != null, 409, "RETIREMENT_RELEASE_NOT_PENDING");

        a.db.update("""
            INSERT INTO focus_executor_retirements
            (executor_id,user_id,session_id,release_command_id,release_revision,successor_executor_id,operation_id,retired_at)
            VALUES (?,?,?,?,?,?,?,?)
            """, g.executorId(), g.userId(), sessionId, releaseId, g.revision(), g.successorExecutorId(),
            g.operationId(), Timestamp.from(now));
        session.put("execution_status", STATUS);
        session.put("record_status", "PARTIAL");
        session.put("last_error_code", ERROR);
        e.save(session);
        a.db.update("UPDATE operations SET status='FAILED' WHERE user_id=? AND resource_id=? AND status='PENDING'",
            g.userId(), g.sessionId());
        check(a.db.update("DELETE FROM active_execution_locks WHERE user_id=? AND executor_id=? AND session_id=? AND revision=?",
            g.userId(), g.executorId(), sessionId, g.revision()) == 1, 409, "RETIREMENT_SCOPE_MISMATCH");
        return a.obj("operation_id", g.operationId(), "session_id", g.sessionId(), "status", STATUS,
            "policy_released", false, "retired_at", now.toString());
    }

    private static boolean noEffects(JsonNode snapshot, Grant g, boolean allowOnlyLegacy) {
        if (!g.snapshotId().equals(text(snapshot, "policy_snapshot_id"))
            || !Long.toString(g.userId()).equals(text(snapshot, "owner_user_id"))
            || !g.executorId().equals(text(snapshot, "executor_id"))
            || !"1.1".equals(text(snapshot, "format_version"))
            || !snapshot.path("sites").isArray()) return false;
        var sites = snapshot.path("sites");
        if (!(allowOnlyLegacy ? sites.size() == 1 && isAllowOnly(sites.get(0)) : sites.isEmpty())) return false;
        var content = snapshot.path("content_policy");
        if (!content.isObject()) return false;
        var fields = content.fieldNames();
        while (fields.hasNext()) if (!CONTENT_FIELDS.contains(fields.next())) return false;
        for (String name : CONTENT_FIELDS) {
            if (name.equals("version")) continue;
            var enabled = content.path(name).path("enabled");
            if (!enabled.isBoolean() || enabled.booleanValue()) return false;
        }
        return true;
    }


    private static boolean isAllowOnly(JsonNode site) {
        if (!site.isObject() || !"ALLOW".equals(text(site, "access_policy"))
            || site.has("block_timing") || !site.path("feature_policies").isArray()) return false;
        for (JsonNode policy : site.path("feature_policies")) {
            var enabled = policy.path("enabled");
            if (!enabled.isBoolean() || enabled.booleanValue()) return false;
        }
        return true;
    }

    static Scope scope(MemberAuth a, Identity i, String executorId) {
        var row = a.one("SELECT session_id,release_command_id,release_revision,release_confirmed_at"
            + " FROM focus_executor_retirements WHERE executor_id=? AND user_id=?", executorId, i.user());
        if (row == null) return null;
        check(executorId.equals(i.executor()) && row.get("release_command_id") != null, 403, "EXECUTOR_RETIRED");
        return new Scope(((Number)row.get("session_id")).longValue(), row.get("release_command_id").toString(),
            ((Number)row.get("release_revision")).longValue(), row.get("release_confirmed_at") == null);
    }
}
