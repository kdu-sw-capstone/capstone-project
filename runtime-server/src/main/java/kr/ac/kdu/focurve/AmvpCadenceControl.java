package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.*;
import java.util.*;
import java.util.function.Supplier;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import static kr.ac.kdu.focurve.MemberAuth.*;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.*;

/** RC2 coordinated command/receipt sidecar. No timer, cycle scheduler or legacy actor mutation. */
final class AmvpCadenceControl {
 record Bootstrap(long generation,ObjectNode state){}
 record Receipt(String id,long generation,long sequence,Instant observedAt,ObjectNode state,ObjectNode frozen,String evidenceSha,ObjectNode chromeOperation){
  Receipt(String id,long generation,long sequence,Instant observedAt,ObjectNode state,ObjectNode frozen,String evidenceSha){
   this(id,generation,sequence,observedAt,state,frozen,evidenceSha,null);
  }
 }
 interface Authority {
  /** Reserve the installation's prepared record during the first-start transaction. */
  default void prepareStart(Identity principal, Binding binding, ObjectNode frozen) {}
  default void reserveStart(Identity principal, Binding binding, ObjectNode frozen) {
   throw new Failure(503,"CAPABILITY_NOT_VERIFIED");
  }
  /** Verify the unique prepared focus authority, coordinated writer fencing and receipt-bound Core generation,
   * not merely the legacy Session state. Recreated actors must not execute an old receipt's queued commands.
   * This is a read-only proof check; never create a session or apply policies during a query. */
  Bootstrap inspect(Identity principal,Binding binding,ObjectNode frozen);
  /** Verify current-generation operation/ACK, observed time, focus-only effects/release and runtime unchanged.
   * Raw APPLIED/PAUSED, a digest, or an HTTP acknowledgement is not actual effect evidence. */
  void verify(Identity principal,Binding binding,ObjectNode issued,ObjectNode frozen,Receipt receipt);
 }
 record View(ObjectNode state,long version,ObjectNode context){}
 private final AmvpBridgeSupport s;private final Authority authority;private final Clock clock;private final TransactionTemplate tx;
 AmvpCadenceControl(MemberAuth auth,PlatformTransactionManager manager,CapabilitySource source,Authority authority,Clock clock){s=new AmvpBridgeSupport(auth,source);this.authority=authority;this.clock=clock;tx=new TransactionTemplate(manager);}
 boolean defersPreparedStart(){return authority instanceof AmvpBrowserFocusAuthority;}
 private Map<String,Object> session(Identity principal,String id){
  s.contract.validate("Uuid",s.auth.json.valueToTree(id));var row=s.auth.one("SELECT * FROM focus_sessions WHERE source_session_id=? AND user_id=?"+(principal.executor()==null?"":" AND executor_id=?"),principal.executor()==null?new Object[]{id,principal.user()}:new Object[]{id,principal.user(),principal.executor()});check(row!=null,404,"RESOURCE_NOT_FOUND");return row;
 }
 private ObjectNode frozen(Binding owner,Map<String,Object> session){
  var a=s.auth;
  var definition=a.one("SELECT * FROM amvp_cadence_definitions WHERE owner_binding_id=?",owner.id());
  boolean browser="COORDINATED".equals(s.parse(session.get("body")).path("execution_mode").asText());
  int duration=((Number)session.get("duration_minutes")).intValue();
  ObjectNode cadence;
  if(definition==null&&browser){
   cadence=a.obj("kind","CADENCE","enabled",true,"focus_minutes",duration,"rest_minutes",5,
     "cycles",1,"auto_start_next",false,"rest_clock","ELAPSED_WALL_CLOCK","missed_focus","WAIT_USER","deadline_at",null);
   definition=Map.of("config_id",owner.id(),"config_version",1L,"config_revision",1L);
  }else{
   check(definition!=null&&!Boolean.TRUE.equals(definition.get("deleted")),503,"UNSUPPORTED_CONTRACT");
   cadence=s.parse(definition.get("value_json"));
   s.contract.validate("CadenceConfig",cadence);
   check(cadence.path("enabled").asBoolean()&&hash(AdditionalConfigContract.canonical(cadence))
     .equals(definition.get("payload_sha256")),503,"UNSUPPORTED_CONTRACT");
   if(browser)cadence.put("focus_minutes",duration);
  }
  s.contract.validate("CadenceConfig",cadence);
  var snapshot=a.one("SELECT * FROM policy_snapshots WHERE id=? AND user_id=? AND executor_id=?",session.get("policy_snapshot_id"),owner.user(),owner.executor());check(snapshot!=null,409,"RELEASE_UNCONFIRMED");
  String raw=originalSnapshot(snapshot);
  ObjectNode ref=a.obj("session_id",session.get("source_session_id"),"snapshot_id",snapshot.get("id"),"snapshot_format",snapshot.get("format_version"),"snapshot_sha256",snapshot.get("payload_hash"),"desired_revision",session.get("desired_revision"));s.contract.validate("FocusRef",ref);
  ref=s.parse(AdditionalConfigContract.canonical(ref));
  var attachments=a.db.queryForList("SELECT * FROM amvp_focus_attachments WHERE session_uuid=? AND owner_binding_id=?",session.get("source_session_id"),owner.id());check(attachments.size()<=1,409,"SOURCE_CONFLICT");ObjectNode attachment=null;
  if(!attachments.isEmpty()){var stored=attachments.getFirst();attachment=s.parse(stored.get("payload_json"));s.contract.validate("FocusAttachment",attachment);hashMatches(attachment);check(stored.get("payload_sha256").equals(attachment.path("payload_sha256").asText())&&attachment.path("focus_ref").equals(ref)&&attachment.path("owner_binding_id").asText().equals(owner.id())&&attachment.path("executor_id").asText().equals(owner.executor()),409,"SOURCE_CONFLICT");}
  // Normalize JSON integer nodes before crossing JDBC/HTTP. LongNode(1) and IntNode(1)
  // have identical RC2 bytes but Jackson's object equality otherwise rejects a valid replay.
  return s.parse(AdditionalConfigContract.canonical(a.obj("focus_ref",ref,"snapshot_raw",raw,"attachment",attachment,"cadence",cadence,"config_id",definition.get("config_id"),"config_version",definition.get("config_version"),"config_revision",definition.get("config_revision"))));
 }
 private void sameFrozen(ObjectNode frozen,Binding owner,Map<String,Object> session){
  var a=s.auth;var ref=frozen.path("focus_ref");check(ref.path("session_id").asText().equals(session.get("source_session_id"))&&ref.path("snapshot_id").asText().equals(session.get("policy_snapshot_id")),409,"SOURCE_CONFLICT");
  var snapshot=a.one("SELECT payload,payload_hash,format_version FROM policy_snapshots WHERE id=? AND user_id=? AND executor_id=?",session.get("policy_snapshot_id"),owner.user(),owner.executor());check(snapshot!=null&&frozen.path("snapshot_raw").asText().equals(originalSnapshot(snapshot))&&snapshot.get("payload_hash").equals(ref.path("snapshot_sha256").asText())&&snapshot.get("format_version").equals(ref.path("snapshot_format").asText()),409,"SOURCE_CONFLICT");
  var rows=a.db.queryForList("SELECT * FROM amvp_focus_attachments WHERE session_uuid=? AND owner_binding_id=?",session.get("source_session_id"),owner.id());
  if(frozen.path("attachment").isNull())check(rows.isEmpty(),409,"SOURCE_CONFLICT");
  else check(rows.size()==1&&s.parse(rows.getFirst().get("payload_json")).equals(frozen.path("attachment"))&&rows.getFirst().get("payload_sha256").equals(frozen.path("attachment").path("payload_sha256").asText()),409,"SOURCE_CONFLICT");
 }
 // MySQL JSON retrieval may change whitespace and object-key order. Recover
 // only an encoding that matches the original digest captured at issuance.
 private String originalSnapshot(Map<String,Object> snapshot){
  String raw=snapshot.get("payload").toString();
  if(hash(raw).equals(snapshot.get("payload_hash")))return raw;
  String canonical=AdditionalConfigContract.canonical(s.parse(raw));
  check(hash(canonical).equals(snapshot.get("payload_hash")),409,"RELEASE_UNCONFIRMED");
  return canonical;
 }
 private static final com.fasterxml.jackson.databind.ObjectReader STORED_JSON=new com.fasterxml.jackson.databind.ObjectMapper().reader();
 private static boolean matchesOutbox(String canonical,Map<String,Object> outbox){
  if(outbox==null||!hash(canonical).equals(outbox.get("payload_sha256"))||outbox.get("payload_json")==null)return false;
  try{
   var value=STORED_JSON.readTree(outbox.get("payload_json").toString());
   return value!=null&&value.isObject()&&canonical.equals(AdditionalConfigContract.canonical(value));
  }catch(java.io.IOException invalid){return false;}
 }
 private record Scope(Binding binding,ObjectNode cap,Map<String,Object> session,Map<String,Object> run,ObjectNode frozen,Bootstrap bootstrap){}
 private Scope scope(Identity principal,String sessionId,boolean lock){
  return scope(principal,sessionId,lock,false);
 }
 private Scope scope(Identity principal,String sessionId,boolean lock,boolean prepareStart){
  var session=session(principal,sessionId);var binding=s.binding(principal,session.get("executor_id").toString(),lock);var cap=s.capability(principal,binding,"FOCUS_CONTROL");check(authority!=null,503,"CAPABILITY_NOT_VERIFIED");
  var run=s.auth.one("SELECT * FROM amvp_focus_runs WHERE session_uuid=?"+(lock?" FOR UPDATE":""),sessionId);ObjectNode frozen;
  if(run==null)frozen=frozen(binding,session);
  else{check(run.get("owner_binding_id").equals(binding.id())&&((Number)run.get("owner_epoch")).longValue()==binding.epoch(),409,"STALE_OWNER");frozen=s.parse(run.get("frozen_json"));check(hash(AdditionalConfigContract.canonical(frozen)).equals(run.get("frozen_sha256")),409,"SOURCE_CONFLICT");sameFrozen(frozen,binding,session);}
  if(prepareStart){
   check(run==null,409,"FOCUS_COMMAND_NOT_CURRENT");
   authority.prepareStart(principal,binding,frozen.deepCopy());
  }
  var bootstrap=authority.inspect(principal,binding,frozen.deepCopy());check(bootstrap!=null&&bootstrap.generation()>0&&bootstrap.generation()<=AdditionalConfigContract.MAX_VERSION,503,"CAPABILITY_NOT_VERIFIED");s.contract.validate("FocusState",bootstrap.state());check(bootstrap.state().path("focus_ref").equals(frozen.path("focus_ref")),409,"SOURCE_CONFLICT");
  if(run==null)check(bootstrap.state().path("state").asText().equals("STARTING")&&bootstrap.state().path("confirmed_ms").asLong()==0,503,"CAPABILITY_NOT_VERIFIED"); // scope inspection cannot fabricate prior application evidence
  if(run!=null)check(((Number)run.get("actor_generation")).longValue()==bootstrap.generation(),409,"STALE_OWNER");
  return new Scope(binding,cap,session,run,frozen,bootstrap);
 }
 View get(Identity principal,String sessionId){return tx.execute(status->readCurrent(principal,sessionId));}
 View readCurrent(Identity principal,String sessionId){
  transaction();
  var session=session(principal,sessionId);
  var ended=readExpiredEnd(principal,sessionId,session);
  return ended!=null?ended:view(scope(principal,sessionId,false));
 }

