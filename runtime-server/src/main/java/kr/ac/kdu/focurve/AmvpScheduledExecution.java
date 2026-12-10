package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Clock;
import java.util.Objects;
import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;

import static kr.ac.kdu.focurve.MemberAuth.*;

/** Wires the existing member command only with a verified schedule execution source. */
final class AmvpScheduledExecution implements AmvpScheduleBridge.Actor {
    interface Evidence {
        void verifyAdmission(Identity principal, AmvpScheduleBridge.Request occurrence, ObjectNode snapshot);
        void verifyReport(Identity principal, AmvpScheduleBridge.Request occurrence, ObjectNode report);
        default boolean supportsMixedSiteTiming() { return false; }
    }

    private final MemberExecution execution;
    private final Clock clock;
    private final Evidence evidence;

    AmvpScheduledExecution(MemberAuth auth, Clock clock, Evidence evidence) {
        this.execution = new MemberExecution(auth, auth.json);
        this.clock = Objects.requireNonNull(clock);
        this.evidence = Objects.requireNonNull(evidence);
    }

    @Override
    public ObjectNode enqueue(Identity principal, AmvpScheduleBridge.Request occurrence) {
        return execution.startScheduled(principal, occurrence, clock, evidence);
    }

    @Override
    public void verifyReport(Identity principal, AmvpScheduleBridge.Request occurrence, ObjectNode report) {
        evidence.verifyReport(principal, occurrence, report);
    }
}

@Configuration(proxyBeanMethods = false)
@Profile("member-runtime | local-integration")
@ConditionalOnProperty(name = {"focurve.additional.runtime-bridge.enabled",
    "focurve.additional.runtime-bridge.migrate-schedules"}, havingValue = "true")
class AmvpScheduledExecutionConfiguration {
    @Bean
    @ConditionalOnBean(AmvpScheduledExecution.Evidence.class)
    @ConditionalOnMissingBean(AmvpScheduleBridge.Actor.class)
    @ConditionalOnProperty(name="focurve.browser-focus.scheduled-authorization.enabled",havingValue="false",matchIfMissing=true)
    AmvpScheduleBridge.Actor suppliedScheduledExecution(MemberAuth auth, AmvpScheduledExecution.Evidence evidence) {
        return new AmvpScheduledExecution(auth, Clock.systemUTC(), evidence);
    }

    @Bean
    @ConditionalOnMissingBean(AmvpScheduleBridge.Actor.class)
    @ConditionalOnProperty(name="focurve.browser-focus.scheduled-authorization.enabled",havingValue="true")
    AmvpScheduleBridge.Actor scheduledExecution(MemberAuth auth) {
        return new AmvpScheduledExecution(auth, Clock.systemUTC(), new BrowserScheduleEvidence());
    }
}

/** Uses the installed browser's authenticated Core report against the frozen occurrence. */
final class BrowserScheduleEvidence implements AmvpScheduledExecution.Evidence {
    @Override
    public boolean supportsMixedSiteTiming() {
        return true;
    }

    @Override
    public void verifyAdmission(Identity principal, AmvpScheduleBridge.Request occurrence, ObjectNode snapshot) {
        check(principal.executor() != null && principal.executor().equals(occurrence.owner().executor())
            && principal.executor().equals(snapshot.path("executor_id").asText())
            && Long.toString(principal.user()).equals(snapshot.path("owner_user_id").asText()),
            403,"FORBIDDEN_EXECUTOR");
        // Scheduled browser sessions use the same bounded site-policy profile as basic member focus.
        check(snapshot.path("sites").isArray() && snapshot.path("content_policy").isObject(),422,"UNSUPPORTED_POLICY");
        for (var site : snapshot.path("sites")) {
            for (var feature : site.path("feature_policies"))
                check(!feature.path("enabled").asBoolean(),422,"UNSUPPORTED_POLICY");
        }
    }

    @Override
    public void verifyReport(Identity principal, AmvpScheduleBridge.Request occurrence, ObjectNode report) {
        check(principal.user()==occurrence.owner().user()
            && occurrence.owner().executor().equals(report.path("executor_id").asText()),
            403,"FORBIDDEN_EXECUTOR");
        var observed = java.time.Instant.parse(report.path("observed_at").asText());
        check(!observed.isBefore(occurrence.start()),409,"RESPONSE_UNCONFIRMED");
        if ("APPLIED".equals(report.path("result").asText())) {
            check(observed.isBefore(occurrence.end()),409,"RESPONSE_UNCONFIRMED");
        } else if ("RELEASED".equals(report.path("result").asText())) {
            check(report.path("rollback_confirmed").asBoolean(),409,"RESPONSE_UNCONFIRMED");
        } else {
            check(false,409,"RESPONSE_UNCONFIRMED");
        }
    }
}
