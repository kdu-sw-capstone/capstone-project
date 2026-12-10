package kr.ac.kdu.focurve;

import jakarta.servlet.http.HttpServletRequest;
import java.time.Clock;
import java.util.Set;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.web.bind.annotation.*;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Source-only, opt-in read entry. Neither the properties nor a successful read
 * grant effect authority. Missing operating suppliers remain rejected by the
 * existing E-authenticated bridge. No new command or pending-END admission. */
@RestController
@Profile("member-runtime | local-integration")
@ConditionalOnProperty(name={"focurve.additional.runtime-bridge.enabled",
 "focurve.additional.cadence-issued-read.enabled"},havingValue="true",matchIfMissing=false)
final class AmvpCadenceIssuedReadApi {
 private final MemberAuth auth;
 private final PlatformTransactionManager manager;
 private final ObjectProvider<AmvpBridgeSupport.CapabilitySource> capabilities;
 private final ObjectProvider<AmvpCadenceControl.Authority> authorities;
 AmvpCadenceIssuedReadApi(MemberAuth auth,PlatformTransactionManager manager,
   ObjectProvider<AmvpBridgeSupport.CapabilitySource> capabilities,
   ObjectProvider<AmvpCadenceControl.Authority> authorities){
  this.auth=auth;this.manager=manager;this.capabilities=capabilities;this.authorities=authorities;
 }
 @GetMapping(value="/api/v1/amvp/focus/{sessionId}/issued/{action}",produces="application/json")
 ResponseEntity<?> read(HttpServletRequest request,@PathVariable("sessionId") String sessionId,
   @PathVariable("action") String action){
  var dispatch=new AmvpCadenceIssuedReadDispatch((req,session,requestedAction)->{
   check(Set.of("START","PAUSE","RESUME","END").contains(requestedAction),422,"VALIDATION_FAILED");
   // Unknown length (-1) is not proof of an empty GET. Reject transfer framing,
   // then inspect at most one byte; do not buffer or log any request content.
   check(req.getHeader("Transfer-Encoding")==null&&req.getContentLengthLong()<=0,400,"VALIDATION_FAILED");
   try{check(req.getInputStream().read()==-1,400,"VALIDATION_FAILED");}
   catch(java.io.IOException unconfirmed){throw new Failure(503,"STORE_UNCONFIRMED");}
   var capability=capabilities.getIfAvailable();var authority=authorities.getIfAvailable();
   var control=capability==null||authority==null?null:
     new AmvpCadenceControl(auth,manager,capability,authority,Clock.systemUTC());
   String delivery=req.getHeader("X-Focurve-Start-Delivery");
   if(delivery!=null){
    check("offer".equals(delivery)&&"START".equals(requestedAction),400,"VALIDATION_FAILED");
    var bridge=new AmvpCadenceIssuedBridge(auth,new org.springframework.transaction.support.TransactionTemplate(manager),
      control==null?null:(identity,id,kind)->control.readCurrentIssued(identity,id,kind,true));
    return bridge.readCurrent(req,session,requestedAction);
   }
   return AmvpCadenceIssuedBridge.prepare(auth,manager,control).readCurrent(req,session,requestedAction);
  },()->true);
  var response=dispatch.readCandidate(request,sessionId,action);
  if(response.getStatusCode().value()==200&&"offer".equals(request.getHeader("X-Focurve-Start-Delivery"))
    &&response.getBody() instanceof com.fasterxml.jackson.databind.node.ObjectNode body)
   body.put("start_delivery","OFFERED");
  if(response.getStatusCode().value()==200&&Set.of("PAUSE","RESUME","END").contains(action)
    &&"1".equals(request.getHeader("X-Focurve-Control-Clock"))
    &&response.getBody() instanceof com.fasterxml.jackson.databind.node.ObjectNode timed)
   timed.put("server_time",Clock.systemUTC().instant().toString());
  return response;
 }
}
