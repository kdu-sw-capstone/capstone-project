package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.nio.file.*;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.mock.web.MockHttpServletResponse;
import static org.assertj.core.api.Assertions.*;
import static kr.ac.kdu.focurve.MemberAuth.*;

class BrowserMixedSitesTest {
    final SessionlessVisitsTest v=new SessionlessVisitsTest();
    BrowserFocusTicketIssuerTest f;
    @BeforeEach void start() throws Exception {
        v.setup();f=v.fixture;
        var catalogue=new BrowserSiteCatalogueConfiguration().browserSiteCatalogue(v.auth,v.api.e,v.sites,v.auth.db.getDataSource(),f.popupOrigin,true);
        new BrowserMixedSiteConfiguration().browserMixedSites(f.issuer,catalogue,v.visits);
    }
    @AfterEach void close() throws Exception {v.close();}
    ObjectNode start(boolean web){
        return f.accepted(web?f.request(true,"WEB_ONCE",id()):f.popupOnce(id()));
    }
    ObjectNode runningBundle(ObjectNode scope) {
        var event=v.visit(scope,"example.test",true);
        for(String part:List.of("original","commit"))((ObjectNode)event.path(part)).set("session_id",scope.path("session_id"));
        return event;
    }
    ObjectNode allowed(ObjectNode scope,String host,int version) {
        var event=v.visit(scope,host,false);
        for(String part:List.of("original","commit"))((ObjectNode)event.path(part)).set("session_id",scope.path("session_id"));
        ((ObjectNode)event.path("original")).put("policy_version",version);
        return event;
    }
    void ack(String cmd,String sid,String result,long revision){
        var r=f.request(false,null,id());r.setRequestURI("/api/v1/executors/"+v.ex+"/reports");
        var b=v.auth.obj("report_id",id(),"command_id",cmd,"session_id",sid,"executor_id",v.ex,"desired_revision",revision,
            "observed_at",Instant.now().toString(),"result",result,"intervals",List.of());
        if("RELEASED".equals(result))b.put("rollback_confirmed",true);
        v.ok(v.api.handle(r,new MockHttpServletResponse(),b.toString()));
    }
    @Test void mixedSnapshotOnlyOnExplicitBrowserRouteFreezesAllSitesAndTiming() throws Exception {
        f.rejected(f.request(true,null,id()),"UNSUPPORTED_POLICY");assertThat(f.count("focus_sessions")).isZero();
        var response=start(true);var snap=v.api.e.parse(f.db.queryForObject("SELECT payload FROM policy_snapshots",String.class));
        assertThat(snap.path("format_version").asText()).isEqualTo("1.3");
        assertThat(snap.path("site_match_strategy").asText()).isEqualTo("MOST_SPECIFIC_HOST");
        assertThat(snap.path("sites").size()).isEqualTo(3);var parent=snap.path("sites").get(0);
        assertThat(parent.path("block_timing").asText()).isEqualTo("ALWAYS");assertThat(parent.path("site_id").asText()).isEqualTo("3");
        assertThat(snap.path("sites").get(1).has("block_timing")).isFalse();
        assertThat(snap.path("sites").get(2).path("block_timing").asText()).isEqualTo("FOCUS");
        f.db.update("UPDATE sites SET version=2,block_timing='FOCUS' WHERE id='3'");
        var immutable=f.consume(f.claim());assertThat(immutable.path("policy_snapshot_id")).isEqualTo(response.path("policy_snapshot_id"));
        var cmd=v.api.e.parse(f.db.queryForObject("SELECT payload FROM execution_commands WHERE kind='APPLY_POLICY'",String.class));
        assertThat(cmd.path("snapshot")).isEqualTo(snap);assertThat(immutable.path("snapshot_sha256").asText()).isEqualTo(BrowserFocusCanonical.digest(snap));
        String sample=System.getProperty("focurve.mixed-sites.test-output");
        if(sample!=null)Files.writeString(Path.of(sample),v.auth.obj("original",immutable,"command",cmd).toString());
        var blocked=v.auth.obj("schema_version","1.2","event_id",id(),"executor_id",v.ex,"session_id",text(response,"session_id"),"policy_snapshot_id",text(response,"policy_snapshot_id"),
            "event_type","BLOCKED_SITE_ACCESS","occurred_at",Instant.now().toString(),"local_seq",1,
            "payload",v.auth.obj("access_seq",1,"navigation_id",id(),"target_kind","SITE","target_host","example.test","target_key","example.test","reason","USER_SITE","matched_policy_host","example.test","blocked_reasons",List.of("USER_SITE")));
        assertThatThrownBy(()->MemberAccessPolicy.validate(blocked,snap)).hasMessage("EVENT_POLICY_MISMATCH");
        var payload=(ObjectNode)blocked.path("payload");for(String k:List.of("target_host","target_key","matched_policy_host"))payload.put(k,"focus.test");
        MemberAccessPolicy.validate(blocked,snap);
    }
    @Test void actualRunningAndEndedWindowKeepAlwaysEffectAndSessionAttributionIndependent(){
        var idle=v.scope();var sid=start(false).path("session_id").asText();String command=f.command();
        assertThat(v.error(v.send("/scope",v.auth.obj()))).isEqualTo("VISIT_SESSION_ACTIVE");
        f.consume(f.claim());ack(command,sid,"APPLIED",1);
        var running=v.scope();assertThat(running.path("session_state").asText()).isEqualTo("RUNNING_ALWAYS");
        assertThat(running.path("session_id").asText()).isEqualTo(sid);
        assertThat(running.path("fence")).isNotEqualTo(idle.path("fence"));
        var event=runningBundle(running);var accepted=v.ok(v.send("",event));
        assertThat(v.ok(v.send("",event)).path("status").asText()).isEqualTo("DUPLICATE");
        var owner=new Identity(1,null);String eventId=accepted.path("event_id").asText();
        var row=v.read.accessDetail(owner,eventId);
        assertThat(row.path("scope").asText()).isEqualTo("RUNNING_ALWAYS");assertThat(row.path("session_id").asText()).isEqualTo(sid);
        assertThat(row.path("snapshot").isNull()).isTrue();assertThat(row.path("policy_snapshot_id").isNull()).isTrue();
        assertThat(row.path("policy").path("sites").get(0).path("block_timing").asText()).isEqualTo("ALWAYS");
        assertThat(v.read.metrics(owner,Map.of()).path("total_access").asInt()).isEqualTo(1);
        v.ok(v.send("",runningBundle(running)));
        assertThat(v.read.accesses(owner).stream().map(item->item.path("target_access_index").asInt())).containsExactlyInAnyOrder(1,2);
        var bad=runningBundle(running);((ObjectNode)bad.path("commit")).put("session_id",id());
        assertThat(v.error(v.send("",bad))).isEqualTo("VISIT_SCOPE_MISMATCH");
        bad=runningBundle(running);String different=id();for(String key:List.of("original","commit"))((ObjectNode)bad.path(key)).put("session_id",different);
        assertThat(v.error(v.send("",bad))).isEqualTo("VISIT_SCOPE_NOT_CURRENT");
        var end=f.request(false,null,id());end.setRequestURI("/api/v1/sessions/"+sid+"/end");
        assertThat(v.api.handle(end,new MockHttpServletResponse(),"{}").getStatusCode().value()).isEqualTo(202);
        assertThat(v.error(v.send("",runningBundle(running)))).isEqualTo("VISIT_SESSION_ACTIVE");
        ack(f.db.queryForObject("SELECT id FROM execution_commands WHERE kind='RELEASE_POLICY'",String.class),sid,"RELEASED",2);
        var after=v.scope();assertThat(after.path("session_state").asText()).isEqualTo("IDLE");assertThat(after.has("session_id")).isFalse();
        assertThat(v.ok(v.send("",event)).path("status").asText()).isEqualTo("DUPLICATE");
        assertThat(v.error(v.send("",runningBundle(running)))).isEqualTo("VISIT_SCOPE_NOT_CURRENT");
        v.ok(v.send("",v.visit(after,"example.test",true)));assertThat(v.read.accesses(owner)).hasSize(3);
        var mixed=v.read.metrics(owner,Map.of());
        assertThat(mixed.path("total_access").asInt()).isEqualTo(3);
        assertThat(mixed.path("repeat_access").asInt(-1)).isOne();
        var targets=new MemberMetrics(v.auth,v.read.e,v.read).targets(owner,Map.of()).path("items");
        assertThat(targets.get(0).path("repeat_access").asInt(-1)).isOne();
    }
    private static String text(ObjectNode node,String key){return node.path(key).asText();}
    @Test void allowedVisitAfterLiveChangeUsesSameDelegatedRegistrationAndActualCurrentVersion(){
        String sid=start(false).path("session_id").asText();
        String cmd=f.command();f.consume(f.claim());ack(cmd,sid,"APPLIED",1);
        var first=v.scope();var blocked=runningBundle(first);var blockedAck=v.ok(v.send("",blocked));
        f.db.update("UPDATE sites SET access_policy='RECORD',block_timing=NULL,version=2 WHERE id=3");
        var scope=v.scope();
        assertThat(scope.path("delegated_sites")).hasSize(3);
        assertThat(v.error(v.send("",allowed(first,"example.test",1)))).isEqualTo("VISIT_SCOPE_NOT_CURRENT");
        assertThat(v.error(v.send("",allowed(scope,"read.example.test",1)))).isEqualTo("VISIT_POLICY_MISMATCH");
        assertThat(v.error(v.send("",allowed(scope,"example.test",1)))).isEqualTo("VISIT_POLICY_MISMATCH");
        var event=allowed(scope,"example.test",2);var accepted=v.ok(v.send("",event));
        assertThat(v.ok(v.send("",event)).path("status").asText()).isEqualTo("DUPLICATE");
        assertThat(v.ok(v.send("",blocked)).path("event_id")).isEqualTo(blockedAck.path("event_id"));
        var owner=new Identity(1,null);var detail=v.read.accessDetail(owner,text(accepted,"event_id"));
        assertThat(detail.path("session_id").asText()).isEqualTo(sid);
        assertThat(detail.path("event_type").asText()).isEqualTo("RECORDED_ACCESS");
        assertThat(detail.path("policy_version").asInt()).isEqualTo(2);
        assertThat(detail.path("policy").path("sites").get(0).path("access_policy").asText()).isEqualTo("RECORD");
        assertThat(v.read.metrics(owner,Map.of()).path("total_access").asInt()).isEqualTo(2);
    }
    @Test void newRegistrationDuringFocusReachesRecordsAndHoursWithoutDoubleCounting() {
        String sid=start(false).path("session_id").asText();
        String command=f.command();f.consume(f.claim());ack(command,sid,"APPLIED",1);
        var before=v.scope();
        f.db.update("INSERT INTO sites VALUES('6',1,NULL,'new','new.test',false,'ALLOW','GENERAL',1,?,?,NULL)",now(),now());
        var scope=v.scope();
        var event=allowed(scope,"new.test",1);
        ((ObjectNode)event.path("original")).put("site_id","6").put("policy_host","new.test");
        var stale=event.deepCopy();
        ((ObjectNode)stale.path("original")).set("fence",before.path("fence"));
        assertThat(v.error(v.send("",stale))).isEqualTo("VISIT_SCOPE_NOT_CURRENT");
        var accepted=v.ok(v.send("",event));
        assertThat(v.ok(v.send("",event)).path("event_id")).isEqualTo(accepted.path("event_id"));
        var activation=event.deepCopy();
        ((ObjectNode)activation.path("original")).put("navigation_id",id());
        var commit=(ObjectNode)activation.path("commit");
        commit.set("confirmed_at",commit.path("committed_at"));
        commit.remove(List.of("transition_type","transition_qualifiers","committed_at"));
        commit.put("observation","FOREGROUND_TAB_ACTIVATION");
        var entered=v.ok(v.send("",activation));
        assertThat(v.ok(v.send("",activation)).path("event_id")).isEqualTo(entered.path("event_id"));
        var owner=new Identity(1,null);
        assertThat(v.read.accessDetail(owner,text(accepted,"event_id")).path("session_id").asText()).isEqualTo(sid);
        assertThat(v.read.accessList(owner,Map.of()).path("items").size()).isEqualTo(2);
        assertThat(v.read.metrics(owner,Map.of()).path("total_access").asInt()).isEqualTo(2);
        var hourly=MemberHourlyStatisticsApi.project(v.auth.json,v.read.range(Map.of()),v.read.accesses(owner),Instant.now());
        int count=0;for(var hour:hourly)count+=hour.path("total_access").asInt();
        assertThat(count).isEqualTo(2);
        assertThat(v.error(v.send("",allowed(scope,"read.example.test",1)))).isEqualTo("VISIT_POLICY_MISMATCH");
    }
}
