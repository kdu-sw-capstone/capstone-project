package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import static kr.ac.kdu.focurve.MemberAuth.*;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.*;

/** Server adapter for the existing schedule actor routes, never a RuntimePackage carrier. */
final class AmvpScheduleBridge implements AdditionalConfigStore.Admission {
 record Request(String requestId,String scheduleId,long version,Binding owner,Instant start,Instant end){}
 interface Actor {
  /** Same DB transaction: persist the existing actor command/session only. No remote effects here.
   * Return its persisted STARTING Session. Request ID is the immutable occurrence ID;
   * the actor must retain the fixed end and apply the existing D06/ACK contracts. */
  ObjectNode enqueue(Identity principal,Request request);
  /** Verify actual Core effect/release evidence behind this existing execution report.
   * Implementations must reject unverified evidence; transport OK is insufficient. */
  void verifyReport(Identity principal,Request request,ObjectNode report);
 }
 private final MemberAuth a;private final AdditionalConfigStore.Admission delegate;
 private final Actor actor;private final Clock clock;private final AdditionalConfigContract contract;
 AmvpScheduleBridge(MemberAuth auth,AdditionalConfigStore.Admission delegate,Actor actor,Clock clock){a=auth;this.delegate=delegate;this.actor=actor;this.clock=clock;contract=new AdditionalConfigContract(a.json);}
 public void verify(Identity principal,String executor,String binding,boolean mutation){delegate.verify(principal,executor,binding,mutation);}
 public AdditionalConfigStore.ApplyState appliedState(Map<String,Object> config){
  return config.get("kind").equals("FOCUS_SCHEDULE")?new AdditionalConfigStore.ApplyState("PENDING",null):delegate.appliedState(config);
 }
 public void publish(String binding,String configId,long revision,JsonNode value,boolean deleted){
  if(!value.path("kind").asText().equals("FOCUS_SCHEDULE")){delegate.publish(binding,configId,revision,value,deleted);return;}
  transaction();contract.validate("FocusSchedule",value);
  // RC2 explicitly leaves ONCE on the legacy actor route REVIEW_PENDING. Do not invent a wire extension.
  check(value.path("when").path("recurrence").asText().equals("WEEKLY"),503,"UNSUPPORTED_CONTRACT");
  var owner=a.one("SELECT user_id,executor_id FROM amvp_owner_bindings WHERE binding_id=?",binding);check(owner!=null,409,"STALE_OWNER");
  var prior=a.one("SELECT owner_binding_id FROM schedules WHERE id=? FOR UPDATE",configId);check(prior==null||prior.get("owner_binding_id").equals(binding),409,"STALE_OWNER");
  var config=a.one("SELECT version FROM amvp_configs WHERE config_id=? AND owner_binding_id=?",configId,binding);check(config!=null,409,"STALE_OWNER");
  var when=value.path("when");Object at=now();
  a.db.update("INSERT INTO schedules(id,owner_binding_id,user_id,executor_id,name,weekdays,start_local,timezone,duration_minutes,enabled,version,created_at,updated_at,deleted_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE name=VALUES(name),weekdays=VALUES(weekdays),start_local=VALUES(start_local),timezone=VALUES(timezone),duration_minutes=VALUES(duration_minutes),enabled=VALUES(enabled),version=VALUES(version),updated_at=VALUES(updated_at),deleted_at=VALUES(deleted_at)",configId,binding,owner.get("user_id"),owner.get("executor_id"),value.path("name").asText(),when.path("weekdays").toString(),when.path("start_local").asText(),when.path("timezone").asText(),value.path("duration_minutes").asInt(),!deleted&&value.path("enabled").asBoolean(),config.get("version"),at,at,deleted?at:null);
  // Never cancel an already issued session or rewrite an old occurrence's frozen version/end.
  a.db.update("UPDATE schedule_occurrences SET status='SKIPPED',reason='CONFIG_CHANGED' WHERE schedule_id=? AND session_id IS NULL AND status IN ('PENDING','WAITING_CONFLICT')",configId);
 }
 private Map<String,Object> owned(Identity principal,String id,boolean mutation){
  contract.validate("Uuid",a.json.valueToTree(id));
  var row=a.one("SELECT * FROM schedules WHERE id=? AND user_id=?"+(principal.executor()==null?"":" AND executor_id=?"),principal.executor()==null?new Object[]{id,principal.user()}:new Object[]{id,principal.user(),principal.executor()});
  check(row!=null,404,"RESOURCE_NOT_FOUND");
  var installation=a.one(MemberAuth.AVAILABLE_INSTALLATION+(mutation?" FOR UPDATE":""),row.get("executor_id"));
  check(installation!=null&&installation.get("current_user_id") instanceof Number&&((Number)installation.get("current_user_id")).longValue()==principal.user(),404,"RESOURCE_NOT_FOUND");
  var owner=a.one("SELECT * FROM amvp_owner_bindings WHERE binding_id=? AND executor_id=? AND user_id=? AND state='ACTIVE' AND closed_at IS NULL"+(mutation?" FOR UPDATE":""),row.get("owner_binding_id"),row.get("executor_id"),principal.user());
  check(owner!=null,409,"STALE_OWNER");delegate.verify(principal,row.get("executor_id").toString(),row.get("owner_binding_id").toString(),mutation);
  if(mutation)row=a.one("SELECT * FROM schedules WHERE id=? FOR UPDATE",id);
  return row;
 }
 static Optional<Instant> weekly(LocalDate date,LocalTime time,ZoneId zone){
  LocalDateTime local=date.atTime(time);var offsets=zone.getRules().getValidOffsets(local);
  return offsets.isEmpty()?Optional.empty():Optional.of(local.toInstant(offsets.getFirst()));
 }
 private void validStart(Map<String,Object> schedule,Instant start){
  var zone=ZoneId.of(schedule.get("timezone").toString());var local=start.atZone(zone);
  try{JsonNode days=a.json.readTree(schedule.get("weekdays").toString());boolean match=false;for(var day:days)match|=day.asInt()==local.getDayOfWeek().getValue();
   check(match&&weekly(local.toLocalDate(),LocalTime.parse(schedule.get("start_local").toString()),zone).filter(start::equals).isPresent(),422,"VALIDATION_FAILED");
  }catch(java.io.IOException invalid){throw new Failure(503,"STORE_UNCONFIRMED");}
 }
 ObjectNode schedules(Identity principal,String executor){
  contract.validate("Uuid",a.json.valueToTree(executor));check(principal.executor()==null||principal.executor().equals(executor),404,"RESOURCE_NOT_FOUND");
  var result=a.obj("next_cursor",null,"has_more",false);var items=result.putArray("items");
  var rows=a.db.queryForList("SELECT id FROM schedules WHERE user_id=? AND executor_id=? ORDER BY id LIMIT 101",principal.user(),executor);
  check(rows.size()<=100,503,"TOO_LARGE");
  for(var row:rows){var s=owned(principal,row.get("id").toString(),false);var value=a.obj("schedule_id",s.get("id"),"executor_id",executor,"name",s.get("name"),"start_local",s.get("start_local"),"timezone",s.get("timezone"),"duration_minutes",s.get("duration_minutes"),"enabled",s.get("enabled"),"version",s.get("version"),"created_at",instant(s.get("created_at")),"updated_at",instant(s.get("updated_at")),"deleted_at",s.get("deleted_at")==null?null:instant(s.get("deleted_at")));try{value.set("weekdays",a.json.readTree(s.get("weekdays").toString()));}catch(java.io.IOException e){throw new Failure(503,"STORE_UNCONFIRMED");}items.add(value);}
  return result;
 }
 private static boolean startWindowClosed(Instant at,Instant end){
  return Duration.between(at,end).compareTo(Duration.ofSeconds(60))<0;
 }
 ObjectNode claim(Identity principal,ObjectNode body){
  check(principal.executor()!=null,403,"FORBIDDEN_EXECUTOR");
  check(body.size()==3&&body.has("schedule_id")&&body.has("scheduled_start_at")&&body.path("version").isIntegralNumber()&&body.path("version").canConvertToLong()&&body.path("version").asLong()>0,400,"VALIDATION_FAILED");
  contract.validate("Utc",body.path("scheduled_start_at"));Instant start=Instant.parse(body.path("scheduled_start_at").asText());String id=body.path("schedule_id").asText();
  a.one("SELECT id FROM users WHERE id=? FOR UPDATE",principal.user());
  var schedule=owned(principal,id,true);long version=((Number)schedule.get("version")).longValue();check(version==body.path("version").asLong(),409,"VERSION_CONFLICT");
  check(schedule.get("deleted_at")==null&&Boolean.TRUE.equals(schedule.get("enabled")),409,"VERSION_CONFLICT");validStart(schedule,start);
  var existing=a.one("SELECT * FROM schedule_occurrences WHERE schedule_id=? AND scheduled_start_at=? FOR UPDATE",id,Timestamp.from(start));
  check(existing==null||((Number)existing.get("schedule_version")).longValue()==version,409,"VERSION_CONFLICT");
  if(existing!=null&&existing.get("session_id")!=null){var saved=a.one("SELECT body FROM focus_sessions WHERE id=? AND user_id=? AND executor_id=?",existing.get("session_id"),principal.user(),principal.executor());check(saved!=null,503,"STORE_UNCONFIRMED");return parse(saved.get("body"));}
  if(existing!=null&&existing.get("status").equals("SKIPPED"))return occurrence(principal,schedule,existing);
  Instant end=start.plusSeconds(((Number)schedule.get("duration_minutes")).longValue()*60),at=clock.instant();check(!at.isBefore(start),409,"VALIDATION_FAILED");
  String occurrenceId=existing==null?id():existing.get("id").toString();
  if(existing==null)a.db.update("INSERT INTO schedule_occurrences(id,schedule_id,schedule_version,scheduled_start_at,scheduled_end_at,status) VALUES(?,?,?,?,?,'PENDING')",occurrenceId,id,version,Timestamp.from(start),Timestamp.from(end));
  if(startWindowClosed(at,end))a.db.update("UPDATE schedule_occurrences SET status='SKIPPED',reason='EXPIRED' WHERE id=?",occurrenceId);
  else if(a.one("SELECT session_id FROM active_execution_locks WHERE user_id=? OR executor_id=?",principal.user(),principal.executor())!=null)a.db.update("UPDATE schedule_occurrences SET status='WAITING_CONFLICT',reason=NULL WHERE id=?",occurrenceId);
  else {
   check(actor!=null,503,"CAPABILITY_NOT_VERIFIED");var request=request(schedule,a.one("SELECT * FROM schedule_occurrences WHERE id=?",occurrenceId));
   ObjectNode session=actor.enqueue(principal,request);check(session!=null,503,"RESPONSE_UNCONFIRMED");
   var persisted=a.one("SELECT * FROM focus_sessions WHERE source_session_id=? AND user_id=? AND executor_id=?",session.path("session_id").asText(),principal.user(),principal.executor());
   check(persisted!=null&&persisted.get("execution_status").equals("STARTING"),503,"RESPONSE_UNCONFIRMED");
   var saved=parse(persisted.get("body"));check(saved.path("source").asText().equals("SCHEDULE")&&Instant.parse(saved.path("planned_end_at").asText()).equals(end),503,"RESPONSE_UNCONFIRMED");
   check(a.one("SELECT session_id FROM active_execution_locks WHERE user_id=? AND executor_id=? AND session_id=?",principal.user(),principal.executor(),persisted.get("id"))!=null,503,"RESPONSE_UNCONFIRMED");
   check(a.one("SELECT id FROM execution_commands WHERE session_id=? AND executor_id=? AND desired_revision=? AND kind='APPLY_POLICY'",persisted.get("id"),principal.executor(),persisted.get("desired_revision"))!=null,503,"RESPONSE_UNCONFIRMED");
   a.db.update("UPDATE schedule_occurrences SET status='STARTING',reason=NULL,session_id=? WHERE id=?",persisted.get("id"),occurrenceId);
   return saved;
  }
  return occurrence(principal,schedule,a.one("SELECT * FROM schedule_occurrences WHERE id=?",occurrenceId));
 }
 ObjectNode browserWindows(Identity principal){
  var saved=schedules(principal,principal.executor());
  Instant now=clock.instant();
  var result=a.obj("executor_id",principal.executor(),"observed_at",utc(now));
  var windows=result.putArray("windows");
  for(var schedule:saved.path("items")){
   if(!schedule.path("enabled").asBoolean()||schedule.hasNonNull("deleted_at"))continue;
   var zone=ZoneId.of(schedule.path("timezone").asText());
   var today=now.atZone(zone).toLocalDate();
   var localTime=LocalTime.parse(schedule.path("start_local").asText());
   int duration=schedule.path("duration_minutes").asInt();
   for(int offset=-1;offset<=7;offset++){
    var date=today.plusDays(offset);
    int weekday=date.getDayOfWeek().getValue();
    boolean allowed=false;
    for(var day:schedule.path("weekdays"))allowed|=day.asInt()==weekday;
    if(!allowed)continue;
    var next=weekly(date,localTime,zone);
    if(next.isEmpty())continue;
    var start=next.get();
    var end=start.plusSeconds(duration*60L);
    if(startWindowClosed(now,end))continue;
    windows.add(a.obj("schedule_id",schedule.path("schedule_id").asText(),"version",schedule.path("version").asLong(),
      "scheduled_start_at",utc(start),"scheduled_end_at",utc(end)));
    break;
   }
  }
  return result;
 }

