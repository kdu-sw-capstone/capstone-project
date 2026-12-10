package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.sql.Connection;
import java.util.Base64;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.*;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.transaction.support.TransactionTemplate;
import static org.assertj.core.api.Assertions.*;
import static kr.ac.kdu.focurve.MemberAuth.*;

class BrowserFocusApplyVerifierTest {
    JdbcTemplate db;
    TransactionTemplate tx;
    Connection anchor;
    MemberAuth auth;
    BrowserFocusApplyVerifier verifier;
    final String executor=id(), session=id(), snapshot=id(), family=id(), nonce="A".repeat(43);
    String command;
    final MockHttpServletRequest request = new MockHttpServletRequest();

    @BeforeEach void open() throws Exception {
        var ds=new DriverManagerDataSource("jdbc:h2:mem:"+id()+";MODE=MySQL;DATABASE_TO_LOWER=TRUE","sa","");
        anchor=ds.getConnection();
        db=new JdbcTemplate(ds);
        tx=new TransactionTemplate(new DataSourceTransactionManager(ds));
        // Isolated tables use product column names; text preserves JSON as returned by the MySQL driver.
        db.execute("CREATE TABLE users(id BIGINT PRIMARY KEY,auth_version BIGINT)");
        db.execute("CREATE TABLE extension_installations(id CHAR(36) PRIMARY KEY,current_user_id BIGINT)");
        db.execute("CREATE TABLE focus_executor_retirements(executor_id CHAR(36) PRIMARY KEY,user_id BIGINT NOT NULL,release_confirmed_at TIMESTAMP)");
        db.execute("CREATE TABLE extension_tokens(id CHAR(36) PRIMARY KEY,executor_id CHAR(36),user_id BIGINT,access_hash CHAR(64),revoked_at TIMESTAMP,access_expires_at TIMESTAMP,auth_version BIGINT,family_id CHAR(36))");
        db.execute("CREATE TABLE focus_sessions(id BIGINT PRIMARY KEY,source_session_id CHAR(36),user_id BIGINT,executor_id CHAR(36),policy_snapshot_id CHAR(36),execution_status VARCHAR(20),desired_revision BIGINT,body VARCHAR,duration_minutes INT)");
        db.execute("CREATE TABLE policy_snapshots(id CHAR(36) PRIMARY KEY,user_id BIGINT,executor_id CHAR(36),payload VARCHAR)");
        db.execute("CREATE TABLE active_execution_locks(user_id BIGINT PRIMARY KEY,executor_id CHAR(36),session_id BIGINT,revision BIGINT)");
        db.execute("CREATE TABLE execution_commands(id CHAR(36) PRIMARY KEY,session_id BIGINT,executor_id CHAR(36),desired_revision BIGINT,kind VARCHAR(32),payload VARCHAR,status VARCHAR(20),created_at TIMESTAMP,execute_before TIMESTAMP)");
        new ResourceDatabasePopulator(new ClassPathResource("db/browser-focus/V1__browser_focus_apply_tickets.sql")).execute(ds);
        auth=new MemberAuth(db,new ObjectMapper(),"https://localhost:18447",Base64.getEncoder().encodeToString(new byte[32]),"chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/popup/popup.html");
        verifier=new BrowserFocusApplyVerifier(auth,tx);
        db.update("INSERT INTO users VALUES(1,7),(2,7)");
        db.update("INSERT INTO extension_installations VALUES(?,1)",executor);
        db.update("INSERT INTO extension_tokens VALUES(?,?,1,?,NULL,?,7,?)",id(),executor,hash("test-access"),after(300),family);
        var snap=auth.obj("policy_snapshot_id",snapshot,"owner_user_id","1","executor_id",executor,"sites",java.util.List.of());
        var s=auth.obj("session_id",session,"executor_id",executor,"owner_user_id","1","policy_snapshot_id",snapshot,"origin","MEMBER","source","MANUAL","execution_status","STARTING","desired_revision",1,"duration_minutes",25);
        db.update("INSERT INTO focus_sessions VALUES(100,?,1,?,?,'STARTING',1,?,25)",session,executor,snapshot,s.toString());
        db.update("INSERT INTO policy_snapshots VALUES(?,1,?,?)",snapshot,executor,snap.toString());
        db.update("INSERT INTO active_execution_locks VALUES(1,?,100,1)",executor);
        command=new MemberExecution(auth,auth.json).command(s,"APPLY_POLICY",snap).path("command_id").asText();
        request.addHeader("Authorization","Bearer test-access");
    }
    @AfterEach void close() throws Exception {if(anchor!=null)anchor.close();}
    // These verifier tests isolate consumption; issuer tests create tickets through the API.
    void ticket(){
        db.update("INSERT INTO browser_focus_apply_tickets VALUES(?,?,1,7,?,?, 'BROWSER_FOCUS_APPLY',?,NULL,?,'WEB_ONCE',?,?,NULL)",hash(nonce),command,family,verifier.instance,after(40),id(),auth.crypt(nonce,true),id());
    }
    @Test void existingAccountAndPendingCommandAloneAreInsufficient() {
        assertThatThrownBy(()->verifier.consume(request,nonce)).hasMessage("FOCUS_TICKET_NOT_CURRENT");
        assertThatThrownBy(()->verifier.consume(new MockHttpServletRequest(),nonce)).hasMessage("EXTENSION_AUTH_REQUIRED");
    }
    @Test void consumesSameOwnerCommandOnceAcrossConcurrentCalls() throws Exception {
        ticket(); var go=new CyclicBarrier(2);var threads=Executors.newFixedThreadPool(2);
        try {
            Callable<String> claim=()->{
                go.await(5,TimeUnit.SECONDS);
                try{return verifier.consume(request,nonce).session();}catch(Failure f){return f.getMessage();}
            };
            var a=threads.submit(claim);var b=threads.submit(claim);
            assertThat(java.util.List.of(a.get(8,TimeUnit.SECONDS),b.get(8,TimeUnit.SECONDS))).containsExactlyInAnyOrder(session,"FOCUS_TICKET_NOT_CURRENT");
            assertThat(db.queryForObject("SELECT status FROM execution_commands",String.class)).isEqualTo("PENDING");
        } finally {threads.shutdownNow();}
    }
    @Test void restartOrDifferentNonceCannotConsume() {
        ticket();
        assertThatThrownBy(()->new BrowserFocusApplyVerifier(auth,tx).consume(request,nonce)).hasMessage("FOCUS_TICKET_NOT_CURRENT");
        assertThatThrownBy(()->verifier.consume(request,"B".repeat(43))).hasMessage("FOCUS_TICKET_NOT_CURRENT");
        assertUnused();
    }
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={
        "UPDATE execution_commands SET execute_before=DATEADD('SECOND',-1,CURRENT_TIMESTAMP)",
        "UPDATE browser_focus_apply_tickets SET expires_at=DATEADD('SECOND',-1,CURRENT_TIMESTAMP)",
        "UPDATE extension_installations SET current_user_id=2",
        "UPDATE users SET auth_version=8",
        "UPDATE extension_tokens SET revoked_at=CURRENT_TIMESTAMP",
        "UPDATE extension_tokens SET family_id='wrong'",
        "UPDATE execution_commands SET executor_id='other'",
        "UPDATE execution_commands SET status='SUPERSEDED'",
        "UPDATE focus_sessions SET desired_revision=2",
        "UPDATE focus_sessions SET execution_status='ENDING'",
        "UPDATE active_execution_locks SET revision=2",
        "UPDATE policy_snapshots SET payload='{}'",
        "UPDATE browser_focus_apply_tickets SET purpose='END'"
    })
    void rejectsLossOfCurrentnessWithoutConsuming(String mutation) {
        ticket();db.update(mutation);
        assertThatThrownBy(()->verifier.consume(request,nonce)).isInstanceOf(Failure.class);
        assertUnused();
    }
    void assertUnused() {
        assertThat(db.queryForObject("SELECT COUNT(*) FROM browser_focus_apply_tickets WHERE used_at IS NOT NULL",Integer.class)).isZero();
    }
}
