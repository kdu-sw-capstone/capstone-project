package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import org.springframework.stereotype.Component;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.*;
import static kr.ac.kdu.focurve.MemberAuth.*;
import static kr.ac.kdu.focurve.MemberIntervals.*;

@org.springframework.context.annotation.Profile("member-runtime | local-integration")
@Component
class MemberExecution {
 final MemberAuth a;final ObjectMapper json;MemberExecution(MemberAuth a,ObjectMapper j){this.a=a;json=j;}
 ObjectNode parse(Object raw){try{return (ObjectNode)json.readTree(raw.toString());}catch(Exception e){throw new IllegalStateException("INVALID_STORED_JSON");}}
 ObjectNode session(String id,Identity i){uuid(id);var row=a.one("SELECT * FROM focus_sessions WHERE source_session_id=? AND user_id=? FOR UPDATE",id,i.user());check(row!=null,404,"SESSION_NOT_FOUND");check(i.executor()==null||i.executor().equals(row.get("executor_id")),403,"EXECUTOR_MISMATCH");ObjectNode value=parse(row.get("body"));if(DomTransition.expire(value,System.currentTimeMillis())|NativeTransition.expire(value,System.currentTimeMillis()))save(value);return value;}
 void expireWaiting(Identity i){for(var row:a.db.queryForList("SELECT source_session_id,executor_id FROM focus_sessions WHERE user_id=? AND execution_status IN ('NATIVE_VERIFYING','EFFECT_VERIFYING') ORDER BY id FOR UPDATE",i.user())){if(i.executor()==null||i.executor().equals(row.get("executor_id")))session(row.get("source_session_id").toString(),i);}}
 long internal(String id){return a.db.queryForObject("SELECT id FROM focus_sessions WHERE source_session_id=?",Long.class,id);}
 void save(ObjectNode s){s.put("version",s.path("version").asLong(1)+1);a.db.update("UPDATE focus_sessions SET execution_status=?,desired_revision=?,body=? WHERE source_session_id=?",text(s,"execution_status"),s.path("desired_revision").asLong(),s.toString(),text(s,"session_id"));syncTyped(s);}
 static Timestamp nullableTime(JsonNode s,String key){return s.hasNonNull(key)?Timestamp.from(Instant.parse(text(s,key))):null;}
 void syncTyped(ObjectNode s){a.db.update("UPDATE focus_sessions SET source=?,origin=?,record_status=?,active_duration_ms=?,overrun_ms=?,version=?,started_at=?,planned_end_at=?,ended_at=?,policy_released_at=?,end_reason=?,last_error_code=? WHERE source_session_id=?",text(s,"source"),text(s,"origin"),text(s,"record_status"),s.path("active_duration_ms").asLong(),s.path("overrun_ms").asLong(),s.path("version").asLong(),nullableTime(s,"started_at"),nullableTime(s,"planned_end_at"),nullableTime(s,"ended_at"),nullableTime(s,"policy_released_at"),s.hasNonNull("end_reason")?text(s,"end_reason"):null,s.hasNonNull("last_error_code")?text(s,"last_error_code"):null,text(s,"session_id"));}
 static boolean coordinated(JsonNode body){return "COORDINATED".equals(body.path("execution_mode").asText());}

