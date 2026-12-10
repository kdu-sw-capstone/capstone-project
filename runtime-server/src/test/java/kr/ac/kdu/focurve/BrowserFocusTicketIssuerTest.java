package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.servlet.http.Cookie;
import java.sql.Connection;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.Set;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.mock.web.*;
import org.springframework.transaction.support.TransactionTemplate;
import static org.assertj.core.api.Assertions.*;
import static kr.ac.kdu.focurve.MemberAuth.*;

class BrowserFocusTicketIssuerTest {
    Connection anchor;
    JdbcTemplate db;
    MemberApi api;
    MemberAuth auth;
    BrowserFocusTicketIssuer issuer;
    BrowserFocusApplyVerifier verifier;
    final String executor=id(),family=id(),origin="https://localhost:18449",key=id();
    final String webMode="WEB_ONCE",popupMode="POPUP_DELEGATED";
    final String popupOrigin="chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

    @BeforeEach void setup() throws Exception {
        var source=new DriverManagerDataSource("jdbc:h2:mem:"+id()+";MODE=MySQL;DATABASE_TO_LOWER=TRUE","sa","");
        anchor=source.getConnection();db=new JdbcTemplate(source);
        db.execute("CREATE TABLE users(id BIGINT PRIMARY KEY,auth_version BIGINT)");
        var selected=Set.of("web_sessions","extension_installations","extension_tokens","policy_snapshots","focus_sessions","active_execution_locks","execution_commands","execution_reports","session_intervals","event_receipts","operations","idempotency_keys");
        var schema=new ClassPathResource("db/migration/V2__member_execution.sql").getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
        for (String line:schema.split("\\R")) {
            if(!line.startsWith("CREATE TABLE "))continue;
            if(selected.contains(line.substring(13,line.indexOf('('))))db.execute(line.replace(" JSON ", " VARCHAR "));
        }
        db.execute("ALTER TABLE web_sessions ADD auth_version BIGINT");
        db.execute("ALTER TABLE extension_tokens ADD auth_version BIGINT");
        db.execute("ALTER TABLE operations ADD error_code VARCHAR(80)");
        for(String field:("source VARCHAR(16),origin VARCHAR(16),record_status VARCHAR(24),active_duration_ms BIGINT,overrun_ms BIGINT,version BIGINT,started_at TIMESTAMP,planned_end_at TIMESTAMP,ended_at TIMESTAMP,policy_released_at TIMESTAMP,end_reason VARCHAR(40),last_error_code VARCHAR(80)").split(","))
            db.execute("ALTER TABLE focus_sessions ADD "+field);
        db.execute("CREATE TABLE sites(id VARCHAR(36) PRIMARY KEY,user_id BIGINT,deleted_at TIMESTAMP,display_name VARCHAR,canonical_host VARCHAR,include_subdomains BOOLEAN,access_policy VARCHAR,purpose VARCHAR,version BIGINT,created_at TIMESTAMP,updated_at TIMESTAMP)");
        db.execute("CREATE TABLE site_feature_policies(site_id VARCHAR(36),feature_code VARCHAR,enabled BOOLEAN)");
        db.update("INSERT INTO sites VALUES(?,1,NULL,?,'example.com',true,'ALLOW','FOCUS',1,?,?)",id(),"집중 자료",now(),now());
        db.execute("CREATE TABLE content_policies(user_id BIGINT PRIMARY KEY,payload VARCHAR)");
        new ResourceDatabasePopulator(new ClassPathResource("db/browser-focus/V1__browser_focus_apply_tickets.sql")).execute(source);
        new ResourceDatabasePopulator(new ClassPathResource("db/migration/V19__focus_executor_retirements.sql")).execute(source);
        db.update("INSERT INTO users VALUES(1,7),(2,9)");
        db.update("INSERT INTO extension_installations(id,current_user_id,proof_hash,client_version) VALUES(?,1,?,'unit')",executor,hash("installation"));
        db.update("INSERT INTO extension_tokens(id,executor_id,user_id,access_hash,refresh_hash,family_id,expires_at,access_expires_at,auth_version) VALUES(?,?,1,?,?,?,?,?,7)",id(),executor,hash("test-bearer"),hash("test-refresh"),family,after(3600),after(300));
        db.update("INSERT INTO web_sessions VALUES(?,1,?,?,7)",hash("test-cookie"),hash("test-csrf"),after(3600));
        db.update("INSERT INTO content_policies VALUES(1,'{}')");
        auth=new MemberAuth(db,new ObjectMapper(),origin,Base64.getEncoder().encodeToString(new byte[32]),"chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/popup/popup.html");
        var manager=new DataSourceTransactionManager(source);
        api=new MemberApi(auth,new MemberExecution(auth,auth.json),manager);
        verifier=new BrowserFocusApplyVerifier(auth,api.tx);
        issuer=new BrowserFocusTicketIssuer(api.e,verifier,api.tx,popupOrigin);
        api.browserFocus=issuer;
    }
    @AfterEach void close() throws Exception {if(anchor!=null)anchor.close();}
    @Test void coordinatedFirstStartHasOneIssuerAndReplaysOnlyItsOriginalModeAndFamily() {
        var commands=new java.util.ArrayList<String>();
        issuer.firstFocusCommand=(owner,session,operation)->{
            assertThat(count("active_execution_locks")).isOne();
            assertThat(count("policy_snapshots")).isOne();
            commands.add(operation);
        };
        var accepted=accepted(request(true,"WEB_COORDINATED",key));
        assertThat(accepted.path("execution_mode").asText()).isEqualTo("COORDINATED");
        assertThat(accepted.path("execution_status").asText()).isEqualTo("STARTING");
        assertThat(accepted(request(true,"WEB_COORDINATED",key)).toString()).isEqualTo(accepted.toString());
        assertThat(commands).containsExactly(accepted.path("operation_id").asText());
        assertThat(count("browser_focus_apply_tickets")).isZero();
        assertThat(count("execution_commands")).isZero();
        assertThat(start(request(true,"WEB_ONCE",key)).getStatusCode().value()).isEqualTo(409);
        assertThat(start(request(true,null,key)).getStatusCode().value()).isEqualTo(409);
        db.update("UPDATE extension_tokens SET family_id=?",id());
        assertThat(start(request(true,"WEB_COORDINATED",key)).getStatusCode().value()).isEqualTo(409);
        var legacyEnd=request(false,null,id());
        legacyEnd.setRequestURI("/api/v1/sessions/"+accepted.path("session_id").asText()+"/end");
        assertThat(api.handle(legacyEnd,new MockHttpServletResponse(),"{}").getStatusCode().value()).isEqualTo(409);
        assertThat(count("execution_commands")).isZero();
    }
    @Test void onlyExpiredUnusedTicketRetiresTheCurrentSession() {
        var started=accepted(request(true,webMode,key));
        assertThat(started.path("execution_status").asText()).isEqualTo("STARTING");
        api.tx.executeWithoutResult(tx->issuer.expireUnusedStart(new Identity(1,executor)));
        assertThat(count("active_execution_locks")).isOne();
        db.update("UPDATE browser_focus_apply_tickets SET expires_at=?,used_at=?",after(-10),now());
        db.update("UPDATE execution_commands SET execute_before=?",after(-10));
        api.tx.executeWithoutResult(tx->issuer.expireUnusedStart(new Identity(1,executor)));
        assertThat(count("active_execution_locks")).isOne();
        db.update("UPDATE browser_focus_apply_tickets SET used_at=NULL");
        api.tx.executeWithoutResult(tx->issuer.expireUnusedStart(new Identity(2,null)));
        assertThat(count("active_execution_locks")).isOne();
        api.tx.executeWithoutResult(tx->issuer.expireUnusedStart(new Identity(1,executor)));
        assertThat(count("active_execution_locks")).isZero();
        assertThat(db.queryForObject("SELECT execution_status FROM focus_sessions",String.class)).isEqualTo("START_FAILED");
        assertThat(db.queryForObject("SELECT error_code FROM operations",String.class)).isEqualTo("BROWSER_FOCUS_START_EXPIRED");
        assertThat(count("execution_reports")).isZero();
        assertThat(accepted(request(true,webMode,id())).path("execution_status").asText()).isEqualTo("STARTING");
    }
    @Test void requiredCoordinatedStartRejectsNewWebFallbackBeforeCreatingSession() {
        issuer.requireCoordinatedWebStart=true;
        var result=start(request(true,"WEB_ONCE",key));
        assertThat(result.getStatusCode().value()).isEqualTo(503);
        assertThat(count("focus_sessions")).isZero();
        assertThat(count("active_execution_locks")).isZero();
        issuer.firstFocusCommand=(owner,session,operation)->{};
        assertThat(accepted(request(true,"WEB_COORDINATED",key)).path("execution_mode").asText()).isEqualTo("COORDINATED");
    }
    @Test void coordinatedStartRequiresOperatingSourceAndRollsBackOnRejection() {
        assertThat(start(request(true,"WEB_COORDINATED",key)).getStatusCode().value()).isEqualTo(503);
        issuer.firstFocusCommand=(owner,session,op)->{throw new MemberAuth.Failure(409,"FOCUS_COMMAND_NOT_CURRENT");};
        assertThat(start(request(false,"WEB_COORDINATED",key)).getStatusCode().value()).isEqualTo(403);
        assertThat(start(request(true,"WEB_COORDINATED",key)).getStatusCode().value()).isEqualTo(409);
        for(String table:Set.of("focus_sessions","policy_snapshots","active_execution_locks","operations",
                  "idempotency_keys","browser_focus_apply_tickets","execution_commands"))
            assertThat(count(table)).as(table).isZero();
        accepted(request(true,"WEB_ONCE",key));
        assertThat(start(request(true,"WEB_COORDINATED",key)).getStatusCode().value()).isEqualTo(409);
        assertThat(count("execution_commands")).isOne();
    }
    @Test void mixedSnapshotNeverStripsAlwaysOrDowngradesItsVersionToStart() {
        issuer.mixedSites=true;
        db.execute("ALTER TABLE sites ADD block_timing VARCHAR(12)");
        db.update("UPDATE sites SET access_policy='BLOCK',block_timing='ALWAYS'");
        issuer.firstFocusCommand=(owner,session,op)->{throw new AssertionError("unsupported contract cannot dispatch");};
        assertThat(start(request(true,"WEB_COORDINATED",key)).getStatusCode().value()).isEqualTo(422);
        assertThat(count("focus_sessions")).isZero();
        assertThat(count("execution_commands")).isZero();
        assertThat(count("active_execution_locks")).isZero();
    }
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.NullSource
    @org.junit.jupiter.params.provider.ValueSource(strings={"USER_END","TIME_LIMIT"})
    void verifiedCoordinatedResultsKeepTheExactLockThroughPauseAndReleaseOnEnd(String endReason) {
        issuer.firstFocusCommand=(owner,session,op)->{};
        var accepted=accepted(request(true,"WEB_COORDINATED",key));
        String sid=accepted.path("session_id").asText();
        var ref=auth.obj("session_id",sid,"snapshot_id",accepted.path("policy_snapshot_id"),"desired_revision",1);
        String[] actions={"START","PAUSE","RESUME","END"}, states={"RUNNING","PAUSED","RUNNING","ENDED"};
        long[] totals={0,60000,60000,90000};
        for(int n=0;n<actions.length;n++){
            String operation=n==0?accepted.path("operation_id").asText():id();
            var issued=auth.obj("command",auth.obj("operation_id",operation,"action",actions[n],"focus_ref",ref));
            var state=auth.obj("operation_id",operation,"focus_ref",ref,"state",states[n],"confirmed_ms",totals[n],"remaining_ms",1500000-totals[n]);
            var at=java.time.Instant.now();
            assertThatThrownBy(()->api.tx.executeWithoutResult(tx->MemberExecution.acceptCoordinatedProjection(auth,
                new Identity(2,executor),auth.one("SELECT * FROM focus_sessions WHERE source_session_id=? FOR UPDATE",sid),issued,state,at,endReason,false)))
                .hasMessage("SOURCE_CONFLICT");
            api.tx.executeWithoutResult(tx->MemberExecution.acceptCoordinatedProjection(auth,new Identity(1,executor),
                auth.one("SELECT * FROM focus_sessions WHERE source_session_id=? FOR UPDATE",sid),issued,state,at,endReason,false));
            var projected=new MemberExecution(auth,auth.json).parse(auth.one("SELECT body FROM focus_sessions WHERE source_session_id=?",sid).get("body"));
            assertThat(projected.path("operation_id").asText()).isEqualTo(operation);
            assertThat(projected.path("end_reason").asText(null)).isEqualTo(n==3?endReason:null);
            assertThat(db.queryForObject("SELECT end_reason FROM focus_sessions",String.class)).isEqualTo(n==3?endReason:null);
            if(states[n].equals("RUNNING"))
                assertThat(projected.path("planned_end_at").asText()).isEqualTo(at.plusMillis(1500000-totals[n]).toString());
            else assertThat(projected.has("planned_end_at")).isFalse();
            assertThat(count("active_execution_locks")).isEqualTo(n==3?0:1);
            assertThat(db.queryForObject("SELECT active_duration_ms FROM focus_sessions",Long.class)).isEqualTo(totals[n]);
        }
        assertThat(count("execution_commands")).isZero();
        assertThat(db.queryForObject("SELECT execution_status FROM focus_sessions",String.class)).isEqualTo("ENDED");
    }
    @Test void noteSavedDuringFocusStaysWithItsSessionAfterConfirmedEnd() {
        db.execute("CREATE TABLE session_notes(session_id BIGINT PRIMARY KEY,text VARCHAR NOT NULL,version BIGINT NOT NULL,updated_at TIMESTAMP NOT NULL)");
        db.execute("CREATE ALIAS IF NOT EXISTS UTC_TIMESTAMP AS 'java.sql.Timestamp utc(int precision) { return java.sql.Timestamp.from(java.time.Instant.now()); }'");
        issuer.firstFocusCommand=(owner,session,op)->{};
        var first=accepted(request(true,"WEB_COORDINATED",key));
        String firstId=first.path("session_id").asText();
        var ref=auth.obj("session_id",firstId,"snapshot_id",first.path("policy_snapshot_id"),"desired_revision",1);
        var memberNotes=new MemberSessionNotes(auth,api.e,api.tx.getTransactionManager());
        var put=request(true,null,id());put.setMethod("PUT");
        var get=request(true,null,id());get.setMethod("GET");
        var principal=new Identity(1,executor);
        var startCommand=auth.obj("command",auth.obj("operation_id",first.path("operation_id"),"action","START","focus_ref",ref));
        var running=auth.obj("operation_id",first.path("operation_id"),"focus_ref",ref,"state","RUNNING","confirmed_ms",0,"remaining_ms",1500000);
        api.tx.executeWithoutResult(tx->MemberExecution.acceptCoordinatedProjection(auth,principal,
            auth.one("SELECT * FROM focus_sessions WHERE source_session_id=? FOR UPDATE",firstId),startCommand,running,java.time.Instant.now(),null,false));
        assertThat(memberNotes.put(firstId,"\"0\"",auth.obj("text","첫 세션 메모"),put).getStatusCode().value()).isEqualTo(200);
        assertThat(memberNotes.put(firstId,"\"0\"",auth.obj("text","이전 버전"),put).getStatusCode().value()).isEqualTo(412);
        String endOperation=id();
        var endCommand=auth.obj("command",auth.obj("operation_id",endOperation,"action","END","focus_ref",ref));
        var ended=auth.obj("operation_id",endOperation,"focus_ref",ref,"state","ENDED","confirmed_ms",90000,"remaining_ms",1410000);
        api.tx.executeWithoutResult(tx->MemberExecution.acceptCoordinatedProjection(auth,principal,
            auth.one("SELECT * FROM focus_sessions WHERE source_session_id=? FOR UPDATE",firstId),endCommand,ended,java.time.Instant.now(),"USER_END",false));
        String nextId=accepted(request(true,"WEB_COORDINATED",id())).path("session_id").asText();
        assertThat(memberNotes.get(firstId,get).getBody()).isEqualTo(auth.obj("session_id",firstId,"text","첫 세션 메모","version",1L));
        assertThat(memberNotes.get(nextId,get).getBody()).isEqualTo(auth.obj("session_id",nextId,"text","","version",0L));
    }
    @Test void defaultForegroundSiteUsageFeedsHourlyPurposeAndSiteCharts() {
        db.execute("CREATE TABLE foreground_usage_opt_in(user_id BIGINT PRIMARY KEY,all_sites BOOLEAN NOT NULL DEFAULT FALSE,collection_enabled BOOLEAN NOT NULL DEFAULT TRUE)");
        db.execute("CREATE TABLE foreground_site_usage(sample_id VARCHAR(36) PRIMARY KEY,user_id BIGINT,executor_id VARCHAR(36),host VARCHAR,purpose VARCHAR,start_ms BIGINT,end_ms BIGINT,registered_site BOOLEAN)");
        db.execute("DELETE FROM sites");
        db.update("INSERT INTO sites VALUES('1',1,NULL,'자료','example.com',true,'ALLOW','FOCUS',1,?,?)",now(),now());
        var report=new ForegroundSiteUsageApi(auth,api.tx.getTransactionManager());
        var post=request(false,null,id());post.addHeader("X-Installation-Proof","installation");
        var save=request(true,null,id());save.setMethod("PUT");
        var get=request(true,null,id());get.setMethod("GET");
        long end=System.currentTimeMillis()-1000,start=end-8000;
        String day=java.time.Instant.ofEpochMilli(start).atZone(java.time.ZoneId.of("Asia/Seoul")).toLocalDate().toString();
        String last=java.time.Instant.ofEpochMilli(end).atZone(java.time.ZoneId.of("Asia/Seoul")).toLocalDate().toString();
        get.addParameter("from_date",day);get.addParameter("to_date",last);
        var sample=auth.obj("sample_id",id(),"site_id","1","host","www.example.com","start_ms",start,"end_ms",start+4000);
        assertThat(report.observe(post,executor,sample).getStatusCode().value()).isEqualTo(200);
        assertThat(report.observe(post,executor,sample).getStatusCode().value()).isEqualTo(200);
        var continued=sample.deepCopy().put("sample_id",id()).put("start_ms",start+4000).put("end_ms",end);
        assertThat(report.observe(post,executor,continued).getStatusCode().value()).isEqualTo(200);
        var unregistered=auth.obj("sample_id",id(),"site_id",null,"host","example.net","start_ms",start-3000,"end_ms",start);
        assertThat(report.observe(post,executor,unregistered).getStatusCode().value()).isEqualTo(200);
        get.setParameter("from_date",java.time.Instant.ofEpochMilli(start-3000).atZone(java.time.ZoneId.of("Asia/Seoul")).toLocalDate().toString());
        var response=report.query(get);
        assertThat(response.getStatusCode().value()).isEqualTo(200);
        var data=(com.fasterxml.jackson.databind.JsonNode)response.getBody();
        long total=0;
        for(var bucket:data.path("purpose_hours_ms").path("FOCUS"))total+=bucket.asLong();
        assertThat(total).isEqualTo(8000);
        assertThat(data.path("site_hours_ms").path("www.example.com").path("FOCUS")).isEqualTo(data.path("purpose_hours_ms").path("FOCUS"));
        long unregisteredMs=0;
        for(var bucket:data.path("site_hours_ms").path("example.net").path("GENERAL"))unregisteredMs+=bucket.asLong();
        assertThat(unregisteredMs).isEqualTo(3000);
        assertThat(data.path("registered_purpose_hours_ms").path("FOCUS")).isEqualTo(data.path("purpose_hours_ms").path("FOCUS"));
        for(var bucket:data.path("registered_purpose_hours_ms").path("GENERAL"))
            assertThat(bucket.asLong()).isZero();
        assertThat(data.path("all_sites").asBoolean()).isTrue();
        assertThat(report.updateCollection(save,auth.obj("enabled",false)).getStatusCode().value()).isEqualTo(200);
        assertThat(report.observe(post,executor,sample.deepCopy().put("sample_id",id())).getStatusCode().value()).isEqualTo(403);
        assertThat(((com.fasterxml.jackson.databind.JsonNode)report.collection(get).getBody()).path("enabled").asBoolean()).isFalse();
        assertThat(count("foreground_site_usage")).isEqualTo(3);
        get.addParameter("host","www.example.com");
        var intervalResponse=new SiteUsageIntervalsApi(auth,api.tx.getTransactionManager()).intervals(get);
        assertThat(intervalResponse.getStatusCode().value()).isEqualTo(200);
        var intervals=((com.fasterxml.jackson.databind.JsonNode)intervalResponse.getBody()).path("items");
        assertThat(intervals.size()).isEqualTo(1);
        assertThat(intervals.get(0).path("duration_ms").asLong()).isEqualTo(8000);
        assertThat(intervals.get(0).path("ended_at").asText()).isEqualTo(java.time.Instant.ofEpochMilli(end).toString());
        assertThat(((com.fasterxml.jackson.databind.JsonNode)intervalResponse.getBody()).path("browser_count").asInt(-1)).isEqualTo(1);
        db.update("INSERT INTO foreground_site_usage VALUES(?,?,?,?,?,?,?,?)",
            id(),1,id(),"www.example.com","FOCUS",start,end,true);
        var multiple=new SiteUsageIntervalsApi(auth,api.tx.getTransactionManager()).intervals(get);
        assertThat(((com.fasterxml.jackson.databind.JsonNode)multiple.getBody()).path("browser_count").asInt(-1)).isEqualTo(2);
    }
    @Test void foregroundUsageSplitsAtSeoulMidnightForBothDatesAndCountsTwoRecordedDays() {
        db.execute("CREATE TABLE foreground_usage_opt_in(user_id BIGINT PRIMARY KEY,all_sites BOOLEAN NOT NULL DEFAULT FALSE,collection_enabled BOOLEAN NOT NULL DEFAULT TRUE)");
        db.execute("CREATE TABLE foreground_site_usage(sample_id VARCHAR(36) PRIMARY KEY,user_id BIGINT,executor_id VARCHAR(36),host VARCHAR,purpose VARCHAR,start_ms BIGINT,end_ms BIGINT,registered_site BOOLEAN)");
        long midnight=java.time.Instant.parse("2026-11-19T15:00:00Z").toEpochMilli();
        db.update("INSERT INTO foreground_site_usage VALUES(?,?,?,?,?,?,?,?)",
            id(),1,executor,"example.com","FOCUS",midnight-3000,midnight+5000,true);
        var usage=new ForegroundSiteUsageApi(auth,api.tx.getTransactionManager());

        var previous=foregroundUsageFor(usage,"2026-11-19","2026-11-19");
        assertThat(previous.path("site_hours_ms").path("example.com").path("FOCUS").get(23).asLong()).isEqualTo(3000);
        assertThat(previous.path("recorded_day_count").asInt()).isEqualTo(1);

        var next=foregroundUsageFor(usage,"2026-11-20","2026-11-20");
        assertThat(next.path("purpose_hours_ms").path("FOCUS").get(0).asLong()).isEqualTo(5000);
        assertThat(next.path("recorded_day_count").asInt()).isEqualTo(1);

        var combined=foregroundUsageFor(usage,"2026-11-19","2026-11-20");
        var hours=combined.path("purpose_hours_ms").path("FOCUS");
        long total=0;
        for(var bucket:hours)total+=bucket.asLong();
        assertThat(total).isEqualTo(8000);
        assertThat(combined.path("site_hours_ms").path("example.com").path("FOCUS")).isEqualTo(hours);
        assertThat(combined.path("recorded_day_count").asInt()).isEqualTo(2);
    }

