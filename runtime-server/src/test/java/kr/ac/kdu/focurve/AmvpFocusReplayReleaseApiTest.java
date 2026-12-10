package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.*;
import jakarta.servlet.http.Cookie;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.time.*;
import java.util.*;
import java.util.zip.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.http.ResponseEntity;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;

class AmvpFocusReplayReleaseApiTest {
    private static final String ORIGIN="https://localhost:18449", VERSION="0.1.2", EXT="a".repeat(32);
    private static final String ACTION="PUBLISH_FOCUS_REPLAY_RELEASE", PROOF="synthetic-operator-credential", CSRF="test-csrf";
    private static final List<String> PATCHES=List.of("background/additional-dnr-writer.bundle.js",
        "background/member-a1-core.bundle.js","background/member-auth.js","integration/member-a1-bootstrap.js",
        "integration/focus-release-native-client.js","integration/member-auth-bridge.js","popup/browser-focus-ui.js");
    @TempDir Path temp;
    private final ObjectMapper json=new ObjectMapper();
    private final JdbcTemplate db=new JdbcTemplate(new DriverManagerDataSource(
        "jdbc:h2:mem:"+UUID.randomUUID()+";MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1","sa",""));
    private final MemberAuth auth=new MemberAuth(db,json,ORIGIN,Base64.getEncoder().encodeToString(new byte[32]),"https://example.test/return");
    private final UUID operation=UUID.randomUUID();
    private final Instant now=Instant.now();
    private final SortedMap<String,String> before=new TreeMap<>(), after=new TreeMap<>();
    private final AmvpC2Registry.Repository repository=mock(AmvpC2Registry.Repository.class);
    private Path current,zip,original,description,output,target;
    private String pin;
    private ObjectNode manifest;