 /** The caller has verified the current, next, Chrome-backed receipt in this transaction.
  * FocusState owns PAUSED/RESUMING. D06 is never issued or advanced by this lane. */
 static void acceptCoordinatedProjection(MemberAuth auth,Identity principal,Map<String,Object> session,
                                         ObjectNode issued,ObjectNode state,Instant observedAt,String endReason,boolean normalReceipt){
  if(session.get("body")==null)return;
  var execution=new MemberExecution(auth,auth.json);
  var body=execution.parse(session.get("body"));
  if(!coordinated(body))return;
  AmvpBridgeSupport.transaction();
  String sid=text(body,"session_id"),executor=text(body,"executor_id");
  var cmd=issued.path("command");var ref=cmd.path("focus_ref");
  check(principal.executor()!=null&&principal.executor().equals(executor)&&executor.equals(session.get("executor_id"))
    &&principal.user()==((Number)session.get("user_id")).longValue()
    &&sid.equals(session.get("source_session_id"))&&sid.equals(ref.path("session_id").asText())
    &&ref.path("snapshot_id").asText().equals(body.path("policy_snapshot_id").asText())
    &&ref.equals(state.path("focus_ref"))&&cmd.path("operation_id").equals(state.path("operation_id")),409,"SOURCE_CONFLICT");
  long internal=((Number)session.get("id")).longValue(),rev=ref.path("desired_revision").asLong();
  var lock=auth.one("SELECT session_id FROM active_execution_locks WHERE session_id=? AND user_id=? AND executor_id=? AND revision=? FOR UPDATE",
    internal,principal.user(),executor,rev);
  check(lock!=null&&body.path("desired_revision").asLong()==rev,409,"RELEASE_UNCONFIRMED");
  String action=cmd.path("action").asText(),actual=state.path("state").asText();
  boolean ending="END".equals(action);
  String expected=switch(action){case "START","RESUME"->"RUNNING";case "PAUSE"->"PAUSED";case "END"->"ENDED";default->"";};
  check(!expected.isEmpty()&&expected.equals(actual),409,"SOURCE_CONFLICT");
  String previous=text(body,"execution_status");
  check(action.equals("START")?"STARTING".equals(previous):"RUNNING".equals(previous)||ending&&"STARTING".equals(previous),409,"RELEASE_UNCONFIRMED");
  long duration=body.path("duration_minutes").asLong()*60000,confirmed=state.path("confirmed_ms").asLong(-1);
  check(confirmed>=body.path("active_duration_ms").asLong()+body.path("overrun_ms").asLong(),409,"SOURCE_CONFLICT");
  body.put("active_duration_ms",Math.min(duration,confirmed)).put("overrun_ms",Math.max(0,confirmed-duration))
    .put("remaining_ms",state.path("remaining_ms").asLong()).put("execution_status",ending?"ENDED":"RUNNING");
  body.put("operation_id",cmd.path("operation_id").asText());
  if("RUNNING".equals(actual))body.put("planned_end_at",observedAt.plusMillis(state.path("remaining_ms").asLong()).toString());
  else body.remove("planned_end_at");
  if(action.equals("START"))body.put("started_at",observedAt.toString());
  if(ending){
   body.put("ended_at",observedAt.toString()).put("policy_released_at",observedAt.toString());
   if(endReason!=null)body.put("end_reason",endReason);
   var terminal=new CoordinatedFocusIntervals.Transition("END",actual,observedAt.toEpochMilli(),confirmed);
   body.put("record_status",normalReceipt&&CoordinatedFocusIntervals.store(execution,internal,body,terminal)?"COMPLETE":"PARTIAL");
   check(auth.db.update("DELETE FROM active_execution_locks WHERE session_id=? AND user_id=? AND executor_id=? AND revision=?",
     internal,principal.user(),executor,rev)==1,409,"RELEASE_UNCONFIRMED");
  }
  if(action.equals("START")||ending)
   auth.db.update("UPDATE operations SET status='SUCCEEDED' WHERE resource_id=? AND user_id=? AND status='PENDING'",sid,principal.user());
  execution.save(body);
 }
 void ownerLock(Identity i){a.one("SELECT id FROM users WHERE id=? FOR UPDATE",i.user());}
 private void ownedExecutor(Identity i,String ex){uuid(ex);check(i.executor()==null||i.executor().equals(ex),403,"EXECUTOR_MISMATCH");var row=a.one("SELECT id FROM extension_installations WHERE id=? AND current_user_id=? FOR UPDATE",ex,i.user());check(row!=null,403,"EXECUTOR_MISMATCH");}
 void executor(Identity i,String ex){
  ownedExecutor(i,ex);
  check(a.one("SELECT executor_id FROM focus_executor_retirements WHERE executor_id=?",ex)==null,403,"EXECUTOR_RETIRED");
 }
 void assertRetiredSessionRead(Identity i,String externalId){
  if(i.executor()==null)return;
  var retirement=LostFocusRetirement.scope(a,i,i.executor());
  if(retirement!=null)check(retirement.pending()&&retirement.sessionId()==internal(externalId),403,"EXECUTOR_RETIRED");
 }
 ObjectNode snapshot(Identity i,String ex){return snapshot(i,ex,false);}
 ObjectNode snapshot(Identity i,String ex,boolean mixedSites){
  boolean hasAlways=false;
  String at=Instant.now().toString();ArrayNode sites=json.createArrayNode();for(var row:a.db.queryForList("SELECT * FROM sites WHERE user_id=? AND deleted_at IS NULL ORDER BY id",i.user())){
   // The session wire cannot represent an independently owned always-on rule.
   Object timing=row.get("block_timing");
   boolean always="ALWAYS".equals(timing);
   check(timing==null||"FOCUS".equals(timing)||(mixedSites&&always&&"BLOCK".equals(row.get("access_policy"))),422,"UNSUPPORTED_POLICY");
   hasAlways|=always;
   check(MemberSites.validDisplayName(row.get("display_name").toString()),422,"INVALID_SNAPSHOT");ArrayNode features=json.createArrayNode();for(var feature:a.db.queryForList("SELECT feature_code,enabled FROM site_feature_policies WHERE site_id=?",row.get("id")))features.add(a.obj("feature_code",feature.get("feature_code"),"enabled",feature.get("enabled")));sites.add(a.obj("site_id",row.get("id").toString(),"canonical_host",row.get("canonical_host"),"include_subdomains",row.get("include_subdomains"),"access_policy",row.get("access_policy"),"purpose",row.get("purpose"),"display_name",row.get("display_name"),"version",row.get("version"),"created_at",instant(row.get("created_at")),"updated_at",instant(row.get("updated_at")),"feature_policies",features));if(mixedSites&&"BLOCK".equals(row.get("access_policy"))) ((ObjectNode)sites.get(sites.size()-1)).put("block_timing",always?"ALWAYS":"FOCUS");}
  // Overlapping host policies require the explicit most-specific-host contract.
  boolean overlap=false;
  for(JsonNode parent:sites)for(JsonNode child:sites)if(parent!=child&&parent.path("include_subdomains").asBoolean()&&text(child,"canonical_host").endsWith("."+text(parent,"canonical_host")))overlap=true;
  if(!hasAlways&&mixedSites)for(var site:sites)((ObjectNode)site).remove("block_timing");
  var content=parse(a.one("SELECT payload FROM content_policies WHERE user_id=?",i.user()).get("payload"));for(JsonNode field:content)check(!field.isObject()||!field.path("enabled").asBoolean(),422,"FEATURE_NOT_IMPLEMENTED");boolean feature=false,record=false;for(JsonNode site:sites){record|=text(site,"access_policy").equals("RECORD");for(JsonNode f:site.path("feature_policies"))if(f.path("enabled").asBoolean()){feature=true;check(text(f,"feature_code").equals("YOUTUBE_SHORTS")&&Set.of("youtube.com","www.youtube.com").contains(text(site,"canonical_host")),422,"UNSUPPORTED_POLICY");}}/* U06: Core emits one confirmed FEATURE event for RECORD+Shorts. */ObjectNode snapshot=a.obj("policy_snapshot_id",id(),"format_version",hasAlways?"1.3":overlap?"1.2":"1.1","owner_user_id",Long.toString(i.user()),"executor_id",ex,"created_at",at,"source_version",1,"sites",sites,"content_policy",content);if(overlap||hasAlways)snapshot.put("site_match_strategy","MOST_SPECIFIC_HOST");return snapshot;
 }
 ObjectNode command(ObjectNode s,String kind,JsonNode snapshot){
  return command(s,kind,snapshot,s.path("start_failure").asBoolean()?"SYSTEM_START_FAILURE":"MANUAL");
 }
 ObjectNode command(ObjectNode session,String kind,JsonNode snapshot,String reason){
  return command(session,kind,snapshot,reason,Instant.now(),null);
 }
 private ObjectNode command(ObjectNode session,String kind,JsonNode snapshot,String reason,Instant issuedAt,Instant fixedEnd){
  long revision=session.path("desired_revision").asLong();
  ObjectNode issued=a.obj("command_id",id(),"session_id",text(session,"session_id"),
    "executor_id",text(session,"executor_id"),"type",kind,"desired_revision",revision,"reason",reason,
    "created_at",issuedAt.toString());
  Timestamp expiry=null;
  if(kind.equals("APPLY_POLICY")){
   Instant deadline=issuedAt.plusSeconds(60);
   if(fixedEnd!=null&&fixedEnd.isBefore(deadline))deadline=fixedEnd;
   expiry=Timestamp.from(deadline);
   issued.put("execute_before",deadline.toString());
   issued.put("duration_minutes",session.path("duration_minutes").asInt());
   issued.set("snapshot",snapshot);
   if(session.has("native_transition_contract"))issued.put("native_transition_contract",text(session,"native_transition_contract"));
   if(session.has("document_transition_contract"))issued.put("document_transition_contract",text(session,"document_transition_contract"));
   if(session.has("dom_transition_contract"))issued.put("dom_transition_contract",text(session,"dom_transition_contract"));
  }
  a.db.update("INSERT INTO execution_commands VALUES(?,?,?,?,?,?, 'PENDING',?,?)",
    text(issued,"command_id"),internal(text(session,"session_id")),text(session,"executor_id"),
    revision,kind,issued.toString(),Timestamp.from(issuedAt),expiry);
  return issued;
 }
 ObjectNode operation(Identity i,ObjectNode s){String op=id();a.db.update("INSERT INTO operations(id,user_id,resource_id,status,created_at) VALUES(?,?,?,'PENDING',?)",op,i.user(),text(s,"session_id"),now());ObjectNode r=s.deepCopy();r.put("operation_id",op);return r;}
 ObjectNode start(Identity i,JsonNode b,String key){return start(i,b,key,false);}
 ObjectNode start(Identity i,JsonNode b,String key,boolean mixedSites){
  return start(i,b,key,mixedSites,null,hash(b.toString()));
 }
 @FunctionalInterface interface FirstFocusCommand {
  void issue(Identity owner,ObjectNode session,String operationId);
  default boolean supportsMixedSnapshot(){return false;}
 }
 ObjectNode start(Identity i,JsonNode b,String key,boolean mixedSites,FirstFocusCommand coordinated,String requestHash){String ex=text(b,"executor_id");uuid(key);ownerLock(i);executor(i,ex);String owner="MEMBER:"+i.user();var old=a.one("SELECT * FROM idempotency_keys WHERE owner_key=? AND method='POST' AND path='/api/v1/sessions' AND request_key=?",owner,key);if(old!=null){check(old.get("body_hash").equals(requestHash),409,"IDEMPOTENCY_CONFLICT");return parse(old.get("response"));}check(b.path("duration_minutes").isIntegralNumber()&&b.path("duration_minutes").canConvertToInt()&&b.path("duration_minutes").asInt()>=1&&b.path("duration_minutes").asInt()<=180,422,"VALIDATION_FAILED");check(a.one("SELECT * FROM active_execution_locks WHERE user_id=? OR executor_id=?",i.user(),ex)==null,409,"ACTIVE_SESSION_EXISTS");var snap=snapshot(i,ex,mixedSites);
  if(coordinated!=null){
   check(b.size()==2&&b.has("executor_id")&&b.has("duration_minutes"),422,"UNSUPPORTED_POLICY");
   String format=text(snap,"format_version");
   check(Set.of("1.1","1.2").contains(format)||("1.3".equals(format)&&coordinated.supportsMixedSnapshot()),
     422,"UNSUPPORTED_CONTRACT");
   for(JsonNode site:snap.path("sites"))for(JsonNode feature:site.path("feature_policies"))
    check(!feature.path("enabled").asBoolean(),422,"UNSUPPORTED_POLICY");
  }
  var s=startingSession(i,ex,snap,b.path("duration_minutes").asInt(),"MANUAL");
  if(coordinated!=null)s.put("execution_mode","COORDINATED").put("time_accounting_mode","AMVP_FOCUS_CONTROL_1");
  if(b.has("native_transition_contract")){check(NativeTransition.MODE.equals(text(b,"native_transition_contract")),422,"UNSUPPORTED_TRANSITION_CONTRACT");s.put("native_transition_contract",NativeTransition.MODE);}if(b.has("document_transition_contract")){check("ND01_1".equals(text(b,"document_transition_contract"))&&NativeTransition.MODE.equals(text(b,"native_transition_contract")),422,"UNSUPPORTED_TRANSITION_CONTRACT");s.put("document_transition_contract","ND01_1");}if(b.has("dom_transition_contract")){check(DomTransition.MODE.equals(text(b,"dom_transition_contract"))&&NativeTransition.MODE.equals(text(b,"native_transition_contract")),422,"UNSUPPORTED_TRANSITION_CONTRACT");s.put("dom_transition_contract",DomTransition.MODE);}
  storeStartingSession(i,s,snap,coordinated!=null);
  ObjectNode response=operation(i,s);
  if(coordinated==null)command(s,"APPLY_POLICY",snap);
  else coordinated.issue(i,s.deepCopy(),text(response,"operation_id"));
  a.db.update("INSERT INTO idempotency_keys VALUES(?,'POST','/api/v1/sessions',?,?,?,?)",owner,key,requestHash,response.toString(),after(604800));return response;
 }
 private ObjectNode startingSession(Identity owner,String executorId,ObjectNode snapshot,int minutes,String source){
  return a.obj("session_id",id(),"executor_id",executorId,"owner_user_id",Long.toString(owner.user()),
    "policy_snapshot_id",text(snapshot,"policy_snapshot_id"),"origin","MEMBER","source",source,
    "execution_status","STARTING","record_status","PENDING","duration_minutes",minutes,
    "active_duration_ms",0,"overrun_ms",0,"remaining_ms",minutes*60000L,"desired_revision",1,"version",1,
    "automatic_recovery_supported",false,"time_accounting_mode","MEMBER_A1_CONFIRMED_1");
 }
 private void storeStartingSession(Identity owner,ObjectNode session,ObjectNode snapshot,boolean canonicalSnapshot){
  String sid=text(session,"session_id"),executorId=text(session,"executor_id"),snapshotId=text(snapshot,"policy_snapshot_id");
  String payload=canonicalSnapshot?AdditionalConfigContract.canonical(snapshot):snapshot.toString();
  a.db.update("INSERT INTO policy_snapshots(id,user_id,executor_id,format_version,payload,payload_hash,created_at) VALUES(?,?,?,?,?,?,?)",
    snapshotId,owner.user(),executorId,text(snapshot,"format_version"),payload,hash(payload),now());
  a.db.update("INSERT INTO focus_sessions(source_session_id,user_id,executor_id,policy_snapshot_id,execution_status,duration_minutes,desired_revision,body,source,origin,record_status) VALUES(?,?,?,?,'STARTING',?,1,?,?,'MEMBER','PENDING')",
    sid,owner.user(),executorId,snapshotId,session.path("duration_minutes").asInt(),session.toString(),text(session,"source"));
  syncTyped(session);
  a.db.update("INSERT INTO active_execution_locks VALUES(?,?,?,1)",owner.user(),executorId,internal(sid));
 }
 ObjectNode startScheduled(Identity principal,AmvpScheduleBridge.Request request,java.time.Clock clock,
     AmvpScheduledExecution.Evidence evidence){
  AmvpBridgeSupport.transaction();
  String executorId=request.owner().executor();
  check(principal.executor()!=null&&principal.executor().equals(executorId)
    &&principal.user()==request.owner().user(),403,"FORBIDDEN_EXECUTOR");
  ownerLock(principal);
  executor(principal,executorId);
  check(a.one("SELECT * FROM active_execution_locks WHERE user_id=? OR executor_id=?",
    principal.user(),executorId)==null,409,"ACTIVE_SESSION_EXISTS");

  var window=java.time.Duration.between(request.start(),request.end());
  check(window.toSeconds()>=60&&window.toSeconds()<=10800&&window.toSeconds()%60==0
    &&window.getNano()==0,422,"VALIDATION_FAILED");
  var snapshot=snapshot(principal,executorId,evidence.supportsMixedSiteTiming());
  evidence.verifyAdmission(principal,request,snapshot.deepCopy());
  Instant issuedAt=clock.instant();
  check(!issuedAt.isBefore(request.start())&&java.time.Duration.between(issuedAt,request.end())
    .compareTo(java.time.Duration.ofSeconds(60))>=0,409,"SCHEDULE_WINDOW_CLOSED");

  var session=startingSession(principal,executorId,snapshot,(int)window.toMinutes(),"SCHEDULE");
  session.put("planned_end_at",AmvpBridgeSupport.utc(request.end()));
  session.put("remaining_ms",java.time.Duration.between(issuedAt,request.end()).toMillis());
  storeStartingSession(principal,session,snapshot,false);
  command(session,"APPLY_POLICY",snapshot,"MANUAL",issuedAt,request.end());
  return session;
 }
 ObjectNode end(Identity i,String id,JsonNode b,String key){uuid(key);ownerLock(i);var existing=session(id,i);check(text(existing,"origin").equals("MEMBER"),422,"IMPORT_HISTORY_READ_ONLY");check(!LostFocusRetirement.STATUS.equals(text(existing,"execution_status")),409,"ORIGINAL_RELEASE_NOT_VERIFIED");String path="/api/v1/sessions/"+id+"/end",owner="MEMBER:"+i.user();var old=a.one("SELECT * FROM idempotency_keys WHERE owner_key=? AND method='POST' AND path=? AND request_key=?",owner,path,key);if(old!=null){check(old.get("body_hash").equals(hash(b.toString())),409,"IDEMPOTENCY_CONFLICT");return parse(old.get("response"));}ObjectNode result=endIntent(i,id,b);a.db.update("INSERT INTO idempotency_keys VALUES(?,'POST',?,?,?,?,?)",owner,path,key,hash(b.toString()),result.toString(),after(604800));return result;}
 ObjectNode endIntent(Identity i,String id,JsonNode b){
  ownerLock(i);
  ObjectNode s=session(id,i);
  check(!coordinated(s),409,"FOCUS_CONTROL_REQUIRED");
  String status=text(s,"execution_status"),reason=text(b,"reason");
  check(!LostFocusRetirement.STATUS.equals(status),409,"ORIGINAL_RELEASE_NOT_VERIFIED");
  boolean expired="TIME_LIMIT".equals(reason);
  if(expired)check(i.executor()!=null&&i.executor().equals(text(s,"executor_id")),403,"EXTENSION_AUTH_REQUIRED");
  check(i.executor()!=null||!status.equals("STARTING"),409,"INVALID_TRANSITION");
  if(Set.of("ENDED","START_FAILED").contains(status))return s;
  if(!status.equals("ENDING")){
   if(expired)check(status.equals("RUNNING")&&s.hasNonNull("started_at"),409,"INVALID_TRANSITION");
   s.put("execution_status","ENDING");
   s.put("start_failure",s.path("start_failure").asBoolean()||reason.equals("APPLY_EXPIRED"));
   s.put("desired_revision",s.path("desired_revision").asLong()+1);
   save(s);
   long sid=internal(id);
   a.db.update("UPDATE execution_commands SET status='SUPERSEDED' WHERE session_id=? AND status='PENDING'",sid);
   if(expired)command(s,"RELEASE_POLICY",null,"TIME_LIMIT");
   else command(s,"RELEASE_POLICY",null);
   a.db.update("UPDATE active_execution_locks SET revision=? WHERE session_id=?",s.path("desired_revision").asLong(),sid);
  }
  return operation(i,s);
 }
 ObjectNode basicTransitionView(ObjectNode session){
  if("MEMBER".equals(text(session,"origin"))&&"MANUAL".equals(text(session,"source"))&&!coordinated(session))
   session.put("basic_focus_transition_supported",true);
  var pending=a.one("""
    SELECT id,kind,payload FROM execution_commands
    WHERE session_id=? AND desired_revision=? AND status='PENDING'
      AND kind IN ('PAUSE_FOCUS','RESUME_FOCUS')
    """,internal(text(session,"session_id")),session.path("desired_revision").asLong());
  if(pending!=null)session.set("basic_focus_transition",a.obj("command_id",pending.get("id"),
    "action","PAUSE_FOCUS".equals(pending.get("kind"))?"PAUSE":"RESUME",
    "status",System.currentTimeMillis()<=time(parse(pending.get("payload")),"execute_before")?"PENDING":"UNCONFIRMED"));
  return session;
 }
 ObjectNode issueBasicFocusTransition(Identity principal,String sessionId,String action,JsonNode body,String key){
  check(Set.of("PAUSE","RESUME").contains(action)&&body.isEmpty(),422,"VALIDATION_FAILED");
  uuid(key);
  ownerLock(principal);
  var session=session(sessionId,principal);
  check("MEMBER".equals(text(session,"origin"))&&"MANUAL".equals(text(session,"source"))&&!coordinated(session),409,"INVALID_TRANSITION");
  String executorId=text(session,"executor_id");
  executor(principal,executorId);
  long sessionRow=internal(sessionId);
  long revision=session.path("desired_revision").asLong();
  String kind=action+"_FOCUS";
  var current=a.one("SELECT payload,status FROM execution_commands WHERE session_id=? AND desired_revision=? AND kind=? FOR UPDATE",sessionRow,revision,kind);
  if(current!=null&&"PENDING".equals(current.get("status"))){
   var command=parse(current.get("payload"));
   check(System.currentTimeMillis()<=time(command,"execute_before"),409,"FOCUS_TRANSITION_EXPIRED");
   check(key.equals(text(command,"request_id")),409,"FOCUS_TRANSITION_PENDING");
   return command;
  }
  String expected="PAUSE".equals(action)?"RUNNING":"PAUSED";
  check(expected.equals(text(session,"execution_status")),409,"INVALID_TRANSITION");
  var lock=a.one("SELECT revision FROM active_execution_locks WHERE session_id=? AND user_id=? AND executor_id=? FOR UPDATE",sessionRow,principal.user(),executorId);
  check(lock!=null&&((Number)lock.get("revision")).longValue()==revision,409,"FOCUS_TRANSITION_SCOPE_MISMATCH");
  var snapshot=a.one("SELECT payload FROM policy_snapshots WHERE id=? AND user_id=? AND executor_id=?",text(session,"policy_snapshot_id"),principal.user(),executorId);
  check(snapshot!=null,409,"FOCUS_TRANSITION_SCOPE_MISMATCH");
  var deadline=after(60);
  var command=a.obj("command_id",id(),"request_id",key,"session_id",sessionId,"executor_id",executorId,
    "type",kind,"desired_revision",revision,"policy_snapshot_id",text(session,"policy_snapshot_id"),
    "snapshot",parse(snapshot.get("payload")),"created_at",Instant.now().toString(),"execute_before",deadline.toInstant().toString());
  a.db.update("INSERT INTO execution_commands VALUES(?,?,?,?,?,?,'PENDING',?,?)",
    text(command,"command_id"),sessionRow,executorId,revision,kind,command.toString(),now(),deadline);
  return command;
 }
 ObjectNode confirmBasicFocusTransition(Identity principal,String executorId,JsonNode report,String raw){
  check(principal.executor()!=null,401,"EXTENSION_AUTH_REQUIRED");
  check(report.size()==11&&report.has("always_block_site_ids")&&report.has("focus_block_site_ids")
    &&report.path("intervals").isArray()&&report.path("intervals").size()<=512,422,"VALIDATION_FAILED");
  String sessionId=text(report,"session_id"),commandId=text(report,"command_id"),reportId=text(report,"report_id");
  uuid(commandId);uuid(reportId);
  ownerLock(principal);
  var session=session(sessionId,principal);
  executor(principal,executorId);
  check(executorId.equals(text(session,"executor_id"))&&executorId.equals(text(report,"executor_id"))
    &&!coordinated(session),409,"FOCUS_TRANSITION_SCOPE_MISMATCH");
  long sessionRow=internal(sessionId);
  var commandRow=a.one("SELECT kind,payload,status FROM execution_commands WHERE id=? AND session_id=? AND executor_id=? FOR UPDATE",commandId,sessionRow,executorId);
  check(commandRow!=null&&Set.of("PAUSE_FOCUS","RESUME_FOCUS").contains(commandRow.get("kind")),409,"FOCUS_TRANSITION_SCOPE_MISMATCH");
  var command=parse(commandRow.get("payload"));
  boolean pause="PAUSE_FOCUS".equals(commandRow.get("kind"));
  String result=pause?"PAUSED":"RESUMED";
  check(result.equals(text(report,"result"))&&report.path("desired_revision").equals(command.path("desired_revision"))
    &&text(command,"policy_snapshot_id").equals(text(report,"policy_snapshot_id")),409,"FOCUS_TRANSITION_SCOPE_MISMATCH");
  var replay=a.one("SELECT session_id,command_id,payload_hash FROM execution_reports WHERE id=?",reportId);
  if(replay!=null){
   check(((Number)replay.get("session_id")).longValue()==sessionRow&&commandId.equals(replay.get("command_id"))
     &&hash(raw).equals(replay.get("payload_hash")),409,"REPORT_CONFLICT");
   return session;
  }
  check("PENDING".equals(commandRow.get("status"))&&(pause?"RUNNING":"PAUSED").equals(text(session,"execution_status"))
    &&session.path("desired_revision").equals(command.path("desired_revision")),409,"FOCUS_TRANSITION_SCOPE_MISMATCH");
  long observed=time(report,"observed_at"), nowMs=System.currentTimeMillis();
  long maxClockSkewMs=5000;
  // The installation reports its local observation time. Keep the server deadline
  // strict and apply symmetrical clock tolerance to the observation bounds.
  check(observed>=time(command,"created_at")-maxClockSkewMs&&observed<=nowMs+maxClockSkewMs
    &&nowMs<=time(command,"execute_before"),409,"FOCUS_TRANSITION_EXPIRED");
  var focus=new HashSet<String>();var always=new HashSet<String>();
  for(var site:command.path("snapshot").path("sites")){
   if(!"BLOCK".equals(text(site,"access_policy")))continue;
   if("ALWAYS".equals(text(site,"block_timing")))always.add(text(site,"site_id"));
   else if(!pause)focus.add(text(site,"site_id"));
  }
  check(matchesObservedSites(report.path("focus_block_site_ids"),focus)
    &&matchesObservedSites(report.path("always_block_site_ids"),always),409,"FOCUS_RULES_UNCONFIRMED");
  if(pause){
   var intervalReport=a.obj("report_id",reportId,"command_id",commandId,"session_id",sessionId,
     "executor_id",executorId,"desired_revision",report.path("desired_revision").asLong(),"result","RELEASED",
     "observed_at",text(report,"observed_at"),"intervals",report.path("intervals"),"rollback_confirmed",true);
   MemberIntervals.validate(intervalReport,false);
   intervals(sessionRow,session,intervalReport);
   for(var interval:previous(sessionRow))check(interval.hasNonNull("end_at"),409,"FOCUS_TIME_UNCONFIRMED");
   session.putNull("planned_end_at");
  }else{
   check(report.path("intervals").isEmpty()&&session.path("remaining_ms").asLong()>0,409,"FOCUS_TIME_UNCONFIRMED");
   session.put("planned_end_at",Instant.ofEpochMilli(observed).plusMillis(session.path("remaining_ms").asLong()).toString());
  }
  insertReport(sessionRow,report,raw);
  long next=Math.addExact(session.path("desired_revision").asLong(),1);
  session.put("desired_revision",next).put("execution_status",pause?"PAUSED":"RUNNING");
  save(session);
  a.db.update("UPDATE execution_commands SET status='ACKNOWLEDGED' WHERE id=?",commandId);
  check(a.db.update("UPDATE active_execution_locks SET revision=? WHERE session_id=? AND user_id=? AND executor_id=?",next,sessionRow,principal.user(),executorId)==1,
    409,"FOCUS_TRANSITION_SCOPE_MISMATCH");
  return session;
 }
 private static boolean matchesObservedSites(JsonNode supplied,Set<String> expected){
  if(!supplied.isArray()||supplied.size()!=expected.size())return false;
  var unique=new HashSet<String>();
  for(var entry:supplied)if(!entry.isTextual()||!expected.contains(entry.asText())||!unique.add(entry.asText()))return false;
  return true;
 }
 ObjectNode basicFocusTransitions(Identity principal,String executorId){
  check(principal.executor()!=null,401,"EXTENSION_AUTH_REQUIRED");
  executor(principal,executorId);
  var commands=a.json.createArrayNode();
  for(var row:a.db.queryForList("""
    SELECT c.payload FROM execution_commands c JOIN focus_sessions s ON s.id=c.session_id
    WHERE c.executor_id=? AND s.user_id=? AND c.status='PENDING' AND c.execute_before>?
      AND c.desired_revision=s.desired_revision
      AND ((c.kind='PAUSE_FOCUS' AND s.execution_status='RUNNING') OR (c.kind='RESUME_FOCUS' AND s.execution_status='PAUSED'))
    ORDER BY c.created_at,c.id
    """,executorId,principal.user(),now()))commands.add(parse(row.get("payload")));
  return a.obj("commands",commands);
 }
 ObjectNode commands(Identity i,String ex){
  ownedExecutor(i,ex);
  ArrayNode rows=json.createArrayNode();
  var retirement=LostFocusRetirement.scope(a,i,ex);
  if(retirement==null){
   for(var r:a.db.queryForList("SELECT c.payload FROM execution_commands c JOIN focus_sessions s ON c.session_id=s.id WHERE c.executor_id=? AND s.user_id=? AND c.status='PENDING' AND c.kind IN ('APPLY_POLICY','RELEASE_POLICY') ORDER BY c.created_at,c.id",ex,i.user()))rows.add(parse(r.get("payload")));
  }else if(retirement.pending()){
   var row=a.one("SELECT payload FROM execution_commands WHERE id=? AND session_id=? AND executor_id=?"
    +" AND desired_revision=? AND kind='RELEASE_POLICY' AND status='PENDING'",
    retirement.commandId(),retirement.sessionId(),ex,retirement.revision());
   if(row!=null)rows.add(parse(row.get("payload")));
  }
  return a.obj("commands",rows,"next_cursor","","server_time",Instant.now().toString());
 }
 ArrayNode previous(long sid){ArrayNode n=json.createArrayNode();for(var r:a.db.queryForList("SELECT payload FROM session_intervals WHERE session_id=? ORDER BY start_at,id",sid))n.add(parse(r.get("payload")));return n;}
 void intervals(long sid,ObjectNode s,JsonNode r){var merged=MemberIntervals.merge(json,previous(sid),r);for(JsonNode row:merged.rows()){String iid=text(row,"interval_id");var existing=a.one("SELECT session_id FROM session_intervals WHERE id=? FOR UPDATE",iid);check(existing==null||((Number)existing.get("session_id")).longValue()==sid,409,"INTERVAL_CONFLICT");Timestamp end=row.hasNonNull("end_at")?Timestamp.from(Instant.parse(text(row,"end_at"))):null;Long duration=end==null?null:time(row,"end_at")-time(row,"start_at");if(existing==null)a.db.update("INSERT INTO session_intervals VALUES(?,?,'RUN',?,?,?,'CONFIRMED',?,?)",iid,sid,Timestamp.from(Instant.parse(text(row,"start_at"))),end,duration,new Timestamp(row.path("confirmed_until").asLong()),row.toString());else a.db.update("UPDATE session_intervals SET end_at=?,duration_ms=?,confirmed_until=?,payload=? WHERE id=?",end,duration,new Timestamp(row.path("confirmed_until").asLong()),row.toString(),iid);}
  long limit=s.path("duration_minutes").asLong()*60000;
  s.put("active_duration_ms",Math.min(limit,merged.duration()));
  s.put("overrun_ms",Math.max(0,merged.duration()-limit));
  long remaining=Math.max(0,limit-merged.duration());
  if("SCHEDULE".equals(text(s,"source"))&&s.hasNonNull("planned_end_at")){
   long fixedRemaining=Math.max(0,time(s,"planned_end_at")-time(r,"observed_at"));
   remaining=Math.min(remaining,Math.min(s.path("remaining_ms").asLong(remaining),fixedRemaining));
  }
  s.put("remaining_ms",remaining);
 }
 void insertReport(long sid,JsonNode r,String raw){check(!text(r,"result").equals("RELEASED")||r.path("rollback_confirmed").isBoolean()&&r.path("rollback_confirmed").asBoolean(),409,"RELEASE_UNCONFIRMED");a.db.update("INSERT INTO execution_reports VALUES(?,?,?,?,?,?,?,?,?)",text(r,"report_id"),sid,r.hasNonNull("command_id")?text(r,"command_id"):null,text(r,"executor_id"),r.path("desired_revision").asLong(),hash(raw),text(r,"result"),Timestamp.from(Instant.parse(text(r,"observed_at"))),raw);}
 boolean recordGap(long sid){return a.one("SELECT id FROM execution_reports WHERE session_id=? AND result IN ('FAILED','UNCONFIRMED') LIMIT 1",sid)!=null||a.one("SELECT event_id FROM event_receipts WHERE resolved_session_id=? AND status<>'ACCEPTED' LIMIT 1",sid)!=null;}
 void refreshRecordQuality(long sid,ObjectNode s){
  if(!Set.of("ENDED","START_FAILED").contains(text(s,"execution_status")))return;
  boolean runMissing=coordinated(s)&&a.one("SELECT id FROM session_intervals WHERE session_id=? AND kind='RUN' AND quality='CONFIRMED' LIMIT 1",sid)==null;
  String next=runMissing||recordGap(sid)?"PARTIAL":"COMPLETE";
  if(!text(s,"record_status").equals(next)){s.put("record_status",next);save(s);}
 }
 void released(long sid,ObjectNode s,JsonNode r){
  if(LostFocusRetirement.STATUS.equals(text(s,"execution_status"))){
   check(a.db.update("UPDATE focus_executor_retirements SET release_confirmed_at=? WHERE session_id=?"
    +" AND executor_id=? AND release_confirmed_at IS NULL",
    Timestamp.from(Instant.parse(text(r,"observed_at"))),sid,text(s,"executor_id"))==1,
    409,"RETIREMENT_SCOPE_MISMATCH");
   s.putNull("last_error_code");
  }
  s.put("execution_status",s.path("start_failure").asBoolean()&&!s.hasNonNull("started_at")?"START_FAILED":"ENDED");s.put("ended_at",text(r,"observed_at"));s.put("policy_released_at",text(r,"observed_at"));boolean gap=recordGap(sid);s.put("record_status",gap?"PARTIAL":"COMPLETE");a.db.update("DELETE FROM active_execution_locks WHERE session_id=?",sid);a.db.update("UPDATE operations SET status=? WHERE resource_id=?",text(s,"execution_status").equals("START_FAILED")?"FAILED":"SUCCEEDED",text(s,"session_id"));}
 // Same-transaction projection, never an ACK-only RUNNING assertion.
 ObjectNode reportAck(ObjectNode s,JsonNode r,String result){
  ObjectNode ack=a.obj("result",result,"desired_revision",s.path("desired_revision").asLong());
  if(!NativeTransition.MODE.equals(text(s,"native_transition_contract"))||!"APPLIED".equals(text(r,"result")))return ack;
  ObjectNode state=json.createObjectNode();
  for(String key:List.of("session_id","owner_user_id","executor_id","policy_snapshot_id","desired_revision","execution_status","time_accounting_mode","native_transition_contract","dom_transition_contract","first_nr_failure","first_dp_failure"))if(s.has(key))state.set(key,s.get(key).deepCopy());
  for(String key:List.of("native_transition","effect_transition"))if(s.path(key).isObject()){
   ObjectNode transition=json.createObjectNode();for(String field:List.of("transition_id","phase","root_generation"))if(s.path(key).has(field))transition.set(field,s.path(key).get(field).deepCopy());state.set(key,transition);
  }
  ack.set("execution_confirmation",a.obj("contract","NR01_REPORT_CONFIRMATION_1","report_id",text(r,"report_id"),"command_id",text(r,"command_id"),"state",state));return ack;
 }
 private boolean reportsResumedFocusTime(long sessionRow,ObjectNode session,JsonNode command,JsonNode report){
  if(!"APPLIED".equals(text(report,"result"))||!"RUNNING".equals(text(session,"execution_status"))
    ||!"MANUAL".equals(text(session,"source"))||coordinated(session)||NativeTransition.MODE.equals(text(command,"native_transition_contract"))
    ||!session.hasNonNull("planned_end_at"))return false;
  long revision=session.path("desired_revision").asLong();
  if(revision<=command.path("desired_revision").asLong())return false;
  var resume=a.one("""
    SELECT r.payload FROM execution_reports r JOIN execution_commands c ON c.id=r.command_id
    WHERE c.session_id=? AND c.executor_id=? AND c.kind='RESUME_FOCUS' AND c.status='ACKNOWLEDGED'
      AND c.desired_revision=? AND r.result='RESUMED' AND r.session_id=c.session_id AND r.executor_id=c.executor_id
    """,sessionRow,text(session,"executor_id"),revision-1);
  if(resume==null)return false;
  long resumedAt=time(parse(resume.get("payload")),"observed_at"),observedAt=time(report,"observed_at");
  if(observedAt<resumedAt||observedAt>System.currentTimeMillis()+5000)return false;
  // A checkpoint from a prior run cannot advance this resume.
  for(var interval:report.path("intervals"))if(time(interval,"start_at")>=resumedAt)return true;
  return false;
 }
 ObjectNode report(Identity i,String ex,JsonNode r,String raw){ownedExecutor(i,ex);ownerLock(i);validate(r,false);ObjectNode s=session(text(r,"session_id"),i);long sid=internal(text(s,"session_id"));
  UnappliedScheduleCleanup.rejectLateExecution(s);
  var retirement=LostFocusRetirement.scope(a,i,ex);
  if(retirement!=null)check(retirement.pending()&&retirement.sessionId()==sid
   &&retirement.commandId().equals(text(r,"command_id"))&&retirement.revision()==r.path("desired_revision").asLong(-1)
   &&"RELEASED".equals(text(r,"result")),403,"EXECUTOR_RETIRED");
  var cr=a.one("SELECT * FROM execution_commands WHERE id=? AND session_id=? FOR UPDATE",text(r,"command_id"),sid);check(cr!=null,409,"REPORT_CONFLICT");var c=parse(cr.get("payload"));check(Set.of("APPLY_POLICY","RELEASE_POLICY").contains(text(c,"type")),409,"REPORT_CONFLICT");String result=text(r,"result");check(text(r,"executor_id").equals(ex)&&text(s,"executor_id").equals(ex)&&c.path("desired_revision").equals(r.path("desired_revision")),409,"REPORT_CONFLICT");check(!result.equals("APPLIED")||text(c,"type").equals("APPLY_POLICY"),409,"REPORT_CONFLICT");check(!result.equals("RELEASED")||text(c,"type").equals("RELEASE_POLICY"),409,"REPORT_CONFLICT");if(text(c,"type").equals("APPLY_POLICY"))check(text(c.path("snapshot"),"policy_snapshot_id").equals(text(s,"policy_snapshot_id"))&&text(c.path("snapshot"),"owner_user_id").equals(Long.toString(i.user())),409,"REPORT_CONFLICT");var old=a.one("SELECT * FROM execution_reports WHERE id=?",text(r,"report_id"));if(old!=null){check(old.get("payload_hash").equals(hash(raw)),409,"REPORT_CONFLICT");return reportAck(s,r,"DUPLICATE");}
  var newer=a.one("SELECT id FROM execution_reports WHERE session_id=? AND desired_revision=? AND observed_at>? LIMIT 1",sid,r.path("desired_revision").asLong(),Timestamp.from(Instant.parse(text(r,"observed_at"))));
  var uncertainAtSameTime=a.one("SELECT id FROM execution_reports WHERE session_id=? AND desired_revision=? AND observed_at=? AND result IN ('FAILED','UNCONFIRMED') LIMIT 1",sid,r.path("desired_revision").asLong(),Timestamp.from(Instant.parse(text(r,"observed_at"))));
  if(newer==null&&uncertainAtSameTime==null&&reportsResumedFocusTime(sid,s,c,r)){
   intervals(sid,s,r);
   insertReport(sid,r,raw);
   save(s);
   return reportAck(s,r,"ACCEPTED");
  }
  insertReport(sid,r,raw);if(newer==null&&s.path("desired_revision").equals(r.path("desired_revision"))){if(r.has("effect_cancel_ref"))DomTransition.cancelForNative(s,c,r);boolean missingDomProof=DomTransition.opted(c)&&result.equals("APPLIED")&&s.path("effect_transition").isObject()&&!r.has("effect_transition_context")&&!(r.has("transition_context")&&r.path("transition_context").path("root_generation").asLong()>s.path("effect_transition").path("root_generation").asLong());boolean stickyFailure=result.equals("APPLIED")&&(s.hasNonNull("first_nr_failure")||s.hasNonNull("first_dp_failure"));boolean nrAllowed=!stickyFailure&&!missingDomProof&&(r.has("effect_transition_context")?DomTransition.accept(s,c,r,System.currentTimeMillis()):NativeTransition.accept(s,c,r,System.currentTimeMillis()));if(!r.has("effect_transition_context")&&DomTransition.opted(c)&&s.hasNonNull("first_dp_failure")&&result.equals("APPLIED"))nrAllowed=false;if(!r.has("effect_transition_context")&&DomTransition.opted(c)&&Set.of("FAILED","UNCONFIRMED").contains(result))DomTransition.accept(s,c,r,System.currentTimeMillis());if(nrAllowed)intervals(sid,s,r);if(nrAllowed&&result.equals("APPLIED")&&Set.of("STARTING","RUNNING","UNKNOWN","NATIVE_VERIFYING","EFFECT_VERIFYING").contains(text(s,"execution_status"))&&uncertainAtSameTime==null){s.put("execution_status","RUNNING");s.putNull("last_error_code");a.db.update("UPDATE operations SET status='SUCCEEDED' WHERE resource_id=?",text(s,"session_id"));if(!s.hasNonNull("started_at"))s.put("started_at",text(r,"observed_at"));}if(result.equals("RELEASED")){
    if("MANUAL".equals(text(c,"reason")))s.put("end_reason","USER_END");
    if("TIME_LIMIT".equals(text(c,"reason"))&&s.path("remaining_ms").asLong(-1)==0)s.put("end_reason","TIME_LIMIT");
    released(sid,s,r);
   }if(Set.of("FAILED","UNCONFIRMED").contains(result)){s.put("execution_status","UNKNOWN");s.put("last_error_code",r.hasNonNull("error_code")?text(r,"error_code"):"STATE_RECOVERY_UNCONFIRMED");if(result.equals("FAILED")&&text(c,"type").equals("APPLY_POLICY")&&r.path("rollback_confirmed").asBoolean()&&!s.hasNonNull("started_at")&&r.path("intervals").isEmpty())s.put("start_failure",true);}if(result.equals("FAILED")&&text(c,"type").equals("APPLY_POLICY")&&r.path("rollback_confirmed").asBoolean()&&!s.hasNonNull("started_at")){s.put("start_failure",true);s.put("execution_status","ENDING");s.put("desired_revision",s.path("desired_revision").asLong()+1);a.db.update("UPDATE execution_commands SET status='SUPERSEDED' WHERE session_id=? AND status='PENDING'",sid);command(s,"RELEASE_POLICY",null);a.db.update("UPDATE active_execution_locks SET revision=? WHERE session_id=?",s.path("desired_revision").asLong(),sid);}save(s);if(result.equals("RELEASED")||result.equals("APPLIED")&&text(s,"execution_status").equals("RUNNING"))a.db.update("UPDATE execution_commands SET status='ACKNOWLEDGED' WHERE id=?",text(c,"command_id"));}return reportAck(s,r,"ACCEPTED");
 }
 ObjectNode reconcile(Identity i,String ex,JsonNode b){ownedExecutor(i,ex);ownerLock(i);
  var retirement=LostFocusRetirement.scope(a,i,ex);
  if(retirement!=null){
   var journal=b.path("journal_summary");
   assertRetiredSessionRead(i,text(journal,"session_id"));
   var actions=b.path("local_actions");
   check(actions.isArray()&&actions.size()<=1,403,"EXECUTOR_RETIRED");
   if(!actions.isEmpty()){
    var action=actions.get(0);
    check(text(action,"session_id").equals(text(journal,"session_id"))
     &&action.path("base_revision").asLong(-1)==retirement.revision()-1,403,"EXECUTOR_RETIRED");
   }
  }
  if(b.path("local_actions").isEmpty()){var s=session(text(b.path("journal_summary"),"session_id"),i);UnappliedScheduleCleanup.rejectLateExecution(s);var current=a.one("SELECT kind FROM execution_commands WHERE session_id=? AND desired_revision=? ORDER BY created_at DESC LIMIT 1",internal(text(s,"session_id")),s.path("desired_revision").asLong());check(current!=null,409,"RECONCILE_REQUIRED");return a.obj("desired_state",current.get("kind").equals("APPLY_POLICY")?"APPLIED":"RELEASED","revision",s.path("desired_revision").asLong(),"acknowledged_actions",List.of());}
  check(b.path("local_actions").isArray()&&b.path("local_actions").size()==1,409,"RECONCILE_REQUIRED");JsonNode action=b.path("local_actions").get(0),r=action.path("report");uuid(text(action,"action_id"));validate(r,true);ObjectNode s=session(text(action,"session_id"),i);UnappliedScheduleCleanup.rejectLateExecution(s);long sid=internal(text(s,"session_id"));var cmd=a.one("SELECT * FROM execution_commands WHERE id=? AND session_id=? FOR UPDATE",text(action,"original_command_id"),sid);check(cmd!=null,409,"RECONCILE_REQUIRED");JsonNode c=parse(cmd.get("payload"));check(text(c,"type").equals("APPLY_POLICY")&&text(c,"executor_id").equals(ex)&&text(action,"type").equals("END")&&action.path("local_action_seq").asInt()==1&&action.path("base_revision").equals(c.path("desired_revision"))&&text(action,"policy_snapshot_id").equals(text(s,"policy_snapshot_id"))&&text(b.path("journal_summary"),"session_id").equals(text(s,"session_id"))&&text(b.path("journal_summary"),"observed_state").equals("RELEASED")&&text(action,"restoration_digest").matches("[0-9a-f]{64}")&&text(r,"result").equals("RELEASED")&&text(r,"session_id").equals(text(s,"session_id"))&&text(r,"executor_id").equals(ex)&&r.path("desired_revision").equals(action.path("base_revision")),409,"RECONCILE_REQUIRED");String raw=action.toString();var old=a.one("SELECT * FROM local_execution_actions WHERE id=?",text(action,"action_id"));if(old!=null)check(old.get("payload_hash").equals(hash(raw)),409,"RECONCILE_REQUIRED");else{check(a.one("SELECT id FROM local_execution_actions WHERE session_id=? AND seq=1",sid)==null,409,"RECONCILE_REQUIRED");intervals(sid,s,r);a.db.update("INSERT INTO local_execution_actions VALUES(?,?,1,?,?)",text(action,"action_id"),sid,hash(raw),raw);insertReport(sid,r,r.toString());
   String endReason=switch(text(action,"reason")){case "MANUAL"->"USER_END";case "EXPIRED"->"TIME_LIMIT";default->null;};
   if(endReason!=null)s.put("end_reason",endReason);
   released(sid,s,r);s.put("desired_revision",s.path("desired_revision").asLong()+1);save(s);a.db.update("UPDATE execution_commands SET status='SUPERSEDED' WHERE session_id=? AND status='PENDING'",sid);}return a.obj("desired_state","RELEASED","revision",s.path("desired_revision").asLong(),"acknowledged_actions",List.of(text(action,"action_id")));
 }
}