 private View readExpiredEnd(Identity principal,String sessionId,Map<String,Object> session){
  var run=s.auth.one("""
    SELECT r.*, c.command_json, c.execute_before
    FROM amvp_focus_runs r
    JOIN amvp_focus_receipts p ON p.session_uuid=r.session_uuid AND p.receipt_seq=r.last_receipt_seq
      AND p.operation_id=r.current_operation_id AND p.actor_generation=r.actor_generation AND p.projected=TRUE
    JOIN amvp_focus_controls c ON c.operation_id=p.operation_id AND c.session_uuid=r.session_uuid
      AND c.owner_binding_id=r.owner_binding_id
    WHERE r.session_uuid=? AND JSON_UNQUOTE(JSON_EXTRACT(r.state_json,'$.state'))='ENDED'
      AND JSON_UNQUOTE(JSON_EXTRACT(r.first_failure_json,'$.last_error_code'))='FOCUS_COMMAND_EXPIRED'
    """,sessionId);
  if(run==null)return null;
  var binding=s.binding(principal,session.get("executor_id").toString(),false);
  check(run.get("owner_binding_id").equals(binding.id())&&run.get("executor_id").equals(binding.executor())
    &&((Number)run.get("owner_epoch")).longValue()==binding.epoch(),409,"STALE_OWNER");
  var frozen=s.parse(run.get("frozen_json"));
  check(hash(AdditionalConfigContract.canonical(frozen)).equals(run.get("frozen_sha256")),409,"SOURCE_CONFLICT");
  sameFrozen(frozen,binding,session);
  var state=s.parse(run.get("state_json"));
  var issued=s.parse(run.get("command_json"));
  long version=((Number)run.get("version")).longValue();
  var context=s.auth.obj("owner_binding_id",binding.id(),"executor_id",binding.executor(),
    "owner_epoch",binding.epoch(),"capability_receipt_id",issued.path("capability_receipt_id").asText(),
    "attachment_id",frozen.path("attachment").isNull()?null:frozen.path("attachment").path("attachment_id").asText(),
    "version",version,"start_allowed",false,"execute_before",utc(Instant.parse(instant(run.get("execute_before")))));
  return new View(state,version,context);
 }
 View prepareFirstStart(Identity principal,String sessionId){
  check(org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive(),
    409,"FOCUS_TRANSACTION_REQUIRED");
  return view(scope(principal,sessionId,true,true));
 }
 void reserveFirstStart(Identity principal,String sessionId){
  check(org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive(),
    409,"FOCUS_TRANSACTION_REQUIRED");
  var session=session(principal,sessionId);
  var binding=s.binding(principal,session.get("executor_id").toString(),true);
  check(authority!=null,503,"CAPABILITY_NOT_VERIFIED");
  authority.reserveStart(principal,binding,frozen(binding,session));
 }
 void verifyFirstPreparation(Identity principal,String sessionId,ObjectNode preparation){
  var scope=scope(principal,sessionId,true);
  check(preparation.path("generation").asLong()==scope.bootstrap.generation()
    &&preparation.path("frozen_sha256").asText().equals(hash(AdditionalConfigContract.canonical(scope.frozen))),
    409,"SOURCE_CONFLICT");
 }
 private View view(Scope scope){
  ObjectNode state=scope.run==null?s.parse(AdditionalConfigContract.canonical(scope.bootstrap.state())):s.parse(scope.run.get("state_json"));long version=scope.run==null?1:((Number)scope.run.get("version")).longValue();
  if(scope.run!=null){var control=s.auth.one("SELECT execute_before,operation_id FROM amvp_focus_controls WHERE operation_id=?",scope.run.get("current_operation_id"));
   if(control!=null&&Set.of("STARTING","PAUSING","RESUMING","ENDING").contains(state.path("state").asText())&&!Instant.parse(instant(control.get("execute_before"))).isAfter(clock.instant()))state.put("state","UNKNOWN").put("last_error_code","FOCUS_COMMAND_EXPIRED");}
  if(scope.run!=null&&scope.run.get("first_failure_json")!=null&&!Set.of("ENDED","UNKNOWN","START_FAILED").contains(state.path("state").asText()))state.put("state","UNKNOWN").set("last_error_code",s.parse(scope.run.get("first_failure_json")).path("last_error_code"));
  var context=s.auth.obj("owner_binding_id",scope.binding.id(),"executor_id",scope.binding.executor(),"owner_epoch",scope.binding.epoch(),"capability_receipt_id",scope.cap.path("capability_receipt_id").asText(),"attachment_id",scope.frozen.path("attachment").isNull()?null:scope.frozen.path("attachment").path("attachment_id").asText(),"version",version,"start_allowed",scope.run==null&&scope.bootstrap.state().path("state").asText().equals("STARTING"));
  context.put("execute_before",utc(clock.instant().plusMillis(5000)));
  if(!scope.frozen.path("cadence").path("deadline_at").isNull()&&!Instant.parse(scope.frozen.path("cadence").path("deadline_at").asText()).isAfter(clock.instant()))context.put("start_allowed",false);
  return new View(state,version,context);
 }
 View command(Identity principal,String sessionId,ObjectNode body,String match,String key){
  return command(principal,sessionId,body,match,key,null);
 }
 View command(Identity principal,String sessionId,ObjectNode body,String match,String key,String requestedEndReason){
  s.contract.validate("FocusControl",body);s.contract.validate("Uuid",s.auth.json.valueToTree(key));var command=(ObjectNode)body.path("command");check((command.path("action").asText().equals("START"))==!command.path("duration_minutes").isNull(),422,"VALIDATION_FAILED");
  String action=command.path("action").asText();
  return tx.execute(status->{var a=s.auth;
   // All staged START issuance serializes with the member's expired preparation cleanup.
   if(action.equals("START")&&defersPreparedStart())a.one("SELECT id FROM users WHERE id=? FOR UPDATE",principal.user());
   var scope=scope(principal,sessionId,true);var owner=scope.binding;var current=view(scope);String operation=command.path("operation_id").asText();
   check(body.path("owner_binding_id").asText().equals(owner.id())&&body.path("executor_id").asText().equals(owner.executor())&&body.path("owner_epoch").asLong()==owner.epoch()&&body.path("capability_receipt_id").equals(scope.cap.path("capability_receipt_id")),403,"FORBIDDEN_EXECUTOR");
   check(command.path("focus_ref").equals(scope.frozen.path("focus_ref"))&&Objects.equals(command.path("attachment_id").isNull()?null:command.path("attachment_id").asText(),scope.frozen.path("attachment").isNull()?null:scope.frozen.path("attachment").path("attachment_id").asText()),409,"SOURCE_CONFLICT");
   check(requestedEndReason==null||action.equals("END")&&principal.executor()!=null
     &&Set.of("USER_END","TIME_LIMIT").contains(requestedEndReason),422,"VALIDATION_FAILED");
   String endReason=action.equals("END")&&principal.executor()==null?"USER_END":requestedEndReason;
   var fingerprint=body.deepCopy();fingerprint.remove("request_id");String hash=hash(AdditionalConfigContract.canonical(fingerprint)+"|"+match+(requestedEndReason==null?"":"|"+requestedEndReason));var replay=a.one("SELECT * FROM amvp_focus_controls WHERE owner_binding_id=? AND session_uuid=? AND request_key=?",owner.id(),sessionId,key);
   if(replay==null)replay=a.one("SELECT * FROM amvp_focus_controls WHERE operation_id=?",operation);
   if(replay!=null){check(replay.get("owner_binding_id").equals(owner.id())&&replay.get("session_uuid").equals(sessionId),404,"RESOURCE_NOT_FOUND");check(replay.get("request_sha256").equals(hash),409,"IDEMPOTENCY_CONFLICT");long replayVersion=((Number)replay.get("expected_version")).longValue()+1;var response=s.parse(replay.get("response_json"));response.remove("end_reason");return new View(response,replayVersion,current.context.deepCopy().put("version",replayVersion).put("start_allowed",false));}
   AdditionalConfigContract.precondition(match,null,current.version);check(command.path("expected_version").asLong()==current.version,412,"VERSION_CONFLICT");
   Instant deadline=Instant.parse(body.path("execute_before").asText());check(deadline.isAfter(clock.instant())&&!deadline.isAfter(clock.instant().plusMillis(5000)),409,"RELEASE_UNCONFIRMED");
   String previous=current.state.path("state").asText();
   check(action.equals("START")?scope.run==null&&previous.equals("STARTING"):scope.run!=null&&switch(action){case "PAUSE"->previous.equals("RUNNING");case "RESUME"->previous.equals("PAUSED");case "END"->Set.of("RUNNING","PAUSED","UNKNOWN").contains(previous);default->false;},409,"RELEASE_UNCONFIRMED");
   if(action.equals("END")&&previous.equals("UNKNOWN")){
    // A prior failure can mask an END that is still executing. Keep its issued window intact.
    if("ENDING".equals(s.parse(scope.run.get("state_json")).path("state").asText())){
     var executing=a.one("SELECT execute_before FROM amvp_focus_controls WHERE session_uuid=? AND operation_id=?",
       sessionId,scope.run.get("current_operation_id"));
     check(executing!=null&&!Instant.parse(instant(executing.get("execute_before"))).isAfter(clock.instant()),409,"RELEASE_UNCONFIRMED");
    }
    if(AmvpFocusRecoveryObservationStore.installed(a)){
     // Keep the original verified release current until the authenticated confirmation arrives.
     check(a.one("SELECT operation_id FROM amvp_focus_recovery_observations WHERE session_uuid=? AND operation_id=?",
       sessionId,scope.run.get("current_operation_id"))==null,409,"RELEASE_UNCONFIRMED");
    }
   }
   if(action.equals("START")){
    check(current.context.path("start_allowed").asBoolean(),409,"RELEASE_UNCONFIRMED");
    check(command.path("duration_minutes").asInt()==scope.frozen.path("cadence").path("focus_minutes").asInt(),422,"VALIDATION_FAILED");
    if(defersPreparedStart()){
     check(owner.executor().equals(principal.executor()),403,"FORBIDDEN_EXECUTOR");
     check(command.path("operation_id").equals(scope.bootstrap.state().path("operation_id")),409,"FOCUS_COMMAND_NOT_CURRENT");
     verifyPreparedBrowserStart(principal,sessionId,scope,operation);
    }
   }
   if("TIME_LIMIT".equals(endReason)&&!previous.equals("RUNNING")){
    check(previous.equals("UNKNOWN")&&"FOCUS_COMMAND_EXPIRED".equals(current.state.path("last_error_code").asText()),
      409,"RELEASE_UNCONFIRMED");
    var prior=a.one("""
      SELECT command_json,response_json,execute_before,issued_at,expected_version FROM amvp_focus_controls
      WHERE owner_binding_id=? AND session_uuid=? AND operation_id=?
      """,owner.id(),sessionId,scope.run.get("current_operation_id"));
    check(prior!=null&&!Instant.parse(instant(prior.get("execute_before"))).isAfter(clock.instant()),
      409,"RELEASE_UNCONFIRMED");
    // Only a prior authenticated timed END for this live run can be renewed.
    var past=s.parse(prior.get("command_json")).path("command");
    check("END".equals(past.path("action").asText())
      &&past.path("focus_ref").equals(command.path("focus_ref"))
      &&"TIME_LIMIT".equals(s.parse(prior.get("response_json")).path("end_reason").asText()),
      409,"RELEASE_UNCONFIRMED");
    // Leave the initial automatic retry immediate. Continuing automatic retries must leave
    // time for the original Chrome to deliver its existing release observation.
    long predecessor=((Number)prior.get("expected_version")).longValue()-1;
    if(Instant.parse(instant(prior.get("issued_at"))).plusSeconds(120).isAfter(clock.instant())){
     var earlier=a.one("""
       SELECT response_json FROM amvp_focus_controls
       WHERE owner_binding_id=? AND session_uuid=? AND expected_version=?
       """,owner.id(),sessionId,predecessor);
     check(earlier==null||!"TIME_LIMIT".equals(s.parse(earlier.get("response_json")).path("end_reason").asText()),
       429,"TIMED_END_RETRY_DEFERRED");
    }
   }
   long next=AdditionalConfigContract.next(current.version);ObjectNode pending=current.state.deepCopy().put("operation_id",operation).put("state",switch(action){case "START"->"STARTING";case "PAUSE"->"PAUSING";case "RESUME"->"RESUMING";default->"ENDING";}).putNull("last_error_code");s.contract.validate("FocusState",pending);
   if(scope.run==null){String raw=AdditionalConfigContract.canonical(scope.frozen);a.db.update("INSERT INTO amvp_focus_runs(session_uuid,owner_binding_id,executor_id,owner_epoch,actor_generation,version,frozen_json,frozen_sha256,state_json,current_operation_id) VALUES(?,?,?,?,?,?,?,?,?,?)",sessionId,owner.id(),owner.executor(),owner.epoch(),scope.bootstrap.generation(),next,raw,hash(raw),pending.toString(),operation);}
   else {if(previous.equals("UNKNOWN"))a.db.update("UPDATE amvp_focus_runs SET first_failure_json=COALESCE(first_failure_json,?) WHERE session_uuid=?",current.state.toString(),sessionId);a.db.update("UPDATE amvp_focus_runs SET version=?,state_json=?,current_operation_id=? WHERE session_uuid=?",next,pending.toString(),operation,sessionId);}
   // Store the cause with this exact command. Keep the strict state sent to callers unchanged.
   var storedResponse=pending.deepCopy();
   if(endReason!=null)storedResponse.put("end_reason",endReason);
   String canonical=AdditionalConfigContract.canonical(body);a.db.update("INSERT INTO amvp_focus_controls VALUES(?,?,?,?,?,?,?,?,?,?)",operation,owner.id(),sessionId,key,hash,current.version,canonical,LocalDateTime.ofInstant(clock.instant(),ZoneOffset.UTC),LocalDateTime.ofInstant(deadline,ZoneOffset.UTC),storedResponse.toString());
   String delivery=action.equals("START")?"PENDING":"CONTROL_QUEUED";
   a.db.update("INSERT INTO amvp_outbox VALUES(?,?,'FOCUS_CONTROL',?,?,?,0,?)",operation,owner.id(),canonical,hash(canonical),delivery,now());
   return new View(pending,next,current.context.deepCopy().put("version",next).put("start_allowed",false));
  });
 }
 /** Internal result ingress for a real Core transport. Not a new public Wire endpoint or synthetic producer. */
 interface CompletedSource {
  Receipt read(Identity executor, Binding binding, String sessionId, String operationId);
 }
 private interface ScopedCompletion {Receipt read(Identity executor,Scope scope,Map<String,Object> issued);}

