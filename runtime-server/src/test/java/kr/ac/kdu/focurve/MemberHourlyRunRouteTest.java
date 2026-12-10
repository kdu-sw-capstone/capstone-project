package kr.ac.kdu.focurve;
import com.fasterxml.jackson.databind.ObjectMapper;import com.fasterxml.jackson.databind.node.*;
import jakarta.servlet.http.HttpServletRequest;import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.transaction.*;import org.springframework.transaction.support.*;
import java.time.Instant;import java.sql.Timestamp;import java.util.*;
import static org.assertj.core.api.Assertions.*;
class MemberHourlyRunRouteTest {
 final ObjectMapper json=new ObjectMapper();final long day=Instant.parse("2026-11-11T15:00:00Z").toEpochMilli();
 class Rows extends JdbcTemplate {
  List<Map<String,Object>> intervals=new ArrayList<>(List.of(Map.of("id",1,"start_at",new Timestamp(day-10000),"confirmed_until",new Timestamp(day+20000))));
  @Override public List<Map<String,Object>> queryForList(String sql,Object...args){
   if(sql.startsWith("SELECT * FROM focus_sessions")){assertThat(args[0]).isEqualTo(7L);return List.of(Map.of("id",1,"duration_minutes",1,"body","{\"executor_id\":\"E\",\"started_at\":\"2026-11-11T14:59:50Z\",\"ended_at\":\"2026-11-11T15:00:20Z\"}"));}
   if(sql.startsWith("SELECT id,start_at,confirmed_until")){assertThat(sql).contains("RUN").contains("CONFIRMED");return intervals;}
   if(sql.startsWith("SELECT r.payload")){assertThat(args[0]).isEqualTo(7L);return List.of(Map.of("record_status","COMPLETE","failure_present",false,"payload","{\"event_id\":\"event\",\"session_id\":\"S\",\"executor_id\":\"E\",\"occurred_at\":\"2026-11-11T15:00:01Z\",\"event_type\":\"RECORDED_ACCESS\",\"payload\":{\"target_key\":\"SITE:example.com\",\"target_host\":\"example.com\",\"access_seq\":1}}"));}
   throw new AssertionError(sql);
  }
 }
 class Auth extends MemberAuth {String executor="E";Auth(Rows rows){super(rows,MemberHourlyRunRouteTest.this.json,"https://synthetic.invalid",Base64.getEncoder().encodeToString(new byte[32]),"https://synthetic.invalid");}@Override Identity identity(HttpServletRequest request,boolean mutation){return new Identity(7,executor);}}
 static class MemoryTx extends AbstractPlatformTransactionManager {protected Object doGetTransaction(){return new Object();}protected void doBegin(Object t,TransactionDefinition d){}protected void doCommit(DefaultTransactionStatus s){}protected void doRollback(DefaultTransactionStatus s){}}
 org.springframework.http.ResponseEntity<?> query(Rows rows,String executor){var auth=new Auth(rows);auth.executor=executor;var execution=new MemberExecution(auth,json);var read=new MemberReadModel(auth,execution);var api=new MemberHourlyStatisticsApi(auth,read,new MemoryTx());var request=new MockHttpServletRequest();request.addParameter("from_date","2026-11-11");request.addParameter("to_date","2026-11-12");return api.get(request);}
 @Test void actualReadOnlyRouteHasConfirmedHoursAndSeparateEventQuality(){var response=query(new Rows(),"E");assertThat(response.getStatusCode().value()).isEqualTo(200);var values=(ArrayNode)response.getBody();assertThat(values.get(0).path("active_duration_ms").asLong()).isEqualTo(20000);assertThat(values.get(23).path("active_duration_ms").asLong()).isEqualTo(10000);assertThat(values.get(23).path("total_access").isNull()).isTrue();assertThat(values.get(23).path("quality").asText()).isEqualTo("NOT_COLLECTED");assertThat(values.get(1).path("active_duration_ms").isNull()).isTrue();}
 @Test void executorScopeChangeDoesNotLeakPreviousHours(){var values=(ArrayNode)query(new Rows(),"OTHER").getBody();for(var row:values)assertThat(row.path("active_duration_ms").isNull()).isTrue();}
 @Test void corruptOverlapFailsWholeReadInsteadOfReturningPartialSuccess(){var rows=new Rows();rows.intervals.add(Map.of("id",2,"start_at",new Timestamp(day),"confirmed_until",new Timestamp(day+10000)));assertThat(query(rows,"E").getStatusCode().value()).isEqualTo(409);}
 @Test void intervalSqlIsBoundedBeforeMaterialization(){var rows=new Rows(){@Override public List<Map<String,Object>> queryForList(String sql,Object...args){if(sql.startsWith("SELECT id,start_at,confirmed_until"))assertThat(sql).contains("LIMIT 50001");return super.queryForList(sql,args);}};assertThat(query(rows,"E").getStatusCode().value()).isEqualTo(200);}
 @Test void tooManyIntervalsReturnUnavailableWithoutPartialRead(){var rows=new Rows();rows.intervals=Collections.nCopies(50001,rows.intervals.get(0));assertThat(query(rows,"E").getStatusCode().value()).isEqualTo(503);}
}
