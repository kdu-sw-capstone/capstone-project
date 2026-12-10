package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import org.springframework.transaction.support.TransactionTemplate;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Verifies the member and frozen APPLY command. The extension reports browser effects separately. */
final class BrowserFocusApplyVerifier {
    private final MemberAuth auth;
    private final TransactionTemplate transactions;
    final String instance = UUID.randomUUID().toString();

    BrowserFocusApplyVerifier(MemberAuth auth, TransactionTemplate transactions) {
        this.auth = auth;
        this.transactions = transactions;
    }

    record Observation(long owner,String executor,String session,String command,long revision,String snapshot,
        String originalId,String mode,String snapshotDigest,String commandDigest,String deadline) {}

    private enum Access { INSPECT, CONSUME, READBACK }
    Observation consume(HttpServletRequest request, String nonce) {
        return byNonce(request,nonce,Access.CONSUME);
    }
    Observation inspect(HttpServletRequest request, String nonce) {
        return byNonce(request,nonce,Access.INSPECT);
    }
    Observation readback(HttpServletRequest request,String command,String session) {
        MemberIntervals.uuid(command);
        MemberIntervals.uuid(session);
        return verify(request,Access.READBACK,command,session);
    }
    private Observation byNonce(HttpServletRequest request,String nonce,Access access) {
        check(nonce != null && nonce.matches("[A-Za-z0-9_-]{43}"),403,"INVALID_FOCUS_TICKET");
        return verify(request,access,hash(nonce),null);
    }
    private Observation verify(HttpServletRequest request,Access access,String key,String sessionIdForReadback) {
        String bearer = request.getHeader("Authorization");
        check(bearer != null && bearer.startsWith("Bearer "),401,"EXTENSION_AUTH_REQUIRED");
        boolean readback=access==Access.READBACK;
        return transactions.execute(tx -> {
            Identity identity = auth.identity(request,true);
            String condition=readback ? """
                AND c.id=? AND s.source_session_id=? AND t.used_at IS NOT NULL AND t.consumed_original_sha256 IS NOT NULL
                AND ((s.execution_status='STARTING' AND s.desired_revision=c.desired_revision AND c.status='PENDING' AND t.expires_at>CURRENT_TIMESTAMP(3) AND c.execute_before>CURRENT_TIMESTAMP(3))
                      OR (c.status='ACKNOWLEDGED' AND ((s.execution_status='RUNNING' AND s.desired_revision=c.desired_revision)
                         OR (s.desired_revision>c.desired_revision AND EXISTS (
                           SELECT 1 FROM execution_commands transition
                           WHERE transition.session_id=s.id AND transition.executor_id=s.executor_id
                             AND transition.desired_revision=s.desired_revision-1 AND transition.status='ACKNOWLEDGED'
                             AND ((s.execution_status='PAUSED' AND transition.kind='PAUSE_FOCUS')
                               OR (s.execution_status='RUNNING' AND transition.kind='RESUME_FOCUS')))))))
                """ : """
                AND t.nonce_hash=? AND t.used_at IS NULL AND s.execution_status='STARTING' AND s.desired_revision=c.desired_revision AND c.status='PENDING'
                AND t.expires_at>CURRENT_TIMESTAMP(3) AND c.execute_before>CURRENT_TIMESTAMP(3)
                """;
            var args=new java.util.ArrayList<Object>(java.util.List.of(instance,identity.user(),identity.executor(),hash(bearer.substring(7)),key));
            if(readback)args.add(sessionIdForReadback);
            var row=auth.one("""
                SELECT c.id AS cid, c.payload AS command_payload, c.desired_revision AS rev, s.desired_revision AS live_rev,
                       s.source_session_id AS sid, s.body AS session_payload, s.duration_minutes AS minutes,s.execution_status AS phase,
                       p.id AS pid, p.payload AS snapshot_payload, t.mode, t.original_id
                FROM browser_focus_apply_tickets t
                JOIN execution_commands c ON c.id=t.command_id AND c.kind='APPLY_POLICY'
                JOIN focus_sessions s ON s.id=c.session_id AND s.user_id=t.user_id AND s.executor_id=c.executor_id
                JOIN active_execution_locks l ON l.user_id=s.user_id AND l.executor_id=s.executor_id
                    AND l.session_id=s.id AND l.revision=s.desired_revision
                JOIN policy_snapshots p ON p.id=s.policy_snapshot_id AND p.user_id=s.user_id AND p.executor_id=s.executor_id
                JOIN extension_tokens a ON a.user_id=s.user_id AND a.executor_id=s.executor_id
                    AND a.auth_version=t.auth_version AND a.family_id=t.family_id
                JOIN users u ON u.id=a.user_id AND u.auth_version=a.auth_version
                JOIN extension_installations i ON i.id=a.executor_id AND i.current_user_id=a.user_id
                WHERE (t.server_instance=? OR (s.execution_status IN ('RUNNING','PAUSED')
                    AND c.status='ACKNOWLEDGED' AND t.used_at IS NOT NULL AND t.consumed_original_sha256 IS NOT NULL))
                    AND t.purpose='BROWSER_FOCUS_APPLY'
                    AND s.user_id=? AND s.executor_id=? AND a.access_hash=? AND a.revoked_at IS NULL AND a.access_expires_at>CURRENT_TIMESTAMP(3)
                """+condition+" FOR UPDATE",args.toArray());
            check(row!=null,409,"FOCUS_TICKET_NOT_CURRENT");
            check("WEB_ONCE".equals(row.get("mode")) || "POPUP_ONCE".equals(row.get("mode")),409,"INVALID_FOCUS_PURPOSE");
            String sessionId=row.get("sid").toString(), commandId=row.get("cid").toString(), snapshotId=row.get("pid").toString();
            long revision=((Number)row.get("rev")).longValue();
            JsonNode command=parse(row,"command_payload"),session=parse(row,"session_payload"),snapshot=parse(row,"snapshot_payload");
            check(command.path("type").asText().equals("APPLY_POLICY") && commandId.equals(command.path("command_id").asText())
                && sessionId.equals(command.path("session_id").asText()) && identity.executor().equals(command.path("executor_id").asText())
                && revision==command.path("desired_revision").asLong(-1) && command.path("snapshot").equals(snapshot)
                && snapshotId.equals(snapshot.path("policy_snapshot_id").asText())
                && identity.executor().equals(snapshot.path("executor_id").asText())
                && Long.toString(identity.user()).equals(snapshot.path("owner_user_id").asText())
                && sessionId.equals(session.path("session_id").asText()) && snapshotId.equals(session.path("policy_snapshot_id").asText())
                && identity.executor().equals(session.path("executor_id").asText()) && Long.toString(identity.user()).equals(session.path("owner_user_id").asText())
                && ((Number)row.get("live_rev")).longValue()==session.path("desired_revision").asLong(-1) && row.get("phase").equals(session.path("execution_status").asText())
                && ("STARTING".equals(row.get("phase")) || (session.hasNonNull("started_at") && !session.hasNonNull("ended_at")
                    && !session.hasNonNull("first_nr_failure") && !session.hasNonNull("first_dp_failure")))
                && "MEMBER".equals(session.path("origin").asText()) && "MANUAL".equals(session.path("source").asText())
                && ((Number)row.get("minutes")).intValue()==command.path("duration_minutes").asInt(-1),409,"FOCUS_ORIGINAL_MISMATCH");
            Instant commandDeadline = Instant.parse(command.path("execute_before").asText());
            Observation observation=new Observation(identity.user(),identity.executor(),sessionId,commandId,revision,snapshotId,
                row.get("original_id").toString(),row.get("mode").toString(),BrowserFocusCanonical.digest(snapshot),
                BrowserFocusCanonical.digest(command),command.path("execute_before").asText());
            if(access!=Access.CONSUME)return observation;
            // Recheck expirations in the final write, after any lock waits and payload processing.
            int count=auth.db.update("""
                UPDATE browser_focus_apply_tickets SET used_at=CURRENT_TIMESTAMP(3)
                WHERE nonce_hash=? AND used_at IS NULL AND expires_at>CURRENT_TIMESTAMP(3)
                    AND ? > CURRENT_TIMESTAMP(3)
                    AND EXISTS (SELECT 1 FROM execution_commands c WHERE c.id=? AND c.execute_before>CURRENT_TIMESTAMP(3))
                    AND EXISTS (SELECT 1 FROM extension_tokens a WHERE a.access_hash=? AND a.revoked_at IS NULL AND a.access_expires_at>CURRENT_TIMESTAMP(3))
                """,key,java.sql.Timestamp.from(commandDeadline),commandId,hash(bearer.substring(7)));
            check(count==1,409,"FOCUS_TICKET_NOT_CURRENT");
            return observation;
        });
    }
    private JsonNode parse(Map<String,Object> row,String field) {
        try { return auth.json.readTree(row.get(field).toString()); }
        catch (Exception invalid) { throw new Failure(409,"FOCUS_ORIGINAL_MISMATCH"); }
    }
}
