package kr.ac.kdu.focurve;
import java.time.*;import java.util.*;
import static kr.ac.kdu.focurve.MemberAuth.*;
/** KST hourly view of existing accepted RUN, not browser usage or clock authority. */
final class MemberHourlyConfirmedRun {
 static final ZoneId KST=ZoneId.of("Asia/Seoul");
 static Long[] hours(List<MemberConfirmedRun.Run> runs,long budget,long from,long to){
  MemberConfirmedRun.duration(runs,budget,from,to); // existing validation / duplicate / overlap contract
  Long[] result=new Long[24];Map<String,MemberConfirmedRun.Run> unique=new HashMap<>();for(var row:runs)unique.putIfAbsent(row.id(),row);
  var ordered=new ArrayList<>(unique.values());ordered.sort(Comparator.comparing(MemberConfirmedRun.Run::start).thenComparing(MemberConfirmedRun.Run::id));
  long remaining=budget;
  for(var row:ordered){long start=row.start().toEpochMilli(),end=row.until().toEpochMilli();long admitted=Math.min(remaining,Math.subtractExact(end,start));remaining-=admitted;
   long at=Math.max(start,from),until=Math.min(Math.addExact(start,admitted),to);
   if(start==end&&start>=from&&start<to){int h=Instant.ofEpochMilli(start).atZone(KST).getHour();if(result[h]==null)result[h]=0L;}
   while(at<until){var local=Instant.ofEpochMilli(at).atZone(KST);long boundary=local.withMinute(0).withSecond(0).withNano(0).plusHours(1).toInstant().toEpochMilli();long next=Math.min(until,boundary);int hour=local.getHour();result[hour]=Math.addExact(result[hour]==null?0:result[hour],next-at);at=next;}
  }return result;
 }
 static Long[] query(MemberAuth a,MemberReadModel read,Identity identity,MemberReadModel.Range range){
  var metrics=new MemberMetrics(a,read.e,read);Long[] total=new Long[24];
  var sessions=a.db.queryForList("SELECT * FROM focus_sessions WHERE user_id=? LIMIT 50001",identity.user());check(sessions.size()<=50000,503,"TEMPORARILY_UNAVAILABLE");int count=0;
  for(var session:sessions){var body=read.e.parse(session.get("body"));if(identity.executor()!=null&&!MemberIntervals.text(body,"executor_id").equals(identity.executor())||!metrics.inRange(body,range))continue;
   var intervals=a.db.queryForList("SELECT id,start_at,confirmed_until FROM session_intervals WHERE session_id=? AND kind='RUN' AND quality='CONFIRMED' ORDER BY start_at,id LIMIT 50001",session.get("id"));count=Math.addExact(count,intervals.size());check(count<=50000,503,"TEMPORARILY_UNAVAILABLE");
   List<MemberConfirmedRun.Run> runs=new ArrayList<>();for(var row:intervals)runs.add(new MemberConfirmedRun.Run(row.get("id").toString(),Instant.parse(instant(row.get("start_at"))),Instant.parse(instant(row.get("confirmed_until")))));
   var values=hours(runs,Math.multiplyExact(((Number)session.get("duration_minutes")).longValue(),60000L),range.from(),range.to());
   for(int h=0;h<24;h++)if(values[h]!=null)total[h]=Math.addExact(total[h]==null?0:total[h],values[h]);
  }return total;
 }
}
