package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.servlet.http.HttpServletRequest;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.Map;
import java.util.function.Supplier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.*;
import static kr.ac.kdu.focurve.MemberAuth.*;
import static kr.ac.kdu.focurve.MemberIntervals.*;

@RestController
@Profile("member-runtime | local-integration")
@RequestMapping("/api/v1/extension-installations/{executor}/focus-cleanup")
final class RetiredFocusCleanupApprovalApi {
    private final MemberAuth auth;
    private final MemberExecution execution;
    private final TransactionTemplate tx;
    private final String extensionOrigin;
    private static final String DENIED = "CLEANUP_APPROVAL_UNAVAILABLE";

    RetiredFocusCleanupApprovalApi(MemberAuth auth, MemberExecution execution, PlatformTransactionManager manager,
        @Value("${focurve.cleanup.extension-origin:chrome-extension://kkjlbdncajkaioepnhcilfchddogklfg}") String origin) {
        this.auth = auth;
        this.execution = execution;
        this.tx = new TransactionTemplate(manager);
        this.tx.setIsolationLevel(org.springframework.transaction.TransactionDefinition.ISOLATION_READ_COMMITTED);
        this.extensionOrigin = origin;
    }

    @PostMapping(value="/approval", consumes="application/json")
    ResponseEntity<?> approve(HttpServletRequest req,@PathVariable String executor,@RequestBody JsonNode body) {
        return handle(req,() -> {
            check(req.getHeader("Authorization")==null && req.getHeader("X-Installation-Proof")==null,403,DENIED);
            var web=auth.web(req,true,true);
            uuid(executor);
            keys(body,"session_id","writer_fence_id","code_challenge");
            String session=text(body,"session_id"), fence=text(body,"writer_fence_id"), challenge=text(body,"code_challenge");
            uuid(session);
            uuid(fence);
            check(validRandom(challenge),422,"INVALID_CLEANUP_CHALLENGE");
            long user=((Number)web.get("user_id")).longValue();
            var membership=membership(executor);
            check(owner(membership)==user,403,DENIED);
            var intent=intent(user,executor);
            check(session.equals(intent.path("focus_ref").path("session_id").asText())
                && fence.equals(intent.path("writer_fence_id").asText()),403,DENIED);
            String digest=scopeHash(intent);
            var previous=auth.one("SELECT * FROM retired_focus_cleanup_approvals WHERE executor_id=? FOR UPDATE",executor);
            if(previous!=null && challenge.equals(previous.get("code_challenge"))) {
                check(previous.get("consumed_at")==null && future(previous.get("expires_at")) &&
                    digest.equals(previous.get("scope_sha256")) && web.get("id_hash").equals(previous.get("web_session_hash"))
                    && web.get("auth_version").equals(previous.get("auth_version")),409,DENIED);
                return auth.obj("approval_id",previous.get("approval_id"),"expires_at",instant(previous.get("expires_at")));
            }
            String grant=id();
            var expires=after(60);
            if(previous==null) auth.db.update("""
                INSERT INTO retired_focus_cleanup_approvals(executor_id,approval_id,web_session_hash,user_id,auth_version,
                   retirement_id,scope_sha256,code_challenge,expires_at,consumed_at) VALUES(?,?,?,?,?,?,?,?,?,NULL)
                """,executor,grant,web.get("id_hash"),user,web.get("auth_version"),intent.path("retirement_id").asText(),digest,challenge,expires);
            else check(auth.db.update("""
                UPDATE retired_focus_cleanup_approvals SET approval_id=?,web_session_hash=?,user_id=?,auth_version=?,
                    retirement_id=?,scope_sha256=?,code_challenge=?,expires_at=?,consumed_at=NULL WHERE executor_id=?
                """,grant,web.get("id_hash"),user,web.get("auth_version"),intent.path("retirement_id").asText(),
                    digest,challenge,expires,executor)==1,409,DENIED);
            return auth.obj("approval_id",grant,"expires_at",expires.toInstant().toString());
        });
    }

