package kr.ac.kdu.focurve;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.time.DateTimeException;
import java.util.Map;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.dao.DataAccessException;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.*;
import static kr.ac.kdu.focurve.MemberAuth.*;

@RestController
@Profile("member-runtime | local-integration")
@ConditionalOnProperty(name={"focurve.additional.runtime-bridge.enabled",
        "focurve.additional.cadence-completion.enabled"}, havingValue="true")
final class AmvpChromeFocusCompletionApi {
    private final MemberAuth auth;
    private final TransactionTemplate transactions;
    private final ObjectProvider<AmvpCadenceControl> controls;
    private final String extensionOrigin;

    AmvpChromeFocusCompletionApi(MemberAuth auth, PlatformTransactionManager manager,
            ObjectProvider<AmvpCadenceControl> controls,
            @Value("${focurve.browser-focus.extension-origin:}") String extensionOrigin) {
        this.auth = auth;
        this.transactions = new TransactionTemplate(manager);
        this.controls = controls;
        this.extensionOrigin = extensionOrigin;
    }

    @PostMapping(value="/api/v1/amvp/focus/{sessionId}/operations/{operationId}/completion",
            consumes="application/json", produces="application/json")
    ResponseEntity<?> complete(HttpServletRequest request, @PathVariable String sessionId, @PathVariable String operationId) {
        try {
            check(request.getQueryString() == null, 400, "VALIDATION_FAILED");
            MemberIntervals.uuid(sessionId);
            MemberIntervals.uuid(operationId);
            var identity = transactions.execute(tx -> executor(request));
            var control = controls.getIfAvailable();
            check(control != null, 503, "CAPABILITY_NOT_VERIFIED");
            final int maximum = 32768;
            check(request.getContentLengthLong() <= maximum, 413, "TOO_LARGE");
            byte[] bytes = request.getInputStream().readNBytes(maximum + 1);
            check(bytes.length <= maximum, 413, "TOO_LARGE");
            ObjectNode operation;
            try (var parser = auth.json.getFactory().createParser(bytes)) {
                parser.enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
                var parsed = auth.json.readTree(parser);
                check(parsed != null && parsed.isObject() && parser.nextToken() == null, 400, "VALIDATION_FAILED");
                operation = (ObjectNode)parsed;
            }
            var ack = control.receiveChrome(() -> {
                var current = executor(request);
                check(current.equals(identity), 401, "UNAUTHENTICATED");
                return current;
            }, sessionId, operationId, operation, extensionOrigin);
            return ResponseEntity.ok().header("Cache-Control","no-store").body(ack);
        } catch (Failure failure) {
            return error(failure.status, failure.code);
        } catch (IOException invalid) {
            return error(400, "VALIDATION_FAILED");
        } catch (DateTimeException | IllegalArgumentException invalid) {
            return error(422, "VALIDATION_FAILED");
        } catch (DataAccessException failure) {
            return error(503, "STORE_UNCONFIRMED");
        }
    }

    private Identity executor(HttpServletRequest request) {
        AdditionalConfigApi.normalChannel(auth);
        String bearer = request.getHeader("Authorization");
        check(bearer != null && bearer.startsWith("Bearer ") && !bearer.substring(7).isBlank(), 401, "UNAUTHENTICATED");
        var principal = auth.identity(request, true);
        check(principal.executor() != null, 403, "FORBIDDEN_EXECUTOR");
        return principal;
    }

    private ResponseEntity<?> error(int status, String code) {
        return ResponseEntity.status(status).header("Cache-Control","no-store")
                .body(auth.obj("error", Map.of("code", code, "retryable", false), "request_id", id()));
    }
}
