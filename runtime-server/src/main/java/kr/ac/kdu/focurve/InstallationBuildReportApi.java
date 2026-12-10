package kr.ac.kdu.focurve;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.sql.init.dependency.DependsOnDatabaseInitialization;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.Environment;
import org.springframework.core.io.ClassPathResource;
import org.springframework.dao.DataAccessException;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.*;
import static kr.ac.kdu.focurve.MemberAuth.*;

@RestController
@Profile("member-runtime | local-integration")
@DependsOnDatabaseInitialization
final class InstallationBuildReportApi {
    private static final String RELEASE_PREFIX = "focurve.additional.c2.";
    private static final int MAX_BODY_SIZE = 1024;
    private final MemberAuth auth;
    private final ObjectProvider<AmvpC2Registry> registry;
    private final TransactionTemplate transaction;
    private final Map<String,AmvpC2Registry.Approval> releases;

    InstallationBuildReportApi(MemberAuth auth, ObjectProvider<AmvpC2Registry> registry,
            PlatformTransactionManager manager, Environment environment) throws IOException {
        this.auth = auth;
        this.registry = registry;
        this.transaction = new TransactionTemplate(manager);
        this.releases = environment.getProperty(RELEASE_PREFIX+"registry-source.enabled",Boolean.class,false)
            ? registeredReleases(environment) : Map.of();
        new ResourceDatabasePopulator(new ClassPathResource("amvp/installation-build-reports.sql"))
            .execute(Objects.requireNonNull(auth.db.getDataSource()));
        auth.db.queryForList("SELECT executor_id,user_id,owner_binding_id,client_version,artifact_sha256,valid_until FROM installation_build_reports LIMIT 0");
    }

    @PostMapping(value="/api/v1/extension-installations/{executor}/build-report",consumes="application/json")
    ResponseEntity<?> report(HttpServletRequest request, @PathVariable("executor") String executor) {
        try {
            String bearer = request.getHeader("Authorization");
            check(bearer != null && bearer.startsWith("Bearer ") && !bearer.substring(7).isBlank(),
                  401,"UNAUTHENTICATED");
            check(request.getQueryString() == null,400,"VALIDATION_FAILED");
            MemberIntervals.uuid(executor);
            check(request.getContentLengthLong() <= MAX_BODY_SIZE,413,"TOO_LARGE");
            byte[] bytes = request.getInputStream().readNBytes(MAX_BODY_SIZE+1);
            check(bytes.length <= MAX_BODY_SIZE,413,"TOO_LARGE");
            ObjectNode body;
            try (var parser = auth.json.getFactory().createParser(bytes)) {
                parser.enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
                var parsed = auth.json.readTree(parser);
                check(parsed != null && parsed.isObject() && parsed.size() == 2 && parser.nextToken() == null,
                      422,"INVALID_BUILD_REPORT");
                body = (ObjectNode)parsed;
            }
            String version = body.path("client_version").textValue();
            String digest = body.path("artifact_sha256").textValue();
            check(versionParts(version) != null && digest != null && digest.matches("[a-f0-9]{64}"),
                  422,"INVALID_BUILD_REPORT");
            var result = transaction.execute(status -> persist(request,executor,version,digest));
            return ResponseEntity.ok().header("Cache-Control","no-store").body(result);
        } catch (Failure failure) {
            return error(failure.status,failure.code);
        } catch (IOException invalid) {
            return error(400,"VALIDATION_FAILED");
        } catch (DataAccessException unavailable) {
            return error(503,"STORE_UNCONFIRMED");
        }
    }

