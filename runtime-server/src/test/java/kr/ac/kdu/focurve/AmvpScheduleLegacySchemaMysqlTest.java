package kr.ac.kdu.focurve;

import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import static org.assertj.core.api.Assertions.*;

@EnabledIfEnvironmentVariable(named="FOCURVE_AMVP_LEGACY_SCHEDULE_TESTS", matches="1")
@EnabledIfEnvironmentVariable(named="FOCURVE_AMVP_TEST_URL", matches="jdbc:mysql://127\\.0\\.0\\.1:[0-9]+/amvp_test_[a-f0-9]+.*")
class AmvpScheduleLegacySchemaMysqlTest {
    private static final String HISTORY = "flyway_schedule_bridge_history";
    private DriverManagerDataSource source;
    private JdbcTemplate db;
    private final String binding = UUID.randomUUID().toString();
    private final String executor = UUID.randomUUID().toString();
    private final String schedule = UUID.randomUUID().toString();

    @BeforeEach void createIsolatedSchema() {
        String url = System.getenv("FOCURVE_AMVP_TEST_URL");
        assertThat(url).doesNotContain(":57815/", ":57814/");
        String user = System.getenv("FOCURVE_AMVP_TEST_USER");
        String password = System.getenv("FOCURVE_AMVP_TEST_PASSWORD");
        var bootstrap = new JdbcTemplate(new DriverManagerDataSource(url, user, password));
        String original = bootstrap.queryForObject("SELECT DATABASE()", String.class);
        assertThat(original).matches("amvp_test_[0-9a-f]+");
        String name = "amvp_test_" + UUID.randomUUID().toString().replace("-", "");
        bootstrap.execute("CREATE DATABASE " + name + " CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci");
        source = new DriverManagerDataSource(url.replace("/" + original, "/" + name), user, password);
        db = new JdbcTemplate(source);
        assertThat(db.queryForObject("SELECT DATABASE()", String.class)).isEqualTo(name);
    }

    private void parents(String bindingType, String executorType, String numberType) {
        db.execute("CREATE TABLE users (id " + numberType + " PRIMARY KEY)");
        db.execute("CREATE TABLE focus_sessions (id " + numberType + " PRIMARY KEY)");
        db.execute("CREATE TABLE amvp_owner_bindings (binding_id " + bindingType + ", executor_id "
            + executorType + ", PRIMARY KEY(binding_id,executor_id))");
        db.update("INSERT INTO users VALUES (8)");
        db.update("INSERT INTO focus_sessions VALUES (9)");
        db.update("INSERT INTO amvp_owner_bindings VALUES (?,?)", binding, executor);
    }

    private void legacyParents() {
        parents("CHAR(36) CHARACTER SET ascii COLLATE ascii_bin",
            "CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci", "BIGINT");
    }

    private void originalMigration() {
        Flyway.configure().dataSource(source).locations("classpath:db/schedule-bridge")
            .table(HISTORY).baselineOnMigrate(true).baselineVersion("0").load().migrate();
    }

    private void reproduce() {
        legacyParents();
        assertThatThrownBy(this::originalMigration).hasStackTraceContaining("executor_id")
            .hasStackTraceContaining("incompatible");
        assertThat(failedRows()).isEqualTo(1);
        assertThat(db.queryForObject("SELECT checksum FROM " + HISTORY + " WHERE version='1'", Integer.class))
            .isEqualTo(1851947999);
    }

    private int failedRows() {
        return db.queryForObject("SELECT COUNT(*) FROM " + HISTORY + " WHERE success=0", Integer.class);
    }

    private String column(String table, String name, String field) {
        return db.queryForObject("SELECT " + field + " FROM information_schema.columns "
            + "WHERE table_schema=DATABASE() AND table_name=? AND column_name=?", String.class, table, name);
    }

    private void addSchedule() {
        db.update("INSERT INTO schedules (id,owner_binding_id,user_id,executor_id,name,weekdays,start_local,"
            + "timezone,duration_minutes,enabled,version,created_at,updated_at) "
            + "VALUES (?,?,8,?,'keep me',JSON_ARRAY(1),'12:00','Asia/Seoul',20,1,1,NOW(),NOW())",
            schedule, binding, executor);
        db.update("INSERT INTO schedule_occurrences (id,schedule_id,schedule_version,scheduled_start_at,"
            + "scheduled_end_at,status,session_id) VALUES (?,?,1,NOW(),DATE_ADD(NOW(), INTERVAL 20 MINUTE),'PENDING',9)",
            UUID.randomUUID().toString(), schedule);
    }

