package kr.ac.kdu.focurve;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.JsonNode;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Instant;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import static kr.ac.kdu.focurve.MemberAuth.check;

/** Public handoff only. Publishing remains independently authenticated and designated. */
abstract class LocalReviewedReleaseUi {
    private static final String ORIGIN="https://localhost:18449";
    private static final Set<String> PUBLIC_FIELDS=Set.of("action","operation_id","manifest_sha256","request_sha256","credential_sha256");
    private final MemberAuth auth;
    private final LocalReviewedReleaseApi releases;
    private final AmvpC2Registry registry;
    private final String inbox;

    private final LocalReleasePurpose purpose;
    private final String resource,slot;
    LocalReviewedReleaseUi(MemberAuth auth,LocalReviewedReleaseApi releases,AmvpC2Registry registry,String inbox,
                           LocalReleasePurpose purpose,String resource,String slot){
        this.auth=auth;this.releases=releases;this.registry=registry;this.inbox=inbox;
        this.purpose=purpose;this.resource=resource;this.slot=slot;
    }

    private JsonNode scope(HttpServletRequest req,boolean csrf) throws IOException {
        AdditionalConfigApi.normalChannel(auth);
        check(ORIGIN.equals(auth.origin)&&req.isSecure()&&"https".equals(req.getScheme())&&
            "localhost".equalsIgnoreCase(req.getServerName())&&req.getServerPort()==18449&&req.getQueryString()==null&&
            Set.of("127.0.0.1","::1","0:0:0:0:0:0:0:1").contains(java.util.Objects.toString(req.getRemoteAddr(),"")),404,"NOT_FOUND");
        String site=req.getHeader("Sec-Fetch-Site");
        check((site==null||"same-origin".equals(site)||(!csrf&&"none".equals(site)))&&req.getHeader("Authorization")==null&&
            req.getHeader(AmvpC2WebWriterAuthority.HEADER)==null&&(!csrf||ORIGIN.equals(req.getHeader("Origin"))),403,"FORBIDDEN");
        var member=auth.identity(req,csrf);
        check(member.executor()==null,403,"FORBIDDEN");
        JsonNode manifest=releases.publicManifest();
        check(member.user()>0&&manifest.path("user_id").longValue()==member.user(),403,"FORBIDDEN");
        return manifest;
    }

    @GetMapping("/index.html")
    ResponseEntity<?> page(HttpServletRequest req) throws IOException {return asset(req,"index.html",MediaType.TEXT_HTML);}
    @GetMapping("/client.mjs")
    ResponseEntity<?> module(HttpServletRequest req) throws IOException {return asset(req,"client.mjs",MediaType.valueOf("text/javascript"));}
    private ResponseEntity<?> asset(HttpServletRequest req,String name,MediaType type) throws IOException {
        scope(req,false);
        HttpHeaders headers=LocalFocusExportUi.headers();
        try(var stream=new ClassPathResource("operator/"+("client.mjs".equals(name)?"focus-replay-release":resource)+"/"+name).getInputStream()){
            byte[] bytes=stream.readAllBytes();
            headers.setContentType(new MediaType(type,StandardCharsets.UTF_8));
            headers.setContentLength(bytes.length);
            return ResponseEntity.ok().headers(headers).body("HEAD".equals(req.getMethod())?null:bytes);
        }
    }

    @GetMapping("/scope")
    ResponseEntity<?> review(HttpServletRequest req) throws IOException {
        var manifest=scope(req,false);
        // Expose only the review fields. Candidate paths and enrollment stay server-side.
        var fields=auth.obj("manifest_sha256",releases.manifestSha256());
        for(String name:Set.of("user_id","executor_id","extension_id","version","archive_sha256","operation_id"))
            fields.set(name,manifest.get(name));
        if(purpose==LocalReleasePurpose.SITE_ACCESS)for(String name:Set.of("predecessor_operation_id","predecessor_publication_sha256","predecessor_archive_sha256"))
            fields.set(name,manifest.get(name));
        return ResponseEntity.ok().headers(LocalFocusExportUi.headers()).body(fields);
    }