    private ObjectNode persist(HttpServletRequest request, String executor, String version, String digest) {
        AdditionalConfigApi.normalChannel(auth);
        var owner = auth.identity(request,true);
        check(executor.equals(owner.executor()),403,"FORBIDDEN_EXECUTOR");
        auth.installation(request,executor);
        var approved = registry.getIfAvailable();
        check(approved != null,503,"CAPABILITY_NOT_VERIFIED");
        var binding = new AmvpBridgeSupport(auth,approved.authority()).binding(owner,executor,true);
        var installation = auth.one("""
            SELECT i.client_version,
              (SELECT callback_uri FROM link_requests
               WHERE executor_id=i.id AND approved_user_id=i.current_user_id AND consumed_at IS NOT NULL
               ORDER BY consumed_at DESC,id DESC LIMIT 1) AS callback_uri
            FROM extension_installations i WHERE i.id=? AND i.current_user_id=? FOR UPDATE
            """,executor,owner.user());
        check(installation != null,409,"STALE_OWNER");
        String callback = Objects.toString(installation.get("callback_uri"),"");
        var release = releases.get(version + "\n" + callback + "\n" + digest);
        Instant instant = Instant.now();
        check(release != null && !instant.isBefore(release.notBefore()) && instant.isBefore(release.expiresAt()),
              409,"BUILD_NOT_REGISTERED");
        String previous = Objects.toString(installation.get("client_version"),"");
        check(atLeast(version,previous),409,"BUILD_DOWNGRADE_REJECTED");
        var prior = auth.one("""
            SELECT client_version FROM installation_build_reports
            WHERE executor_id=? AND user_id=? AND owner_binding_id=? FOR UPDATE
            """,executor,owner.user(),binding.id());
        check(prior == null || atLeast(version,Objects.toString(prior.get("client_version"),"")),
              409,"BUILD_DOWNGRADE_REJECTED");
        // This running-version report leaves the enrollment and its existing approvals intact.
        auth.db.update("""
            INSERT INTO installation_build_reports
                (executor_id,user_id,owner_binding_id,client_version,artifact_sha256,valid_until)
            VALUES(?,?,?,?,?,?)
            ON DUPLICATE KEY UPDATE user_id=?,owner_binding_id=?,client_version=?,artifact_sha256=?,valid_until=?
            """,executor,owner.user(),binding.id(),version,digest,Timestamp.from(release.expiresAt()),
                owner.user(),binding.id(),version,digest,Timestamp.from(release.expiresAt()));
        return auth.obj("client_version",version);
    }

    private Map<String,AmvpC2Registry.Approval> registeredReleases(Environment environment) throws IOException {
        Set<String> trust = Arrays.stream(environment.getProperty(RELEASE_PREFIX+"trusted-focus-builds","").split(","))
            .map(String::strip).collect(Collectors.toUnmodifiableSet());
        var configured = new java.util.LinkedHashSet<String>();
        for (String property : Set.of("public-beta-release-file","public-beta-previous-release-file",
              "public-beta-legacy-release-file","public-beta-additional-release-files")) {
            for (String name : environment.getProperty(RELEASE_PREFIX+property,"").split(",")) {
                if (!name.isBlank()) configured.add(name.strip());
            }
        }
        var result = new HashMap<String,AmvpC2Registry.Approval>();
        for (String name : configured) {
            AmvpC2Registry.Approval release;
            try (var stream = Files.newInputStream(Path.of(name))) {
                release = AmvpC2RuntimeConfiguration.decodeEnrollment(auth,stream.readNBytes(65537),false).approval();
            }
            var evidence = auth.json.readTree(release.evidenceJson());
            var artifact = evidence.path("artifact");
            var selection = auth.json.readTree(release.selectionJson());
            String version = artifact.path("version").textValue();
            String digest = artifact.path("sha256").asText();
            String callback = "chrome-extension://" + artifact.path("extension_id").asText() + "/popup/popup.html";
            String canonicalArtifact = AdditionalConfigContract.canonical(auth.obj("extension_id",
                artifact.path("extension_id"),"version",artifact.path("version"),"origin",
                artifact.path("origin"),"files",artifact.path("files")));
            if (versionParts(version) != null && auth.callbacks.contains(callback)
                    && auth.origin.equals(artifact.path("origin").asText()) && trust.contains(digest)
                    && digest.equals(hash(canonicalArtifact))
                    && digest.equals(selection.path("verified_artifact_sha256").asText())
                    && selection.path("selected").size() == 1
                    && "AMVP_FOCUS_CONTROL_1".equals(selection.path("selected").path("FOCUS_CONTROL").asText())) {
                result.put(version + "\n" + callback + "\n" + digest,release);
            }
        }
        return Map.copyOf(result);
    }

    private static int[] versionParts(String version) {
        if (version == null || !version.matches("[0-9]{1,5}(?:[.][0-9]{1,5}){0,3}")) return null;
        String[] segments = version.split("[.]");
        int[] parts = new int[4];
        for (int i = 0; i < segments.length; i++) parts[i] = Integer.parseInt(segments[i]);
        return parts;
    }

    private static boolean atLeast(String incoming, String prior) {
        var current = versionParts(prior);
        return current != null && Arrays.compare(versionParts(incoming),current) >= 0;
    }

    private ResponseEntity<?> error(int status, String code) {
        return ResponseEntity.status(status).header("Cache-Control","no-store")
            .body(auth.obj("error",Map.of("code",code,"retryable",false),"request_id",id()));
    }
}