    @PostMapping(value="/redeem", consumes="application/json")
    ResponseEntity<?> redeem(HttpServletRequest req,@PathVariable String executor,@RequestBody JsonNode body) {
        return handle(req,() -> {
            check(extensionOrigin.equals(req.getHeader("Origin")) && req.getHeader("Authorization")==null
                && req.getHeader("Cookie")==null && req.getCookies()==null,403,DENIED);
            uuid(executor);
            keys(body,"approval_id","code_verifier");
            String grant=text(body,"approval_id"),verifier=text(body,"code_verifier");
            uuid(grant);
            check(validRandom(verifier),403,DENIED);
            String proof=req.getHeader("X-Installation-Proof");
            check(proof!=null && !proof.isBlank() && proof.length()<=256,403,DENIED);
            // Read grant identifiers before taking locks so both handlers can lock web session, membership, then grant.
            var route=auth.one("SELECT web_session_hash,user_id,auth_version FROM retired_focus_cleanup_approvals"
                +" WHERE executor_id=? AND approval_id=?",executor,grant);
            check(route!=null,403,DENIED);
            var web=auth.one("""
                SELECT w.id_hash,u.id FROM web_sessions w JOIN users u ON u.id=w.user_id AND u.auth_version=w.auth_version
                WHERE w.id_hash=? AND u.id=? AND w.auth_version=? AND u.status='ACTIVE'
                  AND (w.expires_at IS NULL OR w.expires_at>CURRENT_TIMESTAMP(3)) FOR UPDATE
                """,route.get("web_session_hash"),route.get("user_id"),route.get("auth_version"));
            check(web!=null,403,DENIED);
            var membership=membership(executor);
            long user=((Number)route.get("user_id")).longValue();
            check(owner(membership)==user && equal(hash(proof),membership.get("proof_hash")),403,DENIED);
            var intent=intent(user,executor);
            var approval=auth.one("SELECT * FROM retired_focus_cleanup_approvals WHERE executor_id=? AND approval_id=?"
                +" AND consumed_at IS NULL AND expires_at>CURRENT_TIMESTAMP(3) FOR UPDATE",executor,grant);
            check(approval!=null && route.get("web_session_hash").equals(approval.get("web_session_hash"))
                && route.get("auth_version").equals(approval.get("auth_version")) && route.get("user_id").equals(approval.get("user_id"))
                && intent.path("retirement_id").asText().equals(approval.get("retirement_id"))
                && equal(scopeHash(intent),approval.get("scope_sha256")) && equal(challenge(verifier),approval.get("code_challenge")),403,DENIED);
            check(auth.db.update("UPDATE retired_focus_cleanup_approvals SET consumed_at=CURRENT_TIMESTAMP(3)"
                +" WHERE executor_id=? AND approval_id=? AND consumed_at IS NULL AND expires_at>CURRENT_TIMESTAMP(3)",executor,grant)==1,403,DENIED);
            return intent;
        });
    }

    @RequestMapping(value={"/approval","/redeem"},method={RequestMethod.GET,RequestMethod.HEAD,RequestMethod.PUT,RequestMethod.PATCH,RequestMethod.DELETE})
    ResponseEntity<Void> unsupported() {
        return ResponseEntity.status(405).cacheControl(CacheControl.noStore()).build();
    }

    private ResponseEntity<?> handle(HttpServletRequest req,Supplier<ObjectNode> action) {
        try {
            check("POST".equals(req.getMethod()) && req.getQueryString()==null,405,DENIED);
            check(extensionOrigin.matches("chrome-extension://[a-p]{32}") && auth.callbacks.contains(extensionOrigin+"/popup/popup.html"),403,DENIED);
            return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(tx.execute(status -> action.get()));
        } catch(Failure f) {
            return ResponseEntity.status(f.status).cacheControl(CacheControl.noStore()).body(auth.obj("error",auth.obj("code",f.code)));
        } catch(IllegalArgumentException f) {
            return ResponseEntity.unprocessableEntity().cacheControl(CacheControl.noStore()).body(auth.obj("error",auth.obj("code","INVALID_CLEANUP_REQUEST")));
        }
    }
    private Map<String,Object> membership(String executor) {
        return auth.one("""
            SELECT i.current_user_id,i.proof_hash FROM extension_installations i
            JOIN focus_executor_retirements r ON r.executor_id=i.id AND r.user_id=i.current_user_id
            WHERE i.id=? AND r.release_confirmed_at IS NULL AND r.coordinated_end_id IS NOT NULL FOR UPDATE
            """,executor);
    }
    private static long owner(Map<String,Object> row) {
        check(row!=null && row.get("current_user_id") instanceof Number,403,DENIED);
        return ((Number)row.get("current_user_id")).longValue();
    }
    private ObjectNode intent(long user,String executor) {
        var scopeRow=auth.one("""
            SELECT p.session_uuid FROM focus_executor_retirements r JOIN focus_sessions s
              ON s.id=r.session_id AND s.user_id=r.user_id AND s.executor_id=r.executor_id
            JOIN amvp_focus_preparations p ON p.session_uuid=s.source_session_id AND p.executor_id=s.executor_id
            JOIN amvp_owner_bindings b ON b.binding_id=p.owner_binding_id AND b.user_id=r.user_id
               AND b.executor_id=r.executor_id AND b.owner_epoch=p.owner_epoch AND b.state='CLOSED' AND b.closed_at IS NOT NULL
            WHERE r.executor_id=? AND r.user_id=? AND r.release_confirmed_at IS NULL
              AND s.execution_status='RELEASE_UNVERIFIED' AND s.policy_released_at IS NULL FOR UPDATE
            """,executor,user);
        check(scopeRow!=null,403,DENIED);
        var scope=AppliedFocusRetirement.cleanup(auth,execution,new Identity(user,executor),executor);
        check(scope!=null,403,DENIED);
        return scope;
    }
    private static String scopeHash(JsonNode scope) {return hash(AdditionalConfigContract.canonical(scope));}
    private static boolean validRandom(String value) {
        if(!value.matches("[A-Za-z0-9_-]{43}")) return false;
        return Base64.getUrlEncoder().withoutPadding().encodeToString(Base64.getUrlDecoder().decode(value)).equals(value);
    }
    static String challenge(String verifier) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(java.util.HexFormat.of().parseHex(hash(verifier)));
    }
    private static boolean equal(String expected,Object observed) {
        return observed instanceof String value && MessageDigest.isEqual(expected.getBytes(StandardCharsets.US_ASCII),value.getBytes(StandardCharsets.US_ASCII));
    }
}

