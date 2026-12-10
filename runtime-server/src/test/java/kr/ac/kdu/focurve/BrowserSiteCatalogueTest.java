package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.*;
import java.nio.file.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.*;
import static org.assertj.core.api.Assertions.*;
import static kr.ac.kdu.focurve.MemberAuth.*;

class BrowserSiteCatalogueTest {
    final BrowserFocusTicketIssuerTest fixture=new BrowserFocusTicketIssuerTest();
    MemberSites sites;
    @BeforeEach void setup() throws Exception {
        fixture.setup();
        fixture.db.update("DELETE FROM sites");
        fixture.db.execute("ALTER TABLE sites ADD block_timing VARCHAR(8)");
        fixture.db.update("INSERT INTO sites VALUES('1',1,NULL,'자료','docs.example.test',false,'ALLOW','FOCUS',1,?,?,NULL),('2',1,NULL,'example','example.test',true,'BLOCK','DISTRACTION',2,?,?,NULL),('3',2,NULL,'other','other.test',true,'BLOCK','DISTRACTION',2,?,?,'ALWAYS')",now(),now(),now(),now(),now(),now());
        sites=new MemberSites(fixture.auth,fixture.api.e);sites.timingStorage=true;
    }
    void enable(boolean migrate){
        fixture.api.browserSiteCatalogue=new BrowserSiteCatalogueConfiguration().browserSiteCatalogue(fixture.auth,fixture.api.e,sites,fixture.db.getDataSource(),fixture.popupOrigin,migrate);
    }
    @AfterEach void close() throws Exception {fixture.close();}
    MockHttpServletRequest request(){
        var req=fixture.popupOnce(id()); req.removeHeader("X-Focurve-Focus-Mode");
        req.setRequestURI("/api/v1/executors/"+fixture.executor+"/site-policy/catalogue");return req;
    }
    ResponseEntity<?> send(MockHttpServletRequest req){return fixture.api.handle(req,new MockHttpServletResponse(),"{}");}
    ObjectNode ok(ResponseEntity<?> result){
        assertThat(result.getStatusCode().value()).as(String.valueOf(result.getBody())).isEqualTo(200);return (ObjectNode)result.getBody();
    }
    String err(ResponseEntity<?> result){assertThat(result.getStatusCode().isError()).isTrue();return ((ObjectNode)result.getBody()).path("error").path("code").asText();}
    @Test void stableCatalogueDuringSessionContainsParentAndChildAndNoOtherMembers() throws Exception {
        enable(true);
        var legacy=ok(send(request()));assertThat(legacy.path("sites").get(1).path("block_timing").asText()).isEqualTo("FOCUS");
        fixture.accepted(fixture.request(true,null,id()));
        fixture.db.update("UPDATE sites SET block_timing='ALWAYS',version=3 WHERE id='2'");
        var current=ok(send(request()));assertThat(ok(send(request()))).isEqualTo(current);
        assertThat(current.path("revision").asLong()).isEqualTo(2);
        assertThat(current.path("configuration_id")).isEqualTo(legacy.path("configuration_id"));
        assertThat(current.path("catalog_complete").asBoolean()).isTrue();
        var all=current.path("sites");assertThat(all.size()).isEqualTo(2);
        assertThat(all.get(0).path("access_policy").asText()).isEqualTo("ALLOW");
        assertThat(all.get(0).path("purpose").asText()).isEqualTo("FOCUS");
        assertThat(all.get(1).path("block_timing").asText()).isEqualTo("ALWAYS");
        assertThat(fixture.count("active_execution_locks")).isOne();
        assertThat(current.path("owner_key").asText()).isEqualTo("MEMBER:1");
        assertThat(current.path("installation_id").asText()).isEqualTo(fixture.executor);
        assertThat(current.path("expires_at_ms").asLong()-current.path("issued_at_ms").asLong()).isBetween(1L,60000L);
        var sample=System.getProperty("focurve.catalogue.test-output");
        if(sample!=null)Files.writeString(Path.of(sample),current.toString());
        fixture.db.update("UPDATE sites SET deleted_at=?,version=4 WHERE id='2'",now());
        var changed=ok(send(request()));assertThat(changed.path("sites").size()).isEqualTo(1);
        assertThat(changed.path("revision").asLong()).isEqualTo(3);
        fixture.db.update("UPDATE sites SET deleted_at=?,version=5 WHERE id='2'",now());
        var tomb=ok(send(request()));assertThat(tomb.path("sites")).isEqualTo(changed.path("sites"));
        assertThat(tomb.path("revision").asLong()).isEqualTo(4);
    }
    @Test void refreshAtBrowserAlarmRenewsBeforeExpiryWithoutChangingPolicy() {
        enable(true);var first=ok(send(request()));
        long expiry=System.currentTimeMillis()+28_000;
        fixture.db.update("UPDATE browser_site_catalogues SET expires_ms=?",expiry);
        var renewed=ok(send(request()));
        assertThat(renewed.path("expires_at_ms").asLong()).isGreaterThan(expiry);
        for(String field:java.util.List.of("configuration_id","revision","policy_sha256"))
            assertThat(renewed.path(field)).isEqualTo(first.path(field));
    }
    @Test void renewalAndServerRestartPreservePolicyButChangedAuthenticationRotatesIdentity() {
        enable(true);var first=ok(send(request()));
        fixture.db.update("UPDATE browser_site_catalogues SET expires_ms=1");
        var again=ok(send(request()));assertThat(again.path("policy_sha256")).isEqualTo(first.path("policy_sha256"));
        enable(false);var restarted=ok(send(request()));assertThat(restarted.path("server_instance")).isNotEqualTo(first.path("server_instance"));
        assertThat(restarted.path("configuration_id")).isEqualTo(first.path("configuration_id"));
        var expires=new java.sql.Timestamp(System.currentTimeMillis()+12000);
        fixture.db.update("UPDATE extension_tokens SET access_expires_at=?",expires);
        var limited=ok(send(request()));assertThat(limited.path("expires_at_ms").asLong()-limited.path("issued_at_ms").asLong()).isLessThanOrEqualTo(12000L);
        var next=fixture.api.tx.execute(tx->fixture.auth.mint(fixture.executor,1,id(),7));
        assertThat(err(send(request()))).isEqualTo("SITE_CATALOGUE_AMBIGUOUS_INSTALLATION");
        fixture.db.update("UPDATE extension_tokens SET revoked_at=? WHERE family_id=?",now(),fixture.family);
        assertThat(err(send(request()))).isEqualTo("UNAUTHENTICATED");
        var relink=request();relink.removeHeader("Authorization");relink.addHeader("Authorization","Bearer "+next.path("access_token").asText());
        var newFamily=ok(send(relink));assertThat(newFamily.path("configuration_id")).isNotEqualTo(first.path("configuration_id"));
        assertThat(newFamily.path("revision").asLong()).isOne();
    }
    @Test void routeUsesItsOwnInstalledSchemaAndRejectsOtherBindings(){
        assertThat(err(send(request()))).isEqualTo("SITE_CATALOGUE_UNAVAILABLE");
        assertThatThrownBy(()->enable(false)).isInstanceOf(org.springframework.dao.DataAccessException.class);
        enable(true);var get=fixture.request(false,null,id());get.setMethod("GET");get.setRequestURI("/api/v1/capabilities");
        var caps=ok(send(get)).path("items");assertThat(caps.findValuesAsText("status")).containsExactly("SUPPORTED","SUPPORTED","DISABLED","SUPPORTED");
        var req=request();req.removeHeader("X-Installation-Proof");assertThat(err(send(req))).isEqualTo("INVALID_INSTALLATION");
        req=request();req.setServerPort(18450);assertThat(err(send(req))).isEqualTo("VISIT_ORIGIN_MISMATCH");
        req=request();req.setRequestURI("/api/v1/executors/"+id()+"/site-policy/catalogue");assertThat(err(send(req))).isEqualTo("EXECUTOR_MISMATCH");
        assertThat(fixture.count("browser_site_catalogues")).isZero();
    }
    @Test void concurrentFirstReadsPublishOneConfigurationAndRevision() throws Exception {
        enable(true);var threads=Executors.newFixedThreadPool(2);var barrier=new CyclicBarrier(2);
        try{
            Callable<ObjectNode> read=()->{barrier.await(5,TimeUnit.SECONDS);return ok(send(request()));};
            var a=threads.submit(read);var b=threads.submit(read);
            assertThat(a.get(10,TimeUnit.SECONDS)).isEqualTo(b.get(10,TimeUnit.SECONDS));assertThat(fixture.count("browser_site_catalogues")).isOne();
        }finally{threads.shutdownNow();}
    }
}
