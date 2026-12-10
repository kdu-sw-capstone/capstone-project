package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import jakarta.servlet.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.http.*;
import org.springframework.context.annotation.Profile;
import java.time.*;
import java.sql.Timestamp;
import java.util.*;
import static kr.ac.kdu.focurve.MemberAuth.*;
import static kr.ac.kdu.focurve.MemberIntervals.*;

@Profile("member-runtime | local-integration")
@RestController
class MemberApi {
 @org.springframework.beans.factory.annotation.Value("${focurve.browser-focus.basic-transition-commands.enabled:false}") boolean basicTransitionCommands;
 @org.springframework.beans.factory.annotation.Autowired(required=false)
 BrowserFocusTicketIssuer browserFocus;
 @org.springframework.beans.factory.annotation.Autowired(required=false) SessionlessVisits sessionlessVisits;
 @org.springframework.beans.factory.annotation.Autowired(required=false) BrowserSiteCatalogue browserSiteCatalogue;
 @org.springframework.beans.factory.annotation.Autowired(required=false) BrowserScheduleAuthorizationApi browserSchedule;
 final MemberAuth a;final MemberExecution e;final TransactionTemplate tx;final TransactionTemplate itemTx;MemberApi(MemberAuth a,MemberExecution e,PlatformTransactionManager tm){this.a=a;this.e=e;tx=new TransactionTemplate(tm);itemTx=new TransactionTemplate(tm);itemTx.setPropagationBehavior(org.springframework.transaction.TransactionDefinition.PROPAGATION_NESTED);}
 @RequestMapping("/api/v1/**") ResponseEntity<?> handle(HttpServletRequest req,HttpServletResponse res,@RequestBody(required=false)String raw){try{String body=raw==null||raw.isBlank()?"{}":raw;check(body.getBytes(java.nio.charset.StandardCharsets.UTF_8).length<=1048576,413,"TOO_LARGE");JsonNode b=a.json.readTree(body);check(b!=null&&b.isObject(),422,"VALIDATION_FAILED");String p=req.getRequestURI().substring(7),method=req.getMethod();ObjectNode result=tx.execute(t->route(req,res,p,method,b,body));if(result!=null&&result.has("_error"))return ResponseEntity.status(401).body(a.obj("error",Map.of("code",text(result,"_error"))));int status=p.equals("/extension-installations")&&method.equals("POST")||p.equals("/extension-link-requests")?201:method.equals("POST")&&(p.equals("/sessions")||p.matches("/sessions/[^/]+/(end|pause|resume)"))?202:200;return ResponseEntity.status(status).body(result);}catch(Failure f){MemberHttpAudit.rejected(req,"MEMBER_API",f.code);return ResponseEntity.status(f.status).body(a.obj("error",Map.of("code",f.code,"retryable",false),"request_id",id()));}catch(IllegalArgumentException f){MemberHttpAudit.rejected(req,"MEMBER_API","VALIDATION_REJECTED");return ResponseEntity.unprocessableEntity().body(a.obj("error",Map.of("code",f.getMessage()==null?"VALIDATION_FAILED":f.getMessage(),"retryable",false),"request_id",id()));}catch(Exception f){MemberHttpAudit.rejected(req,"MEMBER_API","TRANSACTION_REJECTED");System.err.println("MEMBER_TRANSACTION_REJECTED "+f.getClass().getSimpleName());return ResponseEntity.status(409).body(a.obj("error",Map.of("code","TRANSACTION_REJECTED","retryable",false),"request_id",id()));}}
 private ObjectNode focusSessionView(ObjectNode session){return basicTransitionCommands?e.basicTransitionView(session):session;}
 private void verifyScheduledDelivery(HttpServletRequest req, Identity principal, String sessionId, JsonNode report, boolean timerEnded) {
  if(browserSchedule==null)return;
  var row=a.one("""
    SELECT s.source,o.scheduled_start_at,o.scheduled_end_at FROM focus_sessions s
    LEFT JOIN schedule_occurrences o ON o.session_id=s.id
    WHERE s.source_session_id=? AND s.user_id=? AND s.executor_id=?
    """,sessionId,principal.user(),principal.executor());
  if(row==null||!"SCHEDULE".equals(row.get("source")))return;
  browserSchedule.verifyInstallation(req,principal);
  check(row.get("scheduled_start_at")!=null&&row.get("scheduled_end_at")!=null,409,"RESPONSE_UNCONFIRMED");
  if("APPLIED".equals(report.path("result").asText())){
   var observed=Instant.ofEpochMilli(time(report,"observed_at"));
   check(!observed.isBefore(Instant.parse(instant(row.get("scheduled_start_at"))))
     &&observed.isBefore(Instant.parse(instant(row.get("scheduled_end_at")))),409,"RESPONSE_UNCONFIRMED");
  }
  if(timerEnded)check(!Instant.now().isBefore(Instant.parse(instant(row.get("scheduled_end_at")))),409,"RESPONSE_UNCONFIRMED");
 }
 ObjectNode route(HttpServletRequest req,HttpServletResponse res,String p,String method,JsonNode b,String raw){
  if(p.equals("/amvp/configs")||p.matches("/amvp/configs/[^/]+")){
   a.identity(req,!method.equals("GET"));
   AdditionalConfigApi.normalChannel(a);
   throw new Failure(503,"UNSUPPORTED_CONTRACT");
  }
  check(req.getQueryString()==null||req.getQueryString().isBlank(),422,"QUERY_NOT_IMPLEMENTED");
  if(a.preservedEndGrant!=null&&!a.preservedEndGrant.isBlank())return PreservedEndScope.route(a,e,req,p,method,b,raw);
  if(a.recoveryGrant!=null&&!a.recoveryGrant.isBlank()&&AuthRecoveryScope.route(method,req.getRequestURI())&&!p.equals("/auth/login"))SameOwnerRecovery.admit(a,p,b);
  if(p.equals("/install/auth-recovery")&&method.equals("GET"))return SameOwnerRecovery.status(a,req);
  if(p.equals("/auth/csrf")&&method.equals("GET"))return a.csrf(req,res);
  if(p.equals("/auth/login")&&method.equals("POST"))return a.login(req,res,b);
  if(p.equals("/extension-installations")&&method.equals("POST"))return a.install(b);
  if(p.equals("/extension-link-requests")&&method.equals("POST"))return a.link(req,b);
  if(p.matches("/extension-link-requests/[^/]+/(evidence|claim|approval)")&&method.equals("POST")){String[]parts=p.split("/");return a.linkAction(req,parts[2],parts[3],b);}
  if(p.equals("/extension-tokens")&&method.equals("POST"))return a.token(req,b);
  if(p.equals("/extension-tokens/refresh")&&method.equals("POST"))return a.refresh(b);
  boolean cleanupRead=method.equals("GET")&&(p.matches("/executors/[^/]+/commands")||p.matches("/sessions/[0-9a-fA-F-]{36}"));
  boolean cleanupWrite=method.equals("POST")&&p.matches("/executors/[^/]+/(reports|reconcile)");
  Identity i=cleanupRead||cleanupWrite?a.cleanupIdentity(req,cleanupWrite):a.identity(req,!method.equals("GET"));
  if(p.equals("/auth/me")&&method.equals("GET")){var user=a.one("SELECT display_name,email,email_verified FROM users WHERE id=?",i.user());return a.obj("user_id",Long.toString(i.user()),"display_name",user.get("display_name"),"email",user.get("email"),"email_verified",user.get("email_verified"),"providers",List.of("EMAIL"));}
  if(p.equals("/capabilities")&&method.equals("GET"))return a.obj("items",List.of(
   Map.of("feature_code","MEMBER_A1_CONFIRMED_1","status","SUPPORTED","limits",Map.of("pause_resume",false,"documents",5)),
   Map.of("feature_code","BROWSER_FOCUS_POPUP_ONCE","status",browserFocus==null?"DISABLED":"SUPPORTED","limits",Map.of("mixed_site_policies",browserFocus!=null&&browserFocus.mixedSites)),
   Map.of("feature_code","BROWSER_SESSIONLESS_VISITS","status",sessionlessVisits==null?"DISABLED":"SUPPORTED","limits",Map.of("running_always",sessionlessVisits!=null&&sessionlessVisits.mixed!=null)),
   Map.of("feature_code","BROWSER_SITE_POLICY_CATALOGUE","status",browserSiteCatalogue==null?"DISABLED":"SUPPORTED","limits",Map.of())));
  if(method.equals("POST") && p.matches("/executors/[^/]+/site-policy/catalogue")){
   check(browserSiteCatalogue!=null,409,"SITE_CATALOGUE_UNAVAILABLE");
   return browserSiteCatalogue.current(req,i,p.split("/")[2],b);
  }
  if(method.equals("POST") && p.matches("/executors/[^/]+/sessionless-visits(?:/scope)?")){
   check(sessionlessVisits!=null,409,"SESSIONLESS_VISITS_UNAVAILABLE");
   String executor=p.split("/")[2];
   return p.endsWith("/scope")?sessionlessVisits.scope(req,i,executor,b):sessionlessVisits.ingest(req,i,executor,b);
  }
  if(p.equals("/sessions")&&method.equals("POST")){
   String key=Objects.toString(req.getHeader("Idempotency-Key"),"");
   String browserMode=req.getHeader("X-Focurve-Focus-Mode");
   if(browserMode==null)return e.start(i,b,key);
   check(browserFocus!=null,409,"BROWSER_FOCUS_UNAVAILABLE");
   return browserFocus.start(req,i,b,key,browserMode);
  }
  if(method.equals("POST") && p.matches("/executors/[^/]+/commands/[^/]+/browser-focus-ticket/(claim|consume|readback)")){
   check(browserFocus!=null,409,"BROWSER_FOCUS_UNAVAILABLE");
   String[] parts=p.split("/");
   return browserFocus.ticket(req,i,parts[2],parts[4],parts[6],b);
  }
  if(p.equals("/sessions/current")&&method.equals("GET")){if(browserFocus!=null)browserFocus.expireUnusedStart(i);var row=i.executor()==null?a.one("SELECT source_session_id FROM focus_sessions WHERE user_id=? AND execution_status NOT IN ('ENDED','START_FAILED','RELEASE_UNVERIFIED') ORDER BY id DESC LIMIT 1",i.user()):a.one("SELECT source_session_id FROM focus_sessions WHERE user_id=? AND executor_id=? AND execution_status NOT IN ('ENDED','START_FAILED','RELEASE_UNVERIFIED') ORDER BY id DESC LIMIT 1",i.user(),i.executor());return row==null?null:focusSessionView(e.session(row.get("source_session_id").toString(),i));}
  if(p.matches("/sessions/[^/]+/end")&&method.equals("POST"))return e.end(i,p.split("/")[2],b,Objects.toString(req.getHeader("Idempotency-Key"),""));
  if(p.matches("/sessions/[^/]+/(pause|resume)")){
   check(basicTransitionCommands,422,"FEATURE_NOT_IMPLEMENTED");
   check(method.equals("POST"),405,"VALIDATION_FAILED");
   String[] parts=p.split("/");
   return e.issueBasicFocusTransition(i,parts[2],parts[3].toUpperCase(Locale.ROOT),b,Objects.toString(req.getHeader("Idempotency-Key"),""));
  }
  if(method.equals("POST")&&p.matches("/executors/[^/]+/basic-focus-transition-reports")){
   check(basicTransitionCommands,422,"FEATURE_NOT_IMPLEMENTED");
   return e.confirmBasicFocusTransition(i,p.split("/")[2],b,raw);
  }
  if(method.equals("GET")&&p.matches("/executors/[^/]+/basic-focus-transitions")){
   check(basicTransitionCommands,422,"FEATURE_NOT_IMPLEMENTED");
   return e.basicFocusTransitions(i,p.split("/")[2]);
  }
  if(p.matches("/sessions/[^/]+/policy")&&method.equals("GET")){var s=e.session(p.split("/")[2],i);return e.parse(a.one("SELECT payload FROM policy_snapshots WHERE id=? AND user_id=?",text(s,"policy_snapshot_id"),i.user()).get("payload"));}
  if(p.matches("/sessions/[^/]+")&&method.equals("GET")){
   String sessionId=p.split("/")[2];
   e.assertRetiredSessionRead(i,sessionId);
   return focusSessionView(e.session(sessionId,i));
  }
  if(p.matches("/executors/[^/]+/(commands|reports|reconcile)")){
   check(i.executor()!=null,401,"EXTENSION_AUTH_REQUIRED");
   String[] parts=p.split("/");
   if(parts[3].equals("commands")&&method.equals("GET"))return e.commands(i,parts[2]);
   if(method.equals("POST")&&parts[3].equals("reports")){
    verifyScheduledDelivery(req,i,b.path("session_id").asText(),b,false);
    return e.report(i,parts[2],b,raw);
   }
   if(method.equals("POST")&&parts[3].equals("reconcile")){
    var action=b.path("local_actions").path(0);
    verifyScheduledDelivery(req,i,b.path("journal_summary").path("session_id").asText(),action.path("report"),
      "EXPIRED".equals(action.path("reason").asText()));
    return e.reconcile(i,parts[2],b);
   }
  }
  if(p.equals("/events/batch")&&method.equals("POST"))return events(i,b);
  if(p.equals("/events/status")&&method.equals("POST")){check(b.path("event_ids").isArray()&&b.path("event_ids").size()<=100,422,"VALIDATION_FAILED");ArrayNode items=a.json.createArrayNode();for(var id:b.path("event_ids")){var row=a.one("SELECT status FROM event_receipts WHERE event_id=? AND owner_user_id=? AND executor_id=?",id.asText(),i.user(),i.executor());items.add(a.obj("event_id",id.asText(),"status",row==null?"NOT_RECEIVED":row.get("status")));}return a.obj("items",items);}
  if(p.equals("/sessions")&&method.equals("GET")){ArrayNode rows=a.json.createArrayNode();for(var row:a.db.queryForList("SELECT body FROM focus_sessions WHERE user_id=? ORDER BY id DESC LIMIT 100",i.user())){JsonNode s=e.parse(row.get("body"));if(i.executor()==null||text(s,"executor_id").equals(i.executor()))rows.add(s);}return a.obj("items",rows,"next_cursor",null,"has_more",false);}
  if(p.equals("/access-events")&&method.equals("GET"))return access(i);
  if(p.equals("/statistics/summary")&&method.equals("GET"))return summary(i);
  if(p.equals("/dashboard")&&method.equals("GET")){var row=i.executor()==null?a.one("SELECT body FROM focus_sessions WHERE user_id=? ORDER BY id DESC LIMIT 1",i.user()):a.one("SELECT body FROM focus_sessions WHERE user_id=? AND executor_id=? ORDER BY id DESC LIMIT 1",i.user(),i.executor());ObjectNode recent=row==null?null:e.parse(row.get("body"));return a.obj("current_session",recent!=null&&!Set.of("ENDED","START_FAILED").contains(text(recent,"execution_status"))?recent:null,"recent_sessions",recent==null?List.of():List.of(recent),"recent_access",access(i).path("items"),"summary",summary(i));}
  throw new Failure(404,"NOT_IMPLEMENTED");
 }
 ObjectNode events(Identity i,JsonNode b){check(i.executor()!=null,401,"EXTENSION_AUTH_REQUIRED");check(b.path("events").isArray()&&b.path("events").size()<=100,422,"VALIDATION_FAILED");e.ownerLock(i);ArrayNode results=a.json.createArrayNode();for(JsonNode event:b.path("events")){try{ObjectNode item=itemTx.execute(t->ingestEvent(i,event));results.add(item);}catch(Failure f){results.add(a.obj("event_id",text(event,"event_id"),"status","REJECTED","error",f.code));}catch(IllegalArgumentException f){results.add(a.obj("event_id",text(event,"event_id"),"status","REJECTED","error","INVALID_EVENT_CONTRACT"));}catch(org.springframework.dao.DataIntegrityViolationException f){results.add(a.obj("event_id",text(event,"event_id"),"status","REJECTED","error","EVENT_CONFLICT"));}}return a.obj("items",results);}
 ObjectNode ingestEvent(Identity i,JsonNode event){String eid=text(event,"event_id");uuid(eid);ObjectNode s=e.session(text(event,"session_id"),i);check(text(s,"origin").equals("MEMBER"),422,"IMPORT_HISTORY_READ_ONLY");check(text(event,"executor_id").equals(i.executor())&&text(event,"policy_snapshot_id").equals(text(s,"policy_snapshot_id")),403,"EXECUTOR_MISMATCH");long sid=e.internal(text(s,"session_id"));var schema=a.one("SELECT schema_version FROM event_receipts WHERE resolved_session_id=? LIMIT 1",sid);check(schema==null||schema.get("schema_version").equals(text(event,"schema_version")),409,"EVENT_SCHEMA_CONFLICT");JsonNode payload=event.path("payload");var snap=e.parse(a.one("SELECT payload FROM policy_snapshots WHERE id=? AND user_id=?",text(s,"policy_snapshot_id"),i.user()).get("payload"));MemberAccessPolicy.validate(event,snap);uuid(text(payload,"navigation_id"));time(event,"occurred_at");String raw=event.toString();var old=a.one("SELECT * FROM event_receipts WHERE event_id=?",eid);if(old!=null){check(old.get("payload_hash").equals(hash(raw)),409,"EVENT_CONFLICT");return a.obj("event_id",eid,"status",old.get("status").equals("ACCEPTED")?"DUPLICATE":"PENDING_DEPENDENCY");}
   a.db.update("INSERT INTO event_receipts VALUES(?,?,?,?,?,?,?,?,?,?,?)",eid,i.user(),i.executor(),sid,text(event,"schema_version"),text(event,"event_type"),hash(raw),raw,"PENDING_DEPENDENCY",event.path("local_seq").asLong(),now());long next=1;for(var row:a.db.queryForList("SELECT * FROM event_receipts WHERE resolved_session_id=? ORDER BY local_seq",sid)){if(((Number)row.get("local_seq")).longValue()!=next)break;next++;if(row.get("status").equals("ACCEPTED"))continue;var ev=e.parse(row.get("payload"));var q=ev.path("payload");a.db.update("INSERT INTO access_events(event_id,session_id,occurred_at,access_seq,target_kind,target_host,target_key,reason,navigation_id,policy_snapshot_id,feature_code) VALUES(?,?,?,?,?,?,?,?,?,?,?)",text(ev,"event_id"),sid,Timestamp.from(Instant.parse(text(ev,"occurred_at"))),q.path("access_seq").asLong(),text(q,"target_kind"),text(q,"target_host"),text(q,"target_key"),text(q,"reason"),text(q,"navigation_id"),text(ev,"policy_snapshot_id"),q.hasNonNull("feature_code")?text(q,"feature_code"):null);a.db.update("UPDATE event_receipts SET status='ACCEPTED' WHERE event_id=?",text(ev,"event_id"));}e.refreshRecordQuality(sid,s);String status=a.db.queryForObject("SELECT status FROM event_receipts WHERE event_id=?",String.class,eid);return a.obj("event_id",eid,"status",status);}
 ObjectNode access(Identity i){ArrayNode rows=a.json.createArrayNode();for(var r:a.db.queryForList("SELECT e.payload FROM event_receipts e JOIN focus_sessions s ON e.resolved_session_id=s.id WHERE s.user_id=? AND e.status='ACCEPTED' ORDER BY s.id,e.local_seq",i.user())){var ev=e.parse(r.get("payload"));if(i.executor()==null||text(ev,"executor_id").equals(i.executor()))rows.add(ev);}return a.obj("items",rows,"next_cursor",null,"has_more",false);}
 ObjectNode summary(Identity i){var rows=access(i).path("items");Set<String> seen=new HashSet<>();int repeat=0;for(JsonNode ev:rows)if(!seen.add(text(ev,"session_id")+":"+text(ev.path("payload"),"target_key")))repeat++;long ms=0;boolean record=false,hadSession=false;for(var r:a.db.queryForList("SELECT body FROM focus_sessions WHERE user_id=?",i.user())){var s=e.parse(r.get("body"));if(i.executor()==null||text(s,"executor_id").equals(i.executor())){ms+=s.path("active_duration_ms").asLong();hadSession=true;var snapshot=e.parse(a.one("SELECT payload FROM policy_snapshots WHERE id=? AND user_id=?",text(s,"policy_snapshot_id"),i.user()).get("payload"));for(JsonNode site:snapshot.path("sites"))record|=text(site,"access_policy").equals("RECORD");}}if(!hadSession)record=a.one("SELECT id FROM sites WHERE user_id=? AND access_policy='RECORD' AND deleted_at IS NULL LIMIT 1",i.user())!=null;return a.obj("total_access",record?rows.size():null,"repeat_access",record?repeat:null,"active_duration_ms",ms,"quality",!record?"NOT_COLLECTED":rows.isEmpty()?"NO_DATA":"PARTIAL","as_of",Instant.now().toString());}
}
