package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import static kr.ac.kdu.focurve.MemberAuth.*;
import static kr.ac.kdu.focurve.MemberIntervals.*;

/** Called only after MemberApi has authenticated the start in its mutation transaction. */
final class BrowserFocusTicketIssuer {
    private final MemberExecution execution;
    private final MemberAuth auth;
    private final BrowserFocusApplyVerifier verifier;
    private final TransactionTemplate tx;
    private final String popupOrigin;
    boolean mixedSites;
    boolean requireCoordinatedWebStart;
    MemberExecution.FirstFocusCommand firstFocusCommand;
    String instance(){return verifier.instance;}

    BrowserFocusTicketIssuer(MemberExecution execution,BrowserFocusApplyVerifier verifier,TransactionTemplate tx,String popupOrigin) {
        this.execution=execution;this.auth=execution.a;this.verifier=verifier;this.tx=tx;
        check(popupOrigin.matches("chrome-extension://[a-p]{32}") && auth.callbacks.contains(popupOrigin+"/popup/popup.html"),409,"FOCUS_EXTENSION_NOT_CONFIGURED");
        this.popupOrigin=popupOrigin;
    }

    // The ticket is the sole admission for browser APPLY. An expired, never consumed
    // ticket cannot have granted browser authority, so it can retire without RELEASE.
    void expireUnusedStart(Identity identity) {
        execution.ownerLock(identity);
        String scope=identity.executor()==null?"":" AND s.executor_id=?";
        Object[] args=identity.executor()==null?new Object[]{identity.user()}:
            new Object[]{identity.user(),identity.executor()};
        var row=auth.one("""
            SELECT s.id,s.source_session_id,s.body,c.id AS command_id
            FROM active_execution_locks l
            JOIN focus_sessions s ON s.id=l.session_id AND s.user_id=l.user_id AND s.executor_id=l.executor_id
            JOIN execution_commands c ON c.session_id=s.id AND c.executor_id=s.executor_id
                AND c.desired_revision=s.desired_revision AND c.desired_revision=l.revision
            JOIN browser_focus_apply_tickets t ON t.command_id=c.id AND t.user_id=s.user_id
            WHERE s.user_id=? AND s.execution_status='STARTING' AND s.started_at IS NULL
                AND c.kind='APPLY_POLICY' AND c.status='PENDING' AND c.execute_before<=CURRENT_TIMESTAMP(3)
                AND t.expires_at<=CURRENT_TIMESTAMP(3) AND t.used_at IS NULL AND t.consumed_original_sha256 IS NULL
                AND NOT EXISTS (SELECT 1 FROM execution_reports r WHERE r.session_id=s.id)
            """+scope+" FOR UPDATE",args);
        if(row==null)return;

        var session=execution.parse(row.get("body"));
        if(!"STARTING".equals(text(session,"execution_status"))||session.hasNonNull("started_at"))return;
        String code="BROWSER_FOCUS_START_EXPIRED";
        session.put("execution_status","START_FAILED").put("last_error_code",code)
            .put("record_status","COMPLETE").put("ended_at",java.time.Instant.now().toString());
        check(auth.db.update("UPDATE execution_commands SET status='SUPERSEDED' WHERE id=? AND status='PENDING'",
            row.get("command_id"))==1,409,"FOCUS_COMMAND_NOT_CURRENT");
        check(auth.db.update("UPDATE operations SET status='FAILED',error_code=? WHERE resource_id=? AND user_id=? AND status='PENDING'",
            code,row.get("source_session_id"),identity.user())==1,409,"FOCUS_COMMAND_NOT_CURRENT");
        check(auth.db.update("DELETE FROM active_execution_locks WHERE session_id=? AND user_id=?",
            row.get("id"),identity.user())==1,409,"FOCUS_COMMAND_NOT_CURRENT");
        execution.save(session);
    }

