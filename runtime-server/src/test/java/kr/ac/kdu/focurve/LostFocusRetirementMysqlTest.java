package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.servlet.http.Cookie;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermission;
import java.security.SecureRandom;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.HexFormat;
import java.util.Set;
import java.util.function.Supplier;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.support.TransactionTemplate;

import static kr.ac.kdu.focurve.MemberAuth.*;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Real disposable MySQL and member HTTP authorization. No browser-effect claim is synthesized by retirement. */
@EnabledIfEnvironmentVariable(named="FOCURVE_AMVP_TEST_URL",matches="jdbc:mysql://127\\.0\\.0\\.1:[0-9]+/amvp_test_[a-f0-9]+.*")
@EnabledIfEnvironmentVariable(named="FOCURVE_LOST_FOCUS_RETIREMENT_TESTS",matches="1")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class LostFocusRetirementMysqlTest {
 private final AdditionalConfigMysqlTest base=new AdditionalConfigMysqlTest();
 private MemberAuth auth;
 private MemberExecution execution;
 private TransactionTemplate transactions;

 @BeforeAll void schema(){
  base.schema();
  auth=base.auth;
  execution=new MemberExecution(auth,base.json);
  transactions=new TransactionTemplate(base.manager);
 }

 private record Orphan(long user,String executor,String successor,String session,long internal,String snapshot,
    long revision,String apply,String release,Instant now,String oldBearer,String oldRefresh,String installationProof){}

 private <T> T tx(Supplier<T> work){return transactions.execute(ignored->work.get());}
 private Identity extension(long user,String executor){return new Identity(user,executor);}

 private Orphan ending(boolean withSite,boolean expired){
  var baseFixture=base.fixture();
  var user=baseFixture.identity().user();
  var executor=baseFixture.executor();
  var successor=id();
  var proof=secret();
  base.db.update("UPDATE extension_installations SET client_version='0.1.25',proof_hash=? WHERE id=?",hash(proof),executor);
  base.db.update("INSERT INTO extension_installations(id,current_user_id,proof_hash,client_version,last_seen_at) VALUES(?,?,?,'0.1.27',UTC_TIMESTAMP(3))",
    successor,user,hash(id()));
  base.db.update("UPDATE extension_installations SET last_seen_at=UTC_TIMESTAMP(3)-INTERVAL 3 HOUR WHERE id=?",executor);
  base.db.update("INSERT INTO amvp_owner_bindings VALUES(?,?,?,1,'ACTIVE',UTC_TIMESTAMP(3),NULL)",id(),successor,user);
  new MemberAccounts(auth).defaults(user);
  var old=extension(user,executor);
  if(withSite)base.db.update("""
    INSERT INTO sites(user_id,canonical_host,display_name,include_subdomains,purpose,access_policy,version,created_at,updated_at)
    VALUES(?,'effect.example.test','Fixture block',false,'DISTRACTION','BLOCK',1,UTC_TIMESTAMP(3),UTC_TIMESTAMP(3))
    """,user);
  var now=Instant.now().truncatedTo(ChronoUnit.MILLIS);
  var oldStart=now.minusSeconds(7200);
  var oldEnd=expired?now.minusSeconds(3600):now.plusSeconds(300);
  var start=tx(()->execution.start(old,auth.obj("executor_id",executor,"duration_minutes",60),id()));
  var sid=start.path("session_id").asText();
  var internal=execution.internal(sid);
  var apply=base.db.queryForObject("SELECT id FROM execution_commands WHERE session_id=? AND kind='APPLY_POLICY'",String.class,internal);
  base.db.update("UPDATE execution_commands SET created_at=?,execute_before=?,payload=JSON_SET(payload,'$.created_at',?,'$.execute_before',?) WHERE id=?",
    Timestamp.from(oldStart),Timestamp.from(oldStart.plusSeconds(60)),oldStart.toString(),oldStart.plusSeconds(60).toString(),apply);
  var applied=looseReport(sid,executor,apply,1,"APPLIED",oldStart);
  tx(()->execution.report(old,executor,applied,applied.toString()));
  tx(()->{
   var row=execution.session(sid,old);
   row.put("planned_end_at",oldEnd.toString());
   execution.save(row);
   return execution.endIntent(old,sid,auth.obj("reason","MANUAL"));
  });
  var release=base.db.queryForObject("SELECT id FROM execution_commands WHERE session_id=? AND kind='RELEASE_POLICY'",String.class,internal);
  var revision=base.db.queryForObject("SELECT desired_revision FROM focus_sessions WHERE id=?",Long.class,internal);
  var releaseAt=now.minusSeconds(1800);
  base.db.update("UPDATE execution_commands SET created_at=?,payload=JSON_SET(payload,'$.created_at',?) WHERE id=?",
    Timestamp.from(releaseAt),releaseAt.toString(),release);
  var tokens=tx(()->auth.mint(executor,user,id(),1));
  return new Orphan(user,executor,successor,sid,internal,start.path("policy_snapshot_id").asText(),revision,apply,release,now,
    tokens.path("access_token").asText(),tokens.path("refresh_token").asText(),proof);
 }

 private ObjectNode looseReport(String session,String executor,String command,long revision,String result,Instant time){
  var report=auth.obj("report_id",id(),"command_id",command,"session_id",session,"executor_id",executor,
    "desired_revision",Math.toIntExact(revision),"result",result,"observed_at",time.toString(),"intervals",List.of());
  if("RELEASED".equals(result))report.put("rollback_confirmed",true);
  return report;
 }

 private LostFocusRetirement.Grant grant(Orphan o){
  return new LostFocusRetirement.Grant(id(),o.user,o.session,o.executor,o.successor,o.snapshot,o.revision,o.release,
     o.now.minusSeconds(60),o.now.plusSeconds(60),hash(id()));
 }

 private ObjectNode retire(Orphan o,LostFocusRetirement.Grant grant){
  return tx(()->LostFocusRetirement.retire(auth,execution,grant,o.now));
 }

 private long lock(Orphan o){
  return base.db.queryForObject("SELECT session_id FROM active_execution_locks WHERE user_id=?",Long.class,o.user);
 }

 private ObjectNode memberStart(Orphan o,String executor){
  return tx(()->execution.start(extension(o.user,executor),auth.obj("executor_id",executor,"duration_minutes",2),id()));
 }

 private void unchanged(Orphan o){
  assertThat(lock(o)).isEqualTo(o.internal);
  assertThat(base.db.queryForObject("SELECT execution_status FROM focus_sessions WHERE id=?",String.class,o.internal)).isEqualTo("ENDING");
  assertThat(base.db.queryForObject("SELECT COUNT(*) FROM focus_executor_retirements WHERE executor_id=?",Integer.class,o.executor)).isZero();
 }

 @Test void exactOrphanRetiresWithoutFakingReleaseAndAllowsSuccessor() throws Exception {
  var o=ending(false,true);
  assertThatThrownBy(()->memberStart(o,o.successor)).hasMessage("ACTIVE_SESSION_EXISTS");
  var permission=grant(o);
  var result=retire(o,permission);
  assertThat(result.path("status").asText()).isEqualTo("RELEASE_UNVERIFIED");
  assertThat(result.path("policy_released").asBoolean()).isFalse();
  assertThatThrownBy(()->retire(o,permission)).hasMessage("RETIREMENT_ALREADY_USED");
  var archived=auth.one("SELECT execution_status,ended_at,policy_released_at,record_status FROM focus_sessions WHERE id=?",o.internal);
  assertThat(archived.get("execution_status")).isEqualTo("RELEASE_UNVERIFIED");
  assertThat(archived.get("ended_at")).isNull();
  assertThat(archived.get("policy_released_at")).isNull();
  assertThat(archived.get("record_status")).isEqualTo("PARTIAL");
  assertThat(auth.one("SELECT release_confirmed_at FROM focus_executor_retirements WHERE executor_id=?",o.executor))
    .containsEntry("release_confirmed_at",null);
  assertThat(base.db.queryForObject("SELECT COUNT(*) FROM execution_reports WHERE session_id=? AND result='RELEASED'",Integer.class,o.internal)).isZero();
  assertThat(base.db.queryForObject("SELECT COUNT(*) FROM active_execution_locks WHERE user_id=?",Integer.class,o.user)).isZero();
  var cookie=secret();
  base.db.update("INSERT INTO web_sessions(id_hash,user_id,csrf_hash,expires_at,auth_version) VALUES(?,?,?,?,1)",
    hash(cookie),o.user,hash(secret()),after(3600));
  var http=MockMvcBuilders.standaloneSetup(new MemberApi(auth,execution,base.manager)).build();
  http.perform(get("/api/v1/sessions/current").cookie(new Cookie("FOCURVE_WEB",cookie)))
    .andExpect(status().isOk()).andExpect(content().string(""));
  var successor=memberStart(o,o.successor);
  assertThat(successor.path("execution_status").asText()).isEqualTo("STARTING");
  assertThat(lock(o)).isEqualTo(execution.internal(successor.path("session_id").asText()));
 }

 @Test void recentOrCurrentInstallationCannotBeRetired(){
  var fresh=ending(false,true);
  base.db.update("UPDATE extension_installations SET last_seen_at=UTC_TIMESTAMP(3) WHERE id=?",fresh.executor);
  assertThatThrownBy(()->retire(fresh,grant(fresh))).hasMessage("ORIGINAL_INSTALLATION_NOT_STALE");
  unchanged(fresh);
  var current=ending(false,true);
  base.db.update("UPDATE extension_installations SET client_version='0.1.27' WHERE id=?",current.executor);
  assertThatThrownBy(()->retire(current,grant(current))).hasMessage("ORIGINAL_INSTALLATION_NOT_STALE");
  unchanged(current);
 }

 @Test void futureEndOrBrowserEffectCannotBeRetired(){
  for(var o:List.of(ending(false,false),ending(true,true))){
   assertThatThrownBy(()->retire(o,grant(o))).isInstanceOf(Failure.class);
   unchanged(o);
  }
 }

 @Test void wrongScopeAndExpiredGrantLeaveTheSessionAndLockIntact(){
  var o=ending(false,true);
  var other=base.fixture();
  var g=grant(o);
  var wrong=List.of(
   new LostFocusRetirement.Grant(id(),other.identity().user(),o.session,o.executor,o.successor,o.snapshot,o.revision,o.release,g.notBefore(),g.notAfter(),g.secretSha256()),
   new LostFocusRetirement.Grant(id(),o.user,o.session,o.successor,o.executor,o.snapshot,o.revision,o.release,g.notBefore(),g.notAfter(),g.secretSha256()),
   new LostFocusRetirement.Grant(id(),o.user,o.session,o.executor,other.executor(),o.snapshot,o.revision,o.release,g.notBefore(),g.notAfter(),g.secretSha256()),
   new LostFocusRetirement.Grant(id(),o.user,id(),o.executor,o.successor,o.snapshot,o.revision,o.release,g.notBefore(),g.notAfter(),g.secretSha256()),
   new LostFocusRetirement.Grant(id(),o.user,o.session,o.executor,o.successor,id(),o.revision,o.release,g.notBefore(),g.notAfter(),g.secretSha256()),
   new LostFocusRetirement.Grant(id(),o.user,o.session,o.executor,o.successor,o.snapshot,o.revision+1,o.release,g.notBefore(),g.notAfter(),g.secretSha256()),
   new LostFocusRetirement.Grant(id(),o.user,o.session,o.executor,o.successor,o.snapshot,o.revision,o.apply,g.notBefore(),g.notAfter(),g.secretSha256()),
   new LostFocusRetirement.Grant(id(),o.user,o.session,o.executor,o.successor,o.snapshot,o.revision,o.release,o.now.minusSeconds(120),o.now.minusSeconds(1),g.secretSha256()));
  for(var permission:wrong){
   assertThatThrownBy(()->retire(o,permission)).isInstanceOf(Failure.class);
   unchanged(o);
  }
 }

 @Test void recoveryEndpointRequiresDirectLoopbackAndExactGrant(@TempDir Path directory) throws Exception {
  var o=ending(false,true);
  byte[] bytes=new byte[32];
  new SecureRandom().nextBytes(bytes);
  var token=HexFormat.of().formatHex(bytes);
  var permission=grant(o);
  var grantData=auth.obj("contract","FOCURVE_LOST_FOCUS_RETIREMENT_1","operation_id",permission.operationId(),
    "owner_user_id",Long.toString(o.user),"session_id",o.session,"executor_id",o.executor,
    "successor_executor_id",o.successor,"policy_snapshot_id",o.snapshot,"release_revision",o.revision,
    "not_before",permission.notBefore().toString(),"not_after",permission.notAfter().toString(),"secret_sha256",hash(token));
  var grantFile=Files.writeString(directory.toRealPath().resolve("retirement.json"),grantData.toString());
  if(Files.getFileStore(grantFile).supportsFileAttributeView("posix"))
   Files.setPosixFilePermissions(grantFile,Set.of(PosixFilePermission.OWNER_READ,PosixFilePermission.OWNER_WRITE));
  var http=MockMvcBuilders.standaloneSetup(new LostFocusRetirementApi(auth,execution,base.manager,grantFile.toString())).build();
  var path="/_operator/focus-retirement";
  http.perform(post(path).header("Host","127.0.0.1:80").header("Authorization","Bearer "+token)
    .with(request->{request.setRemoteAddr("192.0.2.10");return request;})).andExpect(status().isNotFound());
  http.perform(post(path).header("Host","127.0.0.1:80").header("Authorization","Bearer "+token)
    .header("X-Forwarded-For","192.0.2.10")).andExpect(status().isNotFound());
  http.perform(post(path).header("Host","127.0.0.1:80").header("Authorization","Bearer "+"0".repeat(64)))
    .andExpect(status().isNotFound());
  unchanged(o);
  http.perform(post(path).header("Host","127.0.0.1:80").header("Authorization","Bearer "+token)
    .with(request->{request.setLocalPort(80);return request;})).andExpect(status().isOk())
    .andExpect(jsonPath("$.status").value("RELEASE_UNVERIFIED")).andExpect(jsonPath("$.policy_released").value(false));
  http.perform(post(path).header("Host","127.0.0.1:80").header("Authorization","Bearer "+token)
    .with(request->{request.setLocalPort(80);return request;})).andExpect(status().isConflict());
 }

 @Test void retiredBearerCannotStartNewWorkAndLateOriginalReleaseCannotClearSuccessor() throws Exception {
  var o=ending(false,true);
  retire(o,grant(o));
  var request=new MockHttpServletRequest();
  request.addHeader("Authorization","Bearer "+o.oldBearer);
  assertThatThrownBy(()->tx(()->auth.identity(request,false))).isInstanceOf(Failure.class);
  assertThat(tx(()->auth.cleanupIdentity(request,true))).isEqualTo(extension(o.user,o.executor));
  var proofRequest=new MockHttpServletRequest();
  proofRequest.addHeader("X-Installation-Proof",o.installationProof);
  assertThatThrownBy(()->tx(()->{auth.installation(proofRequest,o.executor);return null;})).hasMessage("EXECUTOR_RETIRED");
  var refreshed=tx(()->auth.refresh(auth.obj("refresh_token",o.oldRefresh)));
  var oldAccess=refreshed.path("access_token").asText();
  assertThat(oldAccess).isNotBlank().isNotEqualTo(o.oldBearer);
  var successor=memberStart(o,o.successor);
  var successorSession=successor.path("session_id").asText();
  var successorLock=execution.internal(successorSession);
  var http=MockMvcBuilders.standaloneSetup(new MemberApi(auth,execution,base.manager)).build();
  http.perform(get("/api/v1/executors/{executor}/commands",o.executor).header("Authorization","Bearer "+oldAccess))
    .andExpect(status().isOk()).andExpect(jsonPath("$.commands.length()").value(1))
    .andExpect(jsonPath("$.commands[0].command_id").value(o.release));
  http.perform(post("/api/v1/sessions").header("Authorization","Bearer "+oldAccess)
    .header("Idempotency-Key",id()).contentType("application/json")
    .content(auth.obj("executor_id",o.executor,"duration_minutes",2).toString()))
    .andExpect(status().is4xxClientError());
  var bad=looseReport(o.session,o.executor,o.apply,1,"APPLIED",Instant.now());
  http.perform(post("/api/v1/executors/{executor}/reports",o.executor).header("Authorization","Bearer "+oldAccess)
    .contentType("application/json").content(bad.toString())).andExpect(status().is4xxClientError());
  var release=looseReport(o.session,o.executor,o.release,o.revision,"RELEASED",Instant.now());
  http.perform(post("/api/v1/executors/{executor}/reports",o.executor).header("Authorization","Bearer "+oldAccess)
    .contentType("application/json").content(release.toString())).andExpect(status().isOk());
  assertThat(lock(o)).isEqualTo(successorLock);
  assertThat(tx(()->execution.session(successorSession,extension(o.user,o.successor))).path("execution_status").asText())
    .isEqualTo("STARTING");
  assertThat(auth.one("SELECT release_confirmed_at FROM focus_executor_retirements WHERE executor_id=?",o.executor)
    .get("release_confirmed_at")).isNotNull();
  assertThatThrownBy(()->tx(()->auth.refresh(auth.obj("refresh_token",refreshed.path("refresh_token").asText()))))
    .isInstanceOf(Failure.class);
 }
}
