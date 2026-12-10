package kr.ac.kdu.focurve;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.JsonNode;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.nio.file.FileAlreadyExistsException;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import static kr.ac.kdu.focurve.MemberAuth.*;

@RestController
@Profile("local-integration")
@ConditionalOnProperty(name="focurve.additional.focus-approval.enabled", havingValue="true")
final class AmvpFocusExportClientApi {
    private static final String BASE = "/api/v1/amvp/focus-approvals/{operationId}/export";
    private static final String ORIGIN = "https://localhost:18449";
    private static final Set<String> ORIGINAL = Set.of("binding_id","executor_id","user_id","owner_epoch","capability_receipt_id");
    private final MemberAuth auth;
    private final AmvpFocusApprovalApi originalApi;
    private final ObjectProvider<AmvpC2Registry> registries;
    private final String archiveFile;

    AmvpFocusExportClientApi(MemberAuth auth, AmvpFocusApprovalApi originalApi, ObjectProvider<AmvpC2Registry> registries,
            @Value("${focurve.additional.focus-export-ui.archive-file:}") String archiveFile) {
        this.auth=auth; this.originalApi=originalApi; this.registries=registries; this.archiveFile=archiveFile;
    }

    @PostMapping(value=BASE+"/designation", consumes="application/json", produces="application/json")
    ResponseEntity<?> designation(HttpServletRequest request, @PathVariable("operationId") String operationId) {
        try {
            requireLocal(request,operationId);
            check(request.getHeader(AmvpC2WebWriterAuthority.HEADER)==null,400,"UNEXPECTED_PROOF");
            var member=auth.identity(request,true);
            check(member.executor()==null,403,"FORBIDDEN");
            JsonNode body=read(request);
            check(fields(body).equals(Set.of("original","request_sha256","credential_sha256")),400,"VALIDATION_FAILED");
            JsonNode original=body.get("original");
            check(fields(original).equals(ORIGINAL),400,"VALIDATION_FAILED");
            for(String field: Set.of("binding_id","executor_id","capability_receipt_id")) {
                check(original.path(field).isTextual(),422,"VALIDATION_FAILED");
                requireUuid(original.get(field).textValue());
            }
            for(String field: Set.of("user_id","owner_epoch")) {
                JsonNode value=original.get(field);
                check(value.isIntegralNumber()&&value.canConvertToLong()&&value.longValue()>0,422,"VALIDATION_FAILED");
            }
            String requested=digest(body,"request_sha256"), credential=digest(body,"credential_sha256");
            var registry=registries.getIfAvailable();
            check(registry!=null,503,"CAPABILITY_NOT_VERIFIED");
            var window=registry.exportWindow(member,UUID.fromString(operationId),original,requested,credential);
            check(!window.isEmpty(),404,"DESIGNATION_NOT_AVAILABLE");
            return response(200,Map.of("operation_id",operationId,"action","EXPORT_FOCUS_ENROLLMENT",
                "request_sha256",requested,"credential_sha256",credential,
                "not_before",window.get("not_before"),"expires_at",window.get("expires_at")));
        } catch(Failure failure) { return error(failure.status,failure.code); }
        catch(IOException malformed) { return error(400,"VALIDATION_FAILED"); }
        catch(org.springframework.dao.DataAccessException unavailable) { return error(503,"STORE_UNCONFIRMED"); }
    }

    @PostMapping(value=BASE+"/retain", consumes="application/json", produces="application/json")
    ResponseEntity<?> retain(HttpServletRequest request,@PathVariable("operationId") String operationId) {
        try {
            requireLocal(request,operationId);
            check(!archiveFile.isBlank(),503,"PRIVATE_ARCHIVE_UNAVAILABLE");
            // The original export authenticates the proof, exact operation, member, binding,
            // receipt, approved build, immutable issuance and expiration, on this same request.
            var export=originalApi.exportFocusEnrollment(request,operationId);
            if(export.getStatusCode().value()!=200) return response(export.getStatusCode().value(),export.getBody());
            check(export.getBody() instanceof JsonNode enrollment && enrollment.isObject(),503,"EXPORT_UNCONFIRMED");
            byte[] bytes=auth.json.writeValueAsBytes(export.getBody());
            check(bytes.length>0&&bytes.length<=65536,503,"EXPORT_UNCONFIRMED");
            AmvpPrivateEnrollmentArchive.retain(Path.of(archiveFile),bytes);
            return response(200,Map.of("retained",true,"sha256",sha256(bytes),"bytes",bytes.length));
        } catch(Failure failure) { return error(failure.status,failure.code); }
        catch(FileAlreadyExistsException conflict) { return error(409,"PRIVATE_ARCHIVE_CONFLICT"); }
        catch(IOException | java.nio.file.InvalidPathException | UnsupportedOperationException invalid) {
            return error(503,"PRIVATE_ARCHIVE_UNAVAILABLE");
        } catch(IllegalArgumentException invalidBody) { return error(422,"VALIDATION_FAILED"); }
    }

    private void requireLocal(HttpServletRequest req,String operation) {
        AdditionalConfigApi.normalChannel(auth);
        check(ORIGIN.equals(auth.origin)&&req.isSecure()&&"https".equals(req.getScheme())
            &&"localhost".equalsIgnoreCase(req.getServerName())&&req.getServerPort()==18449,404,"NOT_FOUND");
        check(req.getQueryString()==null,400,"VALIDATION_FAILED");
        check(ORIGIN.equals(req.getHeader("Origin")),403,"INVALID_ORIGIN");
        check(req.getHeader("Authorization")==null,403,"FORBIDDEN");
        requireUuid(operation);
    }

    private static void requireUuid(String value) {
        try { MemberIntervals.uuid(value); }
        catch (IllegalArgumentException invalid) { throw new Failure(422,"VALIDATION_FAILED"); }
    }

    private JsonNode read(HttpServletRequest req) throws IOException {
        check(req.getContentLengthLong()<=2048,413,"TOO_LARGE");
        byte[] bytes=req.getInputStream().readNBytes(2049);
        check(bytes.length<=2048,413,"TOO_LARGE");
        try(var p=auth.json.getFactory().createParser(bytes)) {
            p.enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
            JsonNode body=auth.json.readTree(p);
            check(body!=null&&p.nextToken()==null,400,"VALIDATION_FAILED");
            return body;
        }
    }
    private Set<String> fields(JsonNode node) {
        check(node!=null&&node.isObject(),400,"VALIDATION_FAILED");
        var set=new HashSet<String>(); node.fieldNames().forEachRemaining(set::add); return set;
    }
    private String digest(JsonNode body,String field) {
        String value=body.path(field).textValue();
        check(value!=null&&value.matches("[a-f0-9]{64}"),422,"VALIDATION_FAILED"); return value;
    }
    private static String sha256(byte[] bytes) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes)); }
        catch(NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }
    private static ResponseEntity<?> response(int status,Object value) {
        return ResponseEntity.status(status).header("Cache-Control","no-store").body(value);
    }
    private static ResponseEntity<?> error(int status,String code) { return response(status,Map.of("error",code)); }
}