 ObjectNode browserClaim(Identity principal,ObjectNode body){
  var result=claim(principal,body);
  if(!result.has("execution_status"))return a.obj("state",result.path("status").asText());
  String sessionId=result.path("session_id").asText();
  if(!"STARTING".equals(result.path("execution_status").asText()))return a.obj("state","ALREADY_ISSUED","session_id",sessionId);
  var row=a.one("""
    SELECT o.id,o.schedule_id,o.schedule_version,o.scheduled_start_at,o.scheduled_end_at,
           c.payload AS command_payload
    FROM schedule_occurrences o JOIN focus_sessions s
      ON s.id=o.session_id AND s.source='SCHEDULE' AND s.execution_status='STARTING'
    JOIN execution_commands c ON c.session_id=s.id AND c.executor_id=s.executor_id
      AND c.desired_revision=s.desired_revision AND c.kind='APPLY_POLICY' AND c.status='PENDING'
    WHERE s.source_session_id=? AND s.user_id=? AND s.executor_id=? AND o.schedule_id=?
      AND o.scheduled_start_at=? AND o.schedule_version=?
    """,sessionId,principal.user(),principal.executor(),body.path("schedule_id").asText(),
      Timestamp.from(Instant.parse(body.path("scheduled_start_at").asText())),body.path("version").asLong());
  check(row!=null,503,"RESPONSE_UNCONFIRMED");
  var occurrence=a.obj("occurrence_id",row.get("id"),"schedule_id",row.get("schedule_id"),
    "schedule_version",row.get("schedule_version"),"session_id",sessionId,
    "scheduled_start_at",utc(Instant.parse(instant(row.get("scheduled_start_at")))),
    "scheduled_end_at",utc(Instant.parse(instant(row.get("scheduled_end_at")))));
  return a.obj("state","STARTING","occurrence",occurrence,"session",result,"command",parse(row.get("command_payload")));
 }