 ObjectNode receiveChrome(Supplier<Identity> authenticate,String sessionId,String operationId,
                          ObjectNode operation,String extensionOrigin){
  return receiveScoped(authenticate,sessionId,operationId,(principal,scope,issued)->{
   var original=s.parse(issued.get("command_json"));
   var outbox=s.auth.one("SELECT payload_json,payload_sha256,state FROM amvp_outbox WHERE item_id=? AND owner_binding_id=? AND stream='FOCUS_CONTROL'",
     operationId,scope.binding.id());
   String canonical=AdditionalConfigContract.canonical(original);
   check(matchesOutbox(canonical,outbox),
     503,"STORE_UNCONFIRMED");
   check(!Set.of("START_OFFERED","START_RETIRED").contains(outbox.get("state")),409,"FOCUS_COMMAND_NOT_CURRENT");
   check(original.path("capability_receipt_id").equals(scope.cap.path("capability_receipt_id"))
     &&original.path("owner_binding_id").asText().equals(scope.binding.id())
     &&original.path("executor_id").asText().equals(principal.executor())
     &&original.path("owner_epoch").asLong()==scope.binding.epoch(),409,"STALE_OWNER");
   var done=AmvpChromeFocusCompletion.decode(s.contract,operation,original,scope.frozen);
   var expected=AmvpChromeFocusRules.digest(s.parse(scope.frozen.path("snapshot_raw").textValue()),
     scope.frozen,principal,extensionOrigin);
   check(expected.equals(done.original().path("completion").path("evidence").path("focus_sha256").textValue()),
     409,"SOURCE_CONFLICT");
   // The run row is locked. A replay reuses its original sequence; a different
   // observation cannot replace the one already delivered for this command.
   var old=s.auth.one("SELECT receipt_id,receipt_seq FROM amvp_focus_receipts WHERE session_uuid=? AND operation_id=? AND actor_generation=?",
     sessionId,operationId,done.generation());
   long sequence;
   if(old!=null){
    check(done.receiptId().equals(old.get("receipt_id")),409,"SOURCE_CONFLICT");
    sequence=((Number)old.get("receipt_seq")).longValue();
   }else{
    // Only an original END can be reconciled after retries. The locked receiver
    // validates every intervening command before accepting its sequence.
    check(operationId.equals(scope.run.get("current_operation_id"))||"END".equals(original.path("command").path("action").asText()),409,"SOURCE_CONFLICT");
    long last=((Number)scope.run.get("last_receipt_seq")).longValue();
    check(last>=0&&last<AdditionalConfigContract.MAX_VERSION,409,"SOURCE_CONFLICT");
    sequence=last+1;
   }
   return new Receipt(done.receiptId(),done.generation(),sequence,done.observedAt(),done.state(),
     scope.frozen.deepCopy(),done.evidenceHash(),done.original());
  },true);
 }