    private ArrayNode hashes(Map<String,String> files) {
        var rows=json.createArrayNode();
        files.forEach((n,s)->rows.add(auth.obj("path",n,"sha256",MemberAuth.hash(s))));
        return rows;
    }
    private ObjectNode inventory(Map<String,String> files) {
        return auth.obj("version",VERSION,"extension_id",EXT,"files",hashes(files));
    }
    private String hash(ObjectNode doc){return MemberAuth.hash(AdditionalConfigContract.canonical(doc));}
    private void writeZip() throws Exception {
        try(var out=new ZipOutputStream(Files.newOutputStream(zip))){
            for(var entry:after.entrySet()){
                out.putNextEntry(new ZipEntry(entry.getKey()));
                out.write(entry.getValue().getBytes(StandardCharsets.UTF_8));out.closeEntry();
            }
        }
    }
    private void pinManifest() throws Exception {
        Files.writeString(description,manifest.toString());
        pin=FocusReplayReleaseCandidate.digest(Files.readAllBytes(description));
    }
    @BeforeEach void setup() throws Exception {
        db.execute("CREATE TABLE users(id BIGINT PRIMARY KEY,auth_version INT)");
        db.execute("CREATE TABLE web_sessions(id_hash VARCHAR(64) PRIMARY KEY,user_id BIGINT,auth_version INT,expires_at TIMESTAMP,csrf_hash VARCHAR(64))");
        for(long uid:new long[]{71,95}){
            db.update("INSERT INTO users VALUES(?,1)",uid);
            db.update("INSERT INTO web_sessions VALUES(?,?,1,?,?)",MemberAuth.hash("fixture-"+uid),uid,MemberAuth.after(600),MemberAuth.hash(CSRF));
        }
        current=Files.createDirectory(temp.resolve("current"));zip=temp.resolve("reviewed.zip");
        original=temp.resolve("original.json");description=temp.resolve("candidate.json");
        output=LocalFocusExportInboxTest.privateRoot(temp);target=output.resolve(operation+".json");
        PATCHES.forEach(n->before.put(n,"previous:"+n));
        before.put("background/member-execution.js","installed collector worker");
        before.put("member-ui/access-runtime.js","installed collector signal");
        before.put("manifest.json",auth.obj("version",VERSION).toString());
        before.put("content.js","intact");after.putAll(before);PATCHES.forEach(n->after.put(n,"reviewed:"+n));
        for(var entry:before.entrySet()){
            var file=current.resolve(entry.getKey());Files.createDirectories(file.getParent());Files.writeString(file,entry.getValue());
        }
        writeZip();
        String binding=UUID.randomUUID().toString(), executor=UUID.randomUUID().toString(), receipt=UUID.randomUUID().toString();
        ObjectNode art=inventory(before);String source=hash(art);art.put("sha256",source);
        var enrollment=auth.obj("binding_id",binding,"executor_id",executor,"owner_epoch",3,"user_id",71,
            "selection",auth.obj("owner_binding_id",binding,"executor_id",executor,"owner_epoch",3,"capability_receipt_id",receipt,
                "verified_artifact_sha256",source,"selected",auth.obj("FOCUS_CONTROL","AMVP_FOCUS_CONTROL_1")),
            "evidence",auth.obj("artifact",art));
        Files.writeString(original,enrollment.toString());
        manifest=auth.obj("contract","FOCURVE_FOCUS_REPLAY_CANDIDATE_1","operation_id",operation.toString(),
            "user_id",71,"owner_epoch",3,"extension_id",EXT,"version",VERSION,"binding_id",binding,"executor_id",executor,
            "capability_receipt_id",receipt,"original_inventory_sha256",source,"current_inventory_sha256",source,
            "target_inventory_sha256",hash(inventory(after)),"archive_sha256",FocusReplayReleaseCandidate.digest(Files.readAllBytes(zip)),
            "enrollment_sha256",FocusReplayReleaseCandidate.digest(Files.readAllBytes(original)));
        pinManifest();
    }
    private AmvpFocusReplayReleaseApi api(String action,String requestDigest,Instant clock) {
        var rules=Map.of("user","71","subject","test-operator","action",action,"requestSha256",requestDigest,
            "credentialSha256",MemberAuth.hash(PROOF),"notBefore",now.minusSeconds(60).toString(),"expiresAt",now.plusSeconds(120).toString());
        var registry=AmvpC2WebWriterAuthority.composeProtectedConfiguration(auth,repository,Clock.fixed(clock,ZoneOffset.UTC),rules,null,null,null);
        return new AmvpFocusReplayReleaseApi(auth,registry,description.toString(),pin,original.toString(),current.toString(),zip.toString(),output.toString());
    }
    private String expected(){return AmvpFocusReplayReleaseApi.requestDigest(operation,pin);}
    private AmvpFocusReplayReleaseApi active(){return api(ACTION,expected(),now);}
    private MockHttpServletRequest request(boolean post,long user,String proof){
        var req=new MockHttpServletRequest(post?"POST":"GET","/api/v1/amvp/focus-replay-releases/"+operation);
        req.setSecure(true);req.setScheme("https");req.setServerName("localhost");req.setServerPort(18449);req.setRemoteAddr("127.0.0.1");
        req.setCookies(new Cookie("FOCURVE_WEB","fixture-"+user));
        if(post){req.addHeader("Origin",ORIGIN);req.addHeader("X-CSRF-Token",CSRF);
            req.setContent(auth.obj("manifest_sha256",pin).toString().getBytes(StandardCharsets.UTF_8));}
        if(proof!=null)req.addHeader(AmvpC2WebWriterAuthority.HEADER,proof);
        return req;
    }
    private ResponseEntity<?> publish(AmvpFocusReplayReleaseApi api){return api.publish(request(true,71,PROOF),operation.toString());}
    private ResponseEntity<?> status(AmvpFocusReplayReleaseApi api){return api.status(request(false,71,null),operation.toString());}
    private void code(ResponseEntity<?> response,int expected){assertThat(response.getStatusCode().value()).as("body: %s",response.getBody()).isEqualTo(expected);}