    private record Handoff(UUID operation,String digest,String credentialDigest,String canonical) {}

    private Handoff validate(byte[] bytes,JsonNode manifest) throws IOException {
        check(bytes.length<=2048,413,"TOO_LARGE");
        JsonNode doc;
        try(var parser=auth.json.getFactory().createParser(bytes)){
            parser.enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
            doc=auth.json.readTree(parser);
            check(doc!=null&&doc.isObject()&&parser.nextToken()==null,400,"INVALID_REQUEST");
        }
        var fields=new HashSet<String>();
        doc.fieldNames().forEachRemaining(fields::add);
        check(PUBLIC_FIELDS.equals(fields)&&purpose.action.name().equals(doc.path("action").textValue())&&
            manifest.path("operation_id").equals(doc.path("operation_id"))&&
            releases.manifestSha256().equals(doc.path("manifest_sha256").textValue()),400,"INVALID_REQUEST");
        UUID operation=UUID.fromString(manifest.path("operation_id").textValue());
        String digest=purpose.requestDigest(operation,releases.manifestSha256());
        String credentialDigest=doc.path("credential_sha256").textValue();
        check(credentialDigest!=null&&credentialDigest.matches("[0-9a-f]{64}")&&
            digest.equals(doc.path("request_sha256").textValue()),400,"INVALID_REQUEST");
        return new Handoff(operation,digest,credentialDigest,AdditionalConfigContract.canonical(doc));
    }
    private Handoff read(HttpServletRequest req,JsonNode manifest) throws IOException {
        check(req.getContentLengthLong()<=2048,413,"TOO_LARGE");
        try{return validate(req.getInputStream().readNBytes(2049),manifest);}
        catch(com.fasterxml.jackson.core.JsonProcessingException invalid){throw new MemberAuth.Failure(400,"INVALID_REQUEST");}
    }

    @PostMapping(path="/requests",consumes="application/json")
    ResponseEntity<?> handoff(HttpServletRequest req) throws IOException {
        var manifest=scope(req,true);
        var handoff=read(req,manifest);
        check(inbox!=null&&!inbox.isBlank(),503,"INBOX_UNAVAILABLE");
        boolean created=LocalFocusExportInbox.store(Path.of(inbox),slot,handoff.canonical(),Instant.now(),
            raw->validate(raw,manifest).canonical());
        return ResponseEntity.status(created?201:200).headers(LocalFocusExportUi.headers()).build();
    }

    @PostMapping(path="/designation",consumes="application/json")
    ResponseEntity<?> designation(HttpServletRequest req) throws IOException {
        var manifest=scope(req,true);
        var reqData=read(req,manifest);
        Map<String,String> window=purpose.window(registry,manifest.get("user_id").longValue(),
            reqData.operation(),releases.manifestSha256(),reqData.credentialDigest());
        check(!window.isEmpty(),404,"DESIGNATION_NOT_AVAILABLE");
        return ResponseEntity.ok().headers(LocalFocusExportUi.headers()).body(auth.obj(
            "operation_id",reqData.operation().toString(),"action",purpose.action.name(),"request_sha256",reqData.digest(),
            "credential_sha256",reqData.credentialDigest(),"not_before",window.get("not_before"),"expires_at",window.get("expires_at")));
    }

    @ExceptionHandler(MemberAuth.Failure.class)
    ResponseEntity<?> rejected(MemberAuth.Failure rejected) {
        var headers=LocalFocusExportUi.headers();
        if(rejected.status==409&&"PUBLIC_HANDOFF_PENDING".equals(rejected.code))
            headers.set("X-Focurve-Handoff-Status","PUBLIC_HANDOFF_PENDING");
        return ResponseEntity.status(rejected.status).headers(headers).build();
    }
    @ExceptionHandler({IOException.class,java.nio.file.InvalidPathException.class,UnsupportedOperationException.class,
        SecurityException.class,org.springframework.dao.DataAccessException.class})
    ResponseEntity<?> unavailable() {
        return ResponseEntity.status(503).headers(LocalFocusExportUi.headers()).build();
    }
}
