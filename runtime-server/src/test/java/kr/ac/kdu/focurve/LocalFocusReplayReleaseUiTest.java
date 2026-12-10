package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.servlet.http.Cookie;
import java.nio.file.*;
import java.util.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class LocalFocusReplayReleaseUiTest {
    private static final String ORIGIN="https://localhost:18449",BASE=LocalFocusReplayReleaseUi.BASE;
    private static final String PIN="b".repeat(64), PROOF_DIGEST="a".repeat(64);
    private static final UUID OPERATION=UUID.randomUUID();
    @TempDir Path temp;
    private final JdbcTemplate db=new JdbcTemplate(new DriverManagerDataSource(
        "jdbc:h2:mem:"+UUID.randomUUID()+";MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1","sa",""));
    private final MemberAuth auth=new MemberAuth(db,new ObjectMapper(),ORIGIN,Base64.getEncoder().encodeToString(new byte[32]),ORIGIN);
    private final AmvpFocusReplayReleaseApi releases=mock(AmvpFocusReplayReleaseApi.class);
    private final AmvpC2Registry registry=mock(AmvpC2Registry.class);
    private MockMvc http;
    private Path dir;
    private ObjectNode envelope() {
        return auth.obj("operation_id",OPERATION,"action",LocalFocusReplayReleaseUi.ACTION,"request_sha256",
            AmvpFocusReplayReleaseApi.requestDigest(OPERATION,PIN),"credential_sha256",PROOF_DIGEST,"manifest_sha256",PIN);
    }
    @BeforeEach void setup() throws Exception {
        db.execute("CREATE TABLE users(id BIGINT PRIMARY KEY,auth_version INT)");
        db.execute("CREATE TABLE web_sessions(id_hash VARCHAR(64) PRIMARY KEY,user_id BIGINT,auth_version INT,expires_at TIMESTAMP,csrf_hash VARCHAR(64))");
        for(long id:new long[]{8,9}){
            db.update("INSERT INTO users VALUES(?,1)",id);
            db.update("INSERT INTO web_sessions VALUES(?,?,1,?,?)",MemberAuth.hash("member-"+id),id,MemberAuth.after(600),MemberAuth.hash("test-csrf"));
        }
        when(releases.publicManifest()).thenReturn(auth.obj("operation_id",OPERATION,"user_id",8,"executor_id",UUID.randomUUID(),
            "extension_id","a".repeat(32),"version","1.2","archive_sha256","d".repeat(64),"enrollment_sha256","e".repeat(64)));
        when(releases.manifestSha256()).thenReturn(PIN);
        dir=LocalFocusExportInboxTest.privateRoot(temp);
        http=MockMvcBuilders.standaloneSetup(new LocalFocusReplayReleaseUi(auth,releases,registry,dir.toString())).build();
    }
    private MockHttpServletRequestBuilder local(MockHttpServletRequestBuilder req,int user) {
        return req.secure(true).with(r->{r.setScheme("https");r.setServerName("localhost");r.setServerPort(18449);
            r.setRemoteAddr("127.0.0.1");return r;}).cookie(new Cookie("FOCURVE_WEB","member-"+user));
    }
    private MockHttpServletRequestBuilder submit(String path,ObjectNode value,int user,String csrf) {
        return local(post(BASE+path),user).header("Origin",ORIGIN).header("X-CSRF-Token",csrf).contentType("application/json").content(value.toString());
    }
    @Test void servesOnlyExactLocalAccountAndPublicFields() throws Exception {
        for(String asset:List.of("scope","index.html","client.mjs")){
            http.perform(local(get(BASE+asset),9)).andExpect(status().isForbidden());
            http.perform(local(get(BASE+asset),8).with(r->{r.setRemoteAddr("192.0.2.2");return r;}))
                .andExpect(status().isNotFound());
            http.perform(local(get(BASE+asset),8).header("Authorization","Bearer test")).andExpect(status().isForbidden());
            http.perform(local(get(BASE+asset),8)).andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store"))
                .andExpect(header().string("X-Frame-Options","DENY"));
        }
        http.perform(local(head(BASE+"index.html"),8)).andExpect(status().isOk()).andExpect(content().bytes(new byte[0]));
        http.perform(local(get(BASE+"scope"),8)).andExpect(jsonPath("$.manifest_sha256").value(PIN))
            .andExpect(jsonPath("$.enrollment_sha256").doesNotExist()).andExpect(jsonPath("$.user_id").value(8));
        http.perform(local(get(BASE+"scope?dest=1"),8)).andExpect(status().isNotFound());
    }
    @Test void handoffAcceptsOnlyExactPublicReviewAndNeverUpdatesIndependentDesignation() throws Exception {
        var request=envelope();
        for(var invalid:List.of(request.deepCopy().put("proof","test-secret"),request.deepCopy().put("action","EXPORT_FOCUS_ENROLLMENT"),
                request.deepCopy().put("operation_id",UUID.randomUUID().toString()),request.deepCopy().put("request_sha256","1".repeat(64)),
                request.deepCopy().put("manifest_sha256","2".repeat(64)),request.deepCopy().put("credential_sha256","not-a-digest"))){
            http.perform(submit("requests",invalid,8,"test-csrf")).andExpect(status().isBadRequest());
        }
        http.perform(submit("requests",request,9,"test-csrf")).andExpect(status().isForbidden());
        http.perform(submit("requests",request,8,"wrong")).andExpect(status().isForbidden());
        http.perform(submit("requests",request,8,"test-csrf").header(AmvpC2WebWriterAuthority.HEADER,"secret")).andExpect(status().isForbidden());
        http.perform(submit("requests",request,8,"test-csrf").header("Sec-Fetch-Site","cross-site")).andExpect(status().isForbidden());
        assertThat(Files.exists(dir.resolve(LocalFocusReplayReleaseUi.SLOT))).isFalse();
        http.perform(submit("requests",request,8,"test-csrf")).andExpect(status().isCreated());
        http.perform(submit("requests",request,8,"test-csrf")).andExpect(status().isOk());
        assertThat(Files.readString(dir.resolve(LocalFocusReplayReleaseUi.SLOT))).isEqualTo(AdditionalConfigContract.canonical(request));
        assertThat(Files.exists(dir.resolve(LocalFocusExportInbox.PENDING))).isFalse();
        http.perform(submit("requests",request.deepCopy().put("credential_sha256","f".repeat(64)),8,"test-csrf"))
            .andExpect(status().isConflict()).andExpect(header().string("X-Focurve-Handoff-Status","PUBLIC_HANDOFF_PENDING"));
        verifyNoInteractions(registry);
    }
    @Test void observesOnlyMatchingReadOnlyGrant() throws Exception {
        var doc=envelope();
        http.perform(submit("designation",doc,8,"test-csrf")).andExpect(status().isNotFound());
        when(registry.replayReleaseWindow(8,OPERATION,PIN,PROOF_DIGEST))
            .thenReturn(Map.of("not_before","2026-11-29T01:00:00Z","expires_at","2026-11-29T01:10:00Z"));
        http.perform(submit("designation",doc,8,"test-csrf")).andExpect(status().isOk())
            .andExpect(jsonPath("$.action").value(LocalFocusReplayReleaseUi.ACTION)).andExpect(jsonPath("$.credential_sha256").value(PROOF_DIGEST));
        http.perform(submit("designation",doc.deepCopy().put("credential_sha256","f".repeat(64)),8,"test-csrf")).andExpect(status().isNotFound());
        verify(registry,times(2)).replayReleaseWindow(8,OPERATION,PIN,PROOF_DIGEST);
        verify(registry).replayReleaseWindow(8,OPERATION,PIN,"f".repeat(64));verifyNoMoreInteractions(registry);
    }
    @Test void accessReviewDisplaysThePredecessorAndKeepsItsPublicInboxIndependent()throws Exception{
        var api=mock(AmvpSiteAccessReleaseApi.class);
        String previous=UUID.randomUUID().toString(),base=LocalSiteAccessReleaseUi.BASE;
        var manifest=((ObjectNode)releases.publicManifest()).deepCopy()
            .put("predecessor_operation_id",previous).put("predecessor_archive_sha256","4".repeat(64))
            .put("predecessor_publication_sha256","5".repeat(64));
        when(api.publicManifest()).thenReturn(manifest);
        when(api.manifestSha256()).thenReturn(PIN);
        var site=new LocalSiteAccessReleaseUi(auth,api,registry,dir.toString());
        var focus=new LocalFocusReplayReleaseUi(auth,releases,registry,dir.toString());
        var both=MockMvcBuilders.standaloneSetup(site,focus).build();
        both.perform(local(get(base+"scope"),8)).andExpect(status().isOk())
            .andExpect(jsonPath("$.predecessor_operation_id").value(previous))
            .andExpect(jsonPath("$.predecessor_publication_sha256").value("5".repeat(64)));
        both.perform(local(get(base+"client.mjs"),8)).andExpect(status().isOk());
        both.perform(local(get(base+"index.html"),9)).andExpect(status().isForbidden());
        var doc=envelope().put("action",LocalSiteAccessReleaseUi.ACTION)
            .put("request_sha256",AmvpSiteAccessReleaseApi.requestDigest(OPERATION,PIN));
        both.perform(local(post(base+"requests"),8).header("Origin",ORIGIN).header("X-CSRF-Token","test-csrf")
            .contentType("application/json").content(envelope().toString())).andExpect(status().isBadRequest());
        both.perform(local(post(base+"requests"),8).header("Origin",ORIGIN).header("X-CSRF-Token","test-csrf")
            .contentType("application/json").content(doc.toString())).andExpect(status().isCreated());
        assertThat(dir.resolve(LocalSiteAccessReleaseUi.SLOT)).exists();
        assertThat(dir.resolve(LocalFocusReplayReleaseUi.SLOT)).doesNotExist();
        both.perform(submit("designation",doc,8,"test-csrf")).andExpect(status().isBadRequest());
        verifyNoInteractions(registry);
    }
}
