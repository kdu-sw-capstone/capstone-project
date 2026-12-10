package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.sql.Connection;
import java.util.Base64;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.mock.web.MockHttpServletRequest;
import static org.assertj.core.api.Assertions.*;
import static kr.ac.kdu.focurve.MemberAuth.*;

class RetiredInstallationAuthTest {
    private Connection anchor;
    private JdbcTemplate db;
    private MemberAuth auth;
    private final String executor=id();
    private final String family=id();
    private final MockHttpServletRequest request=new MockHttpServletRequest();

    @BeforeEach void open() throws Exception {
        var ds=new DriverManagerDataSource("jdbc:h2:mem:"+id()+";MODE=MySQL;DATABASE_TO_LOWER=TRUE","sa","");
        anchor=ds.getConnection();
        db=new JdbcTemplate(ds);
        db.execute("CREATE TABLE users(id BIGINT PRIMARY KEY,auth_version BIGINT)");
        db.execute("CREATE TABLE extension_installations(id CHAR(36) PRIMARY KEY,current_user_id BIGINT,proof_hash CHAR(64),client_version VARCHAR(40),last_seen_at TIMESTAMP)");
        db.execute("CREATE TABLE focus_executor_retirements(executor_id CHAR(36) PRIMARY KEY,user_id BIGINT NOT NULL,release_confirmed_at TIMESTAMP)");
        db.execute("""
          CREATE TABLE extension_tokens(id CHAR(36) PRIMARY KEY,executor_id CHAR(36),user_id BIGINT,refresh_hash CHAR(64),
          access_hash CHAR(64),family_id CHAR(36),expires_at TIMESTAMP,access_expires_at TIMESTAMP,revoked_at TIMESTAMP,auth_version BIGINT)
          """);
        db.update("INSERT INTO users VALUES(1,3)");
        db.update("INSERT INTO extension_installations(id,current_user_id,proof_hash) VALUES(?,1,?)",executor,hash("test-proof"));
        auth=new MemberAuth(db,new ObjectMapper(),"https://review.invalid",Base64.getEncoder().encodeToString(new byte[32]),"test");
        var issued=auth.mint(executor,1,family,3);
        request.addHeader("Authorization","Bearer "+issued.path("access_token").asText());
        request.addHeader("X-Installation-Proof","test-proof");
        refreshToken=issued.path("refresh_token").asText();
    }
    private String refreshToken;
    @AfterEach void close() throws Exception {anchor.close();}

    @Test void retiredExecutorKeepsOnlyItsPendingCleanupScope(){
        assertThat(auth.identity(request,true)).isEqualTo(new Identity(1,executor));
        db.update("INSERT INTO focus_executor_retirements VALUES(?,1,NULL)",executor);
        assertThatThrownBy(()->auth.identity(request,true)).hasMessage("EXECUTOR_RETIRED");
        assertThatThrownBy(()->auth.identity(request,false)).hasMessage("EXECUTOR_RETIRED");
        assertThatThrownBy(()->auth.installation(request,executor)).hasMessage("EXECUTOR_RETIRED");
        assertThat(auth.cleanupIdentity(request,true)).isEqualTo(new Identity(1,executor));
        assertThat(auth.ownerProjection(request,id->{throw new AssertionError("Full profile in cleanup scope");}))
            .isEqualTo(auth.obj("user_id","1"));
        db.update("UPDATE focus_executor_retirements SET user_id=2");
        assertThatThrownBy(()->auth.cleanupIdentity(request,true)).hasMessage("EXECUTOR_RETIRED");
        assertThatThrownBy(()->auth.refresh(auth.obj("refresh_token",refreshToken))).hasMessage("INVALID_GRANT");
    }

    @Test void rotatedOriginalFamilyCannotRestoreNormalRightsAndEndsAtConfirmedRelease(){
        db.update("INSERT INTO focus_executor_retirements VALUES(?,1,NULL)",executor);
        var rotated=auth.refresh(auth.obj("refresh_token",refreshToken));
        var updated=new MockHttpServletRequest();
        updated.addHeader("Authorization","Bearer "+rotated.path("access_token").asText());
        assertThatThrownBy(()->auth.cleanupIdentity(request,true)).hasMessage("UNAUTHENTICATED");
        assertThatThrownBy(()->auth.identity(updated,true)).hasMessage("EXECUTOR_RETIRED");
        assertThat(auth.cleanupIdentity(updated,true)).isEqualTo(new Identity(1,executor));
        assertThat(db.queryForObject("SELECT COUNT(DISTINCT family_id) FROM extension_tokens",Integer.class)).isOne();
        db.update("UPDATE focus_executor_retirements SET release_confirmed_at=CURRENT_TIMESTAMP");
        assertThatThrownBy(()->auth.cleanupIdentity(updated,true)).hasMessage("EXECUTOR_RETIRED");
        assertThatThrownBy(()->auth.refresh(auth.obj("refresh_token",rotated.path("refresh_token").asText()))).hasMessage("INVALID_GRANT");
    }

    @Test void registrationRetryRequiresOriginalProofAndKeepsTheOwner(){
        String installation=id(), proof=secret();
        var body=auth.obj("executor_id",installation,"client_version","0.1.55","registration_proof",proof);
        assertThat(auth.install(body).path("installation_proof").asText()).isEqualTo(proof);
        db.update("UPDATE extension_installations SET current_user_id=1 WHERE id=?",installation);
        assertThat(auth.install(body).path("installation_proof").asText()).isEqualTo(proof);
        assertThatThrownBy(()->auth.install(auth.obj("executor_id",installation,"client_version","0.1.55","registration_proof",secret())))
            .hasMessage("INSTALLATION_EXISTS");
        assertThatThrownBy(()->auth.install(auth.obj("executor_id",installation,"client_version","0.1.54")))
            .hasMessage("INSTALLATION_EXISTS");
        assertThat(db.queryForObject("SELECT proof_hash FROM extension_installations WHERE id=?",String.class,installation))
            .isEqualTo(hash(proof));
        assertThat(db.queryForObject("SELECT current_user_id FROM extension_installations WHERE id=?",Long.class,installation))
            .isEqualTo(1L);
    }
}
