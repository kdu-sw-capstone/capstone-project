package kr.ac.kdu.focurve;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Clock;
import java.util.Map;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.*;

import static kr.ac.kdu.focurve.MemberAuth.*;

/** Returns the authorized start window for an already issued reservation. */
@RestController
@Profile("member-runtime | local-integration")
@ConditionalOnProperty(name = {"focurve.additional.runtime-bridge.enabled",
    "focurve.additional.runtime-bridge.migrate-schedules",
    "focurve.browser-focus.scheduled-authorization.enabled"}, havingValue = "true")
final class BrowserScheduleAuthorizationApi {
    private final BrowserSiteBinding browser;
    private final TransactionTemplate transactions;
    private final ObjectProvider<AdditionalConfigStore.Admission> admissions;
    private final ObjectProvider<AmvpScheduleBridge.Actor> actors;
    private final Clock clock;

    @Autowired
    BrowserScheduleAuthorizationApi(MemberAuth auth, MemberExecution execution, MemberSites sites,
            PlatformTransactionManager manager, ObjectProvider<AdditionalConfigStore.Admission> admissions,
            ObjectProvider<AmvpScheduleBridge.Actor> actors,
            @Value("${focurve.browser-focus.extension-origin}") String extensionOrigin) {
        this(new BrowserSiteBinding(auth, execution, sites, extensionOrigin), manager, admissions, actors, Clock.systemUTC());
    }

    BrowserScheduleAuthorizationApi(BrowserSiteBinding browser, PlatformTransactionManager manager,
            ObjectProvider<AdditionalConfigStore.Admission> admissions,
            ObjectProvider<AmvpScheduleBridge.Actor> actors, Clock clock) {
        this.browser = browser;
        this.transactions = new TransactionTemplate(manager);
        this.admissions = admissions;
        this.actors = actors;
        this.clock = clock;
    }

    @PostMapping("/api/v1/schedules/browser-sync")
    ResponseEntity<?> sync(HttpServletRequest request, @RequestBody String raw) {
        return authenticated(request, raw, (principal, credentials, bridge, body) -> {
            check(body.isEmpty(), 400, "VALIDATION_FAILED");
            return bridge.browserWindows(principal);
        });
    }

    @PostMapping("/api/v1/schedule-occurrences/browser-claim")
    ResponseEntity<?> claim(HttpServletRequest request, @RequestBody String raw) {
        return authenticated(request, raw, (principal, credentials, bridge, body) ->
            bridge.browserClaim(principal, body));
    }

    @PostMapping("/api/v1/schedules/{scheduleId}/occurrences/{occurrenceId}/browser-authorization")
    ResponseEntity<?> current(HttpServletRequest request, @PathVariable String scheduleId,
            @PathVariable String occurrenceId, @RequestBody String raw) {
        return authenticated(request, raw, (principal, credentials, bridge, body) -> {
            check(body.size() == 3, 400, "VALIDATION_FAILED");
            for (String field : java.util.List.of("request_id", "session_id", "command_id")) {
                check(body.path(field).isTextual(), 400, "VALIDATION_FAILED");
                MemberIntervals.uuid(body.path(field).asText());
            }
            return bridge.browserAuthorization(principal, scheduleId, occurrenceId, body, credentials.expiresMs(),
                java.net.URI.create(browser.extensionOrigin).getHost());
        });
    }

    @FunctionalInterface
    private interface Action {
        ObjectNode handle(Identity principal, BrowserSiteBinding.Credentials credentials,
            AmvpScheduleBridge bridge, ObjectNode request);
    }

    private ResponseEntity<?> authenticated(HttpServletRequest request, String raw, Action action) {
        var auth = browser.auth;
        try {
            return transactions.execute(status -> {
                var principal = auth.identity(request, true);
                check(principal.executor() != null, 403, "FORBIDDEN_EXECUTOR");
                AdditionalConfigApi.normalChannel(auth);
                var credentials = browser.authenticate(request, principal, principal.executor());
                check(request.getParameterMap().isEmpty() && raw.length() <= 1024, 400, "VALIDATION_FAILED");
                var admission = admissions.getIfAvailable();
                var actor = actors.getIfAvailable();
                check(admission != null && actor != null, 503, "CAPABILITY_NOT_VERIFIED");
                var bridge = new AmvpScheduleBridge(auth, admission, actor, clock);
                var result = action.handle(principal, credentials, bridge, readRequest(raw));
                return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(result);
            });
        } catch (Failure failed) {
            return error(failed.status, failed.code);
        } catch (IllegalArgumentException | java.time.DateTimeException invalid) {
            return error(422, "VALIDATION_FAILED");
        } catch (org.springframework.dao.DataAccessException unavailable) {
            return error(503, "STORE_UNCONFIRMED");
        }
    }

    void verifyInstallation(HttpServletRequest request, Identity principal) {
        check(principal.executor()!=null,403,"FORBIDDEN_EXECUTOR");
        browser.authenticate(request, principal, principal.executor());
    }

    private ObjectNode readRequest(String raw) {
        try (var parser = browser.auth.json.getFactory().createParser(raw)) {
            parser.enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
            JsonNode decoded = browser.auth.json.readTree(parser);
            check(decoded != null && decoded.isObject() && parser.nextToken() == null, 400, "VALIDATION_FAILED");
            return (ObjectNode) decoded;
        } catch (java.io.IOException invalid) {
            throw new Failure(400, "VALIDATION_FAILED");
        }
    }

    private ResponseEntity<?> error(int status, String code) {
        return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(browser.auth.obj(
            "error", Map.of("code", code, "retryable", false), "request_id", id()));
    }
}
