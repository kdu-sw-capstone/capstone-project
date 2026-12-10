package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.nio.file.*;
import java.net.URI;
import java.net.http.*;
import java.time.*;
import java.util.List;
import org.springframework.transaction.support.TransactionTemplate;
import static kr.ac.kdu.focurve.MemberAuth.*;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.*;
import static org.assertj.core.api.Assertions.*;

/** Optional paired browser test. The isolated Chrome runner exchanges only test
 * commands and protected observations. JWTs/bearers are never written to disk. */
final class AmvpChromeFocusExchange {
 private static void publish(Path path,String text)throws Exception{
  Files.createDirectories(path.getParent());
  Path temporary=Files.createTempFile(path.getParent(),".out-",".tmp");
  Files.writeString(temporary,text);
  Files.move(temporary,path,StandardCopyOption.ATOMIC_MOVE);
 }
 private static String await(Path path,int seconds)throws Exception {
  long expires=System.nanoTime()+Duration.ofSeconds(seconds).toNanos();
  while(!Files.isRegularFile(path)&&System.nanoTime()<expires)Thread.sleep(15);
  assertThat(path).exists();
  return Files.readString(path);
 }
 static void run(AmvpCadenceMysqlTest test)throws Exception{
  Path exchange=Path.of(System.getenv("FOCURVE_CHROME_FOCUS_EXCHANGE")).toAbsolutePath().normalize();
  var helper=test.helper;var db=helper.base.db;
  var ready=helper.base.json.readTree(await(exchange.resolve("ready.json"),110));
  String origin=ready.path("extensionOrigin").asText();
  assertThat(origin).matches("chrome-extension://[a-p]{32}");
  int bootstrapPort=ready.path("bootstrapPort").asInt();
  assertThat(bootstrapPort).isBetween(1024,65535);
  String nonce=ready.path("nonce").asText();
  assertThat(nonce.length()).isBetween(20,160);
  assertThat(exchange.resolve("issued/START.json")).doesNotExist();
  boolean repeat="1".equals(System.getenv("FOCURVE_CHROME_FOCUS_REPEAT"));
  var account=repeat?test.prepareAccount(1,1,2,true):test.prepareAccount();var who=helper.bearer(account.base());
  var auth=new MemberAuth(db,helper.base.json,helper.base.auth.origin,
    java.util.Base64.getEncoder().encodeToString(helper.base.auth.encryptionKey),origin+"/popup/popup.html");
  var execution=new MemberExecution(auth,auth.json);
  String cookie=secret(),csrf=secret(),key=id();
  db.update("INSERT INTO web_sessions(id_hash,user_id,csrf_hash,expires_at,auth_version) VALUES(?,?,?,DATE_ADD(UTC_TIMESTAMP(3),INTERVAL 1 HOUR),1)",
    hash(cookie),who.user(),hash(csrf));
  new MemberAccounts(auth).defaults(who.user());
  db.update("INSERT INTO sites(user_id,canonical_host,display_name,include_subdomains,purpose,access_policy,version,created_at,updated_at) VALUES(?,'focus.test','Focus',true,'DISTRACTION','BLOCK',1,UTC_TIMESTAMP(3),UTC_TIMESTAMP(3))",who.user());
  db.update("INSERT INTO sites(user_id,canonical_host,display_name,include_subdomains,purpose,access_policy,version,created_at,updated_at,block_timing) VALUES(?,'always.test','Always',false,'DISTRACTION','BLOCK',1,UTC_TIMESTAMP(3),UTC_TIMESTAMP(3),'ALWAYS')",who.user());
  assertThat(db.queryForObject("SELECT COUNT(*) FROM focus_sessions WHERE user_id=?",Integer.class,who.user())).isZero();
  var capability=helper.source(account.base().selection());
  var proof=new AmvpBrowserFocusAuthority(auth,capability,Clock.systemUTC());
  var manager=helper.base.manager;
  var control=new AmvpCadenceControl(auth,manager,capability,proof,Clock.systemUTC());
  String token=new TransactionTemplate(manager).execute(tx->auth.mint(who.executor(),who.user(),id(),1)).path("access_token").asText();
  try(var http=new AmvpLoopbackHttp(ctx->{
   ctx.registerBean("caps",CapabilitySource.class,()->capability);
   ctx.registerBean("authority",AmvpCadenceControl.Authority.class,()->proof);
   ctx.registerBean("control",AmvpCadenceControl.class,()->control);
   ctx.registerBean(BrowserFocusTicketIssuer.class,()->{
    var issuer=new BrowserFocusConfiguration().browserFocusTicketIssuer(execution,manager,
      db.getDataSource(),origin,true,true,true,false,ctx.getBeanProvider(AmvpCadenceControl.class));
    issuer.mixedSites=true;
    return issuer;
   });
   ctx.registerBean(AmvpFocusPreparationApi.class,()->new AmvpFocusPreparationApi(auth,manager,
     ctx.getBeanProvider(CapabilitySource.class),ctx.getBeanProvider(AmvpCadenceControl.class)));
   ctx.registerBean(MemberApi.class,()->new MemberApi(auth,execution,manager));
   ctx.registerBean(AmvpCadenceApi.class,()->new AmvpCadenceApi(auth,manager,ctx.getBeanProvider(CapabilitySource.class),ctx.getBeanProvider(AmvpCadenceControl.Authority.class)));
   ctx.registerBean(AmvpCadenceIssuedReadApi.class,()->new AmvpCadenceIssuedReadApi(auth,manager,ctx.getBeanProvider(CapabilitySource.class),ctx.getBeanProvider(AmvpCadenceControl.Authority.class)));
   ctx.registerBean(AmvpChromeFocusCompletionApi.class,()->new AmvpChromeFocusCompletionApi(auth,manager,ctx.getBeanProvider(AmvpCadenceControl.class),origin));
  })){
   String[] webHeaders={"Cookie","FOCURVE_WEB="+cookie,"X-CSRF-Token",csrf,"Origin",auth.origin};
   String[] startHeaders={"Cookie","FOCURVE_WEB="+cookie,"X-CSRF-Token",csrf,"Origin",auth.origin,"Idempotency-Key",key,"X-Focurve-Focus-Mode","WEB_COORDINATED"};
   String startInput=auth.obj("duration_minutes",repeat?1:25,"executor_id",who.executor()).toString();
   assertThat(http.send("GET","/api/v1/sessions",null,null,webHeaders).statusCode()).isEqualTo(200);
   var accepted=http.send("POST","/api/v1/sessions",null,startInput,startHeaders);
   assertThat(accepted.statusCode()).as("First member start: %s",accepted.body()).isEqualTo(202);
   var admission=auth.json.readTree(accepted.body());String sid=admission.path("session_id").asText(),first=admission.path("operation_id").asText();
   MemberIntervals.uuid(sid);MemberIntervals.uuid(first);long internal=execution.internal(sid);
   String base="/api/v1/amvp/focus/"+sid;
   // The paired runner owns this once-only loopback listener. Its credential
   // is scoped to this disposable DB and exchanged in memory only.
   try(var bootstrap=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(4)).build()){
    var payload=auth.obj("origin",http.origin().toString(),"token",token,"sessionId",sid,"operationId",first,"nonce",nonce);
    if(repeat)payload.put("repeat",true).put("owner",Long.toString(who.user())).put("executor",who.executor())
      .put("cookie","FOCURVE_WEB="+cookie).put("csrf",csrf).put("webOrigin",auth.origin);
    String handoff=payload.toString();
    var req=HttpRequest.newBuilder(URI.create("http://127.0.0.1:"+bootstrapPort+"/bootstrap")).timeout(Duration.ofSeconds(6))
      .header("Content-Type","application/json").POST(HttpRequest.BodyPublishers.ofString(handoff)).build();
    assertThat(bootstrap.send(req,HttpResponse.BodyHandlers.discarding()).statusCode()).isIn(200,204);
   }
   if(repeat){
    var result=auth.json.readTree(await(exchange.resolve("done/REPEAT.json"),225));
    var receipts=result.path("receipts");
    assertThat(receipts.size()).isEqualTo(4);
    assertThat(result.path("cadence").isNull()).isTrue();
    var rounds=db.queryForList("""
      SELECT source_session_id,execution_status,end_reason,active_duration_ms,policy_released_at
      FROM focus_sessions WHERE user_id=? ORDER BY id
      """,who.user());
    assertThat(rounds).hasSize(2);
    long focusDuration=0;
    for(int index=0;index<2;index++){
     var row=rounds.get(index);
     assertThat(row.get("source_session_id")).isEqualTo(receipts.get(index*2).path("session_id").asText())
       .isEqualTo(receipts.get(index*2+1).path("session_id").asText());
     assertThat(row.get("execution_status")).isEqualTo("ENDED");
     assertThat(row.get("end_reason")).isEqualTo("TIME_LIMIT");
     assertThat(row.get("policy_released_at")).isNotNull();
     long duration=((Number)row.get("active_duration_ms")).longValue();
     assertThat(duration).isGreaterThanOrEqualTo(59000);
     focusDuration+=duration;
    }
    assertThat(db.queryForObject("SELECT COUNT(*) FROM active_execution_locks WHERE user_id=?",Integer.class,who.user())).isZero();
    var statistics=http.send("GET","/api/v1/statistics/summary",null,null,webHeaders);
    var dashboard=http.send("GET","/api/v1/dashboard",null,null,webHeaders);
    assertThat(statistics.statusCode()).isEqualTo(200);
    assertThat(dashboard.statusCode()).isEqualTo(200);
    assertThat(auth.json.readTree(statistics.body()).path("active_duration_ms").asLong()).isEqualTo(focusDuration);
    var dashboardBody=auth.json.readTree(dashboard.body());
    assertThat(dashboardBody.path("summary").path("active_duration_ms").asLong()).isEqualTo(focusDuration);
    assertThat(dashboardBody.path("current_session").isNull()).isTrue();
    publish(exchange.resolve("verified-server.json"),auth.obj("automatic_rounds",2,"browser",result,
      "active_duration_ms",focusDuration,"dashboard_and_statistics_verified",true,"live_profile",false).toPrettyString());
    return;
   }
   var summary=auth.obj("session_id",sid,"start_route","POST /api/v1/sessions","start_mode","WEB_COORDINATED");var results=summary.putArray("commands");
   assertThat(db.queryForObject("SELECT COUNT(*) FROM amvp_focus_controls WHERE session_uuid=?",Integer.class,sid)).isZero();
   for(String action:List.of("START","PAUSE","RESUME","END")){
    String op=first;
    if(!"START".equals(action)){
     var current=http.send("GET",base+"/state",null,null,webHeaders);
     assertThat(current.statusCode()).isEqualTo(200);
     var context=auth.json.readTree(current.headers().firstValue("X-Focurve-Control-Context").orElseThrow());
     String etag=current.headers().firstValue("ETag").orElseThrow();
     var state=auth.json.readTree(current.body());op=id();
     var cmd=auth.obj("operation_id",op,"focus_ref",state.path("focus_ref"),"action",action,"expected_version",Long.parseLong(etag.replace("\"","")),
       "attachment_id",context.path("attachment_id"),"duration_minutes",null);
     var issued=auth.obj("stream","FOCUS_CONTROL","schema_version","AMVP_FOCUS_CONTROL_1","request_id",id(),"command",cmd);
     for(String name:List.of("owner_binding_id","executor_id","owner_epoch","capability_receipt_id","execute_before"))issued.set(name,context.path(name));
     var pending=http.send("POST",base+"/commands",null,issued.toString(),"If-Match",etag,"Idempotency-Key",id(),
       "Cookie","FOCURVE_WEB="+cookie,"X-CSRF-Token",csrf,"Origin",auth.origin);
     assertThat(pending.statusCode()).as("%s command: %s",action,pending.body()).isEqualTo(202);
    }
    publish(exchange.resolve("issued/"+action+".json"),auth.obj("action",action).toString());
    var witness=auth.json.readTree(await(exchange.resolve("done/"+action+".json"),30));
    var ack=witness.path("ack");
    assertThat(ack.path("projected").asBoolean()).isTrue();
    assertThat(ack.path("duplicate").asBoolean()).isFalse();
    assertThat(ack.path("operation_id").asText()).isEqualTo(op);
    assertThat(ack.path("session_id").asText()).isEqualTo(sid);
    var get=http.send("GET",base+"/state",null,null,webHeaders);
    assertThat(get.statusCode()).isEqualTo(200);
    String state=auth.json.readTree(get.body()).path("state").asText();
    assertThat(state).isEqualTo(switch(action){case "START","RESUME"->"RUNNING";case "PAUSE"->"PAUSED";default->"ENDED";});
    var sessionRead=http.send("GET","/api/v1/sessions/"+sid,null,null,webHeaders);
    assertThat(sessionRead.statusCode()).isEqualTo(200);
    var session=auth.json.readTree(sessionRead.body());
    assertThat(session.path("operation_id").asText()).isEqualTo(op);
    assertThat(session.hasNonNull("planned_end_at")).isEqualTo(state.equals("RUNNING"));
    results.addObject().put("action",action).put("operation_id",op).put("server_state",state).put("projected",true);
   }
   var retry=auth.json.readTree(await(exchange.resolve("done/REPLAY.json"),15)).path("ack");
   assertThat(retry.path("projected").asBoolean()).isTrue();
   assertThat(retry.path("duplicate").asBoolean()).isTrue();
   assertThat(retry.path("operation_id").textValue()).isEqualTo(results.get(0).path("operation_id").textValue());
   assertThat(db.queryForObject("SELECT COUNT(*) FROM active_execution_locks WHERE session_id=?",Integer.class,internal)).isZero();
   assertThat(db.queryForObject("SELECT last_receipt_seq FROM amvp_focus_runs WHERE session_uuid=?",Long.class,sid)).isEqualTo(4L);
   assertThat(db.queryForObject("SELECT execution_status FROM focus_sessions WHERE id=?",String.class,internal)).isEqualTo("ENDED");
   var again=http.send("POST","/api/v1/sessions",null,startInput,startHeaders);
   assertThat(again.statusCode()).isEqualTo(202);
   assertThat(auth.json.readTree(again.body())).isEqualTo(admission);
   assertThat(db.queryForObject("SELECT COUNT(*) FROM focus_sessions WHERE user_id=?",Integer.class,who.user())).isOne();
   assertThat(db.queryForObject("SELECT COUNT(*) FROM amvp_outbox WHERE item_id=? AND stream='FOCUS_CONTROL'",Integer.class,first)).isOne();
   assertThat(db.queryForObject("SELECT COUNT(*) FROM execution_commands WHERE session_id=?",Integer.class,internal)).isZero();
   summary.put("original_start_replay","DUPLICATE").put("single_member_start",true).put("legacy_commands",0)
     .put("verified_receipt_count",4).put("session_lock_released",true);
   publish(exchange.resolve("verified-server.json"),summary.toPrettyString());
  }
 }
}