 /** Internal executor adapter. Its source must be supplied by the protected
  * Core result transport. No receipt or evidence asserted by Web enters here. */
 ObjectNode receiveFromExecutor(Supplier<Identity> authenticate,String sessionId,String operationId,CompletedSource source){
  return receiveScoped(authenticate,sessionId,operationId,source==null?null:
    (principal,scope,issued)->source.read(principal,scope.binding,sessionId,operationId),false);
 }
 private ObjectNode receiveScoped(Supplier<Identity> authenticate,String sessionId,String operationId,ScopedCompletion source,boolean chromeCompletion){
  return tx.execute(status->{
   var principal=authenticate.get();
   check(principal.executor()!=null,403,"FORBIDDEN_EXECUTOR");
   s.contract.validate("Uuid",s.auth.json.valueToTree(operationId));
   var scope=scope(principal,sessionId,true);
   check(scope.run!=null,409,"PENDING_DEPENDENCY");
   check(scope.binding.executor().equals(principal.executor()),403,"FORBIDDEN_EXECUTOR");
   check(source!=null,503,"CAPABILITY_NOT_VERIFIED");
   var issued=s.auth.one("SELECT operation_id,command_json FROM amvp_focus_controls WHERE operation_id=? AND session_uuid=? AND owner_binding_id=?",
     operationId,sessionId,scope.binding.id());
   check(issued!=null,404,"RESOURCE_NOT_FOUND");

   var receipt=source.read(principal,scope,issued);
   check(principal.equals(authenticate.get()),401,"UNAUTHENTICATED");
   check(receipt!=null&&receipt.state()!=null&&sessionId.equals(receipt.state().path("focus_ref").path("session_id").asText())
     &&operationId.equals(receipt.state().path("operation_id").asText()),409,"SOURCE_CONFLICT");
   return receiveEnlisted(principal,scope,sessionId,receipt,chromeCompletion).put("session_id",sessionId).put("operation_id",operationId);
  });
 }

