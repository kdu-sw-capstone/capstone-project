package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static kr.ac.kdu.focurve.MemberAuth.instant;

/** Reconstructs closed RUN intervals from accepted browser transition receipts. */
final class CoordinatedFocusIntervals {
 record Transition(String action,String state,long time,long confirmed) {}
 record Run(long start,long end) {}

 static List<Run> reconstruct(List<Transition> history,long expected,long started,long released){
  if(expected<=0)return List.of();
  var runs=new ArrayList<Run>();
  long begin=-1,confirmed=0,previous=-1,sum=0;
  boolean ended=false;
  for(var next:history){
   if(ended||next.time()<previous||next.confirmed()<confirmed)return List.of();
   switch(next.action()){
    case "START" -> {
     if(previous!=-1||next.time()!=started||next.confirmed()!=0||!"RUNNING".equals(next.state()))return List.of();
     begin=next.time();
    }
    case "RESUME" -> {
     if(previous<0||begin!=-1||next.confirmed()!=confirmed||!"RUNNING".equals(next.state()))return List.of();
     begin=next.time();
    }
    case "PAUSE","END" -> {
     ended="END".equals(next.action());
     if(!next.state().equals(ended?"ENDED":"PAUSED")||previous<0||ended&&next.time()!=released)return List.of();
     long delta=next.confirmed()-confirmed;
     if(begin==-1){
      if(!ended||delta!=0)return List.of();
     }else{
      long elapsed=next.time()-begin;
      // Browser timing uses integer milliseconds. Allow only rounding at the receipt boundary.
      if(Math.abs(delta-elapsed)>2)return List.of();
      // Count only milliseconds supported by both the timer and this wall-clock RUN.
      long amount=Math.min(Math.min(delta,elapsed),expected-sum);
      if(amount>0){
       if(begin+amount>released)return List.of();
       runs.add(new Run(begin,begin+amount));sum+=amount;
      }
      begin=-1;
     }
    }
    default -> {return List.of();}
   }
   previous=next.time();
   confirmed=next.confirmed();
  }
  return ended&&confirmed>=expected?runs:List.of();
 }

 static boolean store(MemberExecution execution,long id,JsonNode session,Transition finalReceipt){
  var auth=execution.a;
  if(!(session instanceof ObjectNode record)||!record.hasNonNull("started_at")||execution.recordGap(id)||
    auth.one("SELECT id FROM session_intervals WHERE session_id=? LIMIT 1",id)!=null)return false;
  String uuid=session.path("session_id").asText();
  var run=auth.one("SELECT actor_generation,first_failure_json FROM amvp_focus_runs WHERE session_uuid=?",uuid);
  if(run==null)return false;
  if(run.get("first_failure_json")!=null){
   var failure=execution.parse(run.get("first_failure_json"));
   // A transport timeout on this exact END can be closed by its normal, on-time
   // Chrome release receipt. Reconstruct still requires every confirmed RUN interval.
   if(finalReceipt==null||!"FOCUS_COMMAND_EXPIRED".equals(failure.path("last_error_code").asText())
     ||!failure.path("operation_id").equals(session.path("operation_id")))return false;
  }
  var rows=auth.db.queryForList("""
   SELECT r.receipt_seq,r.observed_at,r.state_json,c.command_json
   FROM amvp_focus_receipts r JOIN amvp_focus_controls c ON c.operation_id=r.operation_id
   WHERE r.session_uuid=? AND r.actor_generation=? AND r.projected=true ORDER BY r.receipt_seq
   """,uuid,run.get("actor_generation"));
  var history=new ArrayList<Transition>();
  long sequence=0;
  for(var row:rows){
   if(((Number)row.get("receipt_seq")).longValue()!=++sequence)return false;
   var state=execution.parse(row.get("state_json"));
   if(state.hasNonNull("last_error_code"))return false;
   String action=execution.parse(row.get("command_json")).path("command").path("action").asText();
   history.add(new Transition(action,state.path("state").asText(),Instant.parse(instant(row.get("observed_at"))).toEpochMilli(),
    state.path("confirmed_ms").asLong(-1)));
  }
  if(finalReceipt!=null)history.add(finalReceipt);
  long active=session.path("active_duration_ms").asLong(-1),overrun=session.path("overrun_ms").asLong(0);
  if(history.isEmpty()||active<0||overrun<0||history.getLast().confirmed()!=active+overrun)return false;
  var intervals=reconstruct(history,active+overrun,
   Instant.parse(session.path("started_at").asText()).toEpochMilli(),Instant.parse(session.path("ended_at").asText()).toEpochMilli());
  if(intervals.isEmpty())return false;
  long boundedTotal=intervals.stream().mapToLong(runInterval->runInterval.end()-runInterval.start()).sum();
  long boundedActive=Math.min(active,boundedTotal),remaining=boundedActive;
  if(remaining<=0)return false;
  for(var interval:intervals){
   if(remaining==0)break;
   long duration=Math.min(remaining,interval.end()-interval.start());
   remaining-=duration;
   var start=Instant.ofEpochMilli(interval.start());
   var end=start.plusMillis(duration);
   var intervalId=UUID.randomUUID().toString();
   var original=auth.obj("interval_id",intervalId,"kind","RUN","start_at",start.toString(),
    "end_at",end.toString(),"duration_ms",duration,"quality","CONFIRMED");
   var payload=original.deepCopy().put("confirmed_until",end.toEpochMilli());
   payload.set("interval",original);
   auth.db.update("INSERT INTO session_intervals VALUES (?,?,'RUN',?,?,?,'CONFIRMED',?,?)",
    intervalId,id,Timestamp.from(start),Timestamp.from(end),duration,
    Timestamp.from(end),payload.toString());
  }
  // Receipts retain their original monotonic counts. All materialized statistics
  // use the same bounded RUN intervals so a rounding millisecond cannot enter a break.
  record.put("active_duration_ms",boundedActive).put("overrun_ms",boundedTotal-boundedActive);
  return true;
 }
}