    @Test void realOperatorPublishesOnceAndStatusSurvivesActivationAndExpiry() throws Exception {
        var api=active();code(status(api),404);var accepted=publish(api);code(accepted,200);
        byte[] retained=Files.readAllBytes(target);
        var record=json.readTree(retained);
        assertThat(record.path("server_seal").asText()).matches("[a-f0-9]{64}");
        assertThat(record.path("issuer").asText()).isEqualTo("test-operator");
        assertThat(accepted.getBody()).isEqualTo(Map.of("published",true,"operation_id",operation.toString(),"sha256",FocusReplayReleaseCandidate.digest(retained)));
        Files.writeString(current.resolve(PATCHES.getFirst()),"activated");
        assertThat(publish(api).getBody()).isEqualTo(accepted.getBody());
        var expired=api(ACTION,expected(),now.plusSeconds(122));code(publish(expired),403);
        assertThat(status(expired).getBody()).isEqualTo(accepted.getBody());
        assertThat(Files.readAllBytes(target)).isEqualTo(retained);verifyNoInteractions(repository);
    }
    @Test void rejectsWrongMemberCsrfOriginCredentialDesignationAndOperation(){
        var api=active();String id=operation.toString();
        code(api.publish(request(true,95,PROOF),id),403);code(api.publish(request(true,101,PROOF),id),401);
        code(api.publish(request(true,71,"incorrect"),id),403);
        var badCsrf=request(true,71,PROOF);badCsrf.removeHeader("X-CSRF-Token");code(api.publish(badCsrf,id),403);
        var remote=request(true,71,PROOF);remote.setRemoteAddr("192.0.2.1");code(api.publish(remote,id),404);
        var cross=request(true,71,PROOF);cross.addHeader("Sec-Fetch-Site","cross-site");code(api.publish(cross,id),403);
        var wrongInput=request(true,71,PROOF);wrongInput.setContent(auth.obj("manifest_sha256","1".repeat(64)).toString().getBytes(StandardCharsets.UTF_8));
        code(api.publish(wrongInput,id),422);code(api.publish(request(true,71,PROOF),UUID.randomUUID().toString()),404);
        code(publish(api("EXPORT_FOCUS_ENROLLMENT",expected(),now)),403);
        code(publish(api(ACTION,"0".repeat(64),now)),403);code(publish(api(ACTION,expected(),now.plusSeconds(122))),403);
        code(api.status(request(false,95,null),id),403);
        assertThat(target).doesNotExist();verifyNoInteractions(repository);
    }
    @Test void independentlyPinnedArchiveStillCannotChangeContentOrPrivileges() throws Exception {
        after.put("content.js","different");writeZip();
        manifest.put("archive_sha256",FocusReplayReleaseCandidate.digest(Files.readAllBytes(zip)));
        manifest.put("target_inventory_sha256",hash(inventory(after)));pinManifest();code(publish(active()),422);assertThat(target).doesNotExist();
    }
    @Test void mismatchedInstallationOrOriginalReceiptCannotCreateRelease() throws Exception {
        String path=PATCHES.getFirst();Files.writeString(current.resolve(path),"drift");code(publish(active()),422);
        Files.writeString(current.resolve(path),before.get(path));manifest.put("capability_receipt_id",UUID.randomUUID().toString());
        pinManifest();code(publish(active()),422);assertThat(target).doesNotExist();
    }
    @Test void retainedEventCannotBeReplacedOrAcceptedAfterModification() throws Exception {
        var api=active();code(publish(api),200);
        var record=(ObjectNode)json.readTree(Files.readAllBytes(target));record.put("issuer","other");
        byte[] changed=record.toString().getBytes(StandardCharsets.UTF_8);Files.write(target,changed);
        code(status(api),409);code(publish(api),409);assertThat(Files.readAllBytes(target)).isEqualTo(changed);
    }

