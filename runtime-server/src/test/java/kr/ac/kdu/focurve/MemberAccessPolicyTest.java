package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class MemberAccessPolicyTest {
    private final ObjectMapper json = new ObjectMapper();

    @Test
    void recordedAccessAcceptsAllowedSiteAndRejectsBlockedSiteOrWrongMatchedHost() throws Exception {
        var event = json.readTree("""
            {"schema_version":"1.2","event_type":"RECORDED_ACCESS","local_seq":1,
             "payload":{"access_seq":1,"target_kind":"SITE","target_host":"child.example.com",
             "target_key":"child.example.com","matched_policy_host":"child.example.com",
             "reason":"RECORD","blocked_reasons":[]}}
            """);
        var snapshot = json.readTree("""
            {"sites":[{"canonical_host":"example.com","access_policy":"BLOCK","include_subdomains":true},
            {"canonical_host":"child.example.com","access_policy":"%s","include_subdomains":false}]}
            """.formatted("ALLOW"));
        assertThatCode(() -> MemberAccessPolicy.validate(event, snapshot)).doesNotThrowAnyException();

        var legacy = json.readTree(snapshot.toString().replace("ALLOW", "RECORD"));
        assertThatCode(() -> MemberAccessPolicy.validate(event, legacy)).doesNotThrowAnyException();

        var blocked = json.readTree(snapshot.toString().replace("ALLOW", "BLOCK"));
        assertThatThrownBy(() -> MemberAccessPolicy.validate(event, blocked))
            .isInstanceOf(MemberAuth.Failure.class).hasMessage("EVENT_POLICY_MISMATCH");

        var wrongHost = json.readTree(event.toString().replace(
            "\"matched_policy_host\":\"child.example.com\"", "\"matched_policy_host\":\"example.com\""));
        assertThatThrownBy(() -> MemberAccessPolicy.validate(wrongHost, snapshot))
            .isInstanceOf(MemberAuth.Failure.class).hasMessage("EVENT_POLICY_MISMATCH");
    }
}