 ObjectNode receive(Supplier<Identity> authenticate,String sessionId,Receipt receipt){
  return tx.execute(status->{
   var principal=authenticate.get();
   return receiveEnlisted(principal,scope(principal,sessionId,true),sessionId,receipt,false);
  });
 }

 private ObjectNode receiveEnlisted(Identity principal,Scope scope,String sessionId,Receipt receipt,boolean chromeCompletion){
  check(scope.run!=null,409,"PENDING_DEPENDENCY");var a=s.auth;s.contract.validate("Uuid",a.json.valueToTree(receipt.id));s.contract.validate("FocusState",receipt.state);
  check(receipt.generation==scope.bootstrap.generation()&&receipt.sequence>0&&receipt.sequence<=AdditionalConfigContract.MAX_VERSION&&receipt.frozen.equals(scope.frozen)&&receipt.state.path("focus_ref").equals(scope.frozen.path("focus_ref")),409,"SOURCE_CONFLICT");
  check(receipt.evidenceSha!=null&&receipt.evidenceSha.matches("[a-f0-9]{64}")&&receipt.observedAt.getNano()%1000000==0&&!receipt.observedAt.isAfter(clock.instant()),422,"VALIDATION_FAILED");
  String operation=receipt.state.path("operation_id").asText();var issued=a.one("SELECT * FROM amvp_focus_controls WHERE operation_id=? AND session_uuid=? AND owner_binding_id=?",operation,sessionId,scope.binding.id());check(issued!=null,404,"RESOURCE_NOT_FOUND");
  String action=s.parse(issued.get("command_json")).path("command").path("action").asText(),state=receipt.state.path("state").asText();String expected=switch(action){case "START","RESUME"->"RUNNING";case "PAUSE"->"PAUSED";default->"ENDED";};
  boolean sameOperation=scope.run.get("current_operation_id").equals(operation),established=sameOperation&&s.parse(scope.run.get("state_json")).path("state").asText().equals(expected),failure=Set.of("UNKNOWN","START_FAILED").contains(state);
  Instant deadline=Instant.parse(instant(issued.get("execute_before")));
  // The original effect must have been observed during its issued interval.
  check(!receipt.observedAt.isBefore(Instant.parse(instant(issued.get("issued_at")))),409,
    chromeCompletion?"FOCUS_OBSERVATION_BEFORE_ISSUE":"RELEASE_UNCONFIRMED");
  check(failure||established||!receipt.observedAt.isAfter(deadline),409,"RELEASE_UNCONFIRMED");
  authority.verify(principal,scope.binding,s.parse(issued.get("command_json")),scope.frozen.deepCopy(),receipt);
  var old=a.one("SELECT * FROM amvp_focus_receipts WHERE receipt_id=? OR (session_uuid=? AND actor_generation=? AND receipt_seq=?)",receipt.id,sessionId,receipt.generation,receipt.sequence);
  if(old!=null){check(old.get("receipt_id").equals(receipt.id)&&old.get("operation_id").equals(operation)&&old.get("evidence_sha256").equals(receipt.evidenceSha)
    &&AdditionalConfigContract.canonical(s.parse(old.get("state_json"))).equals(AdditionalConfigContract.canonical(receipt.state))
    &&instant(old.get("observed_at")).equals(receipt.observedAt.toString()),409,"SOURCE_CONFLICT");if(Boolean.TRUE.equals(old.get("projected")))return a.obj("duplicate",true,"projected",true);}
  check(state.equals(expected)||state.equals("UNKNOWN")||action.equals("START")&&state.equals("START_FAILED"),409,"RELEASE_UNCONFIRMED");
  var pending=s.parse(issued.get("response_json"));check(receipt.state.path("confirmed_ms").asLong()>=pending.path("confirmed_ms").asLong()&&(!action.equals("RESUME")||receipt.state.path("remaining_ms").asLong()<=pending.path("remaining_ms").asLong()),409,"RELEASE_UNCONFIRMED");
  // The Chrome completion ingress verified the exact issued END and its release
  // evidence. Allow transport delay for that effect, retaining normal lock release.
  boolean timelyChromeRelease=chromeCompletion&&action.equals("END")&&state.equals("ENDED")
    &&receipt.observedAt.isBefore(deadline);
  boolean supersededEnd=timelyChromeRelease&&!sameOperation;
  long lastSequence=((Number)scope.run.get("last_receipt_seq")).longValue();
  boolean nextReceipt=receipt.sequence==lastSequence+1;
  if(supersededEnd){
   check(nextReceipt,409,"SOURCE_CONFLICT");
   verifyExpiredEndRetries(scope,issued);
  }
  boolean withinWindow=deadline.isAfter(clock.instant());
  var observed=view(scope).state;
  // An in-window Chrome effect may arrive after the UI displayed an inferred timeout.
  // Old servers also stored the exact unprojected receipt and advanced its sequence.
  boolean delayedTransition=chromeCompletion&&sameOperation&&!action.equals("END")
    &&(nextReceipt||old!=null&&receipt.sequence==lastSequence)
    &&state.equals(expected)&&receipt.observedAt.isBefore(deadline)
    &&canReconcileCurrentTimeout(scope,issued,pending,observed,receipt);
  boolean current=delayedTransition||(sameOperation||supersededEnd)&&nextReceipt
    &&(failure||established||timelyChromeRelease||withinWindow);
  boolean canSync=current&&!failure&&(state.equals("ENDED")||delayedTransition||scope.run.get("first_failure_json")==null&&!observed.path("state").asText().equals("UNKNOWN"));
  if(receipt.chromeOperation()!=null&&canSync)
   MemberExecution.acceptCoordinatedProjection(a,principal,scope.session,s.parse(issued.get("command_json")),receipt.state,receipt.observedAt,pending.path("end_reason").asText(null),!receipt.state.hasNonNull("last_error_code"));
  boolean lockPending=state.equals("ENDED")&&a.db.queryForObject("SELECT COUNT(*) FROM active_execution_locks WHERE session_id=?",Long.class,scope.session.get("id"))>0;
  if(lockPending)current=false; // a Core effect ACK cannot replace the owned Server lock's normal release
  if(delayedTransition){
   if(scope.run.get("first_failure_json")!=null)
    a.db.update("UPDATE amvp_focus_runs SET first_failure_json=NULL WHERE session_uuid=?",sessionId);
  }else{
   if(observed.path("state").asText().equals("UNKNOWN")||Set.of("UNKNOWN","START_FAILED").contains(state)){var first=observed.path("state").asText().equals("UNKNOWN")?observed:receipt.state;a.db.update("UPDATE amvp_focus_runs SET first_failure_json=COALESCE(first_failure_json,?) WHERE session_uuid=?",first.toString(),sessionId);if(!state.equals("ENDED")&&!state.equals("UNKNOWN")&&!state.equals("START_FAILED"))current=false;}
   if(scope.run.get("first_failure_json")!=null&&!state.equals("ENDED"))current=false;
  }
  if(old==null)a.db.update("INSERT INTO amvp_focus_receipts VALUES(?,?,?,?,?,?,?,?,?)",receipt.id,operation,sessionId,receipt.generation,receipt.sequence,receipt.state.toString(),receipt.evidenceSha,LocalDateTime.ofInstant(receipt.observedAt,ZoneOffset.UTC),current);
  else if(current)a.db.update("UPDATE amvp_focus_receipts SET projected=true WHERE receipt_id=?",receipt.id);
  if(!lockPending&&receipt.sequence==((Number)scope.run.get("last_receipt_seq")).longValue()+1)a.db.update("UPDATE amvp_focus_runs SET last_receipt_seq=? WHERE session_uuid=?",receipt.sequence,sessionId);
  if(current)a.db.update("UPDATE amvp_focus_runs SET state_json=?,current_operation_id=?,version=? WHERE session_uuid=?",receipt.state.toString(),operation,AdditionalConfigContract.next(((Number)scope.run.get("version")).longValue()),sessionId);
  return a.obj("duplicate",old!=null,"projected",current);
 }