    ObjectNode start(HttpServletRequest request,Identity identity,JsonNode body,String key,String mode) {
        check(TransactionSynchronizationManager.isActualTransactionActive(),409,"FOCUS_TRANSACTION_REQUIRED");
        uuid(key);
        String executor=text(body,"executor_id");
        boolean popupCoordinated="POPUP_COORDINATED".equals(mode);
        boolean coordinated="WEB_COORDINATED".equals(mode)||popupCoordinated;
        boolean web="WEB_ONCE".equals(mode)||"WEB_COORDINATED".equals(mode);
        boolean popup="POPUP_ONCE".equals(mode)||popupCoordinated;
        check(web || popup,422,"INVALID_FOCUS_PURPOSE");
        check(web==(identity.executor()==null),403,"INVALID_FOCUS_PURPOSE");
        execution.ownerLock(identity);
        execution.executor(identity,executor);
        if(popup){
            // A request from the admitted extension installation, not an attestation of a physical DOM click.
            requirePopup(request,executor);
        }
        String filter=web ? "" : " AND access_hash=?";
        var args=new java.util.ArrayList<Object>(java.util.List.of(identity.user(),executor));
        if(!web)args.add(hash(request.getHeader("Authorization").substring(7)));
        var tokens=auth.db.queryForList("""
            SELECT family_id,auth_version FROM extension_tokens
            WHERE user_id=? AND executor_id=? AND auth_version=(SELECT auth_version FROM users WHERE id=extension_tokens.user_id)
              AND revoked_at IS NULL AND access_expires_at>CURRENT_TIMESTAMP(3)
            """ + filter + " FOR UPDATE",args.toArray());
        var identities=tokens.stream().distinct().toList();
        check(identities.size()==1,409,"FOCUS_EXECUTOR_TOKEN_NOT_UNIQUE");
        var token=identities.get(0);
        if(coordinated){
            check(firstFocusCommand!=null,503,"CAPABILITY_NOT_VERIFIED");
            // A replay after rotation within the same family is safe. Neither a new
            // family nor a different entry mode can reuse this idempotency key.
            String fingerprint=hash(mode+"|"+executor+"|"+token.get("auth_version")+"|"+token.get("family_id")+"|"+body.toString());
            var accepted=execution.start(identity,body,key,mixedSites,firstFocusCommand,fingerprint);
            check(identity.equals(auth.identity(request,true)),403,"FOCUS_OWNER_CHANGED");
            return accepted;
        }
        var old=auth.one("""
            SELECT request_key FROM idempotency_keys
            WHERE owner_key=? AND method='POST' AND path='/api/v1/sessions' AND request_key=? FOR UPDATE
            ""","MEMBER:"+identity.user(),key);
        check(!requireCoordinatedWebStart||!web||old!=null,503,"FOCUS_INSTALLATION_APPROVAL_REQUIRED");
        ObjectNode response=execution.start(identity,body,key,mixedSites);
        if(old!=null) {
            var ticket=auth.one("""
                SELECT t.mode,t.family_id,t.server_instance,s.source_session_id
                FROM browser_focus_apply_tickets t JOIN execution_commands c ON c.id=t.command_id
                JOIN focus_sessions s ON s.id=c.session_id AND s.executor_id=c.executor_id AND s.user_id=t.user_id
                WHERE t.user_id=? AND t.start_request_key=? AND c.executor_id=? FOR UPDATE
                """,identity.user(),key,executor);
            check(ticket!=null && mode.equals(ticket.get("mode"))
                    && token.get("family_id").equals(ticket.get("family_id"))
                    && verifier.instance.equals(ticket.get("server_instance")) && text(response,"session_id").equals(ticket.get("source_session_id")),
                409,"FOCUS_START_SCOPE_CONFLICT");
            return response;
        }
        var command=auth.one("""
            SELECT c.id,c.execute_before,c.payload FROM execution_commands c JOIN focus_sessions s ON s.id=c.session_id
            JOIN active_execution_locks l ON l.session_id=s.id AND l.user_id=s.user_id AND l.executor_id=s.executor_id
             AND l.revision=c.desired_revision
            WHERE s.source_session_id=? AND s.user_id=? AND s.executor_id=? AND c.executor_id=s.executor_id
             AND c.kind='APPLY_POLICY' AND c.status='PENDING' AND s.execution_status='STARTING'
             AND s.desired_revision=c.desired_revision AND c.execute_before>CURRENT_TIMESTAMP(3) FOR UPDATE
            """,text(response,"session_id"),identity.user(),executor);
        check(command!=null,409,"FOCUS_COMMAND_NOT_CURRENT");
        var issued=execution.parse(command.get("payload"));
        check(!issued.has("native_transition_contract") && !issued.has("document_transition_contract") && !issued.has("dom_transition_contract"),
            422,"UNSUPPORTED_POLICY");
        for(var site:issued.path("snapshot").path("sites"))for(var feature:site.path("feature_policies"))
            check(!feature.path("enabled").asBoolean(),422,"UNSUPPORTED_POLICY");
        // Recheck time-limited credentials after acquiring locks; START and ticket rollback together.
        check(identity.equals(auth.identity(request,true)),403,"FOCUS_OWNER_CHANGED");
        String nonce=secret();
        int inserted=auth.db.update("""
            INSERT INTO browser_focus_apply_tickets(nonce_hash,command_id,user_id,auth_version,family_id,server_instance,
                purpose,expires_at,start_request_key,mode,nonce_cipher,original_id)
            SELECT ?,?,?,?,?,?,'BROWSER_FOCUS_APPLY',?,?,?,?,?
              WHERE EXISTS (SELECT 1 FROM execution_commands c WHERE c.id=? AND c.status='PENDING' AND c.execute_before>CURRENT_TIMESTAMP(3))
                AND EXISTS (SELECT 1 FROM extension_tokens a WHERE a.user_id=? AND a.executor_id=? AND a.auth_version=?
                    AND a.family_id=? AND a.revoked_at IS NULL AND a.access_expires_at>CURRENT_TIMESTAMP(3))
            """,hash(nonce),command.get("id"),identity.user(),token.get("auth_version"),token.get("family_id"),
            verifier.instance,command.get("execute_before"),key,mode,auth.crypt(nonce,true),id(),
            command.get("id"),identity.user(),executor,token.get("auth_version"),token.get("family_id"));
        check(inserted==1,409,"FOCUS_START_NOT_CURRENT");
        return response;
    }

