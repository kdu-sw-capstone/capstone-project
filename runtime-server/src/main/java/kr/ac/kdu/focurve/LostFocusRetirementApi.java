package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.servlet.http.HttpServletRequest;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermission;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.EnumSet;
import java.util.HexFormat;
import java.util.Objects;
import java.util.Set;
import java.util.function.Supplier;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;
import static kr.ac.kdu.focurve.MemberAuth.*;
import static kr.ac.kdu.focurve.MemberIntervals.*;

@RestController
@Profile("member-runtime | local-integration")
final class LostFocusRetirementApi {
    private final MemberAuth auth;
    private final MemberExecution execution;
    private final TransactionTemplate transaction;
    private final String grantFile;
    private static final String ARCHIVE_CONTRACT = "FOCURVE_COORDINATED_FOCUS_ARCHIVE_1";
    private static final String RETIREMENT_CONTRACT = "FOCURVE_COORDINATED_FOCUS_RETIREMENT_1";
    private static final String UNCONFIRMED_START_CONTRACT = "FOCURVE_COORDINATED_UNCONFIRMED_START_1";

    LostFocusRetirementApi(MemberAuth auth, MemberExecution execution, PlatformTransactionManager manager,
        @Value("${focurve.focus-retirement.grant-file:}") String grantFile) {
        this.auth = auth;
        this.execution = execution;
        this.transaction = new TransactionTemplate(manager);
        this.grantFile = grantFile;
    }

    @PostMapping("/_operator/focus-retirement")
    ResponseEntity<?> retire(HttpServletRequest request) {
        return handle(request, () -> LostFocusRetirement.retire(auth, execution, retirementGrant(request), Instant.now()));
    }

    @PostMapping("/_operator/schedule-start-cleanup")
    ResponseEntity<?> archiveUnappliedSchedule(HttpServletRequest request) {
        return handle(request, () -> UnappliedScheduleCleanup.archive(auth, execution, scheduleGrant(request), Instant.now()));
    }

    @GetMapping("/api/v1/extension-installations/{executor}/focus-cleanup")
    ResponseEntity<?> cleanup(HttpServletRequest request, @PathVariable String executor) {
        try {
            check(request.getQueryString()==null && request.getHeader("Authorization")!=null,401,"UNAUTHENTICATED");
            var result=transaction.execute(status -> AppliedFocusRetirement.cleanup(auth,execution,auth.cleanupIdentity(request,false),executor));
            return result==null ? ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build()
                : ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(result);
        } catch (Failure f) {
            return ResponseEntity.status(f.status).cacheControl(CacheControl.noStore())
                .body(auth.obj("error",auth.obj("code",f.code)));
        }
    }

    private ResponseEntity<?> handle(HttpServletRequest request, Supplier<ObjectNode> archive) {
        try {
            check(!grantFile.isBlank() && directLoopback(request), 404, "NOT_FOUND");
            var result = transaction.execute(status -> archive.get());
            return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(result);
        } catch (Failure f) {
            return ResponseEntity.status(f.status).cacheControl(CacheControl.noStore())
                .body(auth.obj("error", auth.obj("code", f.code)));
        } catch (Exception e) {
            return ResponseEntity.status(409).cacheControl(CacheControl.noStore())
                .body(auth.obj("error", auth.obj("code", "RETIREMENT_REJECTED")));
        }
    }

    private static boolean directLoopback(HttpServletRequest request) {
        String host = Objects.toString(request.getHeader("Host"), "");
        if (!Set.of("127.0.0.1", "::1", "0:0:0:0:0:0:0:1").contains(request.getRemoteAddr())
            || !Set.of("127.0.0.1:" + request.getLocalPort(), "[::1]:" + request.getLocalPort()).contains(host)
            || request.getQueryString() != null || request.getContentLengthLong() > 0) return false;
        for (String header : Set.of("Origin", "Cookie", "Forwarded", "X-Forwarded-For", "X-Forwarded-Host",
            "X-Forwarded-Proto", "X-Real-IP", "Via", "Transfer-Encoding")) {
            if (request.getHeader(header) != null) return false;
        }
        return true;
    }

    private record SignedGrant(JsonNode scope, long owner, Instant notBefore, Instant notAfter, String digest) {}

    private SignedGrant readGrant(HttpServletRequest request, String contract) {
        try {
            String authorization = Objects.toString(request.getHeader("Authorization"), "");
            check(authorization.matches("Bearer [a-f0-9]{64}"), 404, "NOT_FOUND");
            Path path = Path.of(grantFile).toAbsolutePath().normalize();
            check(Files.isRegularFile(path) && path.toRealPath().equals(path) && Files.size(path) <= 4096,
                404, "NOT_FOUND");
            if (Files.getFileStore(path).supportsFileAttributeView("posix")) {
                check(EnumSet.of(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE)
                    .containsAll(Files.getPosixFilePermissions(path)), 404, "NOT_FOUND");
            }
            JsonNode g = auth.json.readTree(Files.readAllBytes(path));
            String digest = text(g, "secret_sha256");
            check(contract.equals(text(g, "contract")) && digest.matches("[a-f0-9]{64}")
                && MessageDigest.isEqual(HexFormat.of().parseHex(digest),
                    HexFormat.of().parseHex(hash(authorization.substring(7)))), 404, "NOT_FOUND");
            check(g.path("owner_user_id").isTextual() && text(g, "owner_user_id").matches("[1-9][0-9]{0,17}"),
                404, "NOT_FOUND");
            Instant before = Instant.parse(text(g, "not_before")), after = Instant.parse(text(g, "not_after"));
            check(after.isAfter(before) && Duration.between(before, after).compareTo(Duration.ofMinutes(15)) <= 0,
                404, "NOT_FOUND");
            return new SignedGrant(g, Long.parseLong(text(g, "owner_user_id")), before, after, digest);
        } catch (Exception e) {
            throw new Failure(404, "NOT_FOUND");
        }
    }

