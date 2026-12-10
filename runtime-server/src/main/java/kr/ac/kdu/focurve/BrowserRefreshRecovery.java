package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.servlet.http.HttpServletRequest;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import static kr.ac.kdu.focurve.MemberAuth.*;
import static kr.ac.kdu.focurve.MemberIntervals.text;

/** Account credential repair; existing rule ownership, visits and sessions are never rewritten. */
final class BrowserRefreshRecovery {
    static final String VERSION = "BROWSER_SAME_OWNER_REAUTH_1";

    static boolean validOwner(String owner) {
        if (!owner.matches("[1-9][0-9]{0,18}")) return false;
        String maximum = Long.toString(Long.MAX_VALUE);
        return owner.length() < maximum.length() || owner.compareTo(maximum) <= 0;
    }

    static boolean matches(JsonNode proof) {
        return proof != null && VERSION.equals(proof.path("version").asText());
    }

    static void configured(MemberAuth a, String callback) {
        check(a.browserRefreshRecoveryEnabled && a.browserRefreshOrigin.matches("chrome-extension://[a-p]{32}") &&
                callback.equals(a.browserRefreshOrigin + "/popup/popup.html") && a.callbacks.contains(callback),
                409, "BROWSER_RECOVERY_UNAVAILABLE");
    }

    static ObjectNode begin(MemberAuth a, HttpServletRequest req, JsonNode body, String executor, String link) {
        String callback = text(body, "callback_uri");
        configured(a, callback);
        // Chrome sets Origin on this cross-origin JSON request from the worker.
        check(a.browserRefreshOrigin.equals(req.getHeader("Origin")), 403, "RECOVERY_ORIGIN_MISMATCH");
        JsonNode input = body.path("browser_recovery");
        check(input.isObject() && input.size() == 2 && !body.has("recovery_owner_user_id"), 422, "INVALID_BROWSER_RECOVERY");
        String owner = text(input, "owner_user_id"), accessHash = text(input, "previous_access_sha256");
        check(validOwner(owner) && accessHash.matches("[0-9a-f]{64}"), 422, "INVALID_BROWSER_RECOVERY");
        var token = a.one("SELECT family_id,auth_version FROM extension_tokens WHERE access_hash=? AND executor_id=? AND user_id=?",
                accessHash, executor, Long.parseLong(owner));
        check(token != null, 409, "RECOVERY_CREDENTIAL_MISMATCH");
        ObjectNode proof = a.obj("version", VERSION, "operation_id", link, "link_id", link, "executor_id", executor,
                "owner", owner, "auth_version", token.get("auth_version"), "family_id", token.get("family_id"),
                "callback_uri",callback,"idle_confirmed", false);
        current(a,proof);
        proof.put("seal",seal(a,proof));
        return proof;
    }

    private static void current(MemberAuth a, JsonNode proof) {
        String ex=text(proof,"executor_id"), family=text(proof,"family_id");
        long owner=Long.parseLong(text(proof,"owner")), generation=proof.path("auth_version").asLong(-1);
        var user=a.one("SELECT auth_version FROM users WHERE id=? FOR UPDATE",owner);
        check(user!=null && ((Number)user.get("auth_version")).longValue()==generation,409,"RECOVERY_GENERATION_CHANGED");
        var install=a.one("SELECT current_user_id FROM extension_installations WHERE id=? FOR UPDATE",ex);
        check(install!=null && install.get("current_user_id") instanceof Number n && n.longValue()==owner,409,"RECOVERY_OWNER_MISMATCH");
        var live=a.db.queryForList("SELECT family_id,user_id,auth_version FROM extension_tokens WHERE executor_id=? AND revoked_at IS NULL AND expires_at>CURRENT_TIMESTAMP(3) FOR UPDATE",ex);
        check(live.size()==1 && family.equals(live.get(0).get("family_id")) && ((Number)live.get(0).get("user_id")).longValue()==owner &&
                live.get(0).get("auth_version") instanceof Number v && v.longValue()==generation,409,"RECOVERY_FAMILY_CHANGED");
        check(a.one("SELECT user_id FROM active_execution_locks WHERE executor_id=? FOR UPDATE",ex)==null,409,"RELEASE_UNCONFIRMED");
        check(a.one("SELECT id FROM focus_sessions WHERE executor_id=? AND (execution_status IS NULL OR execution_status NOT IN ('ENDED','START_FAILED','INTERRUPTED')) LIMIT 1 FOR UPDATE",ex)==null,409,"RECOVERY_SESSION_UNCONFIRMED");
        check(a.one("SELECT event_id FROM event_receipts WHERE executor_id=? AND (status IS NULL OR status <> 'ACCEPTED') LIMIT 1 FOR UPDATE",ex)==null,409,"RECOVERY_RECEIPT_UNCONFIRMED");
    }

    static String seal(MemberAuth a, JsonNode p) {
        try {
            var mac=Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(a.encryptionKey,"HmacSHA256"));
            var fields=List.of(VERSION,text(p,"operation_id"),text(p,"link_id"),text(p,"executor_id"),text(p,"owner"),text(p,"family_id"),
                    text(p,"callback_uri"),a.origin,p.path("auth_version").asLong(-1),p.path("idle_confirmed").asBoolean());
            return HexFormat.of().formatHex(mac.doFinal(a.json.writeValueAsBytes(fields)));
        } catch (Exception failure) { throw new Failure(409,"RECOVERY_EVIDENCE_INVALID"); }
    }

    static void validate(MemberAuth a, Map<String,Object> link, JsonNode proof, long webOwner) {
        configured(a,text(proof,"callback_uri"));
        check(text(proof,"callback_uri").equals(link.get("callback_uri")) && text(proof,"owner").equals(Long.toString(webOwner)),
                409,"RECOVERY_OWNER_MISMATCH");
        check(proof.path("idle_confirmed").asBoolean(),409,"EXECUTION_EVIDENCE_REQUIRED");
        current(a,proof);
    }

    static void retire(MemberAuth a, JsonNode p, long owner) {
        int retired=a.db.update("UPDATE extension_tokens SET revoked_at=? WHERE family_id=? AND executor_id=? AND user_id=? AND auth_version=? AND revoked_at IS NULL AND expires_at>CURRENT_TIMESTAMP(3)",
                now(),text(p,"family_id"),text(p,"executor_id"),owner,p.path("auth_version").asLong(-1));
        check(retired==1,409,"RECOVERY_FAMILY_CHANGED");
    }
}
