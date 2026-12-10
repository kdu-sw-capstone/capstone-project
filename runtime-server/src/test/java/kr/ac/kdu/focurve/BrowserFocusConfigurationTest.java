package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.sql.Connection;
import java.util.Base64;
import javax.sql.DataSource;
import org.junit.jupiter.api.*;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.springframework.transaction.PlatformTransactionManager;
import static org.assertj.core.api.Assertions.*;

class BrowserFocusConfigurationTest {
    private static final String POPUP="chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    private Connection anchor;
    private JdbcTemplate db;
    private ApplicationContextRunner runner;

    @BeforeEach void prepare() throws Exception {
        var ds=new DriverManagerDataSource("jdbc:h2:mem:"+MemberAuth.id()+";MODE=MySQL;DATABASE_TO_LOWER=TRUE","sa","");
        anchor=ds.getConnection();db=new JdbcTemplate(ds);
        db.execute("CREATE TABLE execution_commands(id CHAR(36) PRIMARY KEY)");
        var auth=new MemberAuth(db,new ObjectMapper(),"https://localhost:18449",Base64.getEncoder().encodeToString(new byte[32]),POPUP+"/popup/popup.html");
        runner=new ApplicationContextRunner().withUserConfiguration(BrowserFocusConfiguration.class,MemberApi.class)
            .withPropertyValues("spring.profiles.active=member-runtime")
            .withBean(MemberAuth.class,()->auth)
            .withBean(DataSource.class,()->ds).withBean(PlatformTransactionManager.class,()->new DataSourceTransactionManager(ds))
            .withBean(MemberExecution.class,()->new MemberExecution(auth,auth.json));
    }
    @AfterEach void close() throws Exception {anchor.close();}
    private int tables(String name) {
        return db.queryForObject("SELECT COUNT(*) FROM information_schema.tables WHERE lower(table_name)=?",Integer.class,name);
    }
    private ApplicationContextRunner enabled() {
        return runner.withPropertyValues("focurve.browser-focus.enabled=true","focurve.browser-focus.extension-origin="+POPUP);
    }
    @Test void disabledStartupHasNoIssuerOrDatabaseWritesEvenWhenMigrationFlagWasSet() {
        runner.withPropertyValues("focurve.browser-focus.migrate=true").run(ctx->{
            assertThat(ctx).hasNotFailed().doesNotHaveBean(BrowserFocusTicketIssuer.class);
            assertThat(ctx.getBean(MemberApi.class).browserFocus).isNull();
            assertThat(tables("browser_focus_apply_tickets")).isZero();
            assertThat(tables("flyway_browser_focus_history")).isZero();
        });
    }
    @Test void enablingWithoutProvisioningFailsClosedAndCreatesNothing() {
        enabled().run(ctx->assertThat(ctx).hasFailed());
        assertThat(tables("browser_focus_apply_tickets")).isZero();assertThat(tables("flyway_browser_focus_history")).isZero();
    }
    @Test void invalidExtensionDoesNotMigrate() {
        runner.withPropertyValues("focurve.browser-focus.enabled=true","focurve.browser-focus.migrate=true",
                "focurve.browser-focus.extension-origin=chrome-extension://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb")
            .run(ctx->assertThat(ctx).hasFailed());
        assertThat(tables("browser_focus_apply_tickets")).isZero();
    }
    @Test void explicitlyMigratedSchemaReusesHistoryAndAllowsReadOnlyStartup() {
        var migrate=enabled().withPropertyValues("focurve.browser-focus.migrate=true");
        migrate.run(ctx->{
            assertThat(ctx).hasNotFailed().hasSingleBean(BrowserFocusTicketIssuer.class);
            assertThat(ctx.getBean(MemberApi.class).browserFocus).isSameAs(ctx.getBean(BrowserFocusTicketIssuer.class));
        });
        assertThat(tables("browser_focus_apply_tickets")).isOne();assertThat(tables("flyway_browser_focus_history")).isOne();
        assertThat(tables("flyway_schema_history")).isZero();
        migrate.run(ctx->assertThat(ctx).hasNotFailed().hasSingleBean(BrowserFocusTicketIssuer.class));
        enabled().run(ctx->assertThat(ctx).hasNotFailed().hasSingleBean(BrowserFocusTicketIssuer.class));
        runner.run(ctx->assertThat(ctx).hasNotFailed().doesNotHaveBean(BrowserFocusTicketIssuer.class));
        assertThat(db.queryForObject("SELECT COUNT(*) FROM flyway_browser_focus_history WHERE version='1'",Integer.class)).isOne();
    }
}
