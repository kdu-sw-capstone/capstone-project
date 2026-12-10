package kr.ac.kdu.focurve;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.sql.SQLException;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.sql.init.dependency.DependsOnDatabaseInitialization;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.jdbc.datasource.init.ScriptUtils;

@Configuration(proxyBeanMethods=false)
@Profile("member-runtime | local-integration")
@ConditionalOnProperty(name={"focurve.additional.runtime-bridge.enabled",
    "focurve.additional.runtime-bridge.migrate-schedules"}, havingValue="true")
@DependsOnDatabaseInitialization
class AmvpScheduleSchema {
    private static final String HISTORY = "flyway_schedule_bridge_history";
    private static final String SCRIPT = "V1__schedule_actor.sql";
    // The Flyway checksum of the originally shipped V1. Successful installations retain it.
    private static final int V1_CHECKSUM = 1851947999;
    private static final String LOCK = "CONCAT('focurve.schedule.', LEFT(SHA2(DATABASE(), 256), 32))";

    AmvpScheduleSchema(MemberAuth auth, AmvpBridgeSupport.CapabilitySource source) {
        migrate(auth.db.getDataSource());
    }

    static void migrate(DataSource dataSource) {
        var flyway = Flyway.configure().dataSource(dataSource).locations("classpath:db/schedule-bridge")
            .table(HISTORY).baselineOnMigrate(true).baselineVersion("0")
            .failOnMissingLocations(true).cleanDisabled(true).load();
        try (var connection = dataSource.getConnection()) {
            var db = new JdbcTemplate(new SingleConnectionDataSource(connection, true));
            if (!Integer.valueOf(1).equals(db.queryForObject("SELECT GET_LOCK(" + LOCK + ", 30)", Integer.class))) {
                throw new IllegalStateException("Schedule schema migration is busy");
            }
            try {
                boolean historyExists = tableExists(db, HISTORY);
                boolean applied = historyExists && count(db, "WHERE version='1' AND success=1") > 0;
                if (!applied) {
                    boolean failed = historyExists && count(db, "WHERE success=0") > 0;
                    if (failed && !onlyOriginalFailedCreate(db)) {
                        throw new IllegalStateException("Unexpected failed schedule migration; existing history was preserved");
                    }
                    String original = new ClassPathResource("db/schedule-bridge/" + SCRIPT)
                        .getContentAsString(StandardCharsets.UTF_8);
                    String compatible = adaptForeignColumns(db, original);
                    if (!compatible.equals(original)) {
                        if (failed) {
                            // A failed first CREATE leaves neither actor table. Any other failure
                            // or unknown history must keep its normal Flyway validation error.
                            if (compatible.substring(0, compatible.indexOf(") ENGINE=InnoDB;")).equals(
                                    original.substring(0, original.indexOf(") ENGINE=InnoDB;")))) {
                                throw new IllegalStateException("Unexpected failed schedule migration; existing history was preserved");
                            }
                            flyway.repair();
                        }
                        // Use the shipped schema, changing only FK column declarations on new
                        // tables. IF NOT EXISTS preserves pre-Flyway data and both SELECTs validate it.
                        ScriptUtils.executeSqlScript(connection,
                            new ByteArrayResource(compatible.getBytes(StandardCharsets.UTF_8)));
                    }
                }
                // The unchanged V1 is still recorded and validated by Flyway on every startup.
                flyway.migrate();
            } finally {
                db.queryForObject("SELECT RELEASE_LOCK(" + LOCK + ")", Integer.class);
            }
        } catch (SQLException | IOException e) {
            throw new IllegalStateException("Could not initialize the schedule schema", e);
        }
    }

    private static boolean tableExists(JdbcTemplate db, String table) {
        return db.queryForObject("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name=?",
            Integer.class, table) == 1;
    }

    private static int count(JdbcTemplate db, String condition, Object... args) {
        return db.queryForObject("SELECT COUNT(*) FROM " + HISTORY + " " + condition, Integer.class, args);
    }

    private static boolean onlyOriginalFailedCreate(JdbcTemplate db) {
        if (tableExists(db, "schedules") || tableExists(db, "schedule_occurrences")) return false;
        int exactFailure = count(db, "WHERE version='1' AND type='SQL' AND description='schedule actor' "
            + "AND script=? AND checksum=? AND success=0", SCRIPT, V1_CHECKSUM);
        int baselines = count(db, "WHERE version='0' AND type='BASELINE' AND checksum IS NULL AND success=1");
        return exactFailure == 1 && baselines <= 1 && count(db, "") == baselines + 1;
    }

    private static String adaptForeignColumns(JdbcTemplate db, String sql) {
        String asciiId = "CHAR(36) COLLATE ascii_bin";
        String executorId = "CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin";
        sql = adaptColumn(db, sql, "owner_binding_id", asciiId, "amvp_owner_bindings", "binding_id", true);
        sql = adaptColumn(db, sql, "executor_id", executorId, "amvp_owner_bindings", "executor_id", true);
        sql = adaptColumn(db, sql, "user_id", "BIGINT", "users", "id", false);
        sql = adaptColumn(db, sql, "session_id", "BIGINT", "focus_sessions", "id", false);
        if (tableExists(db, "schedules")) {
            sql = adaptColumn(db, sql, "schedule_id", asciiId, "schedules", "id", true);
        }
        return sql;
    }

    private static String adaptColumn(JdbcTemplate db, String sql, String childColumn, String shipped,
                                      String parentTable, String parentColumn, boolean uuid) {
        String definition = db.queryForObject(
            "SELECT LOWER(column_type), character_set_name, collation_name FROM information_schema.columns "
                + "WHERE table_schema=DATABASE() AND table_name=? AND column_name=?",
            (row, n) -> {
                String type = row.getString(1);
                if (!uuid && type.matches("bigint(?:\\([0-9]{1,2}\\))?( unsigned)?")) {
                    return type.contains("unsigned") ? "BIGINT UNSIGNED" : "BIGINT";
                }
                String charset = row.getString(2);
                String collation = row.getString(3);
                if (uuid && type.matches("(?:var)?char\\(36\\)") && charset != null && charset.matches("[a-z0-9_]+")
                        && collation != null && collation.matches("[a-z0-9_]+")) {
                    String charType = type.toUpperCase(java.util.Locale.ROOT);
                    // ascii_bin implies the ascii character set in the original migration.
                    if (charset.equals("ascii") && collation.equals("ascii_bin")) return charType + " COLLATE ascii_bin";
                    return charType + " CHARACTER SET " + charset + " COLLATE " + collation;
                }
                throw new IllegalStateException("Unsupported schedule parent column " + parentTable + "." + parentColumn);
            }, parentTable, parentColumn);
        String marker = childColumn + " " + shipped;
        if (sql.indexOf(marker) < 0 || sql.indexOf(marker) != sql.lastIndexOf(marker)) {
            throw new IllegalStateException("Unexpected schedule column declaration for " + childColumn);
        }
        return sql.replace(marker, childColumn + " " + definition);
    }
}