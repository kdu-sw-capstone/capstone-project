package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.servlet.http.HttpServletRequest;
import java.nio.file.*;
import java.nio.file.attribute.*;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class AmvpFocusExportClientApiTest {
    static final String ORIGIN="https://localhost:18449";
    static final UUID OP=UUID.fromString("01000000-1111-4000-8000-123456789012");
    static final String FINGERPRINT="7".repeat(64);
    static final Instant NOW=Instant.parse("2026-11-29T12:00:00Z");
    static final class Browser extends MemberAuth {
        long user=8;
        Browser(){super(null,new ObjectMapper(),ORIGIN,Base64.getEncoder().encodeToString(new byte[32]),"https://example.test/return");}
        @Override Identity identity(HttpServletRequest request,boolean mutation) {
            assertThat(mutation).isTrue();
            check("fixture-csrf".equals(request.getHeader("X-CSRF-Token")),403,"CSRF");
            check(user>0,401,"UNAUTHENTICATED");
            return new Identity(user,null);
        }
    }
    final Browser auth=new Browser();
    final ObjectNode original=auth.obj("binding_id","01000000-0000-4000-8000-000000000001","executor_id",
        "01000000-0000-4000-8000-000000000002","user_id",8,"owner_epoch",1,"capability_receipt_id","01000000-0000-4000-8000-000000000003");
    final String digest=MemberAuth.hash(AdditionalConfigContract.canonical(auth.obj("action","EXPORT_FOCUS_ENROLLMENT","original",original,"operation",OP)));
    final AtomicReference<AmvpC2WebWriterAuthority.Rule> rules=new AtomicReference<>();
    final AmvpFocusApprovalApi originalApi=mock(AmvpFocusApprovalApi.class);
    final Clock clock=Clock.fixed(NOW,ZoneOffset.UTC);
    final AmvpC2Registry registry=new AmvpC2Registry(auth,mock(AmvpC2Registry.Repository.class),clock,
        new AmvpC2WebWriterAuthority(auth,clock,rules),null,null,null);
    @TempDir Path scratch;

    private void configured(AmvpC2Registry.Action action,Instant until){
        rules.set(new AmvpC2WebWriterAuthority.Rule(8L,"test-reviewer",action,digest,FINGERPRINT,NOW.minusSeconds(1),until));
    }
    private AmvpFocusExportClientApi api(String file) {
        var beans=new StaticListableBeanFactory();
        beans.addBean("registry",registry);
        return new AmvpFocusExportClientApi(auth,originalApi,beans.getBeanProvider(AmvpC2Registry.class),file);
    }
    private MockHttpServletRequest request(String text) {
        var req=new MockHttpServletRequest("POST","/");req.setSecure(true);req.setScheme("https");
        req.setServerName("localhost");req.setServerPort(18449);req.addHeader("Origin",ORIGIN);
        req.addHeader("X-CSRF-Token","fixture-csrf");req.setContent(text.getBytes(java.nio.charset.StandardCharsets.UTF_8));return req;
    }
    private ObjectNode handoff() { return auth.obj("original",original,"request_sha256",digest,"credential_sha256",FINGERPRINT); }
    private int status(ResponseEntity<?> result){return result.getStatusCode().value();}
    static void privateDir(Path dir) throws Exception {
        if(FileSystems.getDefault().supportedFileAttributeViews().contains("posix")){
            Files.setPosixFilePermissions(dir,PosixFilePermissions.fromString("rwx------"));
        } else {
            String owner=Files.getOwner(dir).getName();
            var child=new ProcessBuilder("icacls.exe",dir.toString(),"/inheritance:r","/grant:r",owner+":(OI)(CI)F")
                .redirectOutput(ProcessBuilder.Redirect.DISCARD).redirectError(ProcessBuilder.Redirect.DISCARD).start();
            assertThat(child.waitFor()).isZero();
        }
    }

    @Test void lookupOnlyConfirmsAnActiveExactExistingRule() {
        var api=api("");
        assertThat(status(api.designation(request(handoff().toString()),OP.toString()))).isEqualTo(404);
        configured(AmvpC2Registry.Action.EXPORT_FOCUS_ENROLLMENT,NOW.plusSeconds(30));
        var approved=api.designation(request(handoff().toString()),OP.toString());
        assertThat(status(approved)).isEqualTo(200);
        assertThat(((Map<?,?>)approved.getBody()).keySet()).hasSize(6);
        assertThat(approved.getHeaders().getCacheControl()).isEqualTo("no-store");
        assertThat(status(api.designation(request(handoff().put("credential_sha256","a".repeat(64)).toString()),OP.toString()))).isEqualTo(404);
        assertThat(status(api.designation(request(handoff().toString()),UUID.randomUUID().toString()))).isEqualTo(404);
        ObjectNode changed=handoff();changed.withObject("/original").put("owner_epoch",2);
        assertThat(status(api.designation(request(changed.toString()),OP.toString()))).isEqualTo(404);
        original.put("owner_epoch",1);
        auth.user=9;
        assertThat(status(api.designation(request(handoff().toString()),OP.toString()))).isEqualTo(404);
        auth.user=8;
        configured(AmvpC2Registry.Action.APPROVE,NOW.plusSeconds(30));
        assertThat(status(api.designation(request(handoff().toString()),OP.toString()))).isEqualTo(404);
        configured(AmvpC2Registry.Action.EXPORT_FOCUS_ENROLLMENT,NOW);
        assertThat(status(api.designation(request(handoff().toString()),OP.toString()))).isEqualTo(404);
        verifyNoInteractions(originalApi);
    }

    @Test void lookupRejectsProofHeadersExtensionsForeignOriginMalformedAndAnonymousRequests(){
        var api=api("");configured(AmvpC2Registry.Action.EXPORT_FOCUS_ENROLLMENT,NOW.plusSeconds(30));
        for(String h:new String[]{"X-Focurve-C2-Writer","Authorization"}){
            var rq=request(handoff().toString());rq.addHeader(h,"fixture");assertThat(status(api.designation(rq,OP.toString()))).isIn(400,403);
        }
        var foreign=request(handoff().toString());foreign.removeHeader("Origin");foreign.addHeader("Origin","https://example.test");
        assertThat(status(api.designation(foreign,OP.toString()))).isEqualTo(403);
        var csrf=request(handoff().toString());csrf.removeHeader("X-CSRF-Token");
        assertThat(status(api.designation(csrf,OP.toString()))).isEqualTo(403);
        assertThat(status(api.designation(request("{\"original\":{},\"original\":{}}"),OP.toString()))).isEqualTo(400);
        auth.user=0;
        assertThat(status(api.designation(request(handoff().toString()),OP.toString()))).isEqualTo(401);
    }

    @Test void deniedOrDisabledExportCannotWrite() throws Exception {
        Path target=scratch.resolve("enrollment.json");
        var denied=request(original.toString());
        doReturn(ResponseEntity.status(403).body(Map.of("error","DENIED"))).when(originalApi).exportFocusEnrollment(denied,OP.toString());
        assertThat(status(api("").retain(denied,OP.toString()))).isEqualTo(503);
        verifyNoInteractions(originalApi);
        assertThat(status(api(target.toString()).retain(denied,OP.toString()))).isEqualTo(403);
        assertThat(target).doesNotExist();
    }

    @Test void authorizedRetentionIsPrivateAtomicAndIdempotent() throws Exception {
        Path dir=Files.createDirectory(scratch.resolve("private"));
        privateDir(dir);
        Path target=dir.resolve("original.json");
        var req=request(original.toString());var enrollment=auth.obj("synthetic","verified-original");
        doReturn(ResponseEntity.ok(enrollment)).when(originalApi).exportFocusEnrollment(req,OP.toString());
        var api=api(target.toString());
        var retained=api.retain(req,OP.toString());
        assertThat(status(retained)).isEqualTo(200);
        assertThat(((Map<?,?>)retained.getBody()).keySet()).hasSize(3);
        byte[] expected=auth.json.writeValueAsBytes(enrollment);
        assertThat(Files.readAllBytes(target)).isEqualTo(expected);
        assertThat(status(api.retain(req,OP.toString()))).isEqualTo(200);
        doReturn(ResponseEntity.ok(auth.obj("synthetic","different"))).when(originalApi).exportFocusEnrollment(req,OP.toString());
        assertThat(status(api.retain(req,OP.toString()))).isEqualTo(409);
        assertThat(Files.readAllBytes(target)).isEqualTo(expected);
        try(var files=Files.list(dir)){assertThat(files.toList()).containsExactly(target);}
    }

    @Test void archiveRejectsBroadPermissionsAndNondirectoryOrRelativePaths() throws Exception {
        var dir=Files.createDirectory(scratch.resolve("wide"));privateDir(dir);
        if(FileSystems.getDefault().supportedFileAttributeViews().contains("posix")) {
            Files.setPosixFilePermissions(dir,PosixFilePermissions.fromString("rwxr-x---"));
        } else {
            var command=new ProcessBuilder("icacls.exe",dir.toString(),"/grant","*S-1-1-0:(R)")
                .redirectOutput(ProcessBuilder.Redirect.DISCARD).redirectError(ProcessBuilder.Redirect.DISCARD).start();
            assertThat(command.waitFor()).isZero();
        }
        var file=dir.resolve("denied.json");
        assertThatThrownBy(()->AmvpPrivateEnrollmentArchive.retain(file,new byte[]{1})).isInstanceOf(java.io.IOException.class);
        assertThat(file).doesNotExist();
        privateDir(dir);
        Files.createDirectory(file);
        assertThatThrownBy(()->AmvpPrivateEnrollmentArchive.retain(file,new byte[]{1})).isInstanceOf(java.io.IOException.class);
        assertThat(file).isDirectory();
    }

    @Test void concurrentDifferentOriginalsLeaveOneCompleteFile() throws Exception {
        Path dir=Files.createDirectory(scratch.resolve("private"));privateDir(dir);
        Path target=dir.resolve("original.json");byte[] a=new byte[1024],b=new byte[4096]; Arrays.fill(a,(byte)17);Arrays.fill(b,(byte)23);
        try(var pool=Executors.newFixedThreadPool(2)){
            var start=new CountDownLatch(1);
            List<Future<Boolean>> results=new ArrayList<>();
            for(byte[] bytes:List.of(a,b)) results.add(pool.submit(()->{start.await();
                try { AmvpPrivateEnrollmentArchive.retain(target,bytes);return true; }
                catch(FileAlreadyExistsException conflict){return false;}
            }));
            start.countDown();
            assertThat(List.of(results.get(0).get(),results.get(1).get())).containsExactlyInAnyOrder(true,false);
        }
        assertThat(Arrays.equals(Files.readAllBytes(target),a)||Arrays.equals(Files.readAllBytes(target),b)).isTrue();
        try(var files=Files.list(dir)){assertThat(files.toList()).containsExactly(target);}
        assertThatThrownBy(()->AmvpPrivateEnrollmentArchive.retain(Path.of("relative.json"),a)).isInstanceOf(java.io.IOException.class);
    }
}