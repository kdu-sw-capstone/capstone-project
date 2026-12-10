package kr.ac.kdu.focurve;

import jakarta.servlet.http.HttpServletRequest;
import java.time.Clock;
import java.util.Map;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.dao.DataAccessException;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.*;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Authenticated delivery of the persisted start preparation to its installation. */
@RestController
@Profile("member-runtime | local-integration")
@ConditionalOnProperty(name={"focurve.additional.runtime-bridge.enabled",
  "focurve.additional.focus-preparations.enabled"},havingValue="true")
final class AmvpFocusPreparationApi {
 private final MemberAuth auth;
 private final TransactionTemplate tx;
 private final ObjectProvider<AmvpBridgeSupport.CapabilitySource> capabilities;
 private final AmvpFocusPreparationStore store;
 private final ObjectProvider<AmvpCadenceControl> controls;

 AmvpFocusPreparationApi(MemberAuth auth,PlatformTransactionManager manager,
                         ObjectProvider<AmvpBridgeSupport.CapabilitySource> capabilities,
                         ObjectProvider<AmvpCadenceControl> controls) {
  this.auth=auth;
  this.tx=new TransactionTemplate(manager);
  this.capabilities=capabilities;
  this.controls=controls;
  this.store=new AmvpFocusPreparationStore(auth,Clock.systemUTC());
 }

 @GetMapping(value="/api/v1/amvp/focus/{sessionId}/preparation",produces="application/json")
 ResponseEntity<?> read(HttpServletRequest request,@PathVariable("sessionId") String sessionId) {
  return respond(request,sessionId,null,null,null,null);
 }

 @PostMapping(value="/api/v1/amvp/focus/{sessionId}/preparation/ready/{operationId}",produces="application/json")
 ResponseEntity<?> ready(HttpServletRequest request,@PathVariable("sessionId") String sessionId,
                         @PathVariable("operationId") String operationId,
                         @RequestHeader("X-Focurve-Focus-Generation") long generation,
                         @RequestHeader("X-Focurve-Writer-Fence") String fence,
                         @RequestHeader("X-Focurve-Focus-Policy-Sha256") String policyHash) {
  return respond(request,sessionId,operationId,generation,fence,policyHash);
 }

 private ResponseEntity<?> respond(HttpServletRequest request,String sessionId,String operationId,Long generation,
                                    String fence,String policyHash) {
  try {
   check(request.getQueryString()==null&&request.getHeader("Transfer-Encoding")==null
     &&request.getContentLengthLong()<=0&&request.getInputStream().read()==-1,400,"VALIDATION_FAILED");
   MemberIntervals.uuid(sessionId);
   if(operationId!=null){
    MemberIntervals.uuid(operationId);
    MemberIntervals.uuid(fence);
    check(policyHash.matches("[a-f0-9]{64}"),400,"VALIDATION_FAILED");
   }
   var body=tx.execute(status->{
    AdditionalConfigApi.normalChannel(auth);
    String bearer=request.getHeader("Authorization");
    check(bearer!=null&&bearer.startsWith("Bearer ")&&!bearer.substring(7).isBlank(),401,"UNAUTHENTICATED");
    var principal=auth.identity(request,false);
    check(principal.executor()!=null,403,"FORBIDDEN_EXECUTOR");
    var source=capabilities.getIfAvailable();
    check(source!=null,503,"CAPABILITY_NOT_VERIFIED");
    var support=new AmvpBridgeSupport(auth,source);
    var binding=support.binding(principal,principal.executor(),true);
    var selection=support.capability(principal,binding,"FOCUS_CONTROL");
    var issued=store.read(binding,selection,sessionId);
    if(operationId!=null){
     check(issued.path("generation").asLong()==generation,409,"SOURCE_CONFLICT");
     store.recordReadiness(sessionId,operationId,generation,fence,policyHash);
     confirmStart(principal,sessionId,operationId,issued);
    }
    check(principal.equals(auth.identity(request,false)),401,"UNAUTHENTICATED");
    check(binding.equals(support.binding(principal,principal.executor(),false))
      &&selection.equals(support.capability(principal,binding,"FOCUS_CONTROL")),409,"STALE_OWNER");
    return issued;
   });
   return ResponseEntity.status(operationId==null?200:202).header("Cache-Control","no-store").body(body);
  }catch(Failure failure){
   return error(failure.status,failure.code);
  }catch(java.io.IOException invalid){
   return error(400,"VALIDATION_FAILED");
  }catch(DataAccessException unavailable){
   return error(503,"STORE_UNCONFIRMED");
  }
 }

 private void confirmStart(Identity principal,String sessionId,String operationId,
                           com.fasterxml.jackson.databind.node.ObjectNode preparation) {
  var row=auth.one("""
    SELECT s.body FROM focus_sessions s
    JOIN operations o ON o.resource_id=s.source_session_id AND o.user_id=s.user_id
    WHERE s.source_session_id=? AND s.user_id=? AND s.executor_id=? AND o.id=? AND o.status='PENDING'
    FOR UPDATE
    """,sessionId,principal.user(),principal.executor(),operationId);
  var existing=auth.one("""
    SELECT JSON_UNQUOTE(JSON_EXTRACT(command_json,'$.command.action')) AS action
    FROM amvp_focus_controls WHERE session_uuid=? AND operation_id=?
    """,
    sessionId,operationId);
  if(existing!=null){
   check("START".equals(existing.get("action")),409,"FOCUS_COMMAND_NOT_CURRENT");
   return;
  }
  check(row!=null,404,"RESOURCE_NOT_FOUND");
  var control=controls.getIfAvailable();
  check(control!=null,503,"CAPABILITY_NOT_VERIFIED");
  control.verifyFirstPreparation(principal,sessionId,preparation);
  com.fasterxml.jackson.databind.node.ObjectNode session;
  try {
   session=(com.fasterxml.jackson.databind.node.ObjectNode)auth.json.readTree(row.get("body").toString());
  }catch(java.io.IOException invalid){
   throw new Failure(409,"SOURCE_CONFLICT");
  }
  check("COORDINATED".equals(session.path("execution_mode").asText())
    &&"STARTING".equals(session.path("execution_status").asText()),409,"FOCUS_COMMAND_NOT_CURRENT");
  BrowserFocusConfiguration.issueFirst(auth,control,principal,session,operationId,false);
 }

 private ResponseEntity<?> error(int status,String code) {
  return ResponseEntity.status(status).header("Cache-Control","no-store")
    .body(auth.obj("error",Map.of("code",code,"retryable",false),"request_id",id()));
 }
}
