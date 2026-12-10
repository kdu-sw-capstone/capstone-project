package kr.ac.kdu.focurve;
import com.fasterxml.jackson.databind.ObjectMapper;import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;import org.springframework.jdbc.core.JdbcTemplate;
import java.sql.Timestamp;import java.time.Instant;import java.util.*;
import static org.assertj.core.api.Assertions.*;
class MemberMetricsProjectionTest {
 final ObjectMapper json=new ObjectMapper();final long base=Instant.parse("2026-11-11T15:00:00Z").toEpochMilli();
 class MemoryRows extends JdbcTemplate {
  ObjectNode session=json.createObjectNode().put("executor_id","E").put("started_at","2026-11-11T15:00:00Z").put("ended_at","2026-11-11T15:01:00Z").put("policy_snapshot_id","snapshot").put("record_status","COMPLETE");
  List<Map<String,Object>> runs=new ArrayList<>(),receipts=new ArrayList<>();
  @Override public List<Map<String,Object>> queryForList(String sql,Object...args){
   if(sql.startsWith("SELECT * FROM focus_sessions")){assertThat(args[0]).isEqualTo(7L);return List.of(Map.of("id",1,"duration_minutes",1,"body",session.toString()));}
   if(sql.startsWith("SELECT payload FROM policy_snapshots"))return List.of(Map.of("payload","{\"sites\":[{\"canonical_host\":\"example.com\",\"access_policy\":\"RECORD\"}]}"));
   if(sql.startsWith("SELECT DISTINCT x.target_host"))return List.of();
   if(sql.startsWith("SELECT id,start_at,confirmed_until")){assertThat(sql).contains("kind='RUN' AND quality='CONFIRMED'");return runs;}
   if(sql.startsWith("SELECT r.payload")){assertThat(args[0]).isEqualTo(7L);return receipts;}
   throw new AssertionError("Unexpected read: "+sql);
  }
 }
 Map<String,Object> run(int id,long a,long b){return Map.of("id",id,"start_at",new Timestamp(base+a),"confirmed_until",new Timestamp(base+b));}
 Map<String,Object> receipt(String id,int seq){return Map.of("record_status","COMPLETE","failure_present",false,"payload",json.createObjectNode().put("event_id",id).put("session_id","S").put("executor_id","E").put("occurred_at",Instant.ofEpochMilli(base+seq).toString()).put("event_type","RECORDED_ACCESS").put("target_kind","SITE").set("payload",json.createObjectNode().put("target_key","SITE:example.com").put("target_host","example.com").put("access_seq",seq)).toString());}
 ObjectNode summary(MemoryRows db,String executor){var auth=new MemberAuth(db,json,"https://synthetic.invalid",Base64.getEncoder().encodeToString(new byte[32]),"https://synthetic.invalid");var execution=new MemberExecution(auth,json);var read=new MemberReadModel(auth,execution);return new MemberMetrics(auth,execution,read).summary(new MemberAuth.Identity(7,executor),Map.of("from_date",new String[]{"2026-11-12"},"to_date",new String[]{"2026-11-12"}));}
 @Test void actualReadModelAndMetricConsumerCombineOnlyExistingSources(){var db=new MemoryRows();db.runs=List.of(run(1,0,10000),run(2,30000,50000));db.receipts=List.of(receipt("a",1),receipt("b",2));var out=summary(db,"E");assertThat(out.path("active_duration_ms").asLong()).isEqualTo(30000);assertThat(out.path("total_access").asInt()).isEqualTo(2);assertThat(out.path("repeat_access").asInt()).isEqualTo(1);assertThat(out.path("repeat_ratio").asDouble()).isEqualTo(.5);assertThat(out.has("browser_ms")).isFalse();assertThat(out.has("focus_ms")).isFalse();}
 @Test void absentConfirmedRunDoesNotTurnIntoZeroAndOtherExecutorStaysUnknown(){var db=new MemoryRows();assertThat(summary(db,"E").path("active_duration_ms").isNull()).isTrue();db.runs=List.of(run(1,0,10000));assertThat(summary(db,"OTHER").path("active_duration_ms").isNull()).isTrue();}
 @Test void partialRecordsOnlyContributeConfirmedIntervalsAndCompleteRecordsUseFinalizedTotal(){
  var db=new MemoryRows();
  db.session.put("execution_mode","COORDINATED").put("execution_status","ENDED")
   .put("record_status","PARTIAL").put("policy_released_at","2026-11-11T15:01:00Z").put("active_duration_ms",42000);
  assertThat(summary(db,"E").path("active_duration_ms").isNull()).isTrue();
  db.runs=List.of(run(1,0,12000));
  assertThat(summary(db,"E").path("active_duration_ms").asLong()).isEqualTo(12000);
  db.session.put("record_status","COMPLETE");
  db.runs=List.of();
  assertThat(summary(db,"E").path("active_duration_ms").asLong()).isEqualTo(42000);
  db.session.remove("execution_mode");
  db.session.put("time_accounting_mode","MEMBER_A1_CONFIRMED_1").put("record_status","COMPLETE");
  db.runs=List.of(run(1,86400000,86412000));
  assertThat(summary(db,"E").path("active_duration_ms").asLong()).isEqualTo(42000);
  db.runs=List.of();
  db.session.put("started_at","2026-11-11T14:59:00Z");
  assertThat(summary(db,"E").path("active_duration_ms").isNull()).isTrue();
  db.session.put("started_at","2026-11-11T15:00:00Z").put("execution_status","ENDING");
  assertThat(summary(db,"E").path("active_duration_ms").isNull()).isTrue();
 }
 @Test void lateReceiptAndHorizonReplaceReadProjectionWithoutAccumulation(){var db=new MemoryRows();db.runs=List.of(run(1,0,10000));db.receipts=List.of(receipt("a",1));assertThat(summary(db,"E").path("total_access").asInt()).isEqualTo(1);db.runs=List.of(run(1,0,20000));db.receipts=List.of(receipt("a",1),receipt("late",2));var out=summary(db,"E");assertThat(out.path("active_duration_ms").asLong()).isEqualTo(20000);assertThat(out.path("total_access").asInt()).isEqualTo(2);assertThat(summary(db,"E").path("repeat_ratio").asDouble()).isEqualTo(.5);}
 @Test void existingValidatedReportMergeProducesRowsConsumedByMetricProjection(){
  String id="00000000-0000-4000-8000-000000000001";
  var report=json.createObjectNode().put("report_id",id).putNull("command_id").put("session_id",id).put("executor_id",id).put("desired_revision",1).put("result","APPLIED").put("observed_at",Instant.ofEpochMilli(base+50000).toString());
  var intervals=report.putArray("intervals");int number=1;
  for(long[] span:List.of(new long[]{0,10000},new long[]{30000,50000}))intervals.addObject().put("interval_id",String.format("00000000-0000-4000-8000-%012d",number++)).put("kind","RUN").put("quality","CONFIRMED").put("start_at",Instant.ofEpochMilli(base+span[0]).toString()).put("end_at",Instant.ofEpochMilli(base+span[1]).toString()).put("duration_ms",span[1]-span[0]);
  var merged=MemberIntervals.merge(json,json.createArrayNode(),report);
  var retry=MemberIntervals.merge(json,merged.rows(),report);assertThat(retry.duration()).isEqualTo(30000);
  var db=new MemoryRows();for(var row:retry.rows())db.runs.add(Map.of("id",row.path("interval_id").asText(),"start_at",Timestamp.from(Instant.parse(row.path("start_at").asText())),"confirmed_until",new Timestamp(row.path("confirmed_until").asLong())));
  assertThat(summary(db,"E").path("active_duration_ms").asLong()).isEqualTo(30000);
 }
}