 private boolean canReconcileCurrentTimeout(Scope scope,Map<String,Object> issued,ObjectNode pending,
                                            ObjectNode observed,Receipt receipt){
  if(!"UNKNOWN".equals(observed.path("state").asText())||
    !"FOCUS_COMMAND_EXPIRED".equals(observed.path("last_error_code").asText()))return false;
  if(!MemberExecution.coordinated(s.parse(scope.session.get("body")))||
    ((Number)scope.run.get("version")).longValue()!=((Number)issued.get("expected_version")).longValue()+1||
    !s.parse(scope.run.get("state_json")).equals(pending))return false;
  var first=scope.run.get("first_failure_json");
  if(first!=null&&!s.parse(first).equals(observed))return false;
  String operation=issued.get("operation_id").toString();
  check(s.auth.one("""
    SELECT receipt_id FROM amvp_focus_receipts
    WHERE session_uuid=? AND actor_generation=? AND receipt_id<>? AND (operation_id=? OR receipt_seq>=?) LIMIT 1
    """,scope.session.get("source_session_id"),receipt.generation,receipt.id,operation,receipt.sequence)==null,
    409,"SOURCE_CONFLICT");
  return true;
 }

 /** Under the existing run lock, prove each intervening revision is an unacknowledged,
  * expired repeat of this END. A receipt, changed authority or missing revision breaks the chain. */
 private void verifyExpiredEndRetries(Scope scope,Map<String,Object> source){
  String sessionId=scope.session.get("source_session_id").toString();
  check(s.auth.one("SELECT operation_id FROM amvp_focus_recovery_observations WHERE session_uuid=? LIMIT 1",sessionId)==null,
    409,"SOURCE_CONFLICT");
  verifyExpiredEndRetryChain(s,scope.binding,scope.session,scope.run,source,clock.instant(),null);
 }

 static void verifyExpiredEndRetryChain(AmvpBridgeSupport s,Binding binding,Map<String,Object> session,
    Map<String,Object> run,Map<String,Object> source,Instant now,Instant protectedObservationTime){
  String sessionId=session.get("source_session_id").toString();
  var original=s.parse(source.get("command_json"));
  String operation=source.get("operation_id").toString();
  var pending=s.parse(run.get("state_json"));
  var failure=run.get("first_failure_json")==null?null:s.parse(run.get("first_failure_json"));
  check("COORDINATED".equals(s.parse(session.get("body")).path("execution_mode").asText())
    &&"ENDING".equals(pending.path("state").asText())&&pending.path("operation_id").asText().equals(run.get("current_operation_id"))
    &&failure!=null&&"UNKNOWN".equals(failure.path("state").asText())&&"FOCUS_COMMAND_EXPIRED".equals(failure.path("last_error_code").asText())
    &&operation.equals(failure.path("operation_id").asText()),409,"SOURCE_CONFLICT");
  long version=((Number)source.get("expected_version")).longValue();
  long runVersion=((Number)run.get("version")).longValue();
  var retries=s.auth.db.queryForList("""
    SELECT c.operation_id,c.owner_binding_id,c.expected_version,c.command_json,c.issued_at,c.execute_before,
      o.payload_json,o.payload_sha256,
      (SELECT COUNT(*) FROM amvp_focus_receipts r WHERE r.operation_id=c.operation_id) AS receipt_count
    FROM amvp_focus_controls c LEFT JOIN amvp_outbox o ON o.item_id=c.operation_id
      AND o.owner_binding_id=c.owner_binding_id AND o.stream='FOCUS_CONTROL'
    WHERE c.session_uuid=? AND c.expected_version>? ORDER BY c.expected_version
    """,sessionId,version);
  check(!retries.isEmpty()&&retries.size()==runVersion-version-1,409,"SOURCE_CONFLICT");
  if(protectedObservationTime!=null)
   check(!Instant.parse(instant(retries.getFirst().get("issued_at"))).isBefore(protectedObservationTime),409,"SOURCE_CONFLICT");
  Instant earliestRetry=Instant.parse(instant(source.get("execute_before")));
  var expectedScope=original.deepCopy();
  expectedScope.remove(List.of("request_id","execute_before"));
  ((ObjectNode)expectedScope.path("command")).remove(List.of("operation_id","expected_version"));
  for(var row:retries){
   version++;
   String retry=row.get("operation_id").toString();
   var issued=s.parse(row.get("command_json"));
   s.contract.validate("FocusControl",issued);
   var command=issued.path("command");
   check(((Number)row.get("expected_version")).longValue()==version,409,"SOURCE_CONFLICT");
   check(command.path("expected_version").asLong()==version,409,"SOURCE_CONFLICT");
   check(retry.equals(command.path("operation_id").asText()),409,"SOURCE_CONFLICT");
   check(binding.id().equals(row.get("owner_binding_id")),409,"SOURCE_CONFLICT");
   check(((Number)row.get("receipt_count")).longValue()==0,409,"SOURCE_CONFLICT");
   check(matchesOutbox(AdditionalConfigContract.canonical(issued),row),409,"SOURCE_CONFLICT");
   Instant issuedAt=Instant.parse(instant(row.get("issued_at")));
   check(!issuedAt.isBefore(earliestRetry),409,"SOURCE_CONFLICT");
   Instant deadline=Instant.parse(instant(row.get("execute_before")));
   check(deadline.isAfter(issuedAt),409,"SOURCE_CONFLICT");
   check(issued.path("execute_before").asText().equals(utc(deadline))&&!deadline.isAfter(now),409,"SOURCE_CONFLICT");
   // The first retry follows the original END's deadline. Older clients could issue
   // more identical ENDs within a successor's window while a prior failure masked it.
   // A verified Chrome completion predates that entire sequence. A separate signed
   // observation still requires each predecessor to expire before the next issuance.
   earliestRetry=protectedObservationTime==null?issuedAt:deadline;
   issued.remove(List.of("request_id","execute_before"));
   ((ObjectNode)command).remove(List.of("operation_id","expected_version"));
   check(expectedScope.equals(issued),409,"SOURCE_CONFLICT");
  }
  check(retries.getLast().get("operation_id").equals(run.get("current_operation_id")),409,"SOURCE_CONFLICT");
 }

 /** Private E-authenticated read seam only. No route/Bean, new issuer or effect authority. */
 record IssuedSource(ObjectNode issued,ObjectNode frozen,long generation,long currentVersion){}
 IssuedSource readIssued(Supplier<Identity> authenticate,String sessionId,String operationId){
  return readIssued(authenticate,sessionId,operationId,false,null);
 }