 ObjectNode browserAuthorization(Identity principal,String scheduleId,String occurrenceId,ObjectNode body,
     long tokenExpiresMs,String extensionId){
  transaction();
  check(principal.executor()!=null&&actor!=null,403,"FORBIDDEN_EXECUTOR");
  var schedule=owned(principal,scheduleId,true);
  contract.validate("Uuid",a.json.valueToTree(occurrenceId));
  var occurrence=a.one("""
    SELECT * FROM schedule_occurrences
    WHERE id=? AND schedule_id=? AND session_id IS NOT NULL AND status='STARTING' FOR UPDATE
    """,occurrenceId,scheduleId);
  check(occurrence!=null,409,"SCHEDULE_AUTHORIZATION_UNAVAILABLE");
  var session=a.one("""
    SELECT s.* FROM focus_sessions s JOIN active_execution_locks l
      ON l.session_id=s.id AND l.user_id=s.user_id AND l.executor_id=s.executor_id AND l.revision=s.desired_revision
    WHERE s.id=? AND s.source_session_id=? AND s.user_id=? AND s.executor_id=?
      AND s.source='SCHEDULE' AND s.execution_status IN ('STARTING','RUNNING') FOR UPDATE
    """,occurrence.get("session_id"),body.path("session_id").asText(),principal.user(),principal.executor());
  check(session!=null,409,"SCHEDULE_AUTHORIZATION_UNAVAILABLE");
  boolean continuing="RUNNING".equals(session.get("execution_status"));
  var row=a.one("""
    SELECT id,execute_before,payload FROM execution_commands
    WHERE id=? AND session_id=? AND executor_id=? AND desired_revision=? AND kind='APPLY_POLICY'
      AND status=? AND execute_before IS NOT NULL FOR UPDATE
    """,body.path("command_id").asText(),session.get("id"),principal.executor(),session.get("desired_revision"),
    continuing?"ACKNOWLEDGED":"PENDING");
  check(row!=null,409,"SCHEDULE_AUTHORIZATION_UNAVAILABLE");
  var command=parse(row.get("payload"));
  var sessionBody=parse(session.get("body"));
  var snapshot=command.path("snapshot");
  String snapshotId=session.get("policy_snapshot_id").toString();
  var frozen=a.one("SELECT payload FROM policy_snapshots WHERE id=? AND user_id=? AND executor_id=?",
    snapshotId,principal.user(),principal.executor());
  check(frozen!=null&&snapshot.equals(parse(frozen.get("payload"))),503,"STORE_UNCONFIRMED");
  Instant issuedUntil=Instant.parse(command.path("execute_before").asText());
  check(command.path("command_id").asText().equals(row.get("id"))
    &&command.path("session_id").asText().equals(session.get("source_session_id"))
    &&command.path("executor_id").asText().equals(principal.executor())
    &&"APPLY_POLICY".equals(command.path("type").asText())
    &&command.path("desired_revision").asLong(-1)==((Number)session.get("desired_revision")).longValue()
    &&snapshot.path("policy_snapshot_id").asText().equals(snapshotId)
    &&snapshot.path("owner_user_id").asText().equals(Long.toString(principal.user()))
    &&snapshot.path("executor_id").asText().equals(principal.executor()),503,"STORE_UNCONFIRMED");
  var request=request(schedule,occurrence);
  check(request.end().equals(Instant.parse(sessionBody.path("planned_end_at").asText())),503,"STORE_UNCONFIRMED");

  Instant now=clock.instant().truncatedTo(java.time.temporal.ChronoUnit.MILLIS);
  Instant expires=continuing
    ? Collections.min(List.of(now.plusSeconds(10),Instant.ofEpochMilli(tokenExpiresMs)))
    : Collections.min(List.of(now.plusSeconds(10),request.end(),issuedUntil,
        Instant.parse(instant(row.get("execute_before"))),Instant.ofEpochMilli(tokenExpiresMs)));
  check(!now.isBefore(request.start())&&expires.isAfter(now),409,"SCHEDULE_WINDOW_CLOSED");
  return a.obj("purpose",continuing?"BROWSER_SCHEDULE_RESUME_1":"BROWSER_SCHEDULE_START_1","request_id",body.path("request_id").asText(),
    "server_url",a.origin+"/api/v1","extension_id",extensionId,"owner_user_id",Long.toString(principal.user()),
    "executor_id",principal.executor(),"schedule_id",scheduleId,"occurrence_id",occurrenceId,
    "schedule_version",request.version(),"session_id",session.get("source_session_id"),
    "command_id",row.get("id"),"desired_revision",session.get("desired_revision"),"policy_snapshot_id",snapshotId,
    "command_sha256",BrowserFocusCanonical.digest(command),"snapshot_sha256",BrowserFocusCanonical.digest(snapshot),
    "scheduled_start_at",utc(request.start()),"scheduled_end_at",utc(request.end()),"observed_at",utc(now),
    "expires_at",utc(expires));
 }
 ObjectNode occurrences(Identity principal,String id){
  var schedule=owned(principal,id,false);var rows=a.db.queryForList("SELECT * FROM schedule_occurrences WHERE schedule_id=? ORDER BY scheduled_start_at DESC LIMIT 101",id);check(rows.size()<=100,503,"TOO_LARGE");
  var result=a.obj("next_cursor",null,"has_more",false);var items=result.putArray("items");for(var row:rows)items.add(occurrence(principal,schedule,row));return result;
 }
 private Request request(Map<String,Object> schedule,Map<String,Object> row){
  var owner=a.one("SELECT owner_epoch FROM amvp_owner_bindings WHERE binding_id=?",schedule.get("owner_binding_id"));
  return new Request(row.get("id").toString(),schedule.get("id").toString(),((Number)row.get("schedule_version")).longValue(),new Binding(schedule.get("owner_binding_id").toString(),schedule.get("executor_id").toString(),((Number)schedule.get("user_id")).longValue(),((Number)owner.get("owner_epoch")).longValue()),Instant.parse(instant(row.get("scheduled_start_at"))),Instant.parse(instant(row.get("scheduled_end_at"))));
 }
 private ObjectNode occurrence(Identity principal,Map<String,Object> schedule,Map<String,Object> row){
  String status=row.get("status").toString(),reason=(String)row.get("reason"),sessionId=null;
  Instant end=Instant.parse(instant(row.get("scheduled_end_at")));
  if(row.get("session_id")==null&&(status.equals("PENDING")||status.equals("WAITING_CONFLICT"))
      &&startWindowClosed(clock.instant(),end)){
   // An occurrence that can no longer start should not stay in the waiting view.
   // A later claim still records the terminal state under the existing locks.
   status="SKIPPED";
   reason="EXPIRED";
  }
  if(row.get("session_id")!=null){
   var session=a.one("SELECT * FROM focus_sessions WHERE id=? AND user_id=? AND executor_id=?",row.get("session_id"),principal.user(),schedule.get("executor_id"));check(session!=null,503,"STORE_UNCONFIRMED");sessionId=session.get("source_session_id").toString();
   // Existing immutable receipts are the source. Failed/uncertain history cannot become success by a later ACK.
   var reports=a.db.queryForList("SELECT * FROM execution_reports WHERE session_id=? AND executor_id=? ORDER BY observed_at DESC,id DESC LIMIT 1",row.get("session_id"),schedule.get("executor_id"));
   boolean unknown=Set.of("UNKNOWN","START_FAILED").contains(session.get("execution_status")),failed=session.get("execution_status").equals("START_FAILED");
   var failure=a.one("SELECT result FROM execution_reports WHERE session_id=? AND result IN ('FAILED','UNCONFIRMED') ORDER BY result LIMIT 1",row.get("session_id"));
   unknown|=failure!=null;failed|=failure!=null&&failure.get("result").equals("FAILED");
   if(unknown){reason=failed?"EXECUTION_FAILED":"EXECUTION_UNKNOWN";}
   if(actor==null||reports.isEmpty()){if(!unknown)reason="EVIDENCE_UNCONFIRMED";}
   else {
    var latest=reports.getFirst();var payload=parse(latest.get("payload"));
    try{
     verifyReportLink(session,latest,payload);
     actor.verifyReport(principal,request(schedule,row),payload);
     if(!unknown&&session.get("execution_status").equals("RUNNING")&&latest.get("result").equals("APPLIED"))status="RUNNING";
     else if(session.get("execution_status").equals("ENDED")&&latest.get("result").equals("RELEASED")&&payload.path("rollback_confirmed").asBoolean()&&parse(session.get("body")).hasNonNull("policy_released_at")&&a.one("SELECT session_id FROM active_execution_locks WHERE session_id=?",row.get("session_id"))==null)status="FINISHED";
     else if(!unknown)reason="EVIDENCE_UNCONFIRMED";
    }catch(Failure unconfirmed){if(!unknown)reason="EVIDENCE_UNCONFIRMED";}
   }
  }
  return a.obj("occurrence_id",row.get("id"),"schedule_id",row.get("schedule_id"),"schedule_version",row.get("schedule_version"),"scheduled_start_at",utc(Instant.parse(instant(row.get("scheduled_start_at")))),"scheduled_end_at",utc(end),"status",status,"reason",reason,"session_id",sessionId);
 }
 private void verifyReportLink(Map<String,Object> session,Map<String,Object> receipt,ObjectNode payload){
  Object sessionRow=session.get("id"),executor=session.get("executor_id");
  String sessionId=session.get("source_session_id").toString();
  long revision=((Number)receipt.get("desired_revision")).longValue();
  long sessionRevision=((Number)session.get("desired_revision")).longValue();
  boolean release="RELEASED".equals(receipt.get("result"));
  Object commandId=receipt.get("command_id");
  check(receipt.get("payload_hash").equals(hash(receipt.get("payload").toString()))
    &&payload.path("session_id").asText().equals(sessionId),409,"RESPONSE_UNCONFIRMED");
  if(commandId!=null){
   check(revision==sessionRevision,409,"RESPONSE_UNCONFIRMED");
   var command=a.one("SELECT kind FROM execution_commands WHERE id=? AND session_id=? AND executor_id=? AND desired_revision=?",
     commandId,sessionRow,executor,revision);
   check(command!=null&&(release?"RELEASE_POLICY":"APPLY_POLICY").equals(command.get("kind")),409,"RESPONSE_UNCONFIRMED");
   return;
  }
  // The existing reconcile route stores local END against the APPLY revision
  // and advances the owning session's revision after confirmed release.
  check(release&&"ENDED".equals(session.get("execution_status"))&&revision==sessionRevision-1
    &&payload.has("command_id")&&payload.path("command_id").isNull()
    &&payload.path("executor_id").asText().equals(executor)
    &&payload.path("report_id").asText().equals(receipt.get("id"))
    &&payload.path("desired_revision").asLong(-1)==revision
    &&"RELEASED".equals(payload.path("result").asText()),409,"RESPONSE_UNCONFIRMED");
  var actionRow=a.one("SELECT id,payload,payload_hash FROM local_execution_actions WHERE session_id=? AND seq=1",sessionRow);
  check(actionRow!=null&&actionRow.get("payload_hash").equals(hash(actionRow.get("payload").toString())),
    409,"RESPONSE_UNCONFIRMED");
  var action=parse(actionRow.get("payload"));
  check(action.path("action_id").asText().equals(actionRow.get("id"))
    &&"END".equals(action.path("type").asText())&&action.path("local_action_seq").asLong()==1
    &&action.path("session_id").asText().equals(sessionId)&&action.path("base_revision").asLong(-1)==revision
    &&action.path("policy_snapshot_id").asText().equals(session.get("policy_snapshot_id"))
    &&action.path("restoration_digest").asText().matches("[0-9a-f]{64}")
    &&action.path("report").equals(payload),409,"RESPONSE_UNCONFIRMED");
  var original=a.one("SELECT id FROM execution_commands WHERE id=? AND session_id=? AND executor_id=? AND desired_revision=? AND kind='APPLY_POLICY'",
    action.path("original_command_id").asText(),sessionRow,executor,revision);
  check(original!=null,409,"RESPONSE_UNCONFIRMED");
 }
 private ObjectNode parse(Object raw){try{return (ObjectNode)a.json.readTree(raw.toString());}catch(java.io.IOException e){throw new Failure(503,"STORE_UNCONFIRMED");}}
}