    private final UUID successor=UUID.randomUUID();
    private String previousPin;
    private Path successorTarget;
    private void prepareSuccessor()throws Exception{
        code(publish(active()),200);
        previousPin=FocusReplayReleaseCandidate.digest(Files.readAllBytes(target));
        for(var entry:after.entrySet())Files.writeString(current.resolve(entry.getKey()),entry.getValue());
        after.put("background/member-execution.js","new collector worker");
        after.put("member-ui/access-runtime.js","new collector signal");writeZip();
        var successorManifest=manifest.deepCopy().put("contract","FOCURVE_SITE_ACCESS_CANDIDATE_1")
            .put("operation_id",successor.toString()).put("predecessor_operation_id",operation.toString())
            .put("predecessor_archive_sha256",manifest.path("archive_sha256").asText())
            .put("predecessor_publication_sha256",previousPin)
            .put("current_inventory_sha256",manifest.path("target_inventory_sha256").asText())
            .put("target_inventory_sha256",hash(inventory(after)))
            .put("archive_sha256",FocusReplayReleaseCandidate.digest(Files.readAllBytes(zip)));
        manifest=successorManifest;pinManifest();
        // A different operation in the private output directory must never replace the predecessor.
        successorTarget=output.resolve(successor+".json");
    }
    private AmvpSiteAccessReleaseApi successorApi(String action,String requestPin,String priorEventPin){
        var rules=Map.of("user","71","subject","new-test-operator","action",action,"requestSha256",requestPin,
            "credentialSha256",MemberAuth.hash("successor-tab-proof"),"notBefore",now.minusSeconds(60).toString(),
            "expiresAt",now.plusSeconds(120).toString());
        var registry=AmvpC2WebWriterAuthority.composeProtectedConfiguration(auth,repository,Clock.fixed(now,ZoneOffset.UTC),rules,null,null,null);
        return new AmvpSiteAccessReleaseApi(auth,registry,description.toString(),pin,original.toString(),current.toString(),
            zip.toString(),output.toString(),target.toString(),priorEventPin);
    }
    private ResponseEntity<?> submitSuccessor(String action,String requestPin,String previous,String credential){
        return successorApi(action,requestPin,previous).publish(request(true,71,credential),successor.toString());
    }
    @Test void siteAccessNeedsIndependentGrantAndPublishesOnlyItsChainedSuccessor()throws Exception{
        prepareSuccessor();
        byte[] prior=Files.readAllBytes(target);
        String siteAction="PUBLISH_SITE_ACCESS_RELEASE",requestPin=AmvpSiteAccessReleaseApi.requestDigest(successor,pin);
        code(submitSuccessor(ACTION,requestPin,previousPin,"successor-tab-proof"),403);
        code(submitSuccessor(siteAction,AmvpFocusReplayReleaseApi.requestDigest(successor,pin),previousPin,"successor-tab-proof"),403);
        code(submitSuccessor(siteAction,requestPin,previousPin,PROOF),403);
        var api=successorApi(siteAction,requestPin,previousPin);
        code(api.status(request(false,95,null),successor.toString()),403);
        code(api.publish(request(true,71,"successor-tab-proof"),operation.toString()),404);
        code(api.status(request(false,71,null),successor.toString()),404);
        code(api.publish(request(true,71,"successor-tab-proof"),successor.toString()),200);
        var event=(ObjectNode)json.readTree(Files.readAllBytes(successorTarget));
        assertThat(event.path("contract").asText()).isEqualTo("FOCURVE_SITE_ACCESS_RELEASE_1");
        assertThat(event.path("predecessor_publication_sha256").asText()).isEqualTo(previousPin);
        String signature=event.remove("server_seal").asText();
        assertThat(signature).isEqualTo(LocalReviewedReleaseApi.seal(auth,LocalReleasePurpose.SITE_ACCESS,event))
            .isNotEqualTo(LocalReviewedReleaseApi.seal(auth,LocalReleasePurpose.FOCUS_REPLAY,event));
        assertThat(Files.readAllBytes(target)).isEqualTo(prior);
        code(api.status(request(false,71,null),successor.toString()),200);
        assertThat(api.publish(request(true,71,"successor-tab-proof"),successor.toString()).getBody())
            .isEqualTo(api.status(request(false,71,null),successor.toString()).getBody());
        var http=org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup(active(),api).build();
        var read=org.springframework.test.web.servlet.request.MockMvcRequestBuilders
            .get("/api/v1/amvp/site-access-releases/"+successor).secure(true)
            .cookie(new Cookie("FOCURVE_WEB","fixture-71")).with(r->{
                r.setScheme("https");r.setServerName("localhost");r.setServerPort(18449);r.setRemoteAddr("127.0.0.1");return r;
            });
        http.perform(read).andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk())
            .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.operation_id").value(successor.toString()));
        verifyNoInteractions(repository);
    }
    @Test void successorRejectsUnsealedPredecessorWrongInventoryOrUnexpectedThirdFile()throws Exception{
        prepareSuccessor();
        String action="PUBLISH_SITE_ACCESS_RELEASE",credential="successor-tab-proof";
        code(submitSuccessor(action,AmvpSiteAccessReleaseApi.requestDigest(successor,pin),"0".repeat(64),credential),422);
        var retained=Files.readAllBytes(target);
        var tampered=(ObjectNode)json.readTree(retained);tampered.put("issuer","changed after publication");Files.writeString(target,tampered.toString());
        String wrongPin=FocusReplayReleaseCandidate.digest(Files.readAllBytes(target));
        manifest.put("predecessor_publication_sha256",wrongPin);pinManifest();
        code(submitSuccessor(action,AmvpSiteAccessReleaseApi.requestDigest(successor,pin),wrongPin,credential),422);
        Files.write(target,retained);manifest.put("predecessor_publication_sha256",previousPin);
        String correct=manifest.path("current_inventory_sha256").asText();
        manifest.put("current_inventory_sha256",manifest.path("original_inventory_sha256").asText());pinManifest();
        code(submitSuccessor(action,AmvpSiteAccessReleaseApi.requestDigest(successor,pin),previousPin,credential),422);
        manifest.put("current_inventory_sha256",correct);after.put("content.js","additional change");writeZip();
        manifest.put("target_inventory_sha256",hash(inventory(after)))
            .put("archive_sha256",FocusReplayReleaseCandidate.digest(Files.readAllBytes(zip)));pinManifest();
        code(submitSuccessor(action,AmvpSiteAccessReleaseApi.requestDigest(successor,pin),previousPin,credential),422);
        assertThat(successorTarget).doesNotExist();
    }
}