    @Test void serverObservedTimeRequiresFreshConsecutiveReceiptsUntilTheApprovedCutoff() {
        new ResourceDatabasePopulator(
            new ClassPathResource("db/migration/V14__foreground_site_usage.sql"),
            new ClassPathResource("db/migration/V15__foreground_usage_all_sites.sql"),
            new ClassPathResource("db/migration/V16__foreground_usage_default.sql"),
            new ClassPathResource("db/migration/V17__foreground_usage_registered_site.sql"),
            new ClassPathResource("db/migration/V18__server_observed_foreground_usage.sql")
        ).execute(db.getDataSource());
        long midnight=Instant.parse("2026-11-19T15:00:00Z").toEpochMilli();
        Instant cutoff=Instant.ofEpochMilli(midnight+40000);
        var post=request(false,null,id());
        post.addHeader("X-Installation-Proof","installation");
        var save=request(true,null,id());
        save.setMethod("PUT");

        // The first sample sets a baseline, and variable network delay only reduces credit.
        assertThat(sendForeground(post,cutoff,midnight-6500,midnight-12000,midnight-7000)).isEqualTo(200);
        var continuous=sample(midnight-7000,midnight-2000);
        var accepted=observedUsage(cutoff,midnight-1800);
        assertThat(accepted.observe(post,executor,continuous).getStatusCode().value()).isEqualTo(200);
        assertThat(accepted.observe(post,executor,continuous).getStatusCode().value()).isEqualTo(200);
        assertThat(sendForeground(post,cutoff,midnight+3500,midnight-2000,midnight+3000)).isEqualTo(200);
        // Old queued samples, receipt gaps and collection setting changes break continuity.
        assertThat(sendForeground(post,cutoff,midnight+12600,midnight+3000,midnight+8000)).isEqualTo(200);
        assertThat(sendForeground(post,cutoff,midnight+20500,midnight+8000,midnight+20000)).isEqualTo(200);
        assertThat(observedUsage(cutoff,midnight+21000).updateCollection(save,auth.obj("enabled",false)).getStatusCode().value()).isEqualTo(200);
        assertThat(sendForeground(post,cutoff,midnight+23500,midnight+20000,midnight+23000)).isEqualTo(403);
        assertThat(observedUsage(cutoff,midnight+24000).updateCollection(save,auth.obj("enabled",true)).getStatusCode().value()).isEqualTo(200);
        assertThat(sendForeground(post,cutoff,midnight+25500,midnight+20000,midnight+25000)).isEqualTo(200);
        assertThat(sendForeground(post,cutoff,midnight+35500,midnight+31000,midnight+35000)).isEqualTo(200);
        assertThat(sendForeground(post,cutoff,midnight+40000,midnight+35000,midnight+39900)).isEqualTo(200);

        var expired=observedUsage(cutoff,midnight+45000);
        assertThat(foregroundUsageFor(expired,"2026-11-19","2026-11-19").path("server_observed_usage_ms").asLong()).isEqualTo(6300);
        assertThat(foregroundUsageFor(expired,"2026-11-20","2026-11-20").path("server_observed_usage_ms").asLong()).isEqualTo(3000);
        assertThat(foregroundUsageFor(expired,"2026-11-21","2026-11-21").path("server_observed_usage_ms").isNull()).isTrue();
    }

