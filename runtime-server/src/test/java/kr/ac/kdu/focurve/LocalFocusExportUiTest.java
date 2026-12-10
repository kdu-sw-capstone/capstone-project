package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class LocalFocusExportUiTest {
    private static final String ORIGIN = "https://localhost:18449";
    private static final String PAGE = LocalFocusExportUi.BASE + "index.html";
    private static final String SCRIPT = LocalFocusExportUi.BASE + "client.mjs";
    private static final String SCOPE = """
        {"original":{"binding_id":"10000000-0000-4000-8000-000000000001","capability_receipt_id":"10000000-0000-4000-8000-000000000002","executor_id":"10000000-0000-4000-8000-000000000003","user_id":8,"owner_epoch":1},"retired_operation":"10000000-0000-4000-8000-000000000004","retired_expires_at":"2026-11-29T08:41:22Z"}""";

    private static final class TestAuth extends MemberAuth {
        int reads;
        Identity loggedIn;
        TestAuth(String origin) { super(null, new ObjectMapper(), origin,
            Base64.getEncoder().encodeToString(new byte[32]), "https://example.test/return"); }
        @Override Identity identity(HttpServletRequest request, boolean mutate) {
            assertThat(mutate).isFalse();
            reads++;
            if (loggedIn == null) throw new Failure(401,"UNAUTHENTICATED");
            return loggedIn;
        }
    }

    private static String encode(String text) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(text.getBytes(StandardCharsets.UTF_8));
    }

    private static MockHttpServletRequestBuilder tls(MockHttpServletRequestBuilder request) {
        return request.secure(true).with(r -> {r.setScheme("https");r.setServerName("localhost");r.setServerPort(18449);return r;});
    }

    @Test void authenticatedPageModuleAndHeadWithOriginalAssets() throws Exception {
        var auth=new TestAuth(ORIGIN);
        auth.loggedIn=new MemberAuth.Identity(8,null);
        var http=MockMvcBuilders.standaloneSetup(new LocalFocusExportUi(auth,encode(SCOPE))).build();
        for(var path:new String[]{PAGE,SCRIPT}){
            var read=http.perform(tls(get(path))).andExpect(status().isOk())
                .andExpect(header().string("Content-Security-Policy",containsString("frame-ancestors 'none'")))
                .andExpect(header().string("X-Frame-Options","DENY")).andExpect(header().string("Cache-Control","no-store"))
                .andExpect(header().string("X-Content-Type-Options","nosniff")).andExpect(header().string("Referrer-Policy","no-referrer"))
                .andReturn().getResponse();
            assertThat(read.getContentAsString()).contains(path.equals(PAGE) ? "focurve-public-scope" : "EXPORT_FOCUS_ENROLLMENT")
                .doesNotContain("__FOCURVE_PUBLIC_SCOPE__");
            http.perform(tls(head(path))).andExpect(status().isOk()).andExpect(header().longValue("Content-Length",read.getContentLength()))
                .andExpect(content().bytes(new byte[0]));
        }
        http.perform(tls(post(PAGE))).andExpect(status().isMethodNotAllowed());
        http.perform(tls(get(LocalFocusExportUi.BASE+"other"))).andExpect(status().isNotFound());
        assertThat(auth.reads).isEqualTo(4);
    }

    @Test void deniesAnonymousForeignAndExtensionIdentitiesOnBothResources() throws Exception {
        var auth=new TestAuth(ORIGIN);
        var http=MockMvcBuilders.standaloneSetup(new LocalFocusExportUi(auth,encode(SCOPE))).build();
        for(String path:new String[]{PAGE,SCRIPT})http.perform(tls(get(path))).andExpect(status().isUnauthorized())
            .andExpect(header().string("Cache-Control","no-store")).andExpect(content().bytes(new byte[0]));
        auth.loggedIn=new MemberAuth.Identity(11,null);
        for(String path:new String[]{PAGE,SCRIPT})http.perform(tls(get(path))).andExpect(status().isForbidden());
        auth.loggedIn=new MemberAuth.Identity(8,"test-executor");
        http.perform(tls(get(SCRIPT))).andExpect(status().isForbidden());
        http.perform(tls(get(PAGE)).header("Authorization","Bearer fixture")).andExpect(status().isForbidden());
        assertThat(auth.reads).isEqualTo(5);
    }

    @Test void closedWithMissingInvalidScopeNonlocalOriginHttpOrArbitraryHost() throws Exception {
        var auth=new TestAuth(ORIGIN);
        for(String scope:new String[]{"","bogus",encode(SCOPE.replace("\"user_id\":8","\"user_id\":0"))}){
            var http=MockMvcBuilders.standaloneSetup(new LocalFocusExportUi(auth,scope)).build();
            http.perform(tls(get(PAGE))).andExpect(status().isNotFound());
        }
        var http=MockMvcBuilders.standaloneSetup(new LocalFocusExportUi(auth,encode(SCOPE))).build();
        http.perform(get(PAGE).header("X-Forwarded-Proto","https").header("X-Forwarded-Host","localhost:18449")).andExpect(status().isNotFound());
        http.perform(tls(get(PAGE)).with(r->{r.setServerName("example.test");return r;})).andExpect(status().isNotFound());
        http.perform(tls(get(PAGE+"?out=1"))).andExpect(status().isNotFound());
        var other=new TestAuth("https://example.test");
        MockMvcBuilders.standaloneSetup(new LocalFocusExportUi(other,encode(SCOPE))).build()
            .perform(tls(get(PAGE))).andExpect(status().isNotFound());
        assertThat(auth.reads).isZero();assertThat(other.reads).isZero();
    }
}
