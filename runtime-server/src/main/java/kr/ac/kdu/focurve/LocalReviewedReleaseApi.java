package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.*;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Authenticated publication of a single reviewed manifest and its exact candidate. */
abstract class LocalReviewedReleaseApi {
    private static final String ORIGIN="https://localhost:18449";
    private final MemberAuth auth;
    private final AmvpC2Registry registry;
    private final FocusReplayReleaseCandidate candidate;
    private final Path output;

    private final LocalReleasePurpose purpose;
    LocalReviewedReleaseApi(MemberAuth auth,AmvpC2Registry registry,FocusReplayReleaseCandidate candidate,Path output){
        this.auth=auth;this.registry=registry;this.candidate=candidate;this.output=output;this.purpose=candidate.purpose;
    }

    JsonNode publicManifest() throws IOException { return candidate.manifest(); }
    String manifestSha256() { return candidate.pin; }
    static String seal(MemberAuth auth,LocalReleasePurpose purpose,ObjectNode event) {
        try {
            Mac mac=Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(auth.encryptionKey,"HmacSHA256"));
            byte[] key=mac.doFinal(purpose.sealLabel.getBytes(StandardCharsets.US_ASCII));
            mac.init(new SecretKeySpec(key,"HmacSHA256"));
            return HexFormat.of().formatHex(mac.doFinal(AdditionalConfigContract.canonical(event).getBytes(StandardCharsets.UTF_8)));
        } catch(GeneralSecurityException unavailable){throw new IllegalStateException(unavailable);}
    }
    @PostMapping(value="/{operationId}",consumes="application/json",produces="application/json")
    ResponseEntity<?> publish(HttpServletRequest req,@PathVariable("operationId") String operationId) {
        return handle(req,operationId,true);
    }
    @GetMapping(value="/{operationId}",produces="application/json")
    ResponseEntity<?> status(HttpServletRequest req,@PathVariable("operationId") String operationId) {
        return handle(req,operationId,false);
    }
    private ResponseEntity<?> handle(HttpServletRequest req,String id,boolean publish) {
        try {
            AdditionalConfigApi.normalChannel(auth);
            check(ORIGIN.equals(auth.origin) && req.isSecure() && "https".equals(req.getScheme()) &&
                "localhost".equalsIgnoreCase(req.getServerName()) && req.getServerPort()==18449 &&
                Set.of("127.0.0.1","::1","0:0:0:0:0:0:0:1").contains(Objects.toString(req.getRemoteAddr(),"")),404,"NOT_FOUND");
            check(req.getQueryString()==null && req.getHeader("Authorization")==null,403,"FORBIDDEN");
            String origin=req.getHeader("Origin"), site=req.getHeader("Sec-Fetch-Site");
            check((!publish&&origin==null||ORIGIN.equals(origin)) && (site==null||"same-origin".equals(site)),403,"INVALID_ORIGIN");
            if(!publish)check(req.getHeader(AmvpC2WebWriterAuthority.HEADER)==null,400,"UNEXPECTED_PROOF");
            var member=auth.identity(req,publish);
            var manifest=candidate.manifest();
            check(member.executor()==null&&member.user()==manifest.path("user_id").longValue(),403,"FORBIDDEN");
            check(id.equals(manifest.path("operation_id").textValue()),404,"NOT_FOUND");
            var operation=UUID.fromString(id);
            LocalFocusExportInbox.privateDirectory(output);
            Path target=output.resolve(id+".json");
            if(publish) {
                check(req.getContentLengthLong()<=1024,413,"TOO_LARGE");
                byte[] raw=req.getInputStream().readNBytes(1025);
                check(raw.length<=1024,413,"TOO_LARGE");
                JsonNode body;
                try { body=candidate.json(raw); } catch(IOException invalid) { throw new Failure(400,"VALIDATION_FAILED"); }
                check(body!=null&&body.isObject()&&body.size()==1&&candidate.pin.equals(body.path("manifest_sha256").textValue()),422,"RELEASE_REQUEST_MISMATCH");
                var writer=purpose.authorize(registry,req,operation,candidate.pin);
                if(Files.notExists(target,LinkOption.NOFOLLOW_LINKS))candidate.verify(manifest);
                // Revalidate the writer's window after hashing the installation and ZIP.
                check(writer.equals(purpose.authorize(registry,req,operation,candidate.pin)),403,"FORBIDDEN");
                ObjectNode result=manifest.deepCopy();
                result.put("contract",purpose.eventContract);
                result.put("manifest_sha256",candidate.pin);
                result.put("issuer",writer.subject());
                result.put("not_before",writer.notBefore().toString());
                result.put("expires_at",writer.expiresAt().toString());
                result.put("server_seal",seal(auth,purpose,result));
                AmvpPrivateEnrollmentArchive.retain(target,AdditionalConfigContract.canonical(result).getBytes(StandardCharsets.UTF_8));
            }
            if(Files.notExists(target,LinkOption.NOFOLLOW_LINKS))return reply(404,Map.of("published",false));
            LocalFocusExportInbox.privateOwner(target,false);
            byte[] event=FocusReplayReleaseCandidate.read(target,8192);
            var record=candidate.json(event);
            check(record instanceof ObjectNode&&record.size()==manifest.size()+5&&
                purpose.eventContract.equals(record.path("contract").textValue())&&
                candidate.pin.equals(record.path("manifest_sha256").textValue()),409,"RELEASE_CONFLICT");
            var unsigned=(ObjectNode)record.deepCopy();
            var signature=unsigned.remove("server_seal");
            check(signature!=null&&signature.isTextual()&&MessageDigest.isEqual(
                seal(auth,purpose,unsigned).getBytes(StandardCharsets.US_ASCII),signature.asText().getBytes(StandardCharsets.US_ASCII)),409,"RELEASE_CONFLICT");
            for(var field:manifest.properties())if(!"contract".equals(field.getKey()))
                check(field.getValue().equals(record.path(field.getKey())),409,"RELEASE_CONFLICT");
            return reply(200,Map.of("published",true,"operation_id",id,"sha256",FocusReplayReleaseCandidate.digest(event)));
        } catch(Failure invalid){return reply(invalid.status,Map.of("error",invalid.code));}
        catch(AmvpC2Registry.Rejected denied){return reply(403,Map.of("error","OPERATOR_DESIGNATION_REQUIRED"));}
        catch(FileAlreadyExistsException conflict){return reply(409,Map.of("error","RELEASE_CONFLICT"));}
        catch(IOException|IllegalArgumentException|UnsupportedOperationException unavailable){return reply(503,Map.of("error","RELEASE_INPUT_UNAVAILABLE"));}
    }
    private static ResponseEntity<?> reply(int status,Object value){
        return ResponseEntity.status(status).header("Cache-Control","no-store").body(value);
    }
}
