package kr.ac.kdu.focurve;

import java.time.*;
import java.sql.Timestamp;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

/** Actual read model/source code, recorded SQL with synthetic rows; NOT a MySQL test. */
class MemberAnalysisSourceTest {
 static final Instant AT=Instant.parse("2026-11-07T12:00:00Z");
 static class Data extends JdbcTemplate {
  List<Map<String,Object>> sessions=new ArrayList<>(),intervals=new ArrayList<>();
  @Override public <T> List<T> query(String sql,RowMapper<T> mapper,Object...args){
   var mapped=new ArrayList<T>();
   for(var row:queryForList(sql,args)){
    var rs=mock(java.sql.ResultSet.class);
    try{
     for(var entry:row.entrySet()){
      String key=entry.getKey();
      if(entry.getValue() instanceof Timestamp value)when(rs.getTimestamp(key)).thenReturn(value);
      if(entry.getValue() instanceof Number value)when(rs.getLong(key)).thenReturn(value.longValue());
      if(entry.getValue() instanceof String value)when(rs.getString(key)).thenReturn(value);
     }
     mapped.add(mapper.mapRow(rs,mapped.size()));
    }catch(java.sql.SQLException e){throw new AssertionError(e);}
   }
   return mapped;
  }
  void session(long id,long owner,String executor,Instant begin,long minutes,String status,String quality){
   var body=AnalysisFeedback.JSON.createObjectNode().put("session_id","session-"+id).put("executor_id",executor).put("policy_snapshot_id","policy-"+id).put("started_at",begin.toString()).put("ended_at",begin.plusSeconds(minutes*60).toString()).put("execution_status",status).put("record_status",quality);
   sessions.add(new HashMap<>(Map.of("id",id,"user_id",owner,"executor_id",executor,"duration_minutes",25,"body",body.toString())));
   intervals.add(new HashMap<>(Map.of("id",id,"session_id",id,"start_at",Timestamp.from(begin),"confirmed_until",Timestamp.from(begin.plusSeconds(minutes*60)),"kind","RUN","quality","CONFIRMED","duration_minutes",25)));
  }
  @Override public List<Map<String,Object>> queryForList(String sql,Object...args){
   if(sql.startsWith("SELECT id FROM users"))return List.of(Map.of("id",args[0]));
   if(sql.contains("FROM policy_snapshots"))return List.of(Map.of("payload","{\"sites\":[{\"canonical_host\":\"fixture.invalid\",\"access_policy\":\"RECORD\"}]}"));
   if(sql.contains("SELECT DISTINCT")||sql.contains("FROM event_receipts"))return List.of();
   if(sql.contains("FROM session_intervals i JOIN"))return intervals.stream().filter(x->x.get("quality").equals("CONFIRMED")&&x.get("kind").equals("RUN")).filter(x->sessions.stream().anyMatch(s->s.get("id").equals(x.get("session_id"))&&s.get("user_id").equals(args[0])&&(args.length==1||s.get("executor_id").equals(args[1])))).toList();
   if(sql.contains("FROM session_intervals WHERE session_id"))return intervals.stream().filter(x->x.get("session_id").equals(args[0])&&x.get("quality").equals("CONFIRMED")&&x.get("kind").equals("RUN")).sorted(Comparator.comparing(x->((Timestamp)x.get("start_at")).toInstant())).toList();
   if(sql.contains("FROM focus_sessions WHERE user_id"))return sessions.stream().filter(s->s.get("user_id").equals(args[0])&&(args.length<2||((Number)s.get("id")).longValue()<((Number)args[1]).longValue())).sorted((a,b)->Long.compare(((Number)b.get("id")).longValue(),((Number)a.get("id")).longValue())).toList();
   throw new AssertionError("Unexpected SQL: "+sql);
  }
 }
 MemberAnalysisSource source(Data data,Instant now){var auth=new MemberAuth(data,AnalysisFeedback.JSON,"https://fixture.invalid","AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=","");var execution=new MemberExecution(auth,auth.json);var read=new MemberReadModel(auth,execution);return new MemberAnalysisSource(auth,read,new MemberMetrics(auth,execution,read),Clock.fixed(now,ZoneOffset.UTC));}
 AnalysisSafety.Input freeze(Data data){return source(data,AT).freeze(new MemberAuth.Identity(1,null),LocalDate.parse("2026-11-07"),LocalDate.parse("2026-11-07"));}
 Data normal(){var d=new Data();for(int i=1;i<=3;i++)d.session(i,1,"executor-A",AT.minusSeconds(3600-i*600),10,"ENDED","COMPLETE");return d;}
 @Test void memberReadModelFeedsEligibleSnapshotWithoutPrivateFields(){var input=freeze(normal());AnalysisFeedback.eligible(input);var m=AnalysisFeedback.input(input).path("metrics");assertThat(m.path("completed_sessions").asInt()).isEqualTo(3);assertThat(m.path("active_duration_ms").asLong()).isEqualTo(1800000);assertThat(m.path("total_access").asInt()).isZero();assertThat(input.json()).doesNotContain("fixture.invalid","executor","session-","email","note","url");}
 @Test void simultaneousConfirmedIntervalsAreUnionedNotMultiplied(){var d=normal();for(var x:d.intervals){x.put("start_at",Timestamp.from(AT.minusSeconds(600)));x.put("confirmed_until",Timestamp.from(AT));}var input=freeze(d);assertThat(AnalysisFeedback.input(input).path("metrics").path("active_duration_ms").asLong()).isEqualTo(600000);assertThatThrownBy(()->AnalysisFeedback.eligible(input)).hasMessage("INSUFFICIENT_DATA");}
 @Test void ownerAndExecutorScopeDoNotMix(){var d=normal();d.session(4,2,"foreign",AT.minusSeconds(1200),20,"ENDED","COMPLETE");d.session(5,1,"executor-B",AT.minusSeconds(600),10,"ENDED","COMPLETE");var input=source(d,AT).freeze(new MemberAuth.Identity(1,"executor-A"),LocalDate.parse("2026-11-07"),LocalDate.parse("2026-11-07"));assertThat(AnalysisFeedback.input(input).path("metrics").path("completed_sessions").asLong()).isEqualTo(3);assertThat(AnalysisFeedback.input(input).path("metrics").path("active_duration_ms").asLong()).isEqualTo(1800000);}
 @Test void confirmedEndAndPartialRecordingAreSeparateAndUnknownTimeIsNotFilledIn(){var d=normal();d.intervals.get(2).put("quality","UNCONFIRMED");var s=AnalysisFeedback.parse(d.sessions.get(2).get("body").toString());((com.fasterxml.jackson.databind.node.ObjectNode)s).put("record_status","PARTIAL");d.sessions.get(2).put("body",s.toString());var m=AnalysisFeedback.input(freeze(d)).path("metrics");assertThat(m.path("completed_sessions").asInt()).isEqualTo(3);assertThat(m.path("active_duration_ms").asLong()).isEqualTo(1200000);assertThat(m.path("total_access").isNull()).isTrue();}
 @Test void emptyEvidenceCannotMintCurrentTimestampOrSnapshot(){assertThatThrownBy(()->freeze(new Data())).hasMessage("INSUFFICIENT_DATA");}
 @Test void currentReadClockDoesNotChangeSameDataSnapshotHash(){var d=normal();var first=freeze(d);var later=source(d,AT.plusSeconds(300)).freeze(new MemberAuth.Identity(1,null),LocalDate.parse("2026-11-07"),LocalDate.parse("2026-11-07"));assertThat(later).isEqualTo(first);assertThat(AnalysisSafety.reusable(first,later,AT,AT.plusSeconds(300),AnalysisFeedback.MODEL,AnalysisFeedback.MODEL)).isTrue();}
 @Test void futureConfirmationRejectsRatherThanClamping(){var d=normal();d.intervals.get(0).put("confirmed_until",Timestamp.from(AT.plusSeconds(1)));assertThatThrownBy(()->freeze(d)).hasMessage("READ_UNCONFIRMED");}
 @Test void startDateFilteringUsesExistingKstReadModelBoundary(){var d=new Data();d.session(1,1,"executor-A",Instant.parse("2026-11-06T14:50:00Z"),20,"ENDED","COMPLETE");d.session(2,1,"executor-A",Instant.parse("2026-11-06T15:00:00Z"),10,"ENDED","COMPLETE");var m=AnalysisFeedback.input(freeze(d)).path("metrics");assertThat(m.path("completed_sessions").asInt()).isEqualTo(1);assertThat(m.path("active_duration_ms").asLong()).isEqualTo(600000);}
}
