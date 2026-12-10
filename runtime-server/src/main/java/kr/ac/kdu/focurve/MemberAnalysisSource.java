package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.*;
import java.util.*;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Existing member read model + accepted CONFIRMED RUN ledger. No collector or inferred tail. */
final class MemberAnalysisSource implements AnalysisJobBridge.Source {
 final MemberAuth auth;final MemberReadModel read;final MemberMetrics metrics;final Clock clock;
 MemberAnalysisSource(MemberAuth auth,MemberReadModel read,MemberMetrics metrics,Clock clock){this.auth=auth;this.read=read;this.metrics=metrics;this.clock=clock;}
 public AnalysisSafety.Input freeze(Identity identity,LocalDate from,LocalDate to){
  check(!to.isBefore(from)&&java.time.temporal.ChronoUnit.DAYS.between(from,to)<366,422,"INVALID_DATE_RANGE");
  new DailyFocusGoal(auth).owner(identity.user());
  Map<String,String[]> q=Map.of("from_date",new String[]{from.toString()},"to_date",new String[]{to.toString()});
  var range=read.range(q);long now=clock.instant().toEpochMilli();
  var accepted=read.accesses(identity);var summary=metrics.project(identity,range,null,accepted);
  ObjectNode values=auth.json.createObjectNode();
  // Only complete/known access aggregates are sent. Partial, not-collected and review-required
  // are NOT converted to zero. Confirmed RUN remains an independent positive lower bound.
  boolean known=Set.of("COMPLETE","NO_DATA").contains(summary.path("quality").asText());
  for(String id:List.of("total_access","repeat_access","blocked_access")){
   if(known&&summary.path(id).isIntegralNumber())values.set(id,summary.get(id));else values.putNull(id);
  }
  List<DailyFocusGoal.Span> spans=new ArrayList<>();Map<Long,Long> remaining=new HashMap<>();Long cutoff=null;
  String scope=identity.executor()==null?"":" AND s.executor_id=?";
  Object[] args=identity.executor()==null?new Object[]{identity.user()}:new Object[]{identity.user(),identity.executor()};
  var intervals=auth.db.query("SELECT i.session_id,i.start_at,i.confirmed_until,s.duration_minutes FROM session_intervals i JOIN focus_sessions s ON s.id=i.session_id WHERE s.user_id=?"+scope+" AND i.kind='RUN' AND i.quality='CONFIRMED' ORDER BY i.session_id,i.start_at,i.id",
   (rs,n)->new DailyFocusGoal.Run(rs.getLong("session_id"),rs.getTimestamp("start_at").getTime(),rs.getTimestamp("confirmed_until").getTime(),rs.getLong("duration_minutes")*60000),args);
  check(intervals.size()<=50000,503,"TEMPORARILY_UNAVAILABLE");
  for(var row:intervals){
   long sid=row.sessionId(),start=row.start(),until=row.confirmedUntil();
   check(until>=start&&until<=now,409,"READ_UNCONFIRMED");
   long budget=remaining.getOrDefault(sid,row.budget());
   long counted=Math.min(budget,until-start);remaining.put(sid,budget-counted);
   spans.add(new DailyFocusGoal.Span(start,start+counted));
   if(counted>0&&start+counted>range.from()&&start<range.to())cutoff=max(cutoff,until);
  }
  values.put("active_duration_ms",DailyFocusGoal.union(spans,range.from(),Math.min(range.to(),now)));
  long completed=0;String cursor=null;
  do{
   var query=new HashMap<>(q);query.put("status",new String[]{"ENDED"});query.put("limit",new String[]{"100"});if(cursor!=null)query.put("cursor",new String[]{cursor});
   var page=read.sessions(identity,query);
   for(var session:page.path("items")){
    // ENDED is the existing execution completion fact. PARTIAL record delivery does not
    // undo a confirmed END; access completeness is handled separately as null above.
    check(session.hasNonNull("started_at")&&session.hasNonNull("ended_at"),409,"READ_UNCONFIRMED");
    long begin=Instant.parse(session.path("started_at").asText()).toEpochMilli(),end=Instant.parse(session.path("ended_at").asText()).toEpochMilli();
    check(end>=begin&&end<=now,409,"READ_UNCONFIRMED");completed++;cutoff=max(cutoff,end);
   }
   cursor=page.path("has_more").asBoolean()?page.path("next_cursor").asText():null;
   check(cursor==null||!cursor.isBlank(),409,"READ_UNCONFIRMED");
  }while(cursor!=null);
  values.put("completed_sessions",completed);
  // Receipt reception is a real, stable source watermark, not this GET's changing wall clock.
  for(var receipt:auth.db.query("SELECT r.received_at,r.payload FROM event_receipts r JOIN access_events x ON x.event_id=r.event_id JOIN focus_sessions s ON s.id=r.resolved_session_id WHERE s.user_id=? AND r.status='ACCEPTED'",
   (rs,n)->new Receipt(rs.getTimestamp("received_at").getTime(),rs.getString("payload")),identity.user())){
   var event=AnalysisFeedback.parse(receipt.payload());
   if(identity.executor()!=null&&!event.path("executor_id").asText().equals(identity.executor()))continue;
   long occurred=Instant.parse(event.path("occurred_at").asText()).toEpochMilli();if(occurred<range.from()||occurred>=range.to())continue;
   long received=receipt.receivedAt();check(received<=now,409,"READ_UNCONFIRMED");cutoff=max(cutoff,received);
  }
  // No evidence means no artificial as_of, no synthetic snapshot and no provider submission.
  check(cutoff!=null,422,"INSUFFICIENT_DATA");
  return AnalysisSafety.freeze(from.toString(),to.toString(),Instant.ofEpochMilli(cutoff).toString(),values);
 }
 private record Receipt(long receivedAt,String payload){}
 static Long max(Long prior,long value){return prior==null?value:Math.max(prior,value);}
}