    private ForegroundSiteUsageApi observedUsage(Instant cutoff,long receipt) {
        return new ForegroundSiteUsageApi(auth,api.tx.getTransactionManager(),
            Clock.fixed(Instant.ofEpochMilli(receipt),ZoneOffset.UTC),cutoff);
    }

    private ObjectNode sample(long start,long end) {
        return auth.obj("sample_id",id(),"site_id",null,"host","example.com","start_ms",start,"end_ms",end);
    }

    private int sendForeground(MockHttpServletRequest post,Instant cutoff,long receipt,long start,long end) {
        return observedUsage(cutoff,receipt).observe(post,executor,sample(start,end)).getStatusCode().value();
    }

    private com.fasterxml.jackson.databind.JsonNode foregroundUsageFor(ForegroundSiteUsageApi usage,String from,String to) {
        var get=request(true,null,id());
        get.setMethod("GET");
        get.addParameter("from_date",from);
        get.addParameter("to_date",to);
        var response=usage.query(get);
        assertThat(response.getStatusCode().value()).isEqualTo(200);
        return (com.fasterxml.jackson.databind.JsonNode)response.getBody();
    }

    MockHttpServletRequest request(boolean web,String mode,String requestKey) {
        var r=new MockHttpServletRequest("POST","/api/v1/sessions");
        if(web) {
            r.setCookies(new Cookie("FOCURVE_WEB","test-cookie"));
            r.addHeader("Origin",origin);r.addHeader("X-CSRF-Token","test-csrf");
        } else r.addHeader("Authorization","Bearer test-bearer");
        if(mode!=null)r.addHeader("X-Focurve-Focus-Mode",mode);
        r.addHeader("Idempotency-Key",requestKey);return r;
    }
    ResponseEntity<?> start(MockHttpServletRequest r) {
        return api.handle(r,new MockHttpServletResponse(),auth.obj("duration_minutes",25,"executor_id",executor).toString());
    }
    ObjectNode accepted(MockHttpServletRequest r) {
        var res=start(r);assertThat(res.getStatusCode().value()).as(String.valueOf(res.getBody())).isEqualTo(202);return (ObjectNode)res.getBody();
    }
    void rejected(MockHttpServletRequest r,String error) {
        var res=start(r);assertThat(((ObjectNode)res.getBody()).path("error").path("code").asText()).isEqualTo(error);
    }
    String command(){return db.queryForObject("SELECT id FROM execution_commands",String.class);}
    int count(String table){return db.queryForObject("SELECT COUNT(*) FROM "+table,Integer.class);}
    MockHttpServletRequest popupOnce(String key) {
        var r=request(false,"POPUP_ONCE",key);
        r.setScheme("https");r.setSecure(true);r.setServerName("localhost");r.setServerPort(18449);
        r.addHeader("Origin",popupOrigin);r.addHeader("X-Installation-Proof","installation");
        return r;
    }
    MockHttpServletRequest ticketRequest(String action,String cmd) {
        var r=popupOnce(key);r.removeHeader("X-Focurve-Focus-Mode");
        r.setRequestURI("/api/v1/executors/"+executor+"/commands/"+cmd+"/browser-focus-ticket/"+action);
        return r;
    }
    ResponseEntity<?> ticket(String action,String cmd,String body) {
        return api.handle(ticketRequest(action,cmd),new MockHttpServletResponse(),body);
    }
    String claim() {
        var res=ticket("claim",command(),"{}");
        assertThat(res.getStatusCode().value()).as(String.valueOf(res.getBody())).isEqualTo(200);
        return ((ObjectNode)res.getBody()).path("nonce").asText();
    }
    ObjectNode consume(String nonce) {
        var res=ticket("consume",command(),auth.obj("nonce",nonce).toString());
        assertThat(res.getStatusCode().value()).as(String.valueOf(res.getBody())).isEqualTo(200);
        return (ObjectNode)res.getBody();
    }
    ResponseEntity<?> readback(String cmd,String session) {
        return ticket("readback",cmd,auth.obj("session_id",session).toString());
    }
    @Test void lostResponseAndWorkerReopenReturnOriginalWithoutIssuingOrConsumingAgain() {
        String sid=accepted(request(true,webMode,key)).path("session_id").asText(),cmd=command();
        assertThat(readback(cmd,sid).getStatusCode().value()).isEqualTo(409);
        String nonce=claim();ObjectNode original=consume(nonce);
        var usedAt=db.queryForObject("SELECT used_at FROM browser_focus_apply_tickets",java.sql.Timestamp.class);
        assertThat(readback(cmd,sid).getBody().toString()).isEqualTo(original.toString());
        assertThat(readback(cmd,sid).getBody().toString()).isEqualTo(original.toString());
        assertThat(readback(cmd,id()).getStatusCode().value()).isEqualTo(409);
        assertThat(readback(id(),sid).getStatusCode().value()).isEqualTo(409);
        assertThat(ticket("claim",cmd,"{}").getStatusCode().value()).isEqualTo(409);
        assertThat(ticket("consume",cmd,auth.obj("nonce",nonce).toString()).getStatusCode().value()).isEqualTo(409);
        assertThat(db.queryForObject("SELECT used_at FROM browser_focus_apply_tickets",java.sql.Timestamp.class)).isEqualTo(usedAt);
        assertThat(count("browser_focus_apply_tickets")).isOne();
        api.browserFocus=new BrowserFocusTicketIssuer(api.e,new BrowserFocusApplyVerifier(auth,api.tx),api.tx,popupOrigin);
        assertThat(readback(cmd,sid).getStatusCode().value()).isEqualTo(409);
    }
    @Test void basicTransitionWaitsForAnExactExtensionReportBeforeChangingState() {
        api.basicTransitionCommands=true;
        db.update("UPDATE sites SET access_policy='BLOCK'");
        String blockedSite=db.queryForObject("SELECT id FROM sites",String.class);
        var started=accepted(popupOnce(key));
        String sid=started.path("session_id").asText(), snapshot=started.path("policy_snapshot_id").asText();
        String startCommand=command();
        consume(claim());
        var applied=request(false,null,id());
        applied.setRequestURI("/api/v1/executors/"+executor+"/reports");
        var appliedBody=auth.obj("report_id",id(),"command_id",startCommand,"session_id",sid,"executor_id",executor,
            "desired_revision",1,"observed_at",java.time.Instant.now().toString(),"result","APPLIED","intervals",java.util.List.of());
        assertThat(api.handle(applied,new MockHttpServletResponse(),appliedBody.toString()).getStatusCode().value()).isEqualTo(200);

        var pause=request(true,null,id());
        pause.setRequestURI("/api/v1/sessions/"+sid+"/pause");
        var issued=api.handle(pause,new MockHttpServletResponse(),"{}");
        assertThat(issued.getStatusCode().value()).as(issued.getBody().toString()).isEqualTo(202);
        var pauseCommand=(ObjectNode)issued.getBody();
        assertThat(api.handle(pause,new MockHttpServletResponse(),"{}").getBody().toString()).isEqualTo(pauseCommand.toString());
        var read=request(true,null,id());
        read.setMethod("GET");
        read.setRequestURI("/api/v1/sessions/current");
        var current=api.handle(read,new MockHttpServletResponse(),"");
        assertThat(current.getStatusCode().value()).isEqualTo(200);
        var view=(ObjectNode)current.getBody();
        assertThat(view.path("execution_status").asText()).isEqualTo("RUNNING");
        assertThat(view.path("basic_focus_transition").path("action").asText()).isEqualTo("PAUSE");
        var poll=request(false,null,id());
        poll.setMethod("GET");
        poll.setRequestURI("/api/v1/executors/"+executor+"/basic-focus-transitions");
        var available=(ObjectNode)api.handle(poll,new MockHttpServletResponse(),"").getBody();
        assertThat(available.path("commands").get(0).path("command_id")).isEqualTo(pauseCommand.path("command_id"));

        var report=request(false,null,id());
        report.setRequestURI("/api/v1/executors/"+executor+"/basic-focus-transition-reports");
        var body=auth.obj("report_id",id(),"command_id",pauseCommand.path("command_id").asText(),"session_id",sid,
            "executor_id",executor,"desired_revision",1,"policy_snapshot_id",snapshot,"result","PAUSED",
            "observed_at",java.time.Instant.now().toString(),"always_block_site_ids",java.util.List.of(),
            "focus_block_site_ids",java.util.List.of(),"intervals",java.util.List.of());
        assertThat(api.handle(report,new MockHttpServletResponse(),body.deepCopy().put("executor_id",id()).toString())
            .getStatusCode().value()).isEqualTo(409);
        assertThat(api.handle(report,new MockHttpServletResponse(),body.deepCopy().put("command_id",id()).toString())
            .getStatusCode().value()).isEqualTo(409);
        var webReport=request(true,null,id());
        webReport.setRequestURI(report.getRequestURI());
        assertThat(api.handle(webReport,new MockHttpServletResponse(),body.toString()).getStatusCode().value()).isEqualTo(401);
        var rulesStillApplied=body.deepCopy();
        rulesStillApplied.putArray("focus_block_site_ids").add(blockedSite);
        assertThat(api.handle(report,new MockHttpServletResponse(),rulesStillApplied.toString()).getStatusCode().value()).isEqualTo(409);
        assertThat(count("execution_reports")).isOne();
        assertThat(db.queryForObject("SELECT execution_status FROM focus_sessions",String.class)).isEqualTo("RUNNING");
        var issuedAt=java.time.Instant.parse(pauseCommand.path("created_at").asText());
        body.put("observed_at",issuedAt.minusSeconds(6).toString());
        assertThat(api.handle(report,new MockHttpServletResponse(),body.toString()).getStatusCode().value()).isEqualTo(409);
        body.put("observed_at",issuedAt.minusSeconds(2).toString());
        var paused=api.handle(report,new MockHttpServletResponse(),body.toString());
        assertThat(paused.getStatusCode().value()).as(paused.getBody().toString()).isEqualTo(200);
        assertThat(api.handle(report,new MockHttpServletResponse(),body.toString()).getStatusCode().value()).isEqualTo(200);
        assertThat(db.queryForObject("SELECT execution_status FROM focus_sessions",String.class)).isEqualTo("PAUSED");
        assertThat(count("active_execution_locks")).isOne();
        api.browserFocus=new BrowserFocusTicketIssuer(api.e,new BrowserFocusApplyVerifier(auth,api.tx),api.tx,popupOrigin);
        assertThat(readback(startCommand,sid).getStatusCode().value()).isEqualTo(200);
        assertThat(((ObjectNode)api.handle(read,new MockHttpServletResponse(),"").getBody()).has("basic_focus_transition")).isFalse();

        var resume=request(true,null,id());
        resume.setRequestURI("/api/v1/sessions/"+sid+"/resume");
        var next=api.handle(resume,new MockHttpServletResponse(),"{}");
        assertThat(next.getStatusCode().value()).as(next.getBody().toString()).isEqualTo(202);
        assertThat(db.queryForObject("SELECT execution_status FROM focus_sessions",String.class)).isEqualTo("PAUSED");
        assertThat(((ObjectNode)api.handle(read,new MockHttpServletResponse(),"").getBody())
            .path("basic_focus_transition").path("action").asText()).isEqualTo("RESUME");
        body.put("report_id",id()).put("command_id",((ObjectNode)next.getBody()).path("command_id").asText())
            .put("desired_revision",2).put("result","RESUMED").put("observed_at",java.time.Instant.now().toString());
        assertThat(api.handle(report,new MockHttpServletResponse(),body.toString()).getStatusCode().value()).isEqualTo(409);
        body.putArray("focus_block_site_ids").add(blockedSite);
        var resumed=api.handle(report,new MockHttpServletResponse(),body.toString());
        assertThat(resumed.getStatusCode().value()).as(resumed.getBody().toString()).isEqualTo(200);
        assertThat(((ObjectNode)resumed.getBody()).path("session_id").asText()).isEqualTo(sid);
        assertThat(db.queryForObject("SELECT execution_status FROM focus_sessions",String.class)).isEqualTo("RUNNING");
        assertThat(count("active_execution_locks")).isOne();
        assertThat(count("execution_reports")).isEqualTo(3);
        assertThat(readback(startCommand,sid).getStatusCode().value()).isEqualTo(200);

        var resumedAt=java.time.Instant.parse(body.path("observed_at").asText());
        long pausedTotal=db.queryForObject("SELECT active_duration_ms FROM focus_sessions",Long.class);
        var checkpoint=request(false,null,id());
        checkpoint.setRequestURI("/api/v1/executors/"+executor+"/reports");
        var live=auth.obj("report_id",id(),"command_id",startCommand,"session_id",sid,"executor_id",executor,
            "desired_revision",1,"observed_at",resumedAt.plusSeconds(1).toString(),"result","APPLIED");
        live.putArray("intervals").add(auth.obj("interval_id",id(),"kind","RUN","start_at",resumedAt.toString(),"quality","CONFIRMED"));
        var liveAck=api.handle(checkpoint,new MockHttpServletResponse(),live.toString());
        assertThat(liveAck.getStatusCode().value()).as(String.valueOf(liveAck.getBody())).isEqualTo(200);
        assertThat(((ObjectNode)liveAck.getBody()).path("desired_revision").asInt()).isEqualTo(3);
        assertThat(db.queryForObject("SELECT active_duration_ms FROM focus_sessions",Long.class)).isEqualTo(pausedTotal+1000);
        assertThat(api.handle(checkpoint,new MockHttpServletResponse(),live.toString()).getStatusCode().value()).isEqualTo(200);
        assertThat(db.queryForObject("SELECT active_duration_ms FROM focus_sessions",Long.class)).isEqualTo(pausedTotal+1000);

        var pauseAgain=request(true,null,id());
        pauseAgain.setRequestURI(pause.getRequestURI());
        var issuedAgain=api.handle(pauseAgain,new MockHttpServletResponse(),"{}");
        assertThat(issuedAgain.getStatusCode().value()).isEqualTo(202);
        var expired=(ObjectNode)issuedAgain.getBody();
        var past=java.time.Instant.now().minusSeconds(1);
        expired.put("execute_before",past.toString());
        db.update("UPDATE execution_commands SET payload=?,execute_before=? WHERE id=?",
            expired.toString(),java.sql.Timestamp.from(past),expired.path("command_id").asText());
        var afterTimeout=(ObjectNode)api.handle(read,new MockHttpServletResponse(),"").getBody();
        assertThat(afterTimeout.path("execution_status").asText()).isEqualTo("RUNNING");
        assertThat(afterTimeout.path("basic_focus_transition").path("status").asText()).isEqualTo("UNCONFIRMED");
        assertThat(((ObjectNode)api.handle(poll,new MockHttpServletResponse(),"").getBody()).path("commands").isEmpty()).isTrue();
        assertThat(api.handle(pauseAgain,new MockHttpServletResponse(),"{}").getStatusCode().value()).isEqualTo(409);
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(booleans={true,false})
    void automaticEndNeedsAnInstallationAndConfirmedElapsedTime(boolean elapsed) throws Exception {
        String sid=accepted(popupOnce(key)).path("session_id").asText(),startCommand=command();
        consume(claim());
        var observed=java.time.Instant.now();
        var report=request(false,null,id());
        report.setRequestURI("/api/v1/executors/"+executor+"/reports");
        var body=auth.obj("report_id",id(),"command_id",startCommand,"session_id",sid,"executor_id",executor,
            "desired_revision",1,"observed_at",observed.toString(),"result","APPLIED","intervals",java.util.List.of());
        assertThat(api.handle(report,new MockHttpServletResponse(),body.toString()).getStatusCode().value()).isEqualTo(200);
        String endPath="/api/v1/sessions/"+sid+"/end";
        String expiry=auth.obj("reason","TIME_LIMIT").toString();
        var webEnd=request(true,null,id());
        webEnd.setRequestURI(endPath);
        assertThat(api.handle(webEnd,new MockHttpServletResponse(),expiry).getStatusCode().value()).isEqualTo(403);
        var end=request(false,null,id());
        end.setRequestURI(endPath);
        assertThat(api.handle(end,new MockHttpServletResponse(),expiry).getStatusCode().value()).isEqualTo(202);
        assertThat(db.queryForObject("SELECT end_reason FROM focus_sessions",String.class)).isNull();
        assertThat(count("active_execution_locks")).isOne();
        var release=auth.json.readTree(db.queryForObject("SELECT payload FROM execution_commands WHERE kind='RELEASE_POLICY'",String.class));
        assertThat(release.path("reason").asText()).isEqualTo("TIME_LIMIT");
        assertThat(api.handle(webEnd,new MockHttpServletResponse(),"{}").getStatusCode().value()).isEqualTo(202);
        assertThat(count("execution_commands")).isEqualTo(2);

        var finishedAt=observed.plusSeconds(25*60);
        long reportedMs=elapsed?25*60000L:1000L;
        body.put("report_id",id()).put("command_id",release.path("command_id").asText()).put("desired_revision",2)
            .put("result","RELEASED").put("rollback_confirmed",true).put("observed_at",finishedAt.toString());
        body.putArray("intervals").add(auth.obj("interval_id",id(),"kind","RUN","start_at",observed.toString(),
            "end_at",observed.plusMillis(reportedMs).toString(),"duration_ms",reportedMs,"quality","CONFIRMED"));
        assertThat(api.handle(report,new MockHttpServletResponse(),body.toString()).getStatusCode().value()).isEqualTo(200);
        assertThat(db.queryForObject("SELECT end_reason FROM focus_sessions",String.class)).isEqualTo(elapsed?"TIME_LIMIT":null);
        assertThat(db.queryForObject("SELECT active_duration_ms FROM focus_sessions",Long.class)).isEqualTo(reportedMs);
        assertThat(count("active_execution_locks")).isZero();
    }

    @Test void realAppliedReportAllowsRunningReadbackPastStartDeadlineThenRealEndRefuses() throws Exception {
        String sid=accepted(popupOnce(key)).path("session_id").asText(),cmd=command();
        // Shorten the fixture's START window before consumption; the admitted command is immutable afterwards.
        var deadline=java.time.Instant.now().plusMillis(1400);
        ObjectNode c=(ObjectNode)auth.json.readTree(db.queryForObject("SELECT payload FROM execution_commands",String.class));
        c.put("execute_before",deadline.toString());
        db.update("UPDATE execution_commands SET payload=?,execute_before=?",c.toString(),java.sql.Timestamp.from(deadline));
        db.update("UPDATE browser_focus_apply_tickets SET expires_at=?",java.sql.Timestamp.from(deadline));
        var original=consume(claim());
        var report=request(false,null,key);report.setRequestURI("/api/v1/executors/"+executor+"/reports");
        var payload=auth.obj("report_id",id(),"command_id",cmd,"session_id",sid,"executor_id",executor,"desired_revision",1,
            "observed_at",java.time.Instant.now().toString(),"result","APPLIED","intervals",java.util.List.of());
        var ack=api.handle(report,new MockHttpServletResponse(),payload.toString());
        assertThat(ack.getStatusCode().value()).as(String.valueOf(ack.getBody())).isEqualTo(200);
        long wait=deadline.toEpochMilli()-System.currentTimeMillis()+10;
        if(wait>0)Thread.sleep(wait);
        assertThat(db.queryForObject("SELECT execution_status FROM focus_sessions",String.class)).isEqualTo("RUNNING");
        assertThat(db.queryForObject("SELECT status FROM execution_commands",String.class)).isEqualTo("ACKNOWLEDGED");
        var current=readback(cmd,sid);
        assertThat(current.getStatusCode().value()).as(String.valueOf(current.getBody())).isEqualTo(200);
        assertThat(current.getBody().toString()).isEqualTo(original.toString());
        var end=request(false,null,id());end.setRequestURI("/api/v1/sessions/"+sid+"/end");
        assertThat(api.handle(end,new MockHttpServletResponse(),"{}").getStatusCode().value()).isEqualTo(202);
        assertThat(readback(cmd,sid).getStatusCode().value()).isEqualTo(409);
        var accounts=new MemberAccounts(auth);
        var web=request(true,null,id());
        assertThatThrownBy(()->api.tx.execute(tx->accounts.logout(web,new MockHttpServletResponse()))).hasMessage("ACTIVE_EXECUTION_OR_LINK");
        var releaseReport=auth.obj("report_id",id(),"command_id",db.queryForObject("SELECT id FROM execution_commands WHERE kind='RELEASE_POLICY'",String.class),
            "session_id",sid,"executor_id",executor,"desired_revision",2,"observed_at",java.time.Instant.now().toString(),
            "result","RELEASED","rollback_confirmed",true,"intervals",java.util.List.of());
        var released=api.handle(report,new MockHttpServletResponse(),releaseReport.toString());
        assertThat(released.getStatusCode().value()).as(String.valueOf(released.getBody())).isEqualTo(200);
        api.tx.executeWithoutResult(tx->accounts.disconnect(auth.identity(report,true),executor));
        api.tx.executeWithoutResult(tx->accounts.logout(web,new MockHttpServletResponse()));
        assertThat(count("web_sessions")).isZero();
        assertThat(readback(cmd,sid).getStatusCode().value()).isEqualTo(401);
    }
    @Test void rotationInSameAuthFamilyCanReadButNewLinkedFamilyCannotReuseOriginal() {
        String sid=accepted(popupOnce(key)).path("session_id").asText(),cmd=command();
        var original=consume(claim());
        var rotated=api.tx.execute(tx->auth.refresh(auth.obj("refresh_token","test-refresh")));
        var req=ticketRequest("readback",cmd);req.removeHeader("Authorization");req.addHeader("Authorization","Bearer "+rotated.path("access_token").asText());
        var body=auth.obj("session_id",sid).toString();
        assertThat(api.handle(req,new MockHttpServletResponse(),body).getBody().toString()).isEqualTo(original.toString());
        var linked=api.tx.execute(tx->auth.mint(executor,1,id(),7));
        req.removeHeader("Authorization");req.addHeader("Authorization","Bearer "+linked.path("access_token").asText());
        assertThat(api.handle(req,new MockHttpServletResponse(),body).getStatusCode().value()).isEqualTo(409);
    }
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={
        "UPDATE browser_focus_apply_tickets SET expires_at=DATEADD('SECOND',-1,CURRENT_TIMESTAMP)",
        "UPDATE extension_tokens SET revoked_at=CURRENT_TIMESTAMP",
        "UPDATE extension_tokens SET family_id='reconnected-family'",
        "UPDATE extension_installations SET current_user_id=2",
        "UPDATE users SET auth_version=8 WHERE id=1",
        "UPDATE active_execution_locks SET revision=2",
        "UPDATE browser_focus_apply_tickets SET consumed_original_sha256='bad'",
        "UPDATE execution_commands SET status='SUPERSEDED'"})
    void readbackFailsWhenOriginalConnectionCommandOrOwnerIsLost(String change) {
        String sid=accepted(popupOnce(key)).path("session_id").asText(),cmd=command();
        consume(claim());db.update(change);
        assertThat(readback(cmd,sid).getStatusCode().isError()).isTrue();
    }
    @Test void tamperingConsistentCurrentCommandAndSnapshotStillCannotRewriteOriginalReceipt() throws Exception {
        String sid=accepted(popupOnce(key)).path("session_id").asText(),cmd=command();consume(claim());
        var c=(ObjectNode)auth.json.readTree(db.queryForObject("SELECT payload FROM execution_commands",String.class));
        var snap=(ObjectNode)c.path("snapshot");snap.put("source_version",999);
        db.update("UPDATE execution_commands SET payload=?",c.toString());
        db.update("UPDATE policy_snapshots SET payload=?",snap.toString());
        assertThat(readback(cmd,sid).getStatusCode().value()).isEqualTo(409);
    }
    @Test void wrongCommandCannotBurnTicketAndCallerMustOwnInstallation() {
        accepted(request(true,webMode,key));var nonce=claim();
        assertThat(ticket("consume",id(),auth.obj("nonce",nonce).toString()).getStatusCode().value()).isEqualTo(409);
        var wrong=ticketRequest("claim",command());wrong.removeHeader("X-Installation-Proof");
        assertThat(api.handle(wrong,new MockHttpServletResponse(),"{}").getStatusCode().value()).isEqualTo(401);
        wrong=ticketRequest("claim",command());wrong.setRequestURI(wrong.getRequestURI().replace(executor,id()));
        assertThat(api.handle(wrong,new MockHttpServletResponse(),"{}").getStatusCode().value()).isEqualTo(403);
        assertThat(consume(nonce).path("command_id").asText()).isEqualTo(command());
    }
    @Test void immutableOriginalContainsCoreFieldsAndMatchesCommandEvidence() throws Exception {
        var started=accepted(popupOnce(key));
        var original=consume(claim());
        var commandBody=auth.json.readTree(db.queryForObject("SELECT payload FROM execution_commands",String.class));
        assertThat(original.path("original_id").asText()).isEqualTo(db.queryForObject("SELECT original_id FROM browser_focus_apply_tickets",String.class));
        assertThat(original.path("server_url").asText()).isEqualTo(origin+"/api/v1");
        assertThat(original.path("purpose").asText()).isEqualTo("FOCUS_SESSION");
        assertThat(original.path("initiation").asText()).isEqualTo("POPUP_START");
        assertThat(original.path("extension_id").asText()).isEqualTo(popupOrigin.substring("chrome-extension://".length()));
        assertThat(original.path("installation_id").asText()).isEqualTo(executor);
        assertThat(original.path("execute_before")).isEqualTo(commandBody.path("execute_before"));
        assertThat(original.path("session_id")).isEqualTo(started.path("session_id"));
        for(String field:java.util.List.of("browser_owned","service_owned","profile_owned"))assertThat(original.path(field).asBoolean(true)).isFalse();
        assertThat(original.path("command_sha256").asText()).isEqualTo(BrowserFocusCanonical.digest(commandBody));
        assertThat(original.path("snapshot_sha256").asText()).isEqualTo(BrowserFocusCanonical.digest(commandBody.path("snapshot")));
    }
    @Test void javascriptCanonicalDigestIncludesIndexOrderingUnicodeEscapesAndSafeIntegerFence() {
        String label="한글"+(char)11+(char)31+"\t\n\"\\"+Character.toString(0x1f600)+(char)0xd800;
        var vector=auth.obj("name",label,"2",2,"01",1,"10",10,"0",0,"4294967295",7);
        vector.putArray("arr").addNull().add(true).add(9007199254740991L);
        assertThat(BrowserFocusCanonical.digest(vector)).isEqualTo("95510c1e0471a0cdc966ed62203e888d473e0f50ba3bdc8417efad3035262e7a");
        vector.put("unsupported",9007199254740992L);
        assertThatThrownBy(()->BrowserFocusCanonical.digest(vector)).hasMessage("UNSUPPORTED_FOCUS_CANONICAL_VALUE");
    }
    @Test void explicitPopupIntentIsSingleSessionRequiresBothCredentialsAndExactDeployment() {
        var r=popupOnce(key);r.removeHeader("X-Installation-Proof");rejected(r,"INVALID_INSTALLATION");
        r=popupOnce(key);r.removeHeader("Origin");r.addHeader("Origin","chrome-extension://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");rejected(r,"FOCUS_POPUP_ORIGIN_MISMATCH");
        r=popupOnce(key);r.setServerPort(18447);rejected(r,"FOCUS_POPUP_ORIGIN_MISMATCH");
        r=popupOnce(key);r.removeHeader("Authorization");rejected(r,"UNAUTHENTICATED");
        var result=accepted(popupOnce(key));assertThat(accepted(popupOnce(key)).toString()).isEqualTo(result.toString());
        assertThat(consume(claim()).path("session_id").asText()).isEqualTo(result.path("session_id").asText());
        rejected(request(false,popupMode,id()),"INVALID_FOCUS_PURPOSE");
    }

