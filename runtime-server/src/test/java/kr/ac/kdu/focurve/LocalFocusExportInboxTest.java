package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.servlet.http.Cookie;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.*;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

class LocalFocusExportInboxTest {
    private static final String ORIGIN="https://localhost:18449", ACTION="EXPORT_FOCUS_ENROLLMENT";
    @TempDir Path temp;
    private final ObjectMapper json=new ObjectMapper();
    private final JdbcTemplate db=new JdbcTemplate(new DriverManagerDataSource(
        "jdbc:h2:mem:"+UUID.randomUUID()+";MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1","sa",""));
    private final MemberAuth auth=new MemberAuth(db,json,ORIGIN,Base64.getEncoder().encodeToString(new byte[32]),"https://example.test/return");
    private final ObjectNode original=auth.obj("binding_id",UUID.randomUUID(),"executor_id",UUID.randomUUID(),"user_id",71,"owner_epoch",1,"capability_receipt_id",UUID.randomUUID());
    private final String retired=UUID.randomUUID().toString();
    private final ObjectNode cfg=auth.obj("original",original,"retired_operation",retired,"retired_expires_at","2026-01-01T00:00:00Z");

    private ObjectNode handoff(String id) {
        String hash=MemberAuth.hash(AdditionalConfigContract.canonical(auth.obj("operation",id,"action",ACTION,"original",original)));
        return auth.obj("operation_id",id,"action",ACTION,"credential_sha256","c".repeat(64),"request_sha256",hash,"original",original.deepCopy());
    }

    private Path privateRoot() throws Exception {
        return privateRoot(temp);
    }

    static Path privateRoot(Path temp) throws Exception {
        Path p=Files.createDirectory(temp.resolve("private-slot"));
        var posix=Files.getFileAttributeView(p,PosixFileAttributeView.class);
        if(posix!=null)posix.setPermissions(PosixFilePermissions.fromString("rwx------"));
        else{
            var view=Files.getFileAttributeView(p,AclFileAttributeView.class);
            var owner=Files.getOwner(p);
            var rule=AclEntry.newBuilder().setType(AclEntryType.ALLOW).setPrincipal(owner)
                .setPermissions(EnumSet.allOf(AclEntryPermission.class)).setFlags(AclEntryFlag.FILE_INHERIT,AclEntryFlag.DIRECTORY_INHERIT).build();
            view.setAcl(List.of(rule));
            // NIO sets explicit permissions but leaves inherited Windows entries.
            var aclTool=new ProcessBuilder("icacls.exe",p.toString(),"/inheritance:r")
                .redirectOutput(ProcessBuilder.Redirect.DISCARD).redirectError(ProcessBuilder.Redirect.DISCARD).start();
            assertThat(aclTool.waitFor()).isZero();
        }
        return p;
    }

    private MockMvc api(Path p) {
        db.execute("CREATE TABLE users(id BIGINT PRIMARY KEY,auth_version INT)");
        db.execute("CREATE TABLE web_sessions(id_hash VARCHAR(64) PRIMARY KEY,user_id BIGINT,auth_version INT,expires_at TIMESTAMP,csrf_hash VARCHAR(64))");
        for(long account:new long[]{71,95}){
            db.update("INSERT INTO users VALUES(?,1)",account);
            db.update("INSERT INTO web_sessions VALUES(?,?,1,?,?)",MemberAuth.hash("fixture-"+account),account,MemberAuth.after(600),MemberAuth.hash("synthetic-csrf"));
        }
        var ui=new LocalFocusExportUi(auth,Base64.getUrlEncoder().withoutPadding().encodeToString(cfg.toString().getBytes(StandardCharsets.UTF_8)));
        ui.inbox=p.toString();return MockMvcBuilders.standaloneSetup(ui).build();
    }

    private MockHttpServletRequestBuilder req(ObjectNode doc,long user,String csrf,String origin) {
        return req(doc.toString(),user,csrf,origin);
    }
    private MockHttpServletRequestBuilder req(String text,long user,String csrf,String origin) {
        return post(LocalFocusExportUi.BASE+"requests").secure(true).with(r->{r.setScheme("https");r.setServerName("localhost");r.setServerPort(18449);return r;})
            .cookie(new Cookie("FOCURVE_WEB","fixture-"+user)).header("Origin",origin).header("X-CSRF-Token",csrf).contentType("application/json").content(text);
    }
    private int send(MockMvc http,MockHttpServletRequestBuilder request) throws Exception {return http.perform(request).andReturn().getResponse().getStatus();}

