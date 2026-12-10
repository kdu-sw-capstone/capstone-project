package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.JsonNode;
import java.util.*;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.SimpleTransactionStatus;
import org.springframework.web.bind.annotation.RequestMapping;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

/** Pure controller composition tests; identity and SQL reads are explicit test doubles. */
class GoalOnlyApiTest {
 static class Auth extends MemberAuth {
  Identity current=new Identity(17,null);boolean mutation;int denied;List<Long> owners=new ArrayList<>();
  Auth(){super(mock(JdbcTemplate.class),new ObjectMapper(),"https://fixture.invalid",Base64.getEncoder().encodeToString(new byte[32]),"chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/popup/popup.html");}
  @Override Identity identity(HttpServletRequest r,boolean write){mutation=write;if(denied!=0)throw new Failure(denied,"UNAUTHENTICATED");return current;}
  @Override Map<String,Object> one(String sql,Object... args){
   if(sql.startsWith("SELECT id FROM users")){owners.add(((Number)args[0]).longValue());return Map.of("id",args[0]);}
   if(sql.startsWith("SELECT body_hash,response FROM idempotency_keys"))return null;
   throw new AssertionError("Unexpected SQL fixture read");
  }
 }
 void verifySettingsReadOnly(Auth a){verify(a.db).query(contains("FROM daily_focus_goals WHERE user_id=?"),any(org.springframework.jdbc.core.RowMapper.class),eq(17L));verifyNoMoreInteractions(a.db);}
 PlatformTransactionManager manager(){var m=mock(PlatformTransactionManager.class);when(m.getTransaction(any())).thenReturn(new SimpleTransactionStatus());return m;}
 MockHttpServletRequest request(String method,String path){return new MockHttpServletRequest(method,path);}
 @Test void goalRoutesOnlyDoNotEnableAnalysis()throws Exception{
  var mapping=Option12Api.class.getDeclaredMethod("handle",HttpServletRequest.class,String.class).getAnnotation(RequestMapping.class);
  assertThat(mapping.value()).containsExactly("/api/v1/daily-focus-goal","/api/v1/daily-focus-goal/today");
 }
 @Test void authenticatedUnsetReadIsOwnerScopedVersionZero(){
  var a=new Auth();var m=manager();var result=new Option12Api(a,m).handle(request("GET","/api/v1/daily-focus-goal"),null);
  assertThat(result.getStatusCode().value()).isEqualTo(200);assertThat(result.getHeaders().getETag()).isEqualTo("\"0\"");
  var body=(JsonNode)result.getBody();assertThat(body.path("goal_minutes").isNull()).isTrue();assertThat(body.path("version").asLong()).isZero();assertThat(a.owners).containsExactly(17L);assertThat(a.mutation).isFalse();verify(m).commit(any());verifySettingsReadOnly(a);
 }
 @Test void todayWithoutZoneNeverInventsConfirmedTime(){
  var a=new Auth();var result=new Option12Api(a,manager()).handle(request("GET","/api/v1/daily-focus-goal/today"),null);
  var body=(JsonNode)result.getBody();assertThat(result.getStatusCode().value()).isEqualTo(200);assertThat(body.path("confirmed_ms").isNull()).isTrue();assertThat(body.path("time_status").asText()).isEqualTo("TIMEZONE_NOT_SET");verifySettingsReadOnly(a);
 }
 @Test void unauthenticatedAndExecutorRequestsCannotReadOrWrite(){
  var a=new Auth();a.denied=401;assertThat(new Option12Api(a,manager()).handle(request("GET","/api/v1/daily-focus-goal"),null).getStatusCode().value()).isEqualTo(401);
  a.denied=0;a.current=new MemberAuth.Identity(17,"fixture-executor");assertThat(new Option12Api(a,manager()).handle(request("PUT","/api/v1/daily-focus-goal"),"{}").getStatusCode().value()).isEqualTo(403);assertThat(a.owners).isEmpty();verifyNoInteractions(a.db);
 }
 @Test void strictBodyAndMissingCasRejectBeforeAnyWrite(){
  for(String raw:List.of("{\"goal_minutes\":1,\"goal_minutes\":2,\"timezone\":null}","{\"goal_minutes\":0,\"timezone\":null}","{\"goal_minutes\":1,\"timezone\":null,\"user_id\":99}")){
   var a=new Auth();var m=manager();var req=request("PUT","/api/v1/daily-focus-goal");req.addHeader("Idempotency-Key",UUID.randomUUID().toString());
   assertThat(new Option12Api(a,m).handle(req,raw).getStatusCode().value()).isEqualTo(422);assertThat(a.mutation).isTrue();verifyNoInteractions(a.db);verify(m).rollback(any());
  }
  var a=new Auth();var req=request("PUT","/api/v1/daily-focus-goal");req.addHeader("Idempotency-Key",UUID.randomUUID().toString());assertThat(new Option12Api(a,manager()).handle(req,"{\"goal_minutes\":1,\"timezone\":null}").getStatusCode().value()).isEqualTo(428);verifySettingsReadOnly(a);
 }
}
