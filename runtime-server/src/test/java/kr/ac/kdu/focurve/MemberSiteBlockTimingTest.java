package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.sql.Connection;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.transaction.support.TransactionTemplate;
import static org.assertj.core.api.Assertions.*;

class MemberSiteBlockTimingTest {
    final MemberAuth.Identity owner = new MemberAuth.Identity(1L, null);
    MemberSites sites;
    MemberAuth auth;
    JdbcTemplate db;
    TransactionTemplate transactions;
    Connection keepAlive;

    @BeforeEach void open() throws Exception {
        var ds = new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID()
            + ";MODE=MySQL;DATABASE_TO_LOWER=TRUE;LOCK_TIMEOUT=5000", "sa", "");
        keepAlive = ds.getConnection();
        db = new JdbcTemplate(ds);
        db.execute("CREATE TABLE users(id BIGINT PRIMARY KEY)");
        db.update("INSERT INTO users VALUES(1),(2)");
        new ResourceDatabasePopulator(new ClassPathResource("db/migration/V3__member_policy.sql")).execute(ds);
        db.update("INSERT INTO sites(user_id,canonical_host,display_name,include_subdomains,purpose,access_policy,version,created_at,updated_at)"
            + " VALUES(1,'example.org','legacy',TRUE,'DISTRACTION','BLOCK',1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)");
        new ResourceDatabasePopulator(new ClassPathResource("db/migration/V11__site_block_timing.sql")).execute(ds);
        auth = new MemberAuth(db,new ObjectMapper(),"https://localhost:18447",
            Base64.getEncoder().encodeToString(new byte[32]),"chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/popup/popup.html");
        sites = new MemberSites(auth, new MemberExecution(auth, auth.json));
        sites.timingStorage = true;
        transactions = new TransactionTemplate(new DataSourceTransactionManager(ds));
    }

    @AfterEach void close() throws Exception { if (keepAlive != null) keepAlive.close(); }

    ObjectNode write(String id, ObjectNode patch, String version) {
        return transactions.execute(s -> sites.write(owner, id, patch, version));
    }
    ObjectNode create(String host) {
        return auth.obj("url",host,"display_name",host,"purpose","DISTRACTION","access_policy","BLOCK");
    }
    @Test void disabledContractStillWritesOnTheOriginalSchemaAndRejectsNewScope() {
        sites.timingStorage = false;
        db.execute("ALTER TABLE sites DROP CONSTRAINT chk_sites_block_timing");
        db.execute("ALTER TABLE sites DROP COLUMN block_timing");
        assertThat(write(null,create("new.example"),null).has("block_timing")).isFalse();
        assertThat(write("1",auth.obj("display_name","renamed"),"\"1\"").has("block_timing")).isFalse();
        assertThatThrownBy(()->write("1",auth.obj("block_timing","ALWAYS"),"\"2\"")).hasMessage("UNSUPPORTED_POLICY");
        assertThat(sites.get(owner,"1").path("version").asInt()).isEqualTo(2);
    }

    @Test void disablingScopeStoragePreservesAlwaysOnRenameAndClearsItWhenAllowing() {
        write("1",auth.obj("block_timing","ALWAYS"),"\"1\"");
        sites.timingStorage = false;
        assertThat(write("1",auth.obj("display_name","renamed"),"\"2\"").path("block_timing").asText()).isEqualTo("ALWAYS");
        assertThat(write("1",auth.obj("access_policy","RECORD"),"\"3\"").has("block_timing")).isFalse();
        assertThat(db.queryForObject("SELECT block_timing FROM sites WHERE id=1",String.class)).isNull();
    }

    @Test void legacyGetListAndOmittedCreateDefaultToFocus() {
        assertThat(sites.get(owner,"1").path("block_timing").asText()).isEqualTo("FOCUS");
        assertThat(sites.list(owner,Map.of()).path("items").get(0).path("block_timing").asText()).isEqualTo("FOCUS");
        assertThat(write(null,create("new.example"),null).path("block_timing").asText()).isEqualTo("FOCUS");
    }
    @Test void patchPreservesTimingUnlessPolicyLeavesBlock() {
        assertThat(write("1",auth.obj("block_timing","ALWAYS"),"\"1\"").path("block_timing").asText()).isEqualTo("ALWAYS");
        assertThat(write("1",auth.obj("display_name","rename"),"\"2\"").path("block_timing").asText()).isEqualTo("ALWAYS");
        assertThat(sites.list(owner,Map.of()).path("items").get(0).path("block_timing").asText()).isEqualTo("ALWAYS");
        assertThat(write("1",auth.obj("access_policy","RECORD"),"\"3\"").has("block_timing")).isFalse();
        assertThat(db.queryForObject("SELECT block_timing FROM sites WHERE id=1",String.class)).isNull();
        assertThat(write("1",auth.obj("access_policy","BLOCK"),"\"4\"").path("block_timing").asText()).isEqualTo("FOCUS");
    }
    @Test void invalidValuesAndOtherOwnersCannotChangeTiming() {
        for(Object value:List.of("OTHER","",true,1)) {
            assertThatThrownBy(()->write("1",auth.obj("block_timing",value),"\"1\"")).hasMessage("VALIDATION_FAILED");
        }
        assertThatThrownBy(()->write("1",auth.obj("block_timing",null),"\"1\"")).hasMessage("VALIDATION_FAILED");
        assertThatThrownBy(()->write("1",auth.obj("purpose","GENERAL","access_policy","ALLOW","block_timing","FOCUS"),"\"1\""))
            .hasMessage("INVALID_POLICY_COMBINATION");
        var other = new MemberAuth.Identity(2L,null);
        assertThatThrownBy(()->transactions.execute(s->sites.write(other,"1",auth.obj("block_timing","ALWAYS"),"\"1\"")))
            .hasMessage("SITE_NOT_FOUND");
        assertThat(sites.get(owner,"1").path("version").asInt()).isEqualTo(1);
    }
    @Test void deleteAndRecreateDoesNotRevivePreviousAlways() {
        String id = write(null,create("other.example").put("block_timing","ALWAYS"),null).path("site_id").asText();
        transactions.execute(s->sites.delete(owner,id,"\"1\""));
        assertThatThrownBy(()->sites.get(owner,id)).hasMessage("SITE_NOT_FOUND");
        var revived = write(null,create("other.example"),null);
        assertThat(revived.path("site_id").asText()).isEqualTo(id);
        assertThat(revived.path("block_timing").asText()).isEqualTo("FOCUS");
        assertThat(revived.path("version").asInt()).isEqualTo(3);
    }
    private String prepareSessionStore() throws Exception {
        var tables = List.of("extension_installations","policy_snapshots","focus_sessions","active_execution_locks",
            "execution_commands","operations","idempotency_keys");
        var migration = new ClassPathResource("db/migration/V2__member_execution.sql");
        for (var line : migration.getContentAsString(java.nio.charset.StandardCharsets.UTF_8).split("\n")) {
            if (tables.stream().anyMatch(table -> line.startsWith("CREATE TABLE " + table + "("))) {
                // H2 JSON columns return byte[]; MySQL JDBC returns JSON text to MemberExecution.
                db.execute(line.strip().replace(" JSON ", " VARCHAR(100000) "));
            }
        }
        for (var column : List.of("source VARCHAR(16)", "origin VARCHAR(16)", "record_status VARCHAR(24)",
                "active_duration_ms BIGINT", "overrun_ms BIGINT", "version BIGINT", "started_at TIMESTAMP",
                "planned_end_at TIMESTAMP", "ended_at TIMESTAMP", "policy_released_at TIMESTAMP",
                "end_reason VARCHAR(40)", "last_error_code VARCHAR(80)")) db.execute("ALTER TABLE focus_sessions ADD " + column);
        db.execute(new ClassPathResource("db/migration/V19__focus_executor_retirements.sql")
                .getContentAsString(java.nio.charset.StandardCharsets.UTF_8));
        db.execute("ALTER TABLE content_policies ALTER COLUMN payload VARCHAR(100000) NOT NULL");
        db.update("INSERT INTO content_policies VALUES(1,1,'{}',CURRENT_TIMESTAMP)");
        String ex = UUID.randomUUID().toString();
        db.update("INSERT INTO extension_installations(id,current_user_id,proof_hash,client_version) VALUES(?,1,?,'fixture')",ex,"a".repeat(64));
        return ex;
    }
    private ObjectNode start(MemberExecution engine, String ex, String key) {
        return engine.start(owner,auth.obj("executor_id",ex,"duration_minutes",25),key);
    }
    @Test void mixedAlwaysRejectsSessionStartAtomically() throws Exception {
        var ex = prepareSessionStore();
        var engine = new MemberExecution(auth, auth.json);
        write(null,create("another.example").put("block_timing","ALWAYS"),null);
        var key = UUID.randomUUID().toString();
        assertThatThrownBy(() -> transactions.execute(status -> {
            db.update("UPDATE sites SET display_name='rollback sentinel' WHERE id=1");
            return start(engine,ex,key);
        })).isInstanceOfSatisfying(MemberAuth.Failure.class, error -> {
            assertThat(error.status).isEqualTo(422);
            assertThat(error.code).isEqualTo("UNSUPPORTED_POLICY");
        });
        assertThat(sites.get(owner,"1").path("display_name").asText()).isEqualTo("legacy");
        for (var table : List.of("policy_snapshots","focus_sessions","execution_commands","operations","active_execution_locks","idempotency_keys"))
            assertThat(db.queryForObject("SELECT COUNT(*) FROM "+table,Integer.class)).as(table).isZero();
        // Same key succeeds after the unsupported policy is removed. No rejection was cached as success.
        db.update("UPDATE sites SET deleted_at=CURRENT_TIMESTAMP WHERE canonical_host='another.example'");
        assertThat(transactions.execute(status -> start(engine,ex,key)).path("execution_status").asText()).isEqualTo("STARTING");
    }
    @Test void historicalSnapshotAndIssuedCommandStayFrozenAfterTimingEdit() throws Exception {
        String ex = prepareSessionStore(), key = UUID.randomUUID().toString();
        var engine = new MemberExecution(auth,auth.json);
        // A legacy BLOCK (NULL) and an explicitly FOCUS BLOCK both use the original snapshot wire.
        write(null,create("child.example").put("block_timing","FOCUS"),null);
        var started = transactions.execute(status -> start(engine,ex,key));
        var before = db.queryForMap("SELECT payload,payload_hash FROM policy_snapshots WHERE id=?",started.path("policy_snapshot_id").asText());
        String command = db.queryForObject("SELECT payload FROM execution_commands",String.class);
        var snapshot = auth.json.readTree((String)before.get("payload"));
        assertThat(snapshot.path("sites").size()).isEqualTo(2);
        snapshot.path("sites").forEach(site -> {
            assertThat(site.path("access_policy").asText()).isEqualTo("BLOCK");
            assertThat(site.has("block_timing")).isFalse();
        });
        assertThat(auth.json.readTree(command).path("snapshot")).isEqualTo(snapshot);
        write("1",auth.obj("block_timing","ALWAYS"),"\"1\"");
        assertThatThrownBy(() -> transactions.execute(status -> engine.snapshot(owner,ex))).hasMessage("UNSUPPORTED_POLICY");
        assertThat(transactions.execute(status -> start(engine,ex,key)).path("session_id")).isEqualTo(started.path("session_id"));
        assertThat(db.queryForMap("SELECT payload,payload_hash FROM policy_snapshots")).isEqualTo(before);
        assertThat(db.queryForObject("SELECT payload FROM execution_commands",String.class)).isEqualTo(command);
    }
    @Test void concurrentUpdatesUsingOneVersionHaveOneWinner() throws Exception {
        var barrier = new CyclicBarrier(2);
        var threads = Executors.newFixedThreadPool(2);
        try {
            Callable<String> update = () -> {
                barrier.await(5,TimeUnit.SECONDS);
                try { return write("1",auth.obj("block_timing","ALWAYS"),"\"1\"").path("block_timing").asText(); }
                catch(MemberAuth.Failure error) { return error.getMessage(); }
            };
            var first = threads.submit(update);
            var second = threads.submit(update);
            assertThat(List.of(first.get(8,TimeUnit.SECONDS),second.get(8,TimeUnit.SECONDS)))
                .containsExactlyInAnyOrder("ALWAYS","VERSION_CONFLICT");
            assertThat(sites.get(owner,"1").path("version").asInt()).isEqualTo(2);
        } finally { threads.shutdownNow(); }
    }
}
