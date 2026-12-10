package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Base64;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

/** Serves the local operator UI and accepts its public review handoff. Export authority remains separate. */
@RestController
@Profile("local-integration")
final class LocalFocusExportUi {
    static final String BASE = "/_operator/focus-enrollment/";
    private static final String ORIGIN = "https://localhost:18449";
    private static final Set<String> SCOPE_FIELDS = Set.of(
        "binding_id", "capability_receipt_id", "executor_id", "owner_epoch", "user_id");
    private static final String CSP = "default-src 'none'; script-src 'self'; connect-src 'self'; "
        + "frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'";
    private final MemberAuth auth;
    private final String publicScope;
    private final JsonNode envelope;
    private final long ownerUserId;
    @Value("${focurve.additional.focus-export-ui.inbox:}") String inbox="";

    LocalFocusExportUi(MemberAuth auth, @Value("${focurve.additional.focus-export-ui.scope:}") String configured) {
        this.auth = auth;
        JsonNode scope = validatedScope(auth, configured);
        this.envelope=scope;
        this.publicScope = scope == null ? null : Base64.getUrlEncoder().withoutPadding()
            .encodeToString(scope.toString().getBytes(StandardCharsets.UTF_8));
        this.ownerUserId = scope == null ? 0 : scope.path("original").path("user_id").longValue();
    }

    private static JsonNode validatedScope(MemberAuth auth, String configured) {
        if (configured == null || configured.isEmpty() || configured.length() > 2048 ||
            !configured.matches("[A-Za-z0-9_-]+")) return null;
        try {
            JsonNode envelope = auth.json.readTree(Base64.getUrlDecoder().decode(configured));
            if (!keys(envelope).equals(Set.of("original", "retired_operation", "retired_expires_at"))) return null;
            JsonNode scope = envelope.path("original");
            if (!keys(scope).equals(SCOPE_FIELDS) || !scope.path("user_id").isIntegralNumber() ||
                !scope.path("user_id").canConvertToLong() || scope.path("user_id").longValue() <= 0 ||
                scope.path("user_id").longValue() > 9_007_199_254_740_991L ||
                !scope.path("owner_epoch").isIntegralNumber() || !scope.path("owner_epoch").canConvertToLong() ||
                scope.path("owner_epoch").longValue() <= 0 || scope.path("owner_epoch").longValue() > 9_007_199_254_740_991L) return null;
            for (String field : Set.of("binding_id", "executor_id", "capability_receipt_id")) {
                if (!uuid(scope.path(field).textValue())) return null;
            }
            if (!uuid(envelope.path("retired_operation").textValue())) return null;
            String expiry = envelope.path("retired_expires_at").textValue();
            if (expiry == null || !Instant.parse(expiry).toString().equals(expiry)) return null;
            // Carry no unvalidated JSON bytes into HTML; alphabetical field order is handled by the client.
            return envelope;
        } catch (IOException | RuntimeException invalid) {
            return null;
        }
    }

    private static Set<String> keys(JsonNode node) {
        var keys = new HashSet<String>();
        if (node != null && node.isObject()) node.fieldNames().forEachRemaining(keys::add);
        return keys;
    }

    private static boolean uuid(String value) {
        return value != null && UUID.fromString(value).toString().equals(value);
    }

    @GetMapping(BASE + "index.html")
    ResponseEntity<byte[]> page(HttpServletRequest request) {
        return serve(request, "index.html", MediaType.TEXT_HTML);
    }

    @GetMapping(BASE + "client.mjs")
    ResponseEntity<byte[]> module(HttpServletRequest request) {
        return serve(request, "client.mjs", MediaType.valueOf("text/javascript"));
    }

    static HttpHeaders headers() {
        var headers = new HttpHeaders();
        headers.setCacheControl("no-store");
        headers.set("X-Frame-Options", "DENY");
        headers.set("Content-Security-Policy", CSP);
        headers.set("X-Content-Type-Options", "nosniff");
        headers.set("Referrer-Policy", "no-referrer");
        headers.set("Cross-Origin-Resource-Policy","same-origin");
        headers.set("Cross-Origin-Opener-Policy","same-origin");
        return headers;
    }

    private int access(HttpServletRequest request,boolean mutate) {
        if (publicScope == null || !ORIGIN.equals(auth.origin) || !request.isSecure() ||
            !"https".equals(request.getScheme()) || !"localhost".equalsIgnoreCase(request.getServerName()) ||
            request.getServerPort() != 18449 || request.getQueryString() != null) {
            return 404;
        }
        String fetchSite=request.getHeader("Sec-Fetch-Site");
        if ("cross-site".equals(fetchSite) || "same-site".equals(fetchSite) || request.getHeader("Authorization") != null || request.getHeader(AmvpC2WebWriterAuthority.HEADER)!=null ||
            (mutate && !ORIGIN.equals(request.getHeader("Origin")))) return 403;
        try {
            var member=auth.identity(request,mutate);
            return member.user()==ownerUserId && member.executor()==null ? 200 : 403;
        } catch (MemberAuth.Failure denied) {return denied.status;}
    }

    private ResponseEntity<byte[]> serve(HttpServletRequest request, String file, MediaType type) {
        var headers=headers();
        int status=access(request,false);
        if(status!=200)return ResponseEntity.status(status).headers(headers).build();
        try {
            byte[] bytes;
            try (var stream = new ClassPathResource("operator/focus-export/" + file).getInputStream()) {
                bytes = stream.readAllBytes();
            }
            if (file.equals("index.html")) {
                bytes = new String(bytes, StandardCharsets.UTF_8)
                    .replace("__FOCURVE_PUBLIC_SCOPE__", publicScope).getBytes(StandardCharsets.UTF_8);
            }
            headers.setContentType(new MediaType(type, StandardCharsets.UTF_8));
            headers.setContentLength(bytes.length);
            return ResponseEntity.ok().headers(headers).body(request.getMethod().equals("HEAD") ? null : bytes);
        } catch (IOException missing) {
            return ResponseEntity.status(503).headers(headers).build();
        }
    }

    @PostMapping(path=BASE+"requests",consumes="application/json")
    ResponseEntity<Void> handoff(HttpServletRequest request) {
        var headers=headers();
        int status=access(request,true);
        if(status!=200)return ResponseEntity.status(status).headers(headers).build();
        if(inbox.isBlank())return ResponseEntity.status(503).headers(headers).build();
        if(request.getContentLengthLong()>2048)return ResponseEntity.status(413).headers(headers).build();
        try {
            String candidate;
            try{candidate=LocalFocusExportInbox.validate(request.getInputStream().readNBytes(2049),auth,envelope);}
            catch(IOException malformed){return ResponseEntity.badRequest().headers(headers).build();}
            boolean created=LocalFocusExportInbox.store(Path.of(inbox),candidate,auth,envelope,Instant.now());
            return ResponseEntity.status(created?201:200).headers(headers).build();
        } catch(MemberAuth.Failure rejected){
            if(rejected.status==409&&"PUBLIC_HANDOFF_PENDING".equals(rejected.code))
                headers.set("X-Focurve-Handoff-Status","PUBLIC_HANDOFF_PENDING");
            return ResponseEntity.status(rejected.status).headers(headers).build();
        }
        catch(IOException|java.nio.file.InvalidPathException|UnsupportedOperationException|SecurityException unavailable){
            return ResponseEntity.status(503).headers(headers).build();
        }
    }
}
