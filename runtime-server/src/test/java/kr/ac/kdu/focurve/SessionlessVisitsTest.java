package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.sql.*;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.*;
import static org.assertj.core.api.Assertions.*;
import static kr.ac.kdu.focurve.MemberAuth.*;

class SessionlessVisitsTest {
    final BrowserFocusTicketIssuerTest fixture=new BrowserFocusTicketIssuerTest();
    MemberAuth auth;MemberApi api;MemberSites sites;MemberReadModel read;SessionlessVisits visits;
    String ex;
    @BeforeEach void setup() throws Exception {
        fixture.setup();api=fixture.api;auth=fixture.auth;ex=fixture.executor;
        auth.db.update("DELETE FROM sites");
        auth.db.execute("ALTER TABLE sites ADD block_timing VARCHAR(8)");
        auth.db.update("INSERT INTO sites VALUES('3',1,NULL,'example','example.test',true,'BLOCK','DISTRACTION',1,?,?,'ALWAYS'),('4',1,NULL,'child','read.example.test',false,'ALLOW','GENERAL',1,?,?,NULL),('5',1,NULL,'focus','focus.test',false,'BLOCK','DISTRACTION',1,?,?,'FOCUS')",now(),now(),now(),now(),now(),now());
        // Real V2 access keys, reduced columns for sessionless list queries in this fixture.
        auth.db.execute("CREATE TABLE access_events(event_id CHAR(36) PRIMARY KEY,session_id BIGINT,navigation_id CHAR(36),access_seq BIGINT,target_host VARCHAR,target_kind VARCHAR)");
        sites=new MemberSites(auth,api.e);sites.timingStorage=true;
        visits=new SessionlessVisitConfiguration().sessionlessVisits(auth,api.e,sites,auth.db.getDataSource(),fixture.popupOrigin,true);
        api.sessionlessVisits=visits;read=new MemberReadModel(auth,api.e);read.sessionlessVisits=visits;
    }
    @AfterEach void close() throws Exception {fixture.close();}
    MockHttpServletRequest post(String suffix) {
        var r=fixture.popupOnce(id());r.removeHeader("X-Focurve-Focus-Mode");
        r.setRequestURI("/api/v1/executors/"+ex+"/sessionless-visits"+suffix);return r;
    }
    ResponseEntity<?> send(String suffix,JsonNode body) {return api.handle(post(suffix),new MockHttpServletResponse(),body.toString());}
    ObjectNode ok(ResponseEntity<?> reply) {
        assertThat(reply.getStatusCode().value()).as(String.valueOf(reply.getBody())).isEqualTo(200);return (ObjectNode)reply.getBody();
    }
    String error(ResponseEntity<?> res){assertThat(res.getStatusCode().isError()).isTrue();return ((ObjectNode)res.getBody()).path("error").path("code").asText();}
    ObjectNode scope(){return ok(send("/scope",auth.obj()));}
    ObjectNode visit(ObjectNode scope,String host,boolean blocked) {
        String nav=id(),doc=id();long at=System.currentTimeMillis();
        String site=host.equals("focus.test")?"5":host.equals("read.example.test")?"4":"3";
        var o=auth.obj("scope",auth.json.valueToTree(List.of(fixture.origin,"MEMBER:1",ex)).toString(),"owner_key","MEMBER:1","executor_id",ex,"web_origin",fixture.origin,
            "site_id",site,"policy_version",1,"policy_host",site.equals("3")?"example.test":host,"target_host",host,
            "navigation_id",nav,"tab_id",3,"started_at",at,"committed_at",at,"document_id",doc,"outcome",blocked?"BLOCKED":"ALLOWED","fence",scope.path("fence").asLong());
        var commit=auth.obj("frame_id",0,"document_id",doc,"tab_id",3,"committed_at",at,"document_lifecycle","active","transition_type","typed",
            "transition_qualifiers",List.of(),"location",blocked?fixture.popupOrigin+"/blocked/blocked.html":"https://"+host);
        if(!blocked)return auth.obj("original",o,"commit",commit);
        o.put("matched_rule_id",77);
        return auth.obj("original",o,"commit",commit,"effect",auth.obj("kind","MATCHED_OWN_RULE","fence",scope.path("fence"),"owner_key","MEMBER:1","executor_id",ex,
            "site_id",site,"policy_version",1,"navigation_id",nav,"tab_id",3,"document_id",doc,"target_host",host,"rule_id",77,"redirect_url",commit.path("location")));
    }
    ObjectNode verifiedBlockedDocument(ObjectNode body) {
        var commit=(ObjectNode)body.path("commit");
        var at=commit.path("committed_at");
        commit.remove(List.of("transition_type","transition_qualifiers","committed_at"));
        commit.put("observation","OWN_REDIRECT_DOCUMENT");
        commit.set("redirected_at",at);commit.set("confirmed_at",at);
        return body;
    }
    @Test void renewsEvidenceWindowBeforeExpirationAndAcceptsThePriorFence() {
        var old=scope();
        long fence=old.path("fence").asLong();
        long expiry=System.currentTimeMillis()+60_000;
        auth.db.update("UPDATE sessionless_observation_scopes SET expires_ms=? WHERE fence=?",expiry,fence);
        var current=scope();
        assertThat(current.path("fence").asLong()).isNotEqualTo(fence);
        assertThat(current.path("issued_at_ms").asLong()).isLessThan(expiry);
        assertThat(ok(send("",visit(old,"read.example.test",false))).path("status").asText()).isEqualTo("ACCEPTED");
    }
    @Test void foregroundReentryAndNavigationCanShareTheSameRealDocument() {
        var state=scope();
        var navigation=visit(state,"read.example.test",false);
        var accepted=ok(send("",navigation));
        var reentry=navigation.deepCopy();
        ((ObjectNode)reentry.path("original")).put("navigation_id",id());
        var evidence=(ObjectNode)reentry.path("commit");
        evidence.put("observation","FOREGROUND_TAB_ACTIVATION");
        evidence.set("confirmed_at",evidence.path("committed_at"));
        evidence.remove(List.of("transition_type","transition_qualifiers","committed_at"));
        var second=ok(send("",reentry));
        assertThat(second.path("event_id")).isNotEqualTo(accepted.path("event_id"));
        assertThat(ok(send("",reentry)).path("status").asText()).isEqualTo("DUPLICATE");
        assertThat(ok(send("",navigation)).path("status").asText()).isEqualTo("DUPLICATE");
        assertThat(visits.accepted(new Identity(1,null))).hasSize(2);
    }
    @Test void verifiesThePackageForAContentCoverAndRecordsOnlyOneBlockedVisit() {
        auth.db.execute("CREATE TABLE amvp_owner_bindings(binding_id VARCHAR PRIMARY KEY,user_id BIGINT,executor_id VARCHAR,state VARCHAR)");
        auth.db.execute("CREATE TABLE amvp_packages(package_id VARCHAR PRIMARY KEY,owner_binding_id VARCHAR,runtime_revision BIGINT,payload_json VARCHAR,issued_at TIMESTAMP(3))");
        String bindingId=id(),packageId=id();
        auth.db.update("INSERT INTO amvp_owner_bindings VALUES(?,1,?,'ACTIVE')",bindingId,ex);
        var keyword=auth.obj("enabled",true,"terms",List.of("sample"),"exceptions",List.of());
        var config=auth.obj("focus_defaults",auth.obj("keyword",keyword));
        auth.db.update("INSERT INTO amvp_packages VALUES(?,?,1,?,?)",packageId,bindingId,config.toString(),Timestamp.from(Instant.now().minusSeconds(1)));
        var state=scope();
        var body=visit(state,"read.example.test",false);
        ((ObjectNode)body.path("original")).put("outcome","BLOCKED");
        body.set("effect",auth.obj("kind","OWN_CONTENT_COVER","package_id",packageId,"reason","keyword"));
        var forged=body.deepCopy();
        ((ObjectNode)forged.path("effect")).put("package_id",id());
        assertThat(error(send("",forged))).isEqualTo("VISIT_CONTENT_POLICY_MISMATCH");
        var first=ok(send("",body));
        assertThat(ok(send("",body)).path("event_id")).isEqualTo(first.path("event_id"));
        assertThat(visits.accepted(new Identity(1,null))).singleElement()
          .satisfies(row->assertThat(row.path("event_type").asText()).isEqualTo("BLOCKED_SITE_ACCESS"));
        var exempt=auth.obj("host","example.test","include_subdomains",true);
        keyword.set("exceptions",auth.json.valueToTree(List.of(exempt)));
        config=auth.obj("focus_defaults",auth.obj("keyword",keyword));
        String newer=id();
        auth.db.update("INSERT INTO amvp_packages VALUES(?,?,2,?,?)",newer,bindingId,config.toString(),Timestamp.from(Instant.now().minusSeconds(1)));
        var next=visit(state,"read.example.test",false);
        ((ObjectNode)next.path("original")).put("outcome","BLOCKED");
        next.set("effect",auth.obj("kind","OWN_CONTENT_COVER","package_id",newer,"reason","keyword"));
        assertThat(error(send("",next))).isEqualTo("VISIT_CONTENT_POLICY_MISMATCH");
    }
    @Test void acceptsObservedBlockedDocumentOnceWithoutReconstructingChromeTransition() {
        var state=scope();
        var body=verifiedBlockedDocument(visit(state,"example.test",true));
        var committed=(ObjectNode)body.path("commit");
        double start=body.path("original").path("started_at").asDouble();
        ((ObjectNode)body.path("original")).put("committed_at",start+0.75);
        committed.put("redirected_at",start+0.25).put("confirmed_at",start+0.75);
        var first=ok(send("",body));
        var again=ok(send("",body));
        assertThat(first.path("status").asText()).isEqualTo("ACCEPTED");
        assertThat(again.path("event_id")).isEqualTo(first.path("event_id"));
        committed.put("redirected_at",start-1);
        assertThat(error(send("",body))).isEqualTo("VISIT_COMMIT_MISMATCH");
        var allowed=verifiedBlockedDocument(visit(state,"read.example.test",false));
        assertThat(error(send("",allowed))).isEqualTo("VISIT_COMMIT_MISMATCH");
        assertThat(fixture.count("sessionless_visits")).isOne();
    }
    @Test void realScopeSourceAndObservedReceiptsReachListDetailSummaryAndHourWithoutInferringDurationOrRepeats(){
        var scope=scope();assertThat(scope().path("fence")).isEqualTo(scope.path("fence"));
        var allowed=ok(send("",visit(scope,"read.example.test",false)));
        ok(send("",visit(scope,"example.test",true)));ok(send("",visit(scope,"focus.test",false)));
        var owner=new Identity(1,null);
        var list=read.accessList(owner,Map.of());assertThat(list.path("items").size()).isEqualTo(3);
        var detail=read.accessDetail(owner,allowed.path("event_id").asText());
        assertThat(detail.path("policy").path("sites").get(0).path("purpose").asText()).isEqualTo("GENERAL");
        assertThat(detail.path("session_id").isNull()).isTrue();assertThat(detail.path("snapshot").isNull()).isTrue();
        var summary=read.metrics(owner,Map.of());assertThat(summary.path("total_access").asInt()).isEqualTo(3);
        assertThat(summary.path("blocked_access").asInt()).isOne();assertThat(summary.path("quality").asText()).isEqualTo("PARTIAL");
        assertThat(summary.path("active_duration_ms").isNull()).isTrue();assertThat(summary.path("repeat_access").asInt(-1)).isZero();
        assertThat(summary.path("repeat_ratio").asDouble(-1)).isZero();
        assertThat(read.accessList(new Identity(2,null),Map.of()).path("items").size()).isZero();
        assertThat(read.accessList(new Identity(1,id()),Map.of()).path("items").size()).isZero();
        var hourly=MemberHourlyStatisticsApi.project(auth.json,read.range(Map.of()),read.accesses(owner),Instant.now());
        int total=0;for(var hour:hourly){int accesses=hour.path("total_access").asInt();total+=accesses;
            if(accesses==0)assertThat(hour.path("repeat_ratio").isNull()).isTrue();
            else assertThat(hour.path("repeat_ratio").asDouble(-1)).isZero();}
        assertThat(total).isEqualTo(3);assertThat(read.dashboard(owner).path("recent_access").size()).isEqualTo(3);
    }
    @Test void chromiumDocumentTokensRetainTheirExactValueAcrossCommitEffectAndRetry() {
        var current=scope();
        for(boolean blocked:List.of(false,true)){
            var visit=visit(current,blocked?"example.test":"read.example.test",blocked);
            var raw="A"+id().replace("-","").substring(1).toUpperCase(Locale.ROOT);
            ((ObjectNode)visit.get("original")).put("document_id",raw);
            ((ObjectNode)visit.get("commit")).put("document_id",raw);
            if(blocked)((ObjectNode)visit.get("effect")).put("document_id",raw);
            var accepted=ok(send("",visit));
            assertThat(accepted.path("status").asText()).isEqualTo("ACCEPTED");
            var retry=ok(send("",visit));
            assertThat(retry.path("status").asText()).isEqualTo("DUPLICATE");
            assertThat(retry.path("event_id")).isEqualTo(accepted.path("event_id"));
            ((ObjectNode)visit.get("commit")).put("document_id",raw.toLowerCase(Locale.ROOT));
            assertThat(error(send("",visit))).isEqualTo("VISIT_COMMIT_MISMATCH");
        }
        var invalid=visit(current,"read.example.test",false);
        ((ObjectNode)invalid.get("original")).put("document_id","x".repeat(32));
        assertThat(error(send("",invalid))).isEqualTo("INVALID_UUID");
    }
    @Test void duplicatesAfterLostAckSerializeAndConflictingDocumentsFail() throws Exception {
        var bundle=visit(scope(),"read.example.test",false);var threads=Executors.newFixedThreadPool(2);var go=new CyclicBarrier(2);
        try{
            Callable<ObjectNode> upload=()->{go.await(5,TimeUnit.SECONDS);return ok(send("",bundle));};
            var x=threads.submit(upload);var y=threads.submit(upload);
            var first=x.get(7,TimeUnit.SECONDS);var second=y.get(7,TimeUnit.SECONDS);
            assertThat(first.path("event_id")).isEqualTo(second.path("event_id"));
            assertThat(Set.of(first.path("status").asText(),second.path("status").asText())).isEqualTo(Set.of("ACCEPTED","DUPLICATE"));
        }finally{threads.shutdownNow();}
        ((ObjectNode)bundle.path("original")).put("navigation_id",id());
        assertThat(error(send("",bundle))).isEqualTo("VISIT_IDENTITY_CONFLICT");
    }
    @Test void noSyntheticEventsFromSettingsAndNoRetroactiveEffectOrUnknownScope() {
        var scope=scope();var blocked=visit(scope,"example.test",true);
        ((ObjectNode)blocked.path("effect")).put("rule_id",76);assertThat(error(send("",blocked))).isEqualTo("VISIT_EFFECT_MISMATCH");
        blocked=visit(scope,"example.test",true);blocked.remove("effect");assertThat(error(send("",blocked))).isEqualTo("INVALID_VISIT_ORIGINAL");
        var allowed=visit(scope,"read.example.test",false);((ObjectNode)allowed.path("commit")).put("location","https://other.test");assertThat(error(send("",allowed))).isEqualTo("VISIT_COMMIT_MISMATCH");
        allowed=visit(scope,"read.example.test",false);((ObjectNode)allowed.path("original")).put("policy_version",2);assertThat(error(send("",allowed))).isEqualTo("VISIT_POLICY_MISMATCH");
        assertThat(error(send("",visit(scope,"example.test",false)))).isEqualTo("VISIT_POLICY_MISMATCH");
        var child=visit(scope,"read.example.test",true);assertThat(error(send("",child))).isEqualTo("VISIT_POLICY_MISMATCH");
        allowed=visit(scope,"read.example.test",false);((ObjectNode)allowed.path("original")).put("session_id",id());assertThat(error(send("",allowed))).isEqualTo("INVALID_VISIT_ORIGINAL");
        var stale=visit(scope,"read.example.test",false);auth.db.update("UPDATE sites SET version=3 WHERE id='4'");
        assertThat(error(send("",stale))).isEqualTo("VISIT_SCOPE_NOT_CURRENT");assertThat(fixture.count("sessionless_visits")).isZero();
    }
    @Test void activeSessionAndEndedSessionRaceCannotAdoptOldFence() {
        auth.db.update("UPDATE sites SET block_timing='FOCUS' WHERE id='3'");
        var first=scope();var pending=visit(first,"read.example.test",false);fixture.accepted(fixture.request(true,null,id()));
        assertThat(error(send("/scope",auth.obj()))).isEqualTo("VISIT_SESSION_ACTIVE");assertThat(error(send("",pending))).isEqualTo("VISIT_SESSION_ACTIVE");
        auth.db.update("DELETE FROM active_execution_locks");auth.db.update("UPDATE focus_sessions SET execution_status='ENDED'");
        assertThat(error(send("",pending))).isEqualTo("VISIT_SCOPE_NOT_CURRENT");assertThat(scope().path("fence")).isNotEqualTo(first.path("fence"));
    }
    @Test void wrongOriginProofOwnerOrTokenFamilyCannotSubmit(){
        var pending=visit(scope(),"read.example.test",false);var req=post("");req.removeHeader("X-Installation-Proof");
        assertThat(error(api.handle(req,new MockHttpServletResponse(),pending.toString()))).isEqualTo("INVALID_INSTALLATION");
        req=post("");req.removeHeader("Origin");assertThat(error(api.handle(req,new MockHttpServletResponse(),pending.toString()))).isEqualTo("VISIT_ORIGIN_MISMATCH");
        auth.db.update("UPDATE extension_tokens SET family_id=?",id());assertThat(error(send("",pending))).isEqualTo("VISIT_SCOPE_NOT_CURRENT");
        auth.db.update("UPDATE extension_installations SET current_user_id=2");assertThat(error(send("",pending))).isEqualTo("UNAUTHENTICATED");
    }
    @Test void overlappingSessionReceiptCountsOneNavigationAndRetainsSessionAttribution() {
        auth.db.update("UPDATE sites SET block_timing='FOCUS' WHERE id='3'");
        var bundle=visit(scope(),"read.example.test",false);
        ok(send("",bundle));var origin=bundle.path("original");var realSession=fixture.accepted(fixture.request(true,null,id()));
        long sid=api.e.internal(realSession.path("session_id").asText());
        String eid=id(),pid=realSession.path("policy_snapshot_id").asText(),nav=origin.path("navigation_id").asText(),host=origin.path("target_host").asText();
        var p=auth.obj("target_kind","SITE","target_key",host,"target_host",host,"access_seq",1,"navigation_id",nav);
        var row=auth.obj("event_id",eid,"executor_id",ex,"session_id",realSession.path("session_id"),"occurred_at",Instant.now().toString(),"policy_snapshot_id",pid,"event_type","RECORDED_ACCESS","payload",p);
        auth.db.update("INSERT INTO event_receipts VALUES(?,1,?,?,'1.2','RECORDED_ACCESS',?,?,'ACCEPTED',1,?)",eid,ex,sid,hash(row.toString()),row.toString(),now());
        auth.db.update("INSERT INTO access_events VALUES(?,?,?,1,?,'SITE')",eid,sid,nav,host);
        var all=read.accesses(new Identity(1,null));assertThat(all).hasSize(1);
        assertThat(all.getFirst().path("event_id").asText()).isEqualTo(eid);
        assertThat(all.getFirst().path("session_id")).isEqualTo(realSession.path("session_id"));
        var summary=read.metrics(new Identity(1,null),Map.of());
        assertThat(summary.path("total_access").asInt()).isOne();assertThat(summary.path("quality").asText()).isEqualTo("PARTIAL");
    }
    @Test void capabilitiesReflectInstalledHandlersAndInputsRemainDisabledWithoutThem(){
        var r=fixture.request(false,null,id());r.setMethod("GET");r.setRequestURI("/api/v1/capabilities");
        var value=ok(api.handle(r,new MockHttpServletResponse(),"{}"));
        assertThat(value.path("items").findValuesAsText("status")).containsExactly("SUPPORTED","SUPPORTED","SUPPORTED","DISABLED");
        api.browserFocus=null;api.sessionlessVisits=null;
        value=ok(api.handle(r,new MockHttpServletResponse(),"{}"));
        assertThat(value.path("items").findValuesAsText("status")).containsExactly("SUPPORTED","DISABLED","DISABLED","DISABLED");
        assertThat(error(send("/scope",auth.obj()))).isEqualTo("SESSIONLESS_VISITS_UNAVAILABLE");
        assertThat(fixture.count("sessionless_observation_scopes")).isZero();
    }
}