    private void requirePopup(HttpServletRequest request,String executor) {
        check(request.isSecure() && "POST".equals(request.getMethod()) && (auth.origin+request.getRequestURI()).equals(request.getRequestURL().toString())
            && popupOrigin.equals(request.getHeader("Origin")),403,"FOCUS_POPUP_ORIGIN_MISMATCH");
        auth.installation(request,executor);
    }

    ObjectNode ticket(HttpServletRequest request,Identity identity,String executor,String commandId,String action,JsonNode body) {
        check(identity.executor()!=null && executor.equals(identity.executor()),403,"EXECUTOR_MISMATCH");
        requirePopup(request,executor);
        if("claim".equals(action)) {
            check(body.isEmpty(),422,"VALIDATION_FAILED");
            return auth.obj("nonce",claim(request,commandId));
        }
        if("readback".equals(action)) {
            check(body.size()==1 && body.path("session_id").isTextual(),422,"VALIDATION_FAILED");
            var observed=verifier.readback(request,commandId,text(body,"session_id"));
            var original=original(observed);
            var receipt=auth.one("""
                SELECT t.original_id FROM browser_focus_apply_tickets t JOIN execution_commands c ON c.id=t.command_id
                JOIN focus_sessions s ON s.id=c.session_id
                WHERE c.id=? AND t.original_id=? AND t.used_at IS NOT NULL AND t.consumed_original_sha256=?
                  AND ((t.server_instance=? AND s.execution_status='STARTING' AND c.status='PENDING' AND c.execute_before>CURRENT_TIMESTAMP(3) AND t.expires_at>CURRENT_TIMESTAMP(3)
                        AND ?>CURRENT_TIMESTAMP(3))
                        OR (s.execution_status IN ('RUNNING','PAUSED') AND c.status='ACKNOWLEDGED'))
                  AND EXISTS (SELECT 1 FROM extension_tokens a WHERE a.access_hash=? AND a.user_id=t.user_id
                    AND a.executor_id=c.executor_id AND a.auth_version=t.auth_version AND a.family_id=t.family_id
                    AND a.revoked_at IS NULL AND a.access_expires_at>CURRENT_TIMESTAMP(3))
                """,commandId,observed.originalId(),BrowserFocusCanonical.digest(original),verifier.instance,
                java.sql.Timestamp.from(java.time.Instant.parse(observed.deadline())),hash(request.getHeader("Authorization").substring(7)));
            check(receipt!=null,409,"FOCUS_ORIGINAL_MISMATCH");
            return original;
        }
        check("consume".equals(action) && body.size()==1 && body.path("nonce").isTextual(),422,"VALIDATION_FAILED");
        var observation=verifier.consume(request,text(body,"nonce"));
        check(commandId.equals(observation.command()),409,"FOCUS_ORIGINAL_MISMATCH");
        var original=original(observation);
        int sealed=auth.db.update("""
            UPDATE browser_focus_apply_tickets SET consumed_original_sha256=?
            WHERE command_id=? AND original_id=? AND server_instance=? AND used_at IS NOT NULL AND consumed_original_sha256 IS NULL
            """,BrowserFocusCanonical.digest(original),commandId,observation.originalId(),verifier.instance);
        check(sealed==1,409,"FOCUS_ORIGINAL_MISMATCH");
        return original;
    }

    private ObjectNode original(BrowserFocusApplyVerifier.Observation observation) {
        return auth.obj("purpose","FOCUS_SESSION","initiation","WEB_ONCE".equals(observation.mode())?"WEB_START":"POPUP_START",
            "original_id",observation.originalId(),"server_url",auth.origin+"/api/v1","extension_id",java.net.URI.create(popupOrigin).getHost(),
            "owner_user_id",Long.toString(observation.owner()),"executor_id",observation.executor(),"installation_id",observation.executor(),
            "session_id",observation.session(),"command_id",observation.command(),"desired_revision",observation.revision(),
            "policy_snapshot_id",observation.snapshot(),"snapshot_sha256",observation.snapshotDigest(),"command_sha256",observation.commandDigest(),
            "execute_before",observation.deadline(),"browser_owned",false,"service_owned",false,"profile_owned",false);
    }

    private String claim(HttpServletRequest request,String commandId) {
        uuid(commandId);
        check(request.getHeader("Authorization")!=null,401,"EXTENSION_AUTH_REQUIRED");
        return tx.execute(status->{
            Identity identity=auth.identity(request,true);
            var row=auth.one("""
                SELECT t.nonce_cipher FROM browser_focus_apply_tickets t JOIN execution_commands c ON c.id=t.command_id
                WHERE c.id=? AND t.user_id=? AND c.executor_id=? AND t.server_instance=?
                """,commandId,identity.user(),identity.executor(),verifier.instance);
            check(row!=null,409,"FOCUS_TICKET_NOT_CURRENT");
            String nonce=auth.crypt((String)row.get("nonce_cipher"),false);
            check(commandId.equals(verifier.inspect(request,nonce).command()),409,"FOCUS_ORIGINAL_MISMATCH");
            return nonce;
        });
    }
}
