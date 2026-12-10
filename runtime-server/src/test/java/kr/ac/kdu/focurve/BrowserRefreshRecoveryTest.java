package kr.ac.kdu.focurve;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import org.junit.jupiter.api.*;
import org.springframework.mock.web.*;
import org.springframework.http.ResponseEntity;
import static kr.ac.kdu.focurve.MemberAuth.*;
import static org.assertj.core.api.Assertions.*;

class BrowserRefreshRecoveryTest {
    final BrowserFocusTicketIssuerTest f=new BrowserFocusTicketIssuerTest();
    final String state="s".repeat(42), verifier="v".repeat(48);
    String challenge;
    @BeforeEach void setup() throws Exception {
        f.setup();f.auth.browserRefreshRecoveryEnabled=true; f.auth.browserRefreshOrigin=f.popupOrigin;
        challenge=Base64.getUrlEncoder().withoutPadding().encodeToString(MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.UTF_8)));
        f.db.execute("ALTER TABLE web_sessions ADD logout_executor_id VARCHAR(36)");
        f.db.execute("CREATE TABLE link_requests(id CHAR(36) PRIMARY KEY,executor_id CHAR(36),approved_user_id BIGINT,code_challenge VARCHAR,callback_uri VARCHAR,state_hash CHAR(64),code_hash CHAR(64),code_cipher VARCHAR,execution_evidence VARCHAR,expires_at TIMESTAMP,code_expires_at TIMESTAMP,consumed_at TIMESTAMP,approved_auth_version BIGINT)");
        f.db.update("UPDATE extension_tokens SET access_expires_at=? WHERE family_id=?",after(-900),f.family);
    }
    @AfterEach void close() throws Exception {f.close();}
    ObjectNode input() {
        return f.auth.obj("executor_id",f.executor,"callback_uri",f.popupOrigin+"/popup/popup.html","state",state,"code_challenge",challenge,
                "browser_recovery",f.auth.obj("owner_user_id","1","previous_access_sha256",hash("test-bearer")));
    }
    MockHttpServletRequest ext(String path) {
        var r=f.popupOnce(id());r.setRequestURI("/api/v1/"+path);r.removeHeader("Authorization");return r;
    }
    ResponseEntity<?> send(MockHttpServletRequest r,ObjectNode b) {return f.api.handle(r,new MockHttpServletResponse(),b.toString());}
    ObjectNode success(ResponseEntity<?> r) {
        assertThat(r.getStatusCode().is2xxSuccessful()).as(String.valueOf(r.getBody())).isTrue();return (ObjectNode)r.getBody();
    }
    void fails(ResponseEntity<?> r,String code) {assertThat(r.getStatusCode().isError()).isTrue();assertThat(((ObjectNode)r.getBody()).path("error").path("code").asText()).isEqualTo(code);}
    @Test void recoveryUsesPositiveSignedBigintOwnerIds() {
        assertThat(BrowserRefreshRecovery.validOwner("9223372036854775807")).isTrue();
        for (String invalid : List.of("0", "01", "-1", "9223372036854775808", "10000000000000000000"))
            assertThat(BrowserRefreshRecovery.validOwner(invalid)).isFalse();
    }
    String begin() {
        var reply=success(send(ext("extension-link-requests"),input()));
        assertThat(reply.path("browser_recovery").asText()).isEqualTo(BrowserRefreshRecovery.VERSION);
        return reply.path("link_request_id").asText();
    }
    ObjectNode evidence(String id) {
        return success(send(ext("extension-link-requests/"+id+"/evidence"),f.auth.obj("active_session_id",null,"pending_action_count",0,"owned_rule_ids",List.of(),"owner_context","GUEST:"+f.executor,
                SameOwnerRecovery.KEY,Map.of("owner","2","idle_confirmed",true))));
    }
    ResponseEntity<?> approve(String link) {
        var r=f.request(true,"WEB_ONCE",id());r.setRequestURI("/api/v1/extension-link-requests/"+link+"/approval");
        return send(r,f.auth.obj("approve",true));
    }
    String code(String link){
        return success(send(ext("extension-link-requests/"+link+"/claim"),f.auth.obj("state",state))).path("code").asText();
    }
    ResponseEntity<?> exchange(String link,String code,String v) {
        return send(ext("extension-tokens"),f.auth.obj("link_request_id",link,"code",code,"code_verifier",v));
    }
    int active(String family){
        return f.db.queryForObject("SELECT COUNT(*) FROM extension_tokens WHERE family_id=? AND revoked_at IS NULL",Integer.class,family);
    }
    @Test void repairedFromExpiredAccessPreservesSitesAndRotatesOnlyTheProvenFamily() {
        f.db.update("UPDATE sites SET access_policy='BLOCK',purpose='DISTRACTION'");
        var link=begin();
        fails(approve(link),"EXECUTION_EVIDENCE_REQUIRED");
        evidence(link);success(approve(link));
        String code=code(link);fails(exchange(link,code,"x".repeat(48)),"INVALID_GRANT");assertThat(active(f.family)).isEqualTo(1);
        var result=success(exchange(link,code,verifier));
        assertThat(result.hasNonNull("refresh_token")).isTrue();assertThat(active(f.family)).isZero();
        assertThat(f.db.queryForObject("SELECT COUNT(*) FROM extension_tokens WHERE revoked_at IS NULL",Integer.class)).isEqualTo(1);
        assertThat(f.db.queryForObject("SELECT access_policy FROM sites",String.class)).isEqualTo("BLOCK");
        assertThat(f.count("focus_sessions")).isZero();
        fails(exchange(link,code,verifier),"INVALID_GRANT");
    }
    @Test void rejectsWrongInstallationOriginOwnerDigestAndUnavailableMode() {
        var r=ext("extension-link-requests");r.removeHeader("X-Installation-Proof");fails(send(r,input()),"INVALID_INSTALLATION");
        r=ext("extension-link-requests");r.removeHeader("Origin");fails(send(r,input()),"RECOVERY_ORIGIN_MISMATCH");
        ObjectNode b=input();((ObjectNode)b.get("browser_recovery")).put("owner_user_id","2");fails(send(ext("extension-link-requests"),b),"RECOVERY_CREDENTIAL_MISMATCH");
        b=input();((ObjectNode)b.get("browser_recovery")).put("previous_access_sha256","0".repeat(64));fails(send(ext("extension-link-requests"),b),"RECOVERY_CREDENTIAL_MISMATCH");
        f.auth.browserRefreshRecoveryEnabled=false;fails(send(ext("extension-link-requests"),input()),"BROWSER_RECOVERY_UNAVAILABLE");
        assertThat(f.count("link_requests")).isZero();
    }
    @Test void freshApprovalMustMatchTheBoundWebMemberAndGeneration() {
        var link=begin();evidence(link);f.db.update("UPDATE web_sessions SET user_id=2,auth_version=9");
        fails(approve(link),"RECOVERY_OWNER_MISMATCH");f.db.update("UPDATE web_sessions SET user_id=1,auth_version=7");
        success(approve(link));String c=code(link);
        f.db.update("UPDATE users SET auth_version=8 WHERE id=1");
        fails(exchange(link,c,verifier),"INVALID_GRANT");assertThat(active(f.family)).isEqualTo(1);
    }
    @Test void competingRecoveryOrOwnerChangeCannotRetireNewFamily() {
        String a=begin(),b=begin();evidence(a);evidence(b);success(approve(a));success(approve(b));String ca=code(a),cb=code(b);
        success(exchange(a,ca,verifier));fails(exchange(b,cb,verifier),"RECOVERY_FAMILY_CHANGED");
        assertThat(f.db.queryForObject("SELECT COUNT(*) FROM extension_tokens WHERE revoked_at IS NULL",Integer.class)).isEqualTo(1);
    }
    @Test void legacyLinkUnaffectedAndMultipleLiveFamiliesRefused() {
        f.auth.mint(f.executor,1,id(),7);
        fails(send(ext("extension-link-requests"),input()),"RECOVERY_FAMILY_CHANGED");
        var b=input();b.remove("browser_recovery");var result=success(send(ext("extension-link-requests"),b));
        assertThat(result.has("browser_recovery")).isFalse();
    }
    @Test void downtimeAfterRotationCanProveItsAlreadyRetiredPredecessorWithoutReplayingIt() {
        // Simulate one completed but lost refresh. Recovery never submits that single-use token again.
        f.auth.refresh(f.auth.obj("refresh_token","test-refresh"));
        String link=begin();evidence(link);success(approve(link));success(exchange(link,code(link),verifier));
        assertThat(active(f.family)).isZero();assertThat(f.count("extension_tokens")).isEqualTo(3);
        assertThat(f.auth.refresh(f.auth.obj("refresh_token","test-refresh")).path("_error").asText()).isEqualTo("TOKEN_REUSE");
        assertThat(f.db.queryForObject("SELECT COUNT(*) FROM extension_tokens WHERE revoked_at IS NULL",Integer.class)).isEqualTo(1);
    }
    @Test void integrityAndDowngradeChecksPreventNormalLinkFallback() {
        String link=begin();evidence(link);
        var stored=f.auth.one("SELECT * FROM link_requests WHERE id=?",link);
        var proof=SameOwnerRecovery.claim(f.auth,stored);proof.put("family_id",id());
        f.db.update("UPDATE link_requests SET execution_evidence=? WHERE id=?",f.auth.obj(SameOwnerRecovery.KEY,proof).toString(),link);
        fails(approve(link),"RECOVERY_EVIDENCE_INVALID");
        String disabled=begin();evidence(disabled);f.auth.browserRefreshRecoveryEnabled=false;
        fails(approve(disabled),"BROWSER_RECOVERY_UNAVAILABLE");assertThat(active(f.family)).isEqualTo(1);
    }
    @Test void lostInstallationBindingCannotBeReassignedAtExchange() {
        String link=begin();evidence(link);success(approve(link));String c=code(link);
        f.db.update("UPDATE extension_installations SET current_user_id=NULL WHERE id=?",f.executor);
        fails(exchange(link,c,verifier),"RECOVERY_OWNER_MISMATCH");assertThat(active(f.family)).isEqualTo(1);
    }
    @Test void serverLockAfterApprovalPreservesPreviousCredentials() {
        String link=begin();evidence(link);success(approve(link));String c=code(link);
        f.accepted(f.request(true,null,id()));
        fails(exchange(link,c,verifier),"RELEASE_UNCONFIRMED");assertThat(active(f.family)).isEqualTo(1);
    }
}