 private IssuedSource readIssued(Supplier<Identity> authenticate,String sessionId,String operationId,boolean offer,String action){
  return tx.execute(status->{
   var principal=Objects.requireNonNull(authenticate.get());
   check(principal.executor()!=null,403,"FORBIDDEN_EXECUTOR");
   s.contract.validate("Uuid",s.auth.json.valueToTree(operationId));
   var scope=scope(principal,sessionId,true);check(scope.run!=null,409,"PENDING_DEPENDENCY");
   var row=s.auth.one("SELECT * FROM amvp_focus_controls WHERE operation_id=? AND session_uuid=? AND owner_binding_id=?",operationId,sessionId,scope.binding.id());
   check(row!=null,404,"RESOURCE_NOT_FOUND");
   var outbox=s.auth.one("SELECT * FROM amvp_outbox WHERE item_id=? AND owner_binding_id=? AND stream='FOCUS_CONTROL' FOR UPDATE",operationId,scope.binding.id());
   check(outbox!=null,503,"STORE_UNCONFIRMED");
   String delivery=outbox.get("state").toString();
   check(offer?"START_OFFERED".equals(delivery):!delivery.startsWith("START_"),409,"FOCUS_COMMAND_NOT_CURRENT");
   var issued=s.parse(row.get("command_json"));s.contract.validate("FocusControl",issued);
   check(issued.path("capability_receipt_id").equals(scope.cap.path("capability_receipt_id")),409,"SOURCE_CONFLICT");
   String issuedAction=issued.path("command").path("action").asText();
   check(action==null||action.equals(issuedAction),409,"SOURCE_CONFLICT");
   boolean firstDelivery="CONTROL_QUEUED".equals(delivery);
   Instant sampled=clock.instant();
   Instant deadline=Instant.parse(issued.path("execute_before").asText());
   boolean renew=firstDelivery&&!deadline.isAfter(sampled);
   if(renew){
    // Only this transaction can expose a queued envelope. Keep the operation
    // ID and idempotency fingerprint, and give its first delivery a short window.
    check(action!=null&&Set.of("PAUSE","RESUME","END").contains(issuedAction)
      &&sampled.isBefore(deadline.plusSeconds(15))
      &&scope.run.get("first_failure_json")==null
      &&s.auth.one("SELECT operation_id FROM amvp_focus_receipts WHERE operation_id=? LIMIT 1",operationId)==null,
      409,"RELEASE_UNCONFIRMED");
   }
   var result=checkedIssued(issued,scope.frozen,scope.binding,scope.run,row,outbox,operationId,
     scope.bootstrap.generation(),renew?deadline.minusNanos(1):sampled);
   // Re-check external authority at the boundary; DB locks alone do not prove Core currentness.
   var current=authority.inspect(principal,scope.binding,scope.frozen.deepCopy());
   check(current!=null&&current.generation()==result.generation(),409,"STALE_OWNER");
   if(renew){
    Instant replacement=clock.instant().plusSeconds(5);
    String timestamp=utc(replacement);
    issued.put("execute_before",timestamp);
    String canonical=AdditionalConfigContract.canonical(issued);
    check(s.auth.db.update("""
      UPDATE amvp_focus_controls SET command_json=?,execute_before=?
      WHERE operation_id=? AND owner_binding_id=?
      """,canonical,LocalDateTime.ofInstant(Instant.parse(timestamp),ZoneOffset.UTC),operationId,scope.binding.id())==1,
      409,"FOCUS_COMMAND_NOT_CURRENT");
    check(s.auth.db.update("""
      UPDATE amvp_outbox SET payload_json=?,payload_sha256=?,state='CONTROL_EXPOSED'
      WHERE item_id=? AND owner_binding_id=? AND state='CONTROL_QUEUED'
      """,canonical,hash(canonical),operationId,scope.binding.id())==1,409,"FOCUS_COMMAND_NOT_CURRENT");
    result=new IssuedSource(issued.deepCopy(),result.frozen(),result.generation(),result.currentVersion());
   } else if(firstDelivery){
    check(s.auth.db.update("""
      UPDATE amvp_outbox SET state='CONTROL_EXPOSED'
      WHERE item_id=? AND owner_binding_id=? AND state='CONTROL_QUEUED'
      """,operationId,scope.binding.id())==1,409,"FOCUS_COMMAND_NOT_CURRENT");
   }
   check(Instant.parse(issued.path("execute_before").asText()).isAfter(clock.instant()),409,"RELEASE_UNCONFIRMED");
   return result;
  });
 }
 static IssuedSource checkedIssued(ObjectNode issued,ObjectNode frozen,Binding binding,Map<String,Object> run,
    Map<String,Object> row,Map<String,Object> outbox,String operation,long generation,Instant at){
  var command=issued.path("command");long expected=command.path("expected_version").asLong(-1);
  check(expected>0&&expected<AdditionalConfigContract.MAX_VERSION&&generation>0&&generation<=AdditionalConfigContract.MAX_VERSION,409,"SOURCE_CONFLICT");
  check(operation.equals(command.path("operation_id").asText())&&operation.equals(row.get("operation_id"))&&operation.equals(run.get("current_operation_id")),409,"SOURCE_CONFLICT");
  check(((Number)row.get("expected_version")).longValue()==expected&&((Number)run.get("version")).longValue()==expected+1,409,"SOURCE_CONFLICT");
  check(binding.id().equals(issued.path("owner_binding_id").asText())&&binding.executor().equals(issued.path("executor_id").asText())&&binding.epoch()==issued.path("owner_epoch").asLong(),403,"FORBIDDEN_EXECUTOR");
  check(binding.id().equals(run.get("owner_binding_id"))&&binding.executor().equals(run.get("executor_id"))&&binding.epoch()==((Number)run.get("owner_epoch")).longValue()&&generation==((Number)run.get("actor_generation")).longValue(),409,"STALE_OWNER");
  check(command.path("focus_ref").equals(frozen.path("focus_ref"))&&Objects.equals(command.path("attachment_id").isNull()?null:command.path("attachment_id").asText(),frozen.path("attachment").isNull()?null:frozen.path("attachment").path("attachment_id").asText()),409,"SOURCE_CONFLICT");
  String canonical=AdditionalConfigContract.canonical(issued);
  check(matchesOutbox(canonical,outbox)&&operation.equals(outbox.get("item_id"))&&binding.id().equals(outbox.get("owner_binding_id"))&&"FOCUS_CONTROL".equals(outbox.get("stream")),503,"STORE_UNCONFIRMED");
  check(issued.path("execute_before").asText().equals(utc(Instant.parse(instant(row.get("execute_before")))))&&Instant.parse(issued.path("execute_before").asText()).isAfter(at),409,"RELEASE_UNCONFIRMED");
  check(hash(AdditionalConfigContract.canonical(frozen)).equals(run.get("frozen_sha256")),409,"SOURCE_CONFLICT");
  return new IssuedSource(issued.deepCopy(),frozen.deepCopy(),generation,expected+1);
 }

 /** Resolve the locator from this owner's locked current run, never from UI request_id. */
 IssuedSource readCurrentIssued(Supplier<Identity> authenticate,String sessionId,String action){
  return readCurrentIssued(authenticate,sessionId,action,false);
 }

 IssuedSource readCurrentIssued(Supplier<Identity> authenticate,String sessionId,String action,boolean offer){
  check(action!=null&&Set.of("START","PAUSE","RESUME","END").contains(action),422,"VALIDATION_FAILED");
  check(!offer||"START".equals(action)&&defersPreparedStart(),422,"VALIDATION_FAILED");
  return tx.execute(status->{
   var captured=Objects.requireNonNull(authenticate.get());check(captured.executor()!=null,403,"FORBIDDEN_EXECUTOR");
   if(action.equals("START")&&defersPreparedStart()){
    // Match the member session start/current lock order before taking the binding lock.
    s.auth.one("SELECT id FROM users WHERE id=? FOR UPDATE",captured.user());
   }
   var current=scope(captured,sessionId,true);
   if(current.run==null&&action.equals("START")&&defersPreparedStart()){
    issuePreparedBrowserStart(captured,sessionId,current);
    current=scope(captured,sessionId,true);
    if(offer)check(s.auth.db.update("""
      UPDATE amvp_outbox SET state='START_OFFERED'
      WHERE item_id=? AND owner_binding_id=? AND stream='FOCUS_CONTROL' AND state='PENDING'
      """,current.run.get("current_operation_id"),current.binding.id())==1,409,"FOCUS_COMMAND_NOT_CURRENT");
   }
   check(current.run!=null,409,"PENDING_DEPENDENCY");
   Object locator=current.run.get("current_operation_id");check(locator instanceof String,503,"STORE_UNCONFIRMED");
   var result=readIssued(()->{var actual=authenticate.get();check(captured.equals(actual),401,"UNAUTHENTICATED");return actual;},sessionId,(String)locator,offer,action);
   check(action.equals(result.issued().path("command").path("action").asText()),409,"SOURCE_CONFLICT");
   check(captured.equals(authenticate.get()),401,"UNAUTHENTICATED");
   check(Instant.parse(result.issued().path("execute_before").asText()).isAfter(clock.instant()),409,"RELEASE_UNCONFIRMED");
   return result;
  });
 }