    @Test void authenticatedWebStartIsForExactlyTheSessionAndDoesNotAuthorizePopup() {
        var web=request(true,webMode,key);
        var response=accepted(web);
        assertThat(accepted(web).toString()).isEqualTo(response.toString());
        assertThat(response.has("nonce")).isFalse();
        String nonce=claim();
        assertThat(claim()).isEqualTo(nonce);
        var observation=consume(nonce);
        assertThat(observation.path("session_id")).isEqualTo(response.path("session_id"));
        assertThat(observation.path("policy_snapshot_id")).isEqualTo(response.path("policy_snapshot_id"));
        assertThat(observation.path("command_id").asText()).isEqualTo(command());
        assertThat(ticket("claim",command(),"{}").getStatusCode().value()).isEqualTo(409);
        rejected(request(false,popupMode,id()),"INVALID_FOCUS_PURPOSE");
        assertThat(count("focus_sessions")).isOne();
    }
    @Test void onlyAuthenticatedExplicitWebIntentCanIssue() {
        var web=request(true,webMode,key);web.removeHeader("X-CSRF-Token");rejected(web,"CSRF_REJECTED");
        web=request(true,webMode,key);web.removeHeader("Origin");rejected(web,"CSRF_REJECTED");
        web=request(true,webMode,key);web.setCookies();rejected(web,"UNAUTHENTICATED");
        rejected(request(false,webMode,key),"INVALID_FOCUS_PURPOSE");
        rejected(request(true,popupMode,key),"INVALID_FOCUS_PURPOSE");
        rejected(request(false,popupMode,key),"INVALID_FOCUS_PURPOSE");
        assertThat(count("focus_sessions")).isZero();assertThat(count("browser_focus_apply_tickets")).isZero();
    }
    @Test void ordinaryStartCannotBeUpgradedByReplayingItsKey() {
        accepted(request(true,null,key));
        rejected(request(true,webMode,key),"FOCUS_START_SCOPE_CONFLICT");
        assertThat(count("browser_focus_apply_tickets")).isZero();
    }
    @Test void bothBrowserStartsRollBackForEnabledFeaturesAndNativeOrDomContracts() {
        for(boolean web:java.util.List.of(false,true)){
            for(String mode:java.util.List.of("NR","DP","FEATURE")){
                var req=web?request(true,webMode,id()):popupOnce(id());
                var body=auth.obj("executor_id",executor,"duration_minutes",25);
                if("FEATURE".equals(mode)){
                    db.update("UPDATE sites SET canonical_host='youtube.com'");
                    db.update("INSERT INTO site_feature_policies SELECT id,'YOUTUBE_SHORTS',true FROM sites");
                }else{
                    body.put("native_transition_contract","NR01_1");
                    if("DP".equals(mode))body.put("dom_transition_contract","DP01_1");
                }
                var response=api.handle(req,new MockHttpServletResponse(),body.toString());
                assertThat(response.getStatusCode().value()).isEqualTo(422);
                assertThat(((ObjectNode)response.getBody()).path("error").path("code").asText()).isEqualTo("UNSUPPORTED_POLICY");
                for(String table:java.util.List.of("browser_focus_apply_tickets","focus_sessions","active_execution_locks","idempotency_keys"))assertThat(count(table)).as(table).isZero();
                db.update("DELETE FROM site_feature_policies");
            }
        }
        var legacy=request(true,null,id());
        assertThat(api.handle(legacy,new MockHttpServletResponse(),auth.obj("executor_id",executor,"duration_minutes",25,"native_transition_contract","NR01_1").toString()).getStatusCode().value()).isEqualTo(202);
        assertThat(count("browser_focus_apply_tickets")).isZero();
    }
    @Test void ambiguityDoesNotCreateAWebSessionIntent() {
        db.update("INSERT INTO extension_tokens(id,executor_id,user_id,access_hash,refresh_hash,family_id,expires_at,access_expires_at,auth_version) VALUES(?,?,1,?,?,?,?,?,7)",id(),executor,hash("other"),hash("other-refresh"),id(),after(3600),after(300));
        rejected(request(true,webMode,key),"FOCUS_EXECUTOR_TOKEN_NOT_UNIQUE");
        assertThat(count("focus_sessions")).isZero();
    }
    @Test void ticketWriteFailureRollsBackRealStartAndSameKeyCanRetry() {
        db.execute("ALTER TABLE browser_focus_apply_tickets ADD CONSTRAINT inject_failure CHECK(mode='NONE')");
        rejected(request(true,webMode,key),"TRANSACTION_REJECTED");
        for(String name:java.util.List.of("execution_commands","focus_sessions","policy_snapshots","operations","active_execution_locks","idempotency_keys","browser_focus_apply_tickets"))
            assertThat(count(name)).as(name).isZero();
        db.execute("ALTER TABLE browser_focus_apply_tickets DROP CONSTRAINT inject_failure");
        accepted(request(true,webMode,key));
    }
    @Test void concurrentWebStartAndLostResponseReplayReturnOneIdentity() throws Exception {
        var threads=Executors.newFixedThreadPool(2);var go=new CyclicBarrier(2);
        try {
            Callable<ObjectNode> attempt=()->{go.await(5,TimeUnit.SECONDS);return accepted(request(true,webMode,key));};
            var a=threads.submit(attempt);var b=threads.submit(attempt);
            assertThat(a.get(8,TimeUnit.SECONDS).toString()).isEqualTo(b.get(8,TimeUnit.SECONDS).toString());
            assertThat(count("browser_focus_apply_tickets")).isOne();assertThat(count("active_execution_locks")).isOne();
        } finally {threads.shutdownNow();}
    }
}
