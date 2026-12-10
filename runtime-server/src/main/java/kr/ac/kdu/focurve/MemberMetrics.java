package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;
import java.time.*;
import java.util.*;
import static kr.ac.kdu.focurve.MemberAuth.*;import static kr.ac.kdu.focurve.MemberIntervals.*;

/** Read-only projection. Focus RUN time is never substituted for site usage time. */
@Profile("member-runtime | local-integration") @Component
class MemberMetrics {
 final MemberAuth a; final MemberExecution execution; final MemberReadModel read;
 MemberMetrics(MemberAuth a,MemberExecution execution,MemberReadModel read){this.a=a;this.execution=execution;this.read=read;}
 record Evidence(boolean collected,boolean partial,Long duration,Set<String> hosts){}
 boolean inRange(JsonNode s,MemberReadModel.Range r){
  if(!s.hasNonNull("started_at"))return false;
  long start=Instant.parse(text(s,"started_at")).toEpochMilli();
  long end=s.hasNonNull("ended_at")?Instant.parse(text(s,"ended_at")).toEpochMilli():System.currentTimeMillis();
  return start<r.to()&&end>r.from();
 }
 Evidence evidence(Identity i,MemberReadModel.Range range,String host){
  boolean collected=false,partial=false;Long duration=null;Set<String>hosts=new TreeSet<>();
  for(var row:a.db.queryForList("SELECT * FROM focus_sessions WHERE user_id=?",i.user())){
   JsonNode s=execution.parse(row.get("body"));
   if(i.executor()!=null&&!text(s,"executor_id").equals(i.executor())||!inRange(s,range))continue;
   JsonNode snapshot=execution.parse(a.one("SELECT payload FROM policy_snapshots WHERE id=? AND user_id=?",text(s,"policy_snapshot_id"),i.user()).get("payload"));
   boolean matching=false;
   for(JsonNode site:snapshot.path("sites")){
    String h=text(site,"canonical_host");
    if(Set.of("RECORD","BLOCK").contains(text(site,"access_policy"))){hosts.add(h);if(host==null||h.equals(host))matching=true;}
   }
   // Enabling a feature does not prove a producer existed in historical clients.
   // Accepted FEATURE rows are positive lower bounds; no watermark proves a
   // complete empty range, so feature-only zero remains NOT_COLLECTED.
   for(var feature:a.db.queryForList("SELECT DISTINCT x.target_host FROM access_events x JOIN event_receipts r ON r.event_id=x.event_id WHERE x.session_id=? AND x.target_kind='FEATURE' AND r.status='ACCEPTED'",row.get("id"))){String h=feature.get("target_host").toString();hosts.add(h);if(host==null||host.equals(h)){matching=true;partial=true;}}
   collected|=matching;
   if(matching)partial|=!text(s,"record_status").equals("COMPLETE");
   if(host==null){
    long budget=Math.multiplyExact(((Number)row.get("duration_minutes")).longValue(),60000L);
    Long confirmed=finalizedDuration(s,budget,range);
    if(confirmed==null){
     List<MemberConfirmedRun.Run> runs=new ArrayList<>();
     for(var interval:a.db.queryForList("SELECT id,start_at,confirmed_until,payload FROM session_intervals WHERE session_id=? AND kind='RUN' AND quality='CONFIRMED' ORDER BY start_at,id",row.get("id"))){
      JsonNode accepted=interval.get("payload")==null?null:execution.parse(interval.get("payload"));
      boolean hasOriginal=accepted!=null&&accepted.hasNonNull("start_at")&&accepted.path("confirmed_until").canConvertToLong();
      Instant start=hasOriginal?Instant.parse(text(accepted,"start_at")):Instant.parse(instant(interval.get("start_at")));
      Instant until=hasOriginal?Instant.ofEpochMilli(accepted.path("confirmed_until").asLong()):Instant.parse(instant(interval.get("confirmed_until")));
      runs.add(new MemberConfirmedRun.Run(interval.get("id").toString(),start,until));
     }
     confirmed=MemberConfirmedRun.duration(runs,budget,range.from(),range.to());
    }
    if(confirmed!=null)duration=duration==null?confirmed:Math.addExact(duration,confirmed);
   }
  }
  return new Evidence(collected,partial,duration,hosts);
 }
 // Use a finalized total only after the focus record is complete. Partial records contribute confirmed intervals.
 // Attribute it only when the entire session fits inside the requested window.
 private static Long finalizedDuration(JsonNode session,long budget,MemberReadModel.Range range){
  if(!(MemberExecution.coordinated(session)||"MEMBER_A1_CONFIRMED_1".equals(text(session,"time_accounting_mode")))||!"ENDED".equals(text(session,"execution_status"))
    ||!"COMPLETE".equals(text(session,"record_status"))||!session.hasNonNull("policy_released_at")||!session.hasNonNull("ended_at")
    ||!session.path("active_duration_ms").isIntegralNumber()||!session.path("active_duration_ms").canConvertToLong())return null;
  long duration=session.path("active_duration_ms").asLong();
  Instant start=Instant.parse(text(session,"started_at")),end=Instant.parse(text(session,"ended_at"));
  if(duration<0||duration>budget||!end.equals(Instant.parse(text(session,"policy_released_at")))||end.isBefore(start)
    ||start.toEpochMilli()<range.from()||end.toEpochMilli()>range.to())return null;
  return duration;
 }
 ObjectNode project(Identity i,MemberReadModel.Range range,String host,List<ObjectNode> all){
  Evidence proof=evidence(i,range,host);
  List<ObjectNode> selected=MemberMetricEvents.select(all,range.from(),range.to(),host);
  long repeat=selected.stream().filter(x->x.path("is_repeat").asBoolean()).count();
  // Accepted rows are observable lower bounds; pending rows make the result PARTIAL.
  boolean sessionless=selected.stream().anyMatch(SessionlessVisits::externalPolicy);
  boolean known=!selected.isEmpty() || proof.collected()&&!proof.partial();
  boolean repeatsKnown=selected.stream().allMatch(MemberMetricEvents::repeatKnown);
  String quality=selected.stream().anyMatch(x->text(x,"quality").equals("REVIEW_REQUIRED"))?"REVIEW_REQUIRED":sessionless||!proof.collected()&&!selected.isEmpty()?"PARTIAL":!proof.collected()?"NOT_COLLECTED":proof.partial()?"PARTIAL":selected.isEmpty()?"NO_DATA":"COMPLETE";
  return a.obj("total_access",known?selected.size():null,"repeat_access",known&&repeatsKnown?repeat:null,
    "blocked_access",known?selected.stream().filter(x->text(x,"event_type").startsWith("BLOCKED_")).count():null,
    "active_duration_ms",host==null?proof.duration():null,
    "repeat_ratio",known&&repeatsKnown&&!selected.isEmpty()?(double)repeat/selected.size():null,
    "quality",quality,"as_of",Instant.now().toString());
 }
 ObjectNode summary(Identity i,Map<String,String[]>q){Query.allowed(q,"from_date","to_date");return project(i,read.range(q),null,read.accesses(i));}
 ObjectNode targets(Identity i,Map<String,String[]>q){
  Query.allowed(q,"from_date","to_date","cursor","limit");var range=read.range(q);
  String context="TARGET:"+i.user()+":"+Objects.toString(i.executor(),"WEB")+":"+range.from()+":"+range.to();
  long after=Query.cursor(q,context);int limit=Query.limit(q),index=0;boolean more=false;ArrayNode items=a.json.createArrayNode();
  List<ObjectNode>all=read.accesses(i);Set<String>hosts=new TreeSet<>(evidence(i,range,null).hosts());
  for(ObjectNode row:all){long at=Instant.parse(text(row,"occurred_at")).toEpochMilli();if(at>=range.from()&&at<range.to())hosts.add(text(row,"target_host"));}
  for(String host:hosts){if(index++<after)continue;if(items.size()==limit){more=true;break;}ObjectNode item=project(i,range,host,all);item.put("host",host);items.add(item);}
  return Query.page(a,items,more,more?Query.encode(context,after+items.size()):null);
 }
}
