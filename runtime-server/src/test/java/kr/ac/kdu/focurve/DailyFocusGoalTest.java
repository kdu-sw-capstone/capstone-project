package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.*;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import org.springframework.jdbc.core.ColumnMapRowMapper;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;

class DailyFocusGoalTest {
 final ObjectMapper json=new ObjectMapper();
 @Test void targetBoundsAndNullAreIndependentFromSessionDuration(){
  for(Integer n:new Integer[]{null,1,1440,1499})DailyFocusGoal.validate(json.valueToTree(new LinkedHashMap<String,Object>(){{put("goal_minutes",n);put("timezone",null);}}));
  for(var raw:List.of("{\"goal_minutes\":0,\"timezone\":null}","{\"goal_minutes\":1500,\"timezone\":null}","{\"goal_minutes\":1.5,\"timezone\":null}","{\"goal_minutes\":\"30\",\"timezone\":null}"))assertThatThrownBy(()->DailyFocusGoal.validate(json.readTree(raw))).hasMessage("VALIDATION_FAILED");
 }
 @Test void zoneMustBeExplicitIanaRatherThanOffsetOrSystemDefault()throws Exception{
  DailyFocusGoal.validate(json.readTree("{\"goal_minutes\":30,\"timezone\":\"Asia/Seoul\"}"));
  assertThatThrownBy(()->DailyFocusGoal.zone("+09:00")).hasMessage("INVALID_TIMEZONE");
  assertThatThrownBy(()->DailyFocusGoal.validate(json.readTree("{\"goal_minutes\":30,\"timezone\":null,\"user_id\":5}"))).hasMessage("VALIDATION_FAILED");
 }
 @Test void duplicatesAndCrossSessionOverlapAreUnionedWithoutLosingSubMinutePrecision(){
  var spans=List.of(new DailyFocusGoal.Span(0,90001),new DailyFocusGoal.Span(30000,120001),new DailyFocusGoal.Span(0,90001));
  assertThat(DailyFocusGoal.union(spans,0,200000)).isEqualTo(120001);
  assertThat(DailyFocusGoal.union(spans,60000,120000)).isEqualTo(60000);
  assertThat(DailyFocusGoal.union(spans,120001,180000)).isZero();
 }
 @Test void midnightPartitionIsExclusiveAndDstDaysAreNotFixed24Hours(){
  var zone=ZoneId.of("America/New_York");
  for(var day:List.of(LocalDate.of(2026,3,8),LocalDate.of(2026,11,1))){
   long start=day.atStartOfDay(zone).toInstant().toEpochMilli(),mid=day.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli(),end=day.plusDays(2).atStartOfDay(zone).toInstant().toEpochMilli();
   var spans=List.of(new DailyFocusGoal.Span(start, end));
   assertThat(DailyFocusGoal.union(spans,start,mid)+DailyFocusGoal.union(spans,mid,end)).isEqualTo(end-start);
   assertThat(mid-start).isEqualTo(Duration.ofHours(day.getMonthValue()==3?23:25).toMillis());
  }
 }
 @Test void localDatetimeRoundTripCountsOnlyTodaysConfirmedTimeAndStillRejectsFutureReports() {
  // Connector/J returns LocalDateTime for untyped DATETIME and Timestamp for a typed read.
  String url="jdbc:h2:mem:"+UUID.randomUUID()+";MODE=MySQL;DATABASE_TO_LOWER=TRUE;TIME ZONE=Asia/Seoul";
  try(var source=new SingleConnectionDataSource(url,"sa","",true)){
   var db=new JdbcTemplate(source) {
    @Override protected RowMapper<Map<String,Object>> getColumnMapRowMapper(){
     return new ColumnMapRowMapper(){
      @Override protected Object getColumnValue(ResultSet rs,int column) throws SQLException {
       return rs.getMetaData().getColumnType(column)==java.sql.Types.TIMESTAMP
        ?rs.getObject(column,LocalDateTime.class):super.getColumnValue(rs,column);
      }
     };
    }
   };
   db.execute("CREATE TABLE daily_focus_goals(user_id BIGINT,goal_minutes INT,timezone VARCHAR(40),version INT,goal_effective_date DATE,updated_at DATETIME(3))");
   db.execute("CREATE TABLE daily_focus_timezones(user_id BIGINT,version INT,effective_at DATETIME(3))");
   db.execute("CREATE TABLE focus_sessions(id BIGINT,user_id BIGINT,duration_minutes INT,execution_status VARCHAR(24),source_session_id VARCHAR(36),policy_snapshot_id VARCHAR(36),executor_id VARCHAR(36),started_at DATETIME(3),ended_at DATETIME(3),body VARCHAR(512))");
   db.execute("CREATE TABLE policy_snapshots(id VARCHAR(36),user_id BIGINT,executor_id VARCHAR(36),created_at DATETIME(3))");
   db.execute("CREATE TABLE session_intervals(id INT,session_id BIGINT,kind VARCHAR(8),quality VARCHAR(20),start_at DATETIME(3),confirmed_until DATETIME(3))");
   var midnight=Instant.parse("2026-11-21T15:00:00Z");
   var now=Instant.parse("2026-11-22T13:00:00Z");
   db.update("INSERT INTO daily_focus_goals VALUES(1,300,'Asia/Seoul',13,'2026-11-22',?)",Timestamp.from(now));
   db.update("INSERT INTO daily_focus_timezones VALUES(1,13,?)",Timestamp.from(midnight));
   db.update("INSERT INTO focus_sessions(id,user_id,duration_minutes,execution_status) VALUES(5,1,30,'ENDED')");
   db.update("INSERT INTO session_intervals VALUES(1,5,'RUN','CONFIRMED',?,?)",Timestamp.from(midnight.minusSeconds(30)),Timestamp.from(midnight.plusSeconds(30)));
   db.update("INSERT INTO session_intervals VALUES(2,5,'RUN','CONFIRMED',?,?)",Timestamp.from(now.minusSeconds(60)),Timestamp.from(now));
   var auth=new MemberAuth(db,json,"https://fixture.invalid",Base64.getEncoder().encodeToString(new byte[32]),"chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/popup/popup.html");
   var goal=new DailyFocusGoal(auth);
   var today=goal.today(1,now,null);
   assertThat(today.path("updated_at").asText()).isEqualTo(now.toString());
   assertThat(today.path("period_start").asText()).isEqualTo(midnight.toString());
   assertThat(today.path("last_confirmed_at").asText()).isEqualTo(now.toString());
   assertThat(today.path("confirmed_ms").asLong()).isEqualTo(90_000L);
   assertThatThrownBy(()->goal.today(1,now.minusMillis(1),null)).hasMessage("READ_UNCONFIRMED");
  }
 }
 @Test void conflictAndVersionExhaustionCannotSilentlyOverwrite(){
  assertThatThrownBy(()->Option12Writes.expected(null,0)).hasMessage("PRECONDITION_REQUIRED");
  assertThatThrownBy(()->Option12Writes.expected("\"1\"",2)).hasMessage("VERSION_CONFLICT");
  assertThatThrownBy(()->Option12Writes.next(Option12Writes.MAX)).hasMessage("VERSION_CONFLICT");
 }
}