    private LostFocusRetirement.Grant retirementGrant(HttpServletRequest request) {
        try {
            var signed = readGrant(request, "FOCURVE_LOST_FOCUS_RETIREMENT_1");
            var g = signed.scope();
            keys(g, "contract", "operation_id", "owner_user_id", "session_id", "executor_id", "successor_executor_id",
                "policy_snapshot_id", "release_revision", "not_before", "not_after", "secret_sha256");
            check(g.path("release_revision").isIntegralNumber() && g.path("release_revision").canConvertToLong(),
                404, "NOT_FOUND");
            return new LostFocusRetirement.Grant(text(g, "operation_id"), signed.owner(),
                text(g, "session_id"), text(g, "executor_id"), text(g, "successor_executor_id"),
                text(g, "policy_snapshot_id"), g.path("release_revision").longValue(), null,
                signed.notBefore(), signed.notAfter(), signed.digest());
        } catch (Exception e) {
            throw new Failure(404, "NOT_FOUND");
        }
    }

    private UnappliedScheduleCleanup.Grant scheduleGrant(HttpServletRequest request) {
        try {
            var signed = readGrant(request, "FOCURVE_UNAPPLIED_SCHEDULE_CLEANUP_1");
            var g = signed.scope();
            keys(g, "contract", "operation_id", "owner_user_id", "session_id", "executor_id", "occurrence_id",
                "policy_snapshot_id", "apply_revision", "observation", "observed_at", "not_before", "not_after",
                "secret_sha256");
            check(UnappliedScheduleCleanup.OBSERVATION.equals(text(g, "observation"))
                && g.path("apply_revision").isIntegralNumber() && g.path("apply_revision").canConvertToLong(),
                404, "NOT_FOUND");
            for (String name : Set.of("operation_id","executor_id","session_id","occurrence_id","policy_snapshot_id"))
                uuid(text(g,name));
            return new UnappliedScheduleCleanup.Grant(text(g,"operation_id"),signed.owner(),text(g,"executor_id"),
                text(g,"session_id"),text(g,"occurrence_id"),text(g,"policy_snapshot_id"),
                g.path("apply_revision").longValue(),Instant.parse(text(g,"observed_at")),signed.notBefore(),signed.notAfter());
        } catch (Exception e) {
            throw new Failure(404, "NOT_FOUND");
        }
    }

    @PostMapping("/_operator/coordinated-focus-archive")
    ResponseEntity<?> archiveCoordinatedFocus(HttpServletRequest request) {
        return handle(request, () -> CoordinatedFocusArchive.archive(auth, execution,
            coordinatedGrant(request, ARCHIVE_CONTRACT, "ORIGINAL_INSTALLATION_UNRECOVERABLE"), Instant.now()));
    }

    @PostMapping("/_operator/coordinated-focus-retirement")
    ResponseEntity<?> retireCoordinatedFocus(HttpServletRequest request) {
        return handle(request, () -> AppliedFocusRetirement.retire(auth, execution,
            coordinatedGrant(request, RETIREMENT_CONTRACT, "ORIGINAL_CHROME_UNAVAILABLE_AFTER_END"), Instant.now()));
    }

    @PostMapping("/_operator/coordinated-focus-unconfirmed-start")
    ResponseEntity<?> archiveUnconfirmedStart(HttpServletRequest request) {
        return handle(request, () -> CoordinatedFocusArchive.archiveUnconfirmedStart(auth, execution,
            coordinatedGrant(request, UNCONFIRMED_START_CONTRACT, "ORIGINAL_INSTALLATION_REMOVED_START_UNCONFIRMED"),
            Instant.now()));
    }

    private CoordinatedFocusArchive.Grant coordinatedGrant(HttpServletRequest request, String contract, String observation) {
        try {
            var signed = readGrant(request, contract);
            var g = signed.scope();
            keys(g, "contract", "operation_id", "owner_user_id", "session_id", "executor_id", "successor_executor_id",
                "policy_snapshot_id", "release_revision", "owner_binding_id", "owner_epoch", "focus_generation",
                "frozen_sha256", "end_operation_id", "observation", "not_before", "not_after", "secret_sha256");
            check(observation.equals(text(g, "observation")), 404, "NOT_FOUND");
            for (String field : Set.of("release_revision", "owner_epoch", "focus_generation")) {
                check(g.path(field).isIntegralNumber() && g.path(field).canConvertToLong(), 404, "NOT_FOUND");
            }
            return new CoordinatedFocusArchive.Grant(text(g, "operation_id"), signed.owner(), text(g, "session_id"),
                text(g, "executor_id"), text(g, "successor_executor_id"), text(g, "policy_snapshot_id"),
                g.path("release_revision").longValue(), text(g, "owner_binding_id"), g.path("owner_epoch").longValue(),
                g.path("focus_generation").longValue(), text(g, "frozen_sha256"), text(g, "end_operation_id"),
                signed.notBefore(), signed.notAfter());
        } catch (Exception e) {
            throw new Failure(404, "NOT_FOUND");
        }
    }


}