    @Test void restoresOnlyTheFailedOriginalAndKeepsRowsAndForeignKeysAfterSecondStartup() {
        reproduce();
        AmvpScheduleSchema.migrate(source);
        assertThat(failedRows()).isZero();
        assertThat(column("schedules", "executor_id", "collation_name")).isEqualTo("utf8mb4_general_ci");
        addSchedule();
        assertThatThrownBy(() -> db.update("UPDATE schedules SET executor_id=? WHERE id=?",
            UUID.randomUUID().toString(), schedule)).hasStackTraceContaining("foreign key");
        AmvpScheduleSchema.migrate(source);
        assertThat(db.queryForObject("SELECT name FROM schedules WHERE id=?", String.class, schedule)).isEqualTo("keep me");
        assertThat(db.queryForObject("SELECT session_id FROM schedule_occurrences WHERE schedule_id=?", Long.class, schedule)).isEqualTo(9L);
        assertThat(db.queryForObject("SELECT checksum FROM " + HISTORY + " WHERE version='1' AND success=1", Integer.class))
            .isEqualTo(1851947999);
    }

    @Test void freshMixedParentTypesAndUnsignedReferencesWork() {
        parents("VARCHAR(36) CHARACTER SET latin1 COLLATE latin1_bin",
            "CHAR(36) CHARACTER SET ascii COLLATE ascii_general_ci", "BIGINT UNSIGNED");
        AmvpScheduleSchema.migrate(source);
        assertThat(column("schedules", "owner_binding_id", "column_type")).isEqualTo("varchar(36)");
        assertThat(column("schedules", "owner_binding_id", "collation_name")).isEqualTo("latin1_bin");
        assertThat(column("schedules", "executor_id", "collation_name")).isEqualTo("ascii_general_ci");
        assertThat(column("schedules", "user_id", "column_type")).isEqualTo("bigint unsigned");
        assertThat(column("schedule_occurrences", "session_id", "column_type")).isEqualTo("bigint unsigned");
        addSchedule();
    }

    @Test void refusesUnknownFailureAndRetainsHistory() {
        reproduce();
        db.update("UPDATE " + HISTORY + " SET checksum=12345 WHERE version='1'");
        assertThatThrownBy(() -> AmvpScheduleSchema.migrate(source)).hasMessageContaining("preserved");
        assertThat(failedRows()).isEqualTo(1);
        assertThat(db.queryForObject("SELECT checksum FROM " + HISTORY + " WHERE version='1'", Integer.class)).isEqualTo(12345);
        assertThat(db.queryForObject("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='schedules'", Integer.class)).isZero();
    }

    @Test void refusesPartialUnrecognizedSchemaWithoutRemovingItsData() {
        reproduce();
        db.execute("CREATE TABLE schedules (marker VARCHAR(40))");
        db.update("INSERT INTO schedules VALUES ('preexisting')");
        assertThatThrownBy(() -> AmvpScheduleSchema.migrate(source)).hasMessageContaining("preserved");
        assertThat(failedRows()).isEqualTo(1);
        assertThat(db.queryForObject("SELECT marker FROM schedules", String.class)).isEqualTo("preexisting");
    }

    @Test void doesNotRealignSuccessfulChecksum() {
        legacyParents();
        AmvpScheduleSchema.migrate(source);
        addSchedule();
        db.update("UPDATE " + HISTORY + " SET checksum=12345 WHERE version='1'");
        assertThatThrownBy(() -> AmvpScheduleSchema.migrate(source)).hasStackTraceContaining("checksum mismatch");
        assertThat(db.queryForObject("SELECT checksum FROM " + HISTORY + " WHERE version='1'", Integer.class)).isEqualTo(12345);
        assertThat(db.queryForObject("SELECT name FROM schedules WHERE id=?", String.class, schedule)).isEqualTo("keep me");
    }

    @Test void priorSuccessfulOriginalValidationPreservesExistingSchedule() {
        parents("CHAR(36) CHARACTER SET ascii COLLATE ascii_bin",
            "CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin", "BIGINT");
        originalMigration();
        addSchedule();
        AmvpScheduleSchema.migrate(source);
        assertThat(db.queryForObject("SELECT name FROM schedules WHERE id=?", String.class, schedule)).isEqualTo("keep me");
    }
}