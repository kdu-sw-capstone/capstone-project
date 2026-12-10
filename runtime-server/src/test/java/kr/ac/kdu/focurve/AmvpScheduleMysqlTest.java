package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.support.TransactionTemplate;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import static kr.ac.kdu.focurve.MemberAuth.*;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.*;

/** Real isolated JDBC and bearer HTTP. The actor and effect proof producer are SYNTHETIC. */
@EnabledIfEnvironmentVariable(named="FOCURVE_AMVP_TEST_URL",matches="jdbc:mysql://127\\.0\\.0\\.1:[0-9]+/amvp_test_[a-f0-9]+.*")
@EnabledIfEnvironmentVariable(named="FOCURVE_AMVP_SCHEDULE_TESTS",matches="1")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AmvpScheduleMysqlTest {
 final AmvpRuntimeBridgeMysqlTest helper=new AmvpRuntimeBridgeMysqlTest();
 final Instant start=Instant.parse("2026-10-29T09:00:00Z");
 @BeforeAll void schema() throws Exception {
  helper.schema();
  var definition = helper.example("CapabilitySelection");
  var runner = new org.springframework.boot.test.context.runner.ApplicationContextRunner()
    .withUserConfiguration(AmvpScheduleSchema.class)
    .withPropertyValues("spring.profiles.active=member-runtime","focurve.additional.runtime-bridge.enabled=true")
    .withBean(MemberAuth.class, () -> helper.base.auth)
    .withBean(CapabilitySource.class, () -> helper.source(definition));
  runner.run(context -> assertThat(context).doesNotHaveBean(AmvpScheduleSchema.class));
  assertThat(helper.base.db.queryForObject("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('schedules','schedule_occurrences')", Integer.class)).isZero();
  runner.withPropertyValues("focurve.additional.runtime-bridge.migrate-schedules=true")
    .run(context -> assertThat(context).hasSingleBean(AmvpScheduleSchema.class));
 }
 record Fixture(AmvpRuntimeBridgeMysqlTest.Harness base,AmvpScheduleBridge bridge,AdditionalConfigStore store,ObjectNode config,AmvpScheduleBridge.Actor actor){}
 Fixture fixture(Instant at,boolean connected)throws Exception{
  var h=helper.fixture();var actor=new AmvpScheduleBridge.Actor(){
   public ObjectNode enqueue(Identity principal,AmvpScheduleBridge.Request request){
    var a=helper.base.auth;String sid=id(),snapshot=id();var session=a.obj("session_id",sid,"executor_id",request.owner().executor(),"source","SCHEDULE","execution_status","STARTING","planned_end_at",utc(request.end()),"desired_revision",1,"policy_snapshot_id",snapshot);
    a.db.update("INSERT INTO policy_snapshots(id,user_id,executor_id,format_version,payload,payload_hash,created_at) VALUES(?,?,?,'1.1','{}',?,UTC_TIMESTAMP(3))",snapshot,principal.user(),principal.executor(),hash("{}"));
    a.db.update("INSERT INTO focus_sessions(source_session_id,user_id,executor_id,policy_snapshot_id,execution_status,duration_minutes,desired_revision,body,source,origin,record_status) VALUES(?,?,?,?,'STARTING',10,1,?,'SCHEDULE','MEMBER','PENDING')",sid,principal.user(),principal.executor(),snapshot,session.toString());
    long internal=a.db.queryForObject("SELECT id FROM focus_sessions WHERE source_session_id=?",Long.class,sid);
    a.db.update("INSERT INTO active_execution_locks VALUES(?,?,?,1)",principal.user(),principal.executor(),internal);
    a.db.update("INSERT INTO execution_commands VALUES(?,?,?,1,'APPLY_POLICY','{}','PENDING',UTC_TIMESTAMP(3),NULL)",id(),internal,principal.executor());return session;
   }
   public void verifyReport(Identity principal,AmvpScheduleBridge.Request request,ObjectNode report){check(report.path("synthetic_effect_verified").asBoolean(),409,"RESPONSE_UNCONFIRMED");}
  };
  var bridge=new AmvpScheduleBridge(helper.base.auth,h.publisher(),connected?actor:null,Clock.fixed(at,ZoneOffset.UTC));
  var store=new AdditionalConfigStore(helper.base.auth,helper.base.manager,bridge);var value=helper.example("FocusSchedule");String id=id();value.put("schedule_id",id).put("enabled",true).put("duration_minutes",10);value.set("when",helper.base.auth.obj("recurrence","WEEKLY","weekdays",List.of(4),"start_local","09:00","timezone","UTC","dst_gap","SKIP","dst_overlap","EARLIER_ONCE"));
  var config=store.put(h.fixture().identity(),id,helper.base.auth.obj("executor_id",h.fixture().executor(),"value",value),null,"*",id());return new Fixture(h,bridge,store,config,actor);
 }
 Identity bearer(Fixture f){return helper.bearer(f.base);}
 ObjectNode body(Fixture f){return helper.base.auth.obj("schedule_id",f.config.path("config_id").asText(),"version",f.config.path("version").asLong(),"scheduled_start_at",utc(start));}
 ObjectNode claim(Fixture f){return new TransactionTemplate(helper.base.manager).execute(tx->f.bridge.claim(bearer(f),body(f)));}
 ObjectNode row(Fixture f){return new TransactionTemplate(helper.base.manager).execute(tx->f.bridge.occurrences(f.base.fixture().identity(),f.config.path("config_id").asText())).path("items").get(0).deepCopy();}
 void report(Fixture f,String state,String result,boolean verified,Instant observed){
  String sid=row(f).path("session_id").asText();var a=helper.base.auth;var record=a.one("SELECT * FROM focus_sessions WHERE source_session_id=?",sid);var session=parse(record.get("body"));long revision=result.equals("RELEASED")?2:1;session.put("execution_status",state).put("desired_revision",revision);if(state.equals("ENDED"))session.put("policy_released_at",utc(observed));a.db.update("UPDATE focus_sessions SET execution_status=?,desired_revision=?,body=? WHERE id=?",state,revision,session.toString(),record.get("id"));
  var payload=a.obj("report_id",id(),"session_id",sid,"result",result,"desired_revision",revision,"rollback_confirmed",result.equals("RELEASED"),"synthetic_effect_verified",verified);
  String command;
  if(result.equals("RELEASED")){command=id();a.db.update("INSERT INTO execution_commands VALUES(?,?,?,2,'RELEASE_POLICY','{}','PENDING',UTC_TIMESTAMP(3),NULL)",command,record.get("id"),f.base.fixture().executor());}
  else command=a.db.queryForObject("SELECT id FROM execution_commands WHERE session_id=? AND desired_revision=1",String.class,record.get("id"));
  a.db.update("INSERT INTO execution_reports(id,session_id,command_id,executor_id,desired_revision,payload_hash,result,observed_at,payload) VALUES(?,?,?,?,?,?,?,?,?)",payload.path("report_id").asText(),record.get("id"),command,f.base.fixture().executor(),revision,hash(payload.toString()),result,Timestamp.from(observed),payload.toString());
  if(state.equals("ENDED"))a.db.update("DELETE FROM active_execution_locks WHERE session_id=?",record.get("id")); // synthetic normal release producer, isolated DB only
 }
 ObjectNode parse(Object raw){try{return (ObjectNode)helper.base.json.readTree(raw.toString());}catch(Exception e){throw new AssertionError(e);}}
 @Test void settingsPublishOnlyToTheSingleLegacyActorRow()throws Exception{
  var f=fixture(start,true);assertThat(f.config.path("runtime_apply_state").asText()).isEqualTo("PENDING");
  assertThat(helper.base.db.queryForObject("SELECT COUNT(*) FROM schedules WHERE id=?",Integer.class,f.config.path("config_id").asText())).isEqualTo(1);
  assertThat(helper.base.db.queryForObject("SELECT COUNT(*) FROM amvp_outbox WHERE owner_binding_id=?",Integer.class,f.base.fixture().binding())).isEqualTo(1); // existing SITE_TIME only
  assertThat(new TransactionTemplate(helper.base.manager).execute(tx->f.bridge.schedules(bearer(f),f.base.fixture().executor())).path("items").size()).isEqualTo(1);
 }
 @Test void claimIsIdempotentAndKeepsOriginalFixedEnd()throws Exception{
  var f=fixture(start.plusSeconds(20),true);var first=claim(f);assertThat(first.path("execution_status").asText()).isEqualTo("STARTING");claim(f);
  assertThat(row(f).path("scheduled_end_at").asText()).isEqualTo(utc(start.plusSeconds(600)));
  assertThat(helper.base.db.queryForObject("SELECT COUNT(*) FROM focus_sessions WHERE executor_id=?",Integer.class,f.base.fixture().executor())).isEqualTo(1);
 }
 private Fixture withMemberExecution(Fixture base,Instant checkedAt,Instant issuedAt,boolean verified){
  return withMemberExecution(base,checkedAt,issuedAt,testEvidence(verified));
 }
 private Fixture withMemberExecution(Fixture base,Instant checkedAt,Instant issuedAt,AmvpScheduledExecution.Evidence evidence){
  var a=helper.base.auth;
  var user=base.base.fixture().identity().user();
  new MemberAccounts(a).defaults(user);
  var actor=new AmvpScheduledExecution(a,Clock.fixed(issuedAt,ZoneOffset.UTC),evidence);
  var bridge=new AmvpScheduleBridge(a,base.base.publisher(),actor,Clock.fixed(checkedAt,ZoneOffset.UTC));
  return new Fixture(base.base,bridge,base.store,base.config,actor);
 }
 private AmvpScheduledExecution.Evidence testEvidence(boolean verified){
  return new AmvpScheduledExecution.Evidence(){
   public void verifyAdmission(Identity principal,AmvpScheduleBridge.Request occurrence,ObjectNode snapshot){
    check(verified,503,"CAPABILITY_NOT_VERIFIED");
    assertThat(snapshot.path("executor_id").asText()).isEqualTo(occurrence.owner().executor());
    assertThat(snapshot.path("owner_user_id").asText()).isEqualTo(Long.toString(principal.user()));
   }
   public void verifyReport(Identity principal,AmvpScheduleBridge.Request occurrence,ObjectNode report){
    throw new Failure(409,"RESPONSE_UNCONFIRMED");
   }
  };
 }
 @Test void archivesOnlyExactExpiredUnappliedScheduleAndKeepsTheExecutor() throws Exception {
  var at = start.plusSeconds(10);
  var f = withMemberExecution(fixture(at,false),at,at,true);
  var original = claim(f);
  var auth = helper.base.auth;
  new org.springframework.jdbc.datasource.init.ResourceDatabasePopulator(
      new org.springframework.core.io.ClassPathResource("db/browser-focus/V1__browser_focus_apply_tickets.sql"))
      .execute(auth.db.getDataSource());
  var execution = new MemberExecution(auth,auth.json);
  var tx = new TransactionTemplate(helper.base.manager);
  var identity = bearer(f);
  var end = start.plusSeconds(600);
  var after = end.plusSeconds(5);
  var session = original.path("session_id").asText();
  var occurrence = row(f).path("occurrence_id").asText();
  var snapshot = original.path("policy_snapshot_id").asText();
  var grant = new UnappliedScheduleCleanup.Grant(id(),identity.user(),identity.executor(),session,occurrence,
      snapshot,1,after,after.minusSeconds(1),after.plusSeconds(30));
  var early = new UnappliedScheduleCleanup.Grant(id(),identity.user(),identity.executor(),session,occurrence,
      snapshot,1,end.minusSeconds(1),end.minusSeconds(2),end.plusSeconds(30));
  assertThatThrownBy(() -> tx.execute(status -> UnappliedScheduleCleanup.archive(auth,execution,early,early.observedAt())))
      .hasMessage("SCHEDULE_CLEANUP_SCOPE_MISMATCH");
  var wrongOccurrence = new UnappliedScheduleCleanup.Grant(id(),identity.user(),identity.executor(),session,id(),
      snapshot,1,after,after.minusSeconds(1),after.plusSeconds(30));
  assertThatThrownBy(() -> tx.execute(status -> UnappliedScheduleCleanup.archive(auth,execution,wrongOccurrence,after)))
      .hasMessage("SCHEDULE_CLEANUP_SCOPE_MISMATCH");

  var internal = execution.internal(session);
  var command = auth.one("SELECT id FROM execution_commands WHERE session_id=?",internal).get("id").toString();
  auth.db.update("INSERT INTO execution_reports VALUES(?,?,?,?,?,?,?,?,?)",id(),internal,command,
      identity.executor(),1,hash("{}"),"UNCONFIRMED",Timestamp.from(end),"{}");
  assertThatThrownBy(() -> tx.execute(status -> UnappliedScheduleCleanup.archive(auth,execution,grant,after)))
      .hasMessage("SCHEDULE_CLEANUP_EVIDENCE_PRESENT");
  auth.db.update("DELETE FROM execution_reports WHERE session_id=?",internal);
  assertThat(auth.one("SELECT session_id FROM active_execution_locks WHERE session_id=?",internal)).isNotNull();

  assertThat(tx.execute(status -> UnappliedScheduleCleanup.archive(auth,execution,grant,after)).path("status").asText())
      .isEqualTo("RELEASE_UNVERIFIED");
  var archived = tx.execute(status -> execution.session(session,identity));
  assertThat(archived.path("record_status").asText()).isEqualTo("PARTIAL");
  assertThat(archived.path("last_error_code").asText()).isEqualTo("SCHEDULE_APPLY_UNVERIFIED");
  assertThat(archived.path("desired_revision").asLong()).isEqualTo(1);
  assertThat(archived.path("planned_end_at")).isEqualTo(original.path("planned_end_at"));
  for (String field : List.of("started_at","ended_at","policy_released_at"))
   assertThat(archived.hasNonNull(field)).isFalse();
  assertThat(row(f).path("status").asText()).isEqualTo("SKIPPED");
  assertThat(auth.one("SELECT session_id FROM active_execution_locks WHERE session_id=?",internal)).isNull();
  assertThat(auth.one("SELECT id FROM extension_installations WHERE id=? AND current_user_id=?",
      identity.executor(),identity.user())).isNotNull();
  assertThatThrownBy(() -> tx.execute(status -> UnappliedScheduleCleanup.archive(auth,execution,grant,after)))
      .hasMessage("RETIREMENT_ALREADY_USED");
  var late = auth.obj("report_id",id(),"command_id",command,"session_id",session,"executor_id",identity.executor(),
      "desired_revision",1,"result","APPLIED","observed_at",utc(end),"intervals",List.of());
  assertThatThrownBy(() -> tx.execute(status -> execution.report(identity,identity.executor(),late,late.toString())))
      .hasMessage("SCHEDULE_START_ARCHIVED");

  var fresh = tx.execute(status -> execution.start(identity,
      auth.obj("executor_id",identity.executor(),"duration_minutes",2),id()));
  assertThat(fresh.path("session_id").asText()).isNotEqualTo(session);
  assertThat(fresh.path("execution_status").asText()).isEqualTo("STARTING");
  assertThat(auth.one("SELECT session_id FROM active_execution_locks WHERE executor_id=?",identity.executor()).get("session_id"))
      .isEqualTo(execution.internal(fresh.path("session_id").asText()));
 }

 @Test void memberExecutionIssuesOneRealCommandAndKeepsTheOriginalEndOnLateClaim()throws Exception{
  var at=start.plusSeconds(240);
  var f=withMemberExecution(fixture(at,false),at,at,true);
  var original=claim(f);
  assertThat(original.path("execution_status").asText()).isEqualTo("STARTING");
  assertThat(original.path("source").asText()).isEqualTo("SCHEDULE");
  assertThat(original.path("planned_end_at").asText()).isEqualTo(utc(start.plusSeconds(600)));
  assertThat(original.path("remaining_ms").asLong()).isEqualTo(360_000);
  assertThat(original.path("duration_minutes").asInt()).isEqualTo(10);
  assertThat(claim(f)).isEqualTo(original);
  var a=helper.base.auth;
  var executor=f.base.fixture().executor();
  assertThat(a.db.queryForObject("SELECT COUNT(*) FROM focus_sessions WHERE executor_id=?",Integer.class,executor)).isEqualTo(1);
  assertThat(a.db.queryForObject("SELECT COUNT(*) FROM active_execution_locks WHERE executor_id=?",Integer.class,executor)).isEqualTo(1);
  assertThat(a.db.queryForObject("SELECT COUNT(*) FROM execution_commands WHERE executor_id=?",Integer.class,executor)).isEqualTo(1);
  var stored=a.one("SELECT payload,kind FROM execution_commands WHERE executor_id=?",executor);
  assertThat(stored.get("kind")).isEqualTo("APPLY_POLICY");
  var command=parse(stored.get("payload"));
  assertThat(command.path("session_id").asText()).isEqualTo(original.path("session_id").asText());
  assertThat(command.path("snapshot").path("policy_snapshot_id").asText()).isEqualTo(original.path("policy_snapshot_id").asText());
  assertThat(command.path("snapshot").path("executor_id").asText()).isEqualTo(executor);
  assertThat(Instant.parse(command.path("execute_before").asText())).isEqualTo(at.plusSeconds(60));
  assertThat(row(f).path("reason").asText()).isEqualTo("EVIDENCE_UNCONFIRMED");
  report(f,"RUNNING","APPLIED",true,at.plusSeconds(1));
  assertThat(row(f).path("reason").asText()).isEqualTo("EVIDENCE_UNCONFIRMED");
 }
 @Test void verifiedLocalReleaseFinishesTheReservationAndCheckpointsKeepTheFixedEnd()throws Exception{
  var admitted=testEvidence(true);
  String releaseId=id();
  var approveRelease=new java.util.concurrent.atomic.AtomicBoolean();
  var evidence=new AmvpScheduledExecution.Evidence(){
   public void verifyAdmission(Identity principal,AmvpScheduleBridge.Request occurrence,ObjectNode snapshot){
    admitted.verifyAdmission(principal,occurrence,snapshot);
   }
   public void verifyReport(Identity principal,AmvpScheduleBridge.Request occurrence,ObjectNode report){
    check(approveRelease.get()&&releaseId.equals(report.path("report_id").asText()),409,"RESPONSE_UNCONFIRMED");
   }
  };
  var at=start.plusSeconds(240);
  var f=withMemberExecution(fixture(at,false),at,at,evidence);
  var session=claim(f);
  var a=helper.base.auth;
  var execution=new MemberExecution(a,a.json);
  var tx=new TransactionTemplate(helper.base.manager);
  var principal=bearer(f);
  String ex=principal.executor(),sid=session.path("session_id").asText();
  var command=a.one("SELECT id,session_id FROM execution_commands WHERE executor_id=? AND kind='APPLY_POLICY'",ex);
  String commandId=command.get("id").toString();
  var applied=a.obj("report_id",id(),"command_id",commandId,"session_id",sid,"executor_id",ex,
    "desired_revision",1,"result","APPLIED","observed_at",utc(at.plusSeconds(5)),"intervals",List.of());
  tx.execute(status->execution.report(principal,ex,applied,applied.toString()));
  var running=tx.execute(status->execution.session(sid,principal));
  assertThat(running.path("execution_status").asText()).isEqualTo("RUNNING");
  assertThat(running.path("remaining_ms").asLong()).isEqualTo(355_000);
  assertThat(running.path("active_duration_ms").asLong()).isZero();
  assertThat(running.path("planned_end_at")).isEqualTo(session.path("planned_end_at"));

  var release=a.obj("report_id",releaseId,"command_id",null,"session_id",sid,"executor_id",ex,"desired_revision",1,
    "result","RELEASED","observed_at",utc(start.plusSeconds(600)),"intervals",List.of(),"rollback_confirmed",true);
  String actionId=id();
  var action=a.obj("action_id",actionId,"local_action_seq",1,"type","END","reason","EXPIRED","session_id",sid,
    "base_revision",1,"original_command_id",commandId,"policy_snapshot_id",session.path("policy_snapshot_id").asText(),
    "restoration_digest","1".repeat(64),"report",release);
  var reconcile=a.obj("journal_summary",a.obj("session_id",sid,"known_revision",1,"observed_state","RELEASED"),
    "local_actions",List.of(action));
  ObjectNode ack=tx.execute(status->execution.reconcile(principal,ex,reconcile));
  assertThat(ack.path("desired_state").asText()).isEqualTo("RELEASED");
  assertThat(ack.path("revision").asLong()).isEqualTo(2);
  ObjectNode replay=tx.execute(status->execution.reconcile(principal,ex,reconcile));
  assertThat(replay).isEqualTo(ack);
  var ended=tx.execute(status->execution.session(sid,principal));
  assertThat(ended.path("remaining_ms").asLong()).isZero();
  assertThat(ended.path("end_reason").asText()).isEqualTo("TIME_LIMIT");
  assertThat(ended.path("policy_released_at").asText()).isEqualTo(utc(start.plusSeconds(600)));
  assertThat(row(f).path("reason").asText()).isEqualTo("EVIDENCE_UNCONFIRMED");

  approveRelease.set(true);
  assertThat(row(f).path("status").asText()).isEqualTo("FINISHED");
  var inconsistent=action.deepCopy().put("original_command_id",id());
  a.db.update("UPDATE local_execution_actions SET payload=?,payload_hash=? WHERE id=?",
    inconsistent.toString(),hash(inconsistent.toString()),actionId);
  assertThat(row(f).path("reason").asText()).isEqualTo("EVIDENCE_UNCONFIRMED");
 }
 @Test void missingVerificationOrTimeLostDuringVerificationLeavesNoSessionOrCommand()throws Exception{
  var cutoff=start.plusSeconds(540);
  var denied=withMemberExecution(fixture(cutoff,false),cutoff,cutoff,false);
  var late=withMemberExecution(fixture(cutoff,false),cutoff,cutoff.plusMillis(1),true);
  assertThatThrownBy(()->claim(denied)).hasMessage("CAPABILITY_NOT_VERIFIED");
  assertThatThrownBy(()->claim(late)).hasMessage("SCHEDULE_WINDOW_CLOSED");
  for(var f:List.of(denied,late)){
   String executor=f.base.fixture().executor(), schedule=f.config.path("config_id").asText();
   assertThat(helper.base.db.queryForObject("SELECT COUNT(*) FROM focus_sessions WHERE executor_id=?",Integer.class,executor)).isZero();
   assertThat(helper.base.db.queryForObject("SELECT COUNT(*) FROM active_execution_locks WHERE executor_id=?",Integer.class,executor)).isZero();
   assertThat(helper.base.db.queryForObject("SELECT COUNT(*) FROM execution_commands WHERE executor_id=?",Integer.class,executor)).isZero();
   assertThat(helper.base.db.queryForObject("SELECT COUNT(*) FROM schedule_occurrences WHERE schedule_id=?",Integer.class,schedule)).isZero();
  }
 }
 @Test void scheduledMemberExecutionIsOnlyWiredWithVerifiedEvidenceAndBothRuntimeSettings(){
  var runner=new org.springframework.boot.test.context.runner.ApplicationContextRunner()
    .withUserConfiguration(AmvpScheduledExecutionConfiguration.class)
    .withPropertyValues("spring.profiles.active=local-integration",
      "focurve.additional.runtime-bridge.enabled=true")
    .withBean(MemberAuth.class,()->helper.base.auth);
  var migrated=runner.withPropertyValues("focurve.additional.runtime-bridge.migrate-schedules=true");
  var evidence=testEvidence(true);
  runner.withBean(AmvpScheduledExecution.Evidence.class,()->evidence)
    .run(context->assertThat(context).doesNotHaveBean(AmvpScheduleBridge.Actor.class));
  migrated.run(context->assertThat(context).doesNotHaveBean(AmvpScheduleBridge.Actor.class));
  migrated.withBean(AmvpScheduledExecution.Evidence.class,()->evidence)
    .run(context->assertThat(context).hasSingleBean(AmvpScheduleBridge.Actor.class));
 }
 @Test void exactSixtySecondsCanStartButLessThanSixtySkips()throws Exception{
  var exact=fixture(start.plusSeconds(540),true);assertThat(claim(exact).path("execution_status").asText()).isEqualTo("STARTING");
  var late=fixture(start.plusSeconds(540).plusMillis(1),true);assertThat(claim(late).path("status").asText()).isEqualTo("SKIPPED");assertThat(row(late).path("reason").asText()).isEqualTo("EXPIRED");
 }
 @Test void absentActorNeverCreatesAFakeExecution()throws Exception{
  var f=fixture(start,false);assertThatThrownBy(()->claim(f)).hasMessage("CAPABILITY_NOT_VERIFIED");
  assertThat(helper.base.db.queryForObject("SELECT COUNT(*) FROM schedule_occurrences WHERE schedule_id=?",Integer.class,f.config.path("config_id").asText())).isZero();
 }
 @Test void activeSessionWinsAndDeletingAnUnstartedOccurrenceOnlyCancelsThatOccurrence()throws Exception{
  var f=fixture(start,true);claim(f);var value=(ObjectNode)f.config.path("value").deepCopy();String second=id();value.put("schedule_id",second);
  var config=f.store.put(f.base.fixture().identity(),second,helper.base.auth.obj("executor_id",f.base.fixture().executor(),"value",value),null,"*",id());
  var waiting=new Fixture(f.base,f.bridge,f.store,config,f.actor);assertThat(claim(waiting).path("status").asText()).isEqualTo("WAITING_CONFLICT");
  f.store.delete(f.base.fixture().identity(),second,"\"1\"",id());assertThat(row(waiting).path("reason").asText()).isEqualTo("CONFIG_CHANGED");assertThat(row(f).path("session_id").asText()).isNotBlank();
 }
 @Test void waitingOccurrenceReadShowsExpiredAfterTheStartWindowCloses()throws Exception{
  var f=fixture(start,true);
  claim(f);
  var value=(ObjectNode)f.config.path("value").deepCopy();
  String second=id();
  value.put("schedule_id",second);
  var config=f.store.put(f.base.fixture().identity(),second,
    helper.base.auth.obj("executor_id",f.base.fixture().executor(),"value",value),null,"*",id());
  var waiting=new Fixture(f.base,f.bridge,f.store,config,f.actor);
  assertThat(claim(waiting).path("status").asText()).isEqualTo("WAITING_CONFLICT");

  var atCutoff=new AmvpScheduleBridge(helper.base.auth,f.base.publisher(),f.actor,
    Clock.fixed(start.plusSeconds(540),ZoneOffset.UTC));
  var cutoff=new Fixture(f.base,atCutoff,f.store,config,f.actor);
  assertThat(row(cutoff).path("status").asText()).isEqualTo("WAITING_CONFLICT");

  var afterCutoff=new AmvpScheduleBridge(helper.base.auth,f.base.publisher(),f.actor,
    Clock.fixed(start.plusSeconds(540).plusMillis(1),ZoneOffset.UTC));
  var expired=new Fixture(f.base,afterCutoff,f.store,config,f.actor);
  var view=row(expired);
  assertThat(view.path("status").asText()).isEqualTo("SKIPPED");
  assertThat(view.path("reason").asText()).isEqualTo("EXPIRED");
  assertThat(view.path("session_id").isNull()).isTrue();
  assertThat(helper.base.db.queryForObject("SELECT status FROM schedule_occurrences WHERE schedule_id=?",
    String.class,second)).isEqualTo("WAITING_CONFLICT");
  assertThat(claim(expired).path("reason").asText()).isEqualTo("EXPIRED");
  assertThat(helper.base.db.queryForObject("SELECT status FROM schedule_occurrences WHERE schedule_id=?",
    String.class,second)).isEqualTo("SKIPPED");
 }
 @Test void changedOwnerAndWrongVersionCannotClaim()throws Exception{
  var f=fixture(start,true);var bad=body(f).put("version",2);assertThatThrownBy(()->new TransactionTemplate(helper.base.manager).execute(tx->f.bridge.claim(bearer(f),bad))).hasMessage("VERSION_CONFLICT");
  helper.base.db.update("UPDATE extension_installations SET current_user_id=NULL WHERE id=?",f.base.fixture().executor());assertThatThrownBy(()->claim(f)).hasMessage("RESOURCE_NOT_FOUND");
 }
 @Test void secondFoldInstantIsRejectedByTheActorBoundary()throws Exception{
  var earlier=Instant.parse("2026-11-01T05:30:00Z");var f=fixture(earlier,true);var value=(ObjectNode)f.config.path("value").deepCopy();value.set("when",helper.base.auth.obj("recurrence","WEEKLY","weekdays",List.of(7),"start_local","01:30","timezone","America/New_York","dst_gap","SKIP","dst_overlap","EARLIER_ONCE"));
  f.store.put(f.base.fixture().identity(),f.config.path("config_id").asText(),helper.base.auth.obj("executor_id",f.base.fixture().executor(),"value",value),"\"1\"",null,id());
  var request=body(f).put("version",2).put("scheduled_start_at",utc(earlier.plusSeconds(3600)));assertThatThrownBy(()->new TransactionTemplate(helper.base.manager).execute(tx->f.bridge.claim(bearer(f),request))).hasMessage("VALIDATION_FAILED");
  request.put("scheduled_start_at",utc(earlier));assertThat(new TransactionTemplate(helper.base.manager).execute(tx->f.bridge.claim(bearer(f),request)).path("execution_status").asText()).isEqualTo("STARTING");
 }
 @Test void resultRequiresActualProofAndReleaseIsSeparateFromApply()throws Exception{
  var f=fixture(start,true);claim(f);report(f,"RUNNING","APPLIED",false,start.plusSeconds(1));assertThat(row(f).path("reason").asText()).isEqualTo("EVIDENCE_UNCONFIRMED");
  report(f,"RUNNING","APPLIED",true,start.plusSeconds(2));assertThat(row(f).path("status").asText()).isEqualTo("RUNNING");
  report(f,"ENDED","RELEASED",true,start.plusSeconds(600));assertThat(row(f).path("status").asText()).isEqualTo("FINISHED");
  var recreated=new AmvpScheduleBridge(helper.base.auth,f.base.publisher(),f.actor,Clock.systemUTC());
  assertThat(new TransactionTemplate(helper.base.manager).execute(tx->recreated.occurrences(bearer(f),f.config.path("config_id").asText())).path("items").get(0).path("status").asText()).isEqualTo("FINISHED");
 }
 @Test void delayedSuccessCannotOverwriteFailureHistory()throws Exception{
  var f=fixture(start,true);claim(f);report(f,"UNKNOWN","UNCONFIRMED",true,start.plusSeconds(3));report(f,"RUNNING","APPLIED",true,start.plusSeconds(2));
  assertThat(row(f).path("reason").asText()).isEqualTo("EXECUTION_UNKNOWN");
  assertThat(helper.base.db.queryForObject("SELECT COUNT(*) FROM execution_reports WHERE executor_id=?",Integer.class,f.base.fixture().executor())).isEqualTo(2);
 }
 @Test void mismatchedAckRevisionCannotConfirmApply()throws Exception{
  var f=fixture(start,true);claim(f);report(f,"RUNNING","APPLIED",true,start.plusSeconds(1));helper.base.db.update("UPDATE execution_reports SET desired_revision=2 WHERE executor_id=?",f.base.fixture().executor());assertThat(row(f).path("reason").asText()).isEqualTo("EVIDENCE_UNCONFIRMED");
 }
 @Test void confirmedReleaseDoesNotEraseAnUnconfirmedExecution()throws Exception{
  var f=fixture(start,true);claim(f);report(f,"UNKNOWN","UNCONFIRMED",true,start.plusSeconds(1));report(f,"ENDED","RELEASED",true,start.plusSeconds(600));assertThat(row(f).path("status").asText()).isEqualTo("FINISHED");assertThat(row(f).path("reason").asText()).isEqualTo("EXECUTION_UNKNOWN");
 }
 @Test void aRemainingDatabaseLockPreventsReleaseConfirmation()throws Exception{
  var f=fixture(start,true);claim(f);report(f,"ENDED","RELEASED",true,start.plusSeconds(600));String sid=row(f).path("session_id").asText();long internal=helper.base.db.queryForObject("SELECT id FROM focus_sessions WHERE source_session_id=?",Long.class,sid);
  helper.base.db.update("INSERT INTO active_execution_locks VALUES(?,?,?,1)",f.base.fixture().identity().user(),f.base.fixture().executor(),internal);assertThat(row(f).path("reason").asText()).isEqualTo("EVIDENCE_UNCONFIRMED");
 }
 @Test void configChangeAndDeletionRetainTheIssuedSession()throws Exception{
  var f=fixture(start,true);claim(f);String session=row(f).path("session_id").asText();var value=f.config.path("value").deepCopy();((ObjectNode)value).put("duration_minutes",5);
  var saved=f.store.put(f.base.fixture().identity(),f.config.path("config_id").asText(),helper.base.auth.obj("executor_id",f.base.fixture().executor(),"value",value),"\"1\"",null,id());
  assertThat(saved.path("version").asLong()).isEqualTo(2);assertThatThrownBy(()->claim(f)).hasMessage("VERSION_CONFLICT");
  assertThatThrownBy(()->new TransactionTemplate(helper.base.manager).execute(tx->f.bridge.claim(bearer(f),body(f).put("version",2)))).hasMessage("VERSION_CONFLICT");
  f.store.delete(f.base.fixture().identity(),f.config.path("config_id").asText(),"\"2\"",id());assertThat(row(f).path("session_id").asText()).isEqualTo(session);assertThat(row(f).path("schedule_version").asLong()).isEqualTo(1);assertThat(row(f).path("scheduled_end_at").asText()).isEqualTo(utc(start.plusSeconds(600)));
 }
 @Test void legacyOnceAndSecondFoldAreNotInvented()throws Exception{
  var f=fixture(start,true);var value=(ObjectNode)f.config.path("value").deepCopy();value.set("when",helper.base.auth.obj("recurrence","ONCE","start_at",utc(start)));
  assertThatThrownBy(()->f.store.put(f.base.fixture().identity(),f.config.path("config_id").asText(),helper.base.auth.obj("executor_id",f.base.fixture().executor(),"value",value),"\"1\"",null,id())).hasMessage("UNSUPPORTED_CONTRACT");
  assertThat(f.store.get(f.base.fixture().identity(),f.config.path("config_id").asText()).path("version").asLong()).isEqualTo(1);
 }
 @Test void concurrentClaimsDispatchOnlyOnce()throws Exception{
  var f=fixture(start,true);var pool=Executors.newFixedThreadPool(2);try{var results=pool.invokeAll(List.of(()->claim(f),()->claim(f)));for(var result:results)result.get(10,TimeUnit.SECONDS);}finally{pool.shutdownNow();}
  assertThat(helper.base.db.queryForObject("SELECT COUNT(*) FROM focus_sessions WHERE executor_id=?",Integer.class,f.base.fixture().executor())).isEqualTo(1);
 }
 @Test void firstReadIsEmptyAndRestartPreservesExistingSchedule() throws Exception {
  var member = helper.fixture();
  var a = helper.base.auth;
  var token = new TransactionTemplate(helper.base.manager).execute(tx -> a.mint(
    member.fixture().executor(),member.fixture().identity().user(),id(),1)).path("access_token").asText();
  var beans = new StaticListableBeanFactory();
  beans.addBean("admission", member.publisher());
  var http = MockMvcBuilders.standaloneSetup(new AmvpScheduleApi(a,helper.base.manager,
    beans.getBeanProvider(AdditionalConfigStore.Admission.class),beans.getBeanProvider(AmvpScheduleBridge.Actor.class))).build();
  http.perform(get("/api/v1/schedules").param("executor_id",member.fixture().executor())
    .header("Authorization","Bearer "+token)).andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());

  var saved = fixture(Instant.now(),true);
  AmvpScheduleSchema.migrate(helper.base.db.getDataSource());
  var rows = saved.bridge().schedules(saved.base().fixture().identity(), saved.base().fixture().executor());
  assertThat(rows.path("items").size()).isOne();
  assertThat(rows.at("/items/0/schedule_id").asText()).isEqualTo(saved.config().path("config_id").asText());
 }
 @Test void browserSyncAndClaimObserveScheduleAndIssueOnlyOneStart()throws Exception{
  var at=start.plusSeconds(30);
  var f=withMemberExecution(fixture(at,false),at,at,true);
  var a=helper.base.auth;
  var principal=bearer(f);
  String callback="chrome-extension://"+"a".repeat(32);
  String proof="test-reservation-installation-proof";
  a.db.update("UPDATE extension_installations SET proof_hash=? WHERE id=?",hash(proof),principal.executor());
  var tx=new TransactionTemplate(helper.base.manager);
  var token=tx.execute(t->a.mint(principal.executor(),principal.user(),id(),1)).path("access_token").asText();
  var execution=new MemberExecution(a,a.json);
  var browser=new BrowserSiteBinding(a,execution,new MemberSites(a,execution),callback);
  var beans=new StaticListableBeanFactory();
  beans.addBean("admission",f.base.publisher());
  beans.addBean("actor",f.actor);
  var http=MockMvcBuilders.standaloneSetup(new BrowserScheduleAuthorizationApi(browser,helper.base.manager,
    beans.getBeanProvider(AdditionalConfigStore.Admission.class),beans.getBeanProvider(AmvpScheduleBridge.Actor.class),
    Clock.fixed(at,ZoneOffset.UTC))).build();
  java.util.function.BiFunction<String,String,org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder> request=
    (path,payload)->post(java.net.URI.create(a.origin+path)).secure(true).header("Origin",callback)
      .header("Authorization","Bearer "+token).header("X-Installation-Proof",proof)
      .contentType("application/json").content(payload);
  String sync="/api/v1/schedules/browser-sync",claim="/api/v1/schedule-occurrences/browser-claim";
  http.perform(request.apply(sync,"{}")).andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store"))
    .andExpect(jsonPath("$.windows[0].scheduled_end_at").value(utc(start.plusSeconds(600))));
  assertThat(a.db.queryForObject("SELECT COUNT(*) FROM focus_sessions WHERE executor_id=?",Integer.class,principal.executor())).isZero();
  var input=body(f).toString();
  var first=http.perform(request.apply(claim,input)).andExpect(status().isOk())
    .andExpect(jsonPath("$.state").value("STARTING"))
    .andExpect(jsonPath("$.command.type").value("APPLY_POLICY"))
    .andExpect(jsonPath("$.occurrence.scheduled_end_at").value(utc(start.plusSeconds(600))))
    .andReturn().getResponse().getContentAsString();
  var replay=http.perform(request.apply(claim,input)).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
  assertThat(a.json.readTree(replay)).isEqualTo(a.json.readTree(first));
  assertThat(a.db.queryForObject("SELECT COUNT(*) FROM execution_commands WHERE executor_id=?",Integer.class,principal.executor())).isEqualTo(1);
 }
 @Test void browserAuthorizationBindsServerTimeToOneIssuedCommandAndInstallation()throws Exception{
  var at=start.plusSeconds(240);
  var f=withMemberExecution(fixture(at,false),at,at,true);
  var a=helper.base.auth;
  var session=claim(f);
  var principal=bearer(f);
  String callback="chrome-extension://"+"a".repeat(32);
  String proof="test-reservation-installation-proof";
  a.db.update("UPDATE extension_installations SET proof_hash=? WHERE id=?",hash(proof),principal.executor());
  var transaction=new TransactionTemplate(helper.base.manager);
  var token=transaction.execute(tx->a.mint(principal.executor(),principal.user(),id(),1)).path("access_token").asText();
  var command=parse(a.one("SELECT payload FROM execution_commands WHERE executor_id=?",principal.executor()).get("payload"));
  var input=a.obj("request_id",id(),"session_id",session.path("session_id"),"command_id",command.path("command_id"));
  String schedule=f.config.path("config_id").asText(),occurrence=row(f).path("occurrence_id").asText();
  String path="/api/v1/schedules/"+schedule+"/occurrences/"+occurrence+"/browser-authorization";
  var execution=new MemberExecution(a,a.json);
  var browser=new BrowserSiteBinding(a,execution,new MemberSites(a,execution),callback);
  var beans=new StaticListableBeanFactory();
  beans.addBean("admission",f.base.publisher());
  beans.addBean("actor",f.actor);
  var admissions=beans.getBeanProvider(AdditionalConfigStore.Admission.class);
  var actors=beans.getBeanProvider(AmvpScheduleBridge.Actor.class);
  java.util.function.Function<Instant,org.springframework.test.web.servlet.MockMvc> http=time->MockMvcBuilders.standaloneSetup(
    new BrowserScheduleAuthorizationApi(browser,helper.base.manager,admissions,actors,Clock.fixed(time,ZoneOffset.UTC))).build();
  java.util.function.BiFunction<String,String,org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder> request=
    (origin,credential)->post(java.net.URI.create(a.origin+path)).secure(true)
      .header("Origin",origin).header("Authorization","Bearer "+token)
      .header("X-Installation-Proof",credential).contentType("application/json").content(input.toString());
  var now=at.plusSeconds(2);
  var result=http.apply(now).perform(request.apply(callback,proof)).andExpect(status().isOk())
    .andExpect(header().string("Cache-Control","no-store")).andReturn();
  var grant=a.json.readTree(result.getResponse().getContentAsString());
  assertThat(grant.path("request_id")).isEqualTo(input.path("request_id"));
  assertThat(grant.path("purpose").asText()).isEqualTo("BROWSER_SCHEDULE_START_1");
  assertThat(grant.path("command_sha256").asText()).isEqualTo(BrowserFocusCanonical.digest(command));
  assertThat(grant.path("snapshot_sha256").asText()).isEqualTo(BrowserFocusCanonical.digest(command.path("snapshot")));
  assertThat(grant.path("observed_at").asText()).isEqualTo(utc(now));
  assertThat(grant.path("expires_at").asText()).isEqualTo(utc(now.plusSeconds(10)));
  assertThat(grant.path("scheduled_end_at")).isEqualTo(session.path("planned_end_at"));
  http.apply(at.plusSeconds(59)).perform(request.apply(callback,proof)).andExpect(status().isOk())
    .andExpect(jsonPath("$.expires_at").value(utc(at.plusSeconds(60))));
  http.apply(at.plusSeconds(60)).perform(request.apply(callback,proof)).andExpect(status().isConflict());
  http.apply(now).perform(request.apply("chrome-extension://"+"b".repeat(32),proof)).andExpect(status().isForbidden());
  http.apply(now).perform(request.apply(callback,"foreign-installation-proof")).andExpect(status().isUnauthorized());
  input.put("command_id",id());
  http.apply(now).perform(request.apply(callback,proof)).andExpect(status().isConflict());
  assertThat(row(f).path("status").asText()).isEqualTo("STARTING");
  assertThat(a.db.queryForObject("SELECT COUNT(*) FROM execution_commands WHERE executor_id=?",Integer.class,principal.executor())).isEqualTo(1);
  input.set("command_id",command.path("command_id"));
  var applied=a.obj("report_id",id(),"command_id",command.path("command_id"),"session_id",session.path("session_id"),
    "executor_id",principal.executor(),"desired_revision",1,"result","APPLIED","observed_at",utc(now),"intervals",List.of());
  transaction.execute(tx->execution.report(principal,principal.executor(),applied,applied.toString()));
  var afterEnd=Instant.parse(session.path("planned_end_at").asText()).plusSeconds(1);
  http.apply(afterEnd).perform(request.apply(callback,proof)).andExpect(status().isOk())
    .andExpect(jsonPath("$.purpose").value("BROWSER_SCHEDULE_RESUME_1"))
    .andExpect(jsonPath("$.scheduled_end_at").value(session.path("planned_end_at").asText()));
  http.apply(afterEnd).perform(request.apply(callback,"foreign-installation-proof")).andExpect(status().isUnauthorized());
 }
 @Test void existingBearerRoutesRejectForeignOwnerAndRevokedToken()throws Exception{
  var f=fixture(Instant.now(),true);var a=helper.base.auth;var token=new TransactionTemplate(helper.base.manager).execute(tx->a.mint(f.base.fixture().executor(),f.base.fixture().identity().user(),id(),1)).path("access_token").asText();
  var beans=new StaticListableBeanFactory();beans.addBean("admission",f.bridge);beans.addBean("actor",f.actor);
  var http=MockMvcBuilders.standaloneSetup(new AmvpScheduleApi(a,helper.base.manager,beans.getBeanProvider(AdditionalConfigStore.Admission.class),beans.getBeanProvider(AmvpScheduleBridge.Actor.class))).build();
  http.perform(get("/api/v1/schedules").param("executor_id",f.base.fixture().executor()).header("Authorization","Bearer "+token)).andExpect(status().isOk()).andExpect(jsonPath("$.items[0].schedule_id").value(f.config.path("config_id").asText()));
  var at=Instant.now().truncatedTo(java.time.temporal.ChronoUnit.MINUTES);var local=at.atZone(ZoneOffset.UTC);var value=(ObjectNode)f.config.path("value").deepCopy();value.set("when",a.obj("recurrence","WEEKLY","weekdays",List.of(local.getDayOfWeek().getValue()),"start_local",local.toLocalTime().toString(),"timezone","UTC","dst_gap","SKIP","dst_overlap","EARLIER_ONCE"));
  f.store.put(f.base.fixture().identity(),f.config.path("config_id").asText(),a.obj("executor_id",f.base.fixture().executor(),"value",value),"\"1\"",null,id());
  String claim=a.obj("schedule_id",f.config.path("config_id").asText(),"version",2,"scheduled_start_at",utc(at)).toString();
  http.perform(post("/api/v1/schedule-occurrences/claim").header("Authorization","Bearer "+token).contentType("application/json").content(claim)).andExpect(status().isAccepted()).andExpect(jsonPath("$.execution_status").value("STARTING"));
  http.perform(post("/api/v1/schedule-occurrences/claim").header("Authorization","Bearer "+token).contentType("application/json").content(claim)).andExpect(status().isAccepted());
  http.perform(get("/api/v1/schedules/"+f.config.path("config_id").asText()+"/occurrences").header("Authorization","Bearer "+token)).andExpect(status().isOk()).andExpect(jsonPath("$.items[0].schedule_version").value(2));
  var other=fixture(start,true);http.perform(get("/api/v1/schedules/"+other.config.path("config_id").asText()+"/occurrences").header("Authorization","Bearer "+token)).andExpect(status().isNotFound());
  a.db.update("UPDATE extension_tokens SET revoked_at=UTC_TIMESTAMP(3) WHERE executor_id=?",f.base.fixture().executor());http.perform(get("/api/v1/schedules").param("executor_id",f.base.fixture().executor()).header("Authorization","Bearer "+token)).andExpect(status().isUnauthorized());
 }
}
