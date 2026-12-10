package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.Cookie;
import java.util.Base64;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@EnabledIfEnvironmentVariable(named="FOCURVE_AMVP_TEST_URL", matches="jdbc:mysql://127\\.0\\.0\\.1:[0-9]+/amvp_test_[a-f0-9]+.*")
class PersistentMemberWebSessionMysqlTest {
    @Test
    void migrationKeepsActiveMembersAndDoesNotReviveExpiredOrGuestSessions() throws Exception {
        var source=AdditionalConfigMysqlTest.testDataSource();
        var db=new JdbcTemplate(source);
        assertThat(db.queryForObject("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE()",Integer.class)).isZero();
        var migrations=Flyway.configure().dataSource(source).locations("classpath:db/migration");
        migrations.target("19").load().migrate();
        db.update("INSERT INTO users(id,display_name,email_verified,status,created_at,terms_version,terms_accepted_at) "
                +"VALUES(1,'Synthetic member',true,'ACTIVE',UTC_TIMESTAMP(3),'test',UTC_TIMESTAMP(3))");
        String active=MemberAuth.secret(),expired=MemberAuth.secret(),guest=MemberAuth.secret();
        for(String cookie : new String[]{active,expired,guest}) {
            db.update("INSERT INTO web_sessions(id_hash,user_id,csrf_hash,expires_at,auth_version) VALUES(?,?,?,?,?)",
                    MemberAuth.hash(cookie),cookie.equals(guest)?null:1,MemberAuth.hash(MemberAuth.secret()),
                    MemberAuth.after(cookie.equals(expired)?-1:3600),cookie.equals(guest)?0:1);
        }
        migrations.target("20").load().migrate();
        assertThat(db.queryForObject("SELECT COUNT(*) FROM web_sessions WHERE expires_at IS NULL",Integer.class)).isEqualTo(1);
        var auth=new MemberAuth(db,new ObjectMapper(),"https://localhost:33339",Base64.getEncoder().encodeToString(new byte[32]),
                "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/popup/popup.html");
        var http=MockMvcBuilders.standaloneSetup(new MemberApi(auth,null,new DataSourceTransactionManager(source))).build();
        http.perform(get("/api/v1/auth/me").cookie(new Cookie("FOCURVE_WEB",active))).andExpect(status().isOk());
        http.perform(get("/api/v1/auth/me").cookie(new Cookie("FOCURVE_WEB",expired))).andExpect(status().isUnauthorized());
        http.perform(get("/api/v1/auth/me").cookie(new Cookie("FOCURVE_WEB",guest))).andExpect(status().isUnauthorized());
        db.update("UPDATE users SET auth_version=auth_version+1 WHERE id=1");
        http.perform(get("/api/v1/auth/me").cookie(new Cookie("FOCURVE_WEB",active))).andExpect(status().isUnauthorized());
    }
}