    @Test void onlyPublicValidatedHandoffReachesConfiguredSlot() throws Exception {
        var dir=privateRoot();var http=api(dir);var doc=handoff(UUID.randomUUID().toString());
        assertThat(send(http,req(doc,71,"bad",ORIGIN))).isEqualTo(403);
        assertThat(send(http,req(doc,95,"synthetic-csrf",ORIGIN))).isEqualTo(403);
        assertThat(send(http,req(doc,72,"synthetic-csrf",ORIGIN))).isEqualTo(401);
        assertThat(send(http,req(doc,71,"synthetic-csrf","https://other.test"))).isEqualTo(403);
        assertThat(send(http,req(doc,71,"synthetic-csrf",ORIGIN).header("X-Focurve-C2-Writer","synthetic-rejected"))).isEqualTo(403);
        assertThat(send(http,req(doc,71,"synthetic-csrf",ORIGIN).header("Sec-Fetch-Site","cross-site"))).isEqualTo(403);
        for(var invalid:List.of(doc.deepCopy().put("proof","synthetic"),doc.deepCopy().put("request_sha256","a".repeat(64)),
                doc.deepCopy().put("action","APPROVE"),doc.deepCopy().put("credential_sha256","bad"),handoff(retired),
                doc.deepCopy().set("original",original.deepCopy().put("owner_epoch",2)))){
            assertThat(send(http,req(invalid.toString(),71,"synthetic-csrf",ORIGIN))).isEqualTo(400);
        }
        var dup=doc.toString().replace("{","{\"action\":\"EXPORT_FOCUS_ENROLLMENT\",");
        assertThat(send(http,req(dup,71,"synthetic-csrf",ORIGIN))).isEqualTo(400);
        assertThat(send(http,req("x".repeat(2049),71,"synthetic-csrf",ORIGIN))).isEqualTo(413);
        assertThat(Files.exists(dir.resolve("pending.json"))).isFalse();
        assertThat(send(http,req(doc,71,"synthetic-csrf",ORIGIN))).isEqualTo(201);
        var slot=dir.resolve("pending.json");var time=Files.getLastModifiedTime(slot);
        assertThat(send(http,req(doc,71,"synthetic-csrf",ORIGIN))).isEqualTo(200);
        assertThat(Files.readString(slot)).isEqualTo(AdditionalConfigContract.canonical(doc));
        assertThat(Files.getLastModifiedTime(slot)).isEqualTo(time);
        var occupied=http.perform(req(handoff(UUID.randomUUID().toString()),71,"synthetic-csrf",ORIGIN))
            .andReturn().getResponse();
        assertThat(occupied.getStatus()).isEqualTo(409);
        assertThat(occupied.getHeader("X-Focurve-Handoff-Status")).isEqualTo("PUBLIC_HANDOFF_PENDING");
        assertThat(occupied.getContentAsByteArray()).isEmpty();
        assertThat(Files.readString(slot)).isEqualTo(AdditionalConfigContract.canonical(doc));
        Files.setLastModifiedTime(slot,FileTime.from(Instant.now().minusSeconds(1810)));
        assertThat(send(http,req(doc,71,"synthetic-csrf",ORIGIN))).isEqualTo(410);
        var next=handoff(UUID.randomUUID().toString());
        assertThat(send(http,req(next,71,"synthetic-csrf",ORIGIN))).isEqualTo(201);
        assertThat(Files.readString(slot)).isEqualTo(AdditionalConfigContract.canonical(next));
    }

    @Test void concurrentDistinctAndDuplicateSubmissionsKeepOneCompletePublicRecord() throws Exception {
        var dir=privateRoot();var http=api(dir);var a=handoff(UUID.randomUUID().toString());var b=handoff(UUID.randomUUID().toString());
        var ready=new CountDownLatch(6);var go=new CountDownLatch(1);
        var results=new ArrayList<Future<Integer>>();
        try(var pool=Executors.newFixedThreadPool(6)){
            for(int i=0;i<6;i++){
                var data=i%2==0?a:b;
                results.add(pool.submit(()->{ready.countDown();go.await();return send(http,req(data,71,"synthetic-csrf",ORIGIN));}));
            }
            assertThat(ready.await(5,TimeUnit.SECONDS)).isTrue();go.countDown();
            var codes=new ArrayList<Integer>();for(var result:results)codes.add(result.get(10,TimeUnit.SECONDS));
            assertThat(codes).containsExactlyInAnyOrder(201,200,200,409,409,409);
        }
        assertThat(Files.readString(dir.resolve("pending.json"))).isIn(AdditionalConfigContract.canonical(a),AdditionalConfigContract.canonical(b));
    }

    @Test void cannotOverwriteUnrecognizedExistingFileOrWriteUnconfiguredDirectory() throws Exception {
        var dir=privateRoot();var http=api(dir);var doc=handoff(UUID.randomUUID().toString());
        var slot=dir.resolve("pending.json");Files.writeString(slot,"existing unrelated file");
        Files.setLastModifiedTime(slot,FileTime.from(Instant.now().minusSeconds(1810)));
        assertThat(send(http,req(doc,71,"synthetic-csrf",ORIGIN))).isEqualTo(503);
        assertThat(Files.readString(slot)).isEqualTo("existing unrelated file");
        assertThatThrownBy(()->LocalFocusExportInbox.privateDirectory(Path.of("relative"))).isInstanceOf(java.io.IOException.class);
    }
}
