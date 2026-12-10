package kr.ac.kdu.focurve;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Base64;
import java.util.HashMap;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;

class MemberWebSessionTest {
    private static MemberAuth authWithSession(Map<String, Object> session) {
        return new MemberAuth(new JdbcTemplate(), new ObjectMapper(), "https://example.com",
                Base64.getEncoder().encodeToString(new byte[32]), "https://example.com/callback") {
            @Override
            Map<String, Object> one(String sql, Object... args) {
                assertThat(sql).contains("auth_version=", "FOR UPDATE");
                return session;
            }
        };
    }

    @Test
    void memberSessionWithoutDeadlineRemainsValid() {
        var session = new HashMap<String, Object>();
        session.put("user_id", 1L);
        session.put("expires_at", null);

        assertThat(authWithSession(session).web(new MockHttpServletRequest(), false, true))
                .isSameAs(session);
    }

    @Test
    void expirationAndRevocationAreStillEnforced() {
        var request = new MockHttpServletRequest();
        var expired = Map.<String, Object>of("user_id", 1L,
                "expires_at", Timestamp.from(Instant.now().minusSeconds(7200)));

        assertThatThrownBy(() -> authWithSession(expired).web(request, false, true))
                .hasMessage("UNAUTHENTICATED");
        assertThatThrownBy(() -> authWithSession(null).web(request, false, true))
                .hasMessage("UNAUTHENTICATED");
        assertThatThrownBy(() -> authWithSession(Map.of()).web(request, false, false))
                .hasMessage("UNAUTHENTICATED");
    }
}
