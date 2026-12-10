package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import jakarta.servlet.http.HttpServletRequest;
import java.net.URI;
import java.time.Instant;
import java.util.*;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import static kr.ac.kdu.focurve.MemberAuth.*;
import static kr.ac.kdu.focurve.MemberIntervals.*;

/** Shared authenticated installation, owner lock and complete versioned member site view. */
final class BrowserSiteBinding {
    final MemberAuth auth;
    final MemberExecution execution;
    private final MemberSites sites;
    final String extensionOrigin;
    BrowserSiteBinding(MemberAuth auth,MemberExecution execution,MemberSites sites,String extensionOrigin) {
        this.auth=auth;this.execution=execution;this.sites=sites;this.extensionOrigin=extensionOrigin;
        var origin=URI.create(auth.origin);
        check("https".equals(origin.getScheme()) && origin.getHost()!=null && origin.getRawUserInfo()==null && origin.getRawPath().isEmpty()
            && origin.getRawQuery()==null && origin.getFragment()==null,409,"VISIT_HTTPS_REQUIRED");
        check(extensionOrigin.matches("chrome-extension://[a-p]{32}") && auth.callbacks.contains(extensionOrigin+"/popup/popup.html"),409,"VISIT_EXTENSION_REQUIRED");
    }
    record Credentials(String family,long generation,long expiresMs) {}
    Credentials authenticate(HttpServletRequest req,Identity i,String ex) {
        check(TransactionSynchronizationManager.isActualTransactionActive(),409,"VISIT_TRANSACTION_REQUIRED");
        check(ex.equals(i.executor()),403,"EXECUTOR_MISMATCH");
        check(req.isSecure() && "POST".equals(req.getMethod()) && extensionOrigin.equals(req.getHeader("Origin"))
            && (auth.origin+req.getRequestURI()).equals(req.getRequestURL().toString()),403,"VISIT_ORIGIN_MISMATCH");
        execution.ownerLock(i);execution.executor(i,ex);auth.installation(req,ex);
        String access=req.getHeader("Authorization");
        check(access!=null && access.startsWith("Bearer "),401,"EXTENSION_AUTH_REQUIRED");
        var t=auth.one("""
            SELECT family_id,auth_version,access_expires_at FROM extension_tokens WHERE access_hash=? AND user_id=? AND executor_id=?
              AND revoked_at IS NULL AND access_expires_at>CURRENT_TIMESTAMP(3) AND auth_version=(SELECT auth_version FROM users WHERE id=?) FOR UPDATE
            """,hash(access.substring(7)),i.user(),ex,i.user());
        check(t!=null,401,"UNAUTHENTICATED");
        return new Credentials(t.get("family_id").toString(),((Number)t.get("auth_version")).longValue(),Instant.parse(instant(t.get("access_expires_at"))).toEpochMilli());
    }
    record PolicyView(ArrayNode registered,String hash) {}
    PolicyView policies(Identity i) {
        var registered=auth.json.createArrayNode();var versions=auth.json.createArrayNode();
        for(var row:auth.db.queryForList("SELECT * FROM sites WHERE user_id=? ORDER BY id",i.user())){
            versions.add(auth.obj("site_id",row.get("id").toString(),"version",row.get("version"),"deleted",row.get("deleted_at")!=null));
            if(row.get("deleted_at")!=null)continue;
            var s=sites.site(row);
            if("BLOCK".equals(text(s,"access_policy")) && !s.has("block_timing"))s.put("block_timing","FOCUS");
            registered.add(s);
        }
        // Monotonic versions of tombstones also fence add-delete and change-revert races.
        return new PolicyView(registered,hash(versions.toString()+"\n"+registered));
    }
}