 ObjectNode browserStartGate(Identity owner,String sessionId,String operation,long generation,String fence,
                             String frozenHash,String phase,String commandHash){
  transaction();
  check(defersPreparedStart()&&owner.executor()!=null,403,"FORBIDDEN_EXECUTOR");
  var a=s.auth;
  var scope=scope(owner,sessionId,true);
  check(scope.run!=null&&operation.equals(scope.run.get("current_operation_id"))
    &&scope.bootstrap.generation()==generation&&frozenHash.equals(scope.run.get("frozen_sha256")),409,"FOCUS_COMMAND_NOT_CURRENT");
  var preparation=a.one("""
    SELECT session_uuid FROM amvp_focus_preparations WHERE session_uuid=? AND executor_id=?
     AND owner_binding_id=? AND owner_epoch=? AND generation=? AND ready_operation_id=?
     AND writer_fence_id=? AND frozen_sha256=? FOR UPDATE
    """,sessionId,owner.executor(),scope.binding.id(),scope.binding.epoch(),generation,operation,fence,frozenHash);
  check(preparation!=null,409,"STALE_OWNER");
  var row=a.one("""
    SELECT c.issued_at,c.execute_before,c.command_json,x.state,x.payload_sha256
    FROM amvp_focus_controls c JOIN amvp_outbox x ON x.item_id=c.operation_id
      AND x.owner_binding_id=c.owner_binding_id AND x.stream='FOCUS_CONTROL'
    WHERE c.session_uuid=? AND c.operation_id=? AND c.owner_binding_id=? FOR UPDATE
    """,sessionId,operation,scope.binding.id());
  check(row!=null&&"START".equals(s.parse(row.get("command_json")).path("command").path("action").asText()),409,"FOCUS_COMMAND_NOT_CURRENT");
  var reply=a.obj("session_id",sessionId,"operation_id",operation,"generation",generation,"phase",phase);
  String delivery=row.get("state").toString();
  if("read-admission".equals(phase)){
   check("START_ADMITTED".equals(delivery),409,"FOCUS_COMMAND_NOT_CURRENT");
   return reply.put("command_sha256",row.get("payload_sha256").toString());
  }
  boolean decline="decline".equals(phase);
  if(decline)check(commandHash!=null&&commandHash.matches("[a-f0-9]{64}")
    &&commandHash.equals(row.get("payload_sha256"))
    &&commandHash.equals(hash(AdditionalConfigContract.canonical(s.parse(row.get("command_json"))))),409,"SOURCE_CONFLICT");
  if(("retire".equals(phase)||decline)&&"START_RETIRED".equals(delivery))return reply;
  boolean live=Instant.parse(instant(row.get("execute_before"))).isAfter(clock.instant());
  if("admit".equals(phase)){
   check(live&&Set.of("START_OFFERED","START_ADMITTED").contains(delivery),409,"FOCUS_COMMAND_NOT_CURRENT");
   if("START_OFFERED".equals(delivery))check(a.db.update("UPDATE amvp_outbox SET state='START_ADMITTED' WHERE item_id=? AND state='START_OFFERED'",operation)==1,409,"FOCUS_COMMAND_NOT_CURRENT");
   return reply.put("issued_at",instant(row.get("issued_at")))
     .put("server_time",clock.instant().toString());
  }
  // An authenticated original worker can decline its exact acknowledged command
  // before handing it to its actor. Lost admission acknowledgements remain uncertain.
  String expected=decline?"START_ADMITTED":"START_OFFERED";
  check((decline||"retire".equals(phase))&&!live&&expected.equals(delivery),409,"FOCUS_COMMAND_NOT_CURRENT");
  var session=s.parse(scope.session.get("body"));
  check("STARTING".equals(session.path("execution_status").asText())&&!session.hasNonNull("started_at")
    &&!session.hasNonNull("policy_released_at")
    &&a.one("SELECT receipt_id FROM amvp_focus_receipts WHERE session_uuid=? LIMIT 1",sessionId)==null,409,"FOCUS_COMMAND_NOT_CURRENT");
  String code="BROWSER_FOCUS_START_EXPIRED";
  check(a.db.update("UPDATE amvp_outbox SET state='START_RETIRED' WHERE item_id=? AND state=?",operation,expected)==1,409,"FOCUS_COMMAND_NOT_CURRENT");
  check(a.db.update("UPDATE operations SET status='FAILED',error_code=? WHERE id=? AND user_id=? AND status='PENDING'",code,operation,owner.user())==1,409,"FOCUS_COMMAND_NOT_CURRENT");
  check(a.db.update("DELETE FROM active_execution_locks WHERE session_id=? AND user_id=? AND executor_id=? AND revision=?",
    scope.session.get("id"),owner.user(),owner.executor(),scope.session.get("desired_revision"))==1,409,"FOCUS_COMMAND_NOT_CURRENT");
  var state=s.parse(scope.run.get("state_json")).put("state","START_FAILED").put("last_error_code","FOCUS_COMMAND_EXPIRED");
  s.contract.validate("FocusState",state);
  a.db.update("UPDATE amvp_focus_runs SET state_json=?,version=version+1 WHERE session_uuid=?",state.toString(),sessionId);
  session.put("execution_status","START_FAILED").put("last_error_code",code)
    .put("record_status","COMPLETE").put("ended_at",clock.instant().toString());
  new MemberExecution(a,a.json).save(session);
  return reply;
 }

 // Start the existing five-second window at the owner's first command fetch.
 // Readiness can complete before Chrome actually gets a chance to fetch it.
 private void issuePreparedBrowserStart(Identity owner,String sessionId,Scope scope){
  String operation=scope.bootstrap.state().path("operation_id").asText();
  var session=s.parse(scope.session.get("body"));
  check("COORDINATED".equals(session.path("execution_mode").asText()),409,"FOCUS_COMMAND_NOT_CURRENT");
  BrowserFocusConfiguration.issueFirst(s.auth,this,owner,session,operation,false);
 }

 private void verifyPreparedBrowserStart(Identity owner,String sessionId,Scope scope,String operation){
  var row=s.auth.one("""
    SELECT p.expires_at
    FROM amvp_focus_preparations p
    JOIN focus_sessions f ON f.source_session_id=p.session_uuid AND f.executor_id=p.executor_id
    JOIN active_execution_locks l ON l.session_id=f.id AND l.user_id=f.user_id
      AND l.executor_id=f.executor_id AND l.revision=f.desired_revision
    JOIN operations o ON o.resource_id=f.source_session_id AND o.user_id=f.user_id
    WHERE p.session_uuid=? AND p.owner_binding_id=? AND p.owner_epoch=? AND p.generation=?
      AND p.ready_operation_id=? AND p.writer_fence_id IS NOT NULL AND o.id=p.ready_operation_id
      AND o.status='PENDING' AND f.user_id=? AND f.executor_id=?
      AND f.execution_status='STARTING' AND f.started_at IS NULL
    FOR UPDATE
    """,sessionId,scope.binding.id(),scope.binding.epoch(),scope.bootstrap.generation(),
    operation,owner.user(),owner.executor());
  check(row!=null&&Instant.parse(instant(row.get("expires_at"))).isAfter(clock.instant()),409,"FOCUS_COMMAND_NOT_CURRENT");
 }
}
