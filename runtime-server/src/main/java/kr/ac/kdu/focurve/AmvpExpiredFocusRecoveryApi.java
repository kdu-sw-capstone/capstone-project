package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.time.Clock;
import java.util.Map;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.dao.DataAccessException;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.web.bind.annotation.*;
import static kr.ac.kdu.focurve.MemberAuth.*;

@RestController
@Profile("member-runtime | local-integration")
@ConditionalOnProperty(name={"focurve.additional.runtime-bridge.enabled",
    "focurve.additional.focus-expired-recovery.enabled"},havingValue="true")
final class AmvpExpiredFocusRecoveryApi {
 interface ObservationVerifier {
  AmvpExpiredFocusRecovery.Released verify(Identity installation,AmvpBridgeSupport.Binding binding,
    String sessionId,String operationId,String observation,String result);
 }
 @org.springframework.beans.factory.annotation.Autowired(required=false)
 private ObservationVerifier verifier;
 @org.springframework.beans.factory.annotation.Autowired(required=false)
 private AmvpExpiredReleaseAuthorization authorization;
 private final MemberAuth auth;
 private final PlatformTransactionManager manager;
 private final ObjectProvider<AmvpBridgeSupport.CapabilitySource> capabilities;
 private final ObjectProvider<AmvpExpiredFocusRecoveryIngress.ProtectedSource> observations;

 AmvpExpiredFocusRecoveryApi(MemberAuth auth,PlatformTransactionManager manager,
     ObjectProvider<AmvpBridgeSupport.CapabilitySource> capabilities,
     ObjectProvider<AmvpExpiredFocusRecoveryIngress.ProtectedSource> observations) {
  this.auth=auth;
  this.manager=manager;
  this.capabilities=capabilities;
  this.observations=observations;
 }

 @PostMapping(value="/api/v1/amvp/focus/{sessionId}/expired-release",produces="application/json")
 ResponseEntity<?> reserveRelease(HttpServletRequest request,@PathVariable("sessionId") String sessionId) {
  try {
   MemberIntervals.uuid(sessionId);
   check(request.getQueryString()==null&&request.getInputStream().read()==-1,400,"VALIDATION_FAILED");
   String bearer=request.getHeader("Authorization");
   check(bearer!=null&&bearer.startsWith("Bearer ")&&!bearer.substring(7).isBlank(),401,"UNAUTHENTICATED");
   var capability=capabilities.getIfAvailable();
   check(capability!=null,503,"CAPABILITY_NOT_VERIFIED");
   var support=new AmvpBridgeSupport(auth,capability);
   var transaction=new org.springframework.transaction.support.TransactionTemplate(manager);
   var source=observations.getIfAvailable();
   var clock=Clock.systemUTC();
   // A release already verified and stored by the original installation is complete
   // evidence even if signing a new reservation later fails. Commit it independently.
   if(source!=null)transaction.executeWithoutResult(tx->{
    AdditionalConfigApi.normalChannel(auth);
    var actor=auth.identity(request,true);
    check(actor.executor()!=null,403,"FORBIDDEN_EXECUTOR");
    var binding=support.binding(actor,actor.executor(),true);
    if(AmvpFocusRecoveryObservationStore.installed(auth))
     new AmvpExpiredFocusRecoveryIngress(auth,manager,clock,capability,source)
       .confirmStoredBeforeReservation(()->auth.identity(request,true),binding,sessionId);
   });
   check(verifier!=null&&authorization!=null,503,"CAPABILITY_NOT_VERIFIED");
   var body=transaction.execute(tx->{
    AdditionalConfigApi.normalChannel(auth);
    var actor=auth.identity(request,true);
    check(actor.executor()!=null,403,"FORBIDDEN_EXECUTOR");
    var binding=support.binding(actor,actor.executor(),true);
    var reservation=new AmvpExpiredFocusRelease(auth,clock).reserve(binding,sessionId);
    check(actor.equals(auth.identity(request,true)),401,"UNAUTHENTICATED");
    return authorization.authorize(actor,sessionId,reservation);
   });
   return ResponseEntity.ok().header("Cache-Control","no-store").body(body);
  } catch(Failure failure) {
   return error(failure.status,failure.code);
  } catch(IOException invalid) {
   return error(400,"VALIDATION_FAILED");
  } catch(DataAccessException unavailable) {
   return error(503,"STORE_UNCONFIRMED");
  }
 }

 @PostMapping(value="/api/v1/amvp/focus/{sessionId}/operations/{operationId}/expired-observation",
   consumes="application/json",produces="application/json")
 ResponseEntity<?> submit(HttpServletRequest request,@PathVariable("sessionId") String sessionId,
                           @PathVariable("operationId") String operationId) {
  try {
   check(request.getQueryString()==null,400,"VALIDATION_FAILED");
   MemberIntervals.uuid(sessionId);
   MemberIntervals.uuid(operationId);
   String bearer=request.getHeader("Authorization");
   check(bearer!=null&&bearer.startsWith("Bearer ")&&!bearer.substring(7).isBlank(),401,"UNAUTHENTICATED");
   final int maximum=32768;
   check(request.getContentLengthLong()<=maximum,413,"TOO_LARGE");
   byte[] bytes=request.getInputStream().readNBytes(maximum+1);
   check(bytes.length<=maximum,413,"TOO_LARGE");
   JsonNode body=parse(bytes);
   check(body.size()==2&&body.path("observation").isTextual()&&body.path("result").isTextual(),400,"VALIDATION_FAILED");
   String original=body.path("observation").textValue(), result=body.path("result").textValue();
   var observed=parse(original.getBytes(java.nio.charset.StandardCharsets.UTF_8));
   var report=parse(result.getBytes(java.nio.charset.StandardCharsets.UTF_8));
   var ref=report.path("release_observation_ref");
   check(original.equals(AdditionalConfigContract.canonical(observed))&&result.equals(AdditionalConfigContract.canonical(report))
     &&"FOCUS_SESSION_RELEASE_CONFIRMED".equals(report.path("kind").asText())
     &&sessionId.equals(report.path("session_id").asText())&&operationId.equals(report.path("recovery_operation_id").asText())
     &&ref.path("observation_id").isTextual()&&ref.path("observation_id").equals(observed.path("observation_id"))
     &&hash(original).equals(ref.path("canonical_sha256").asText()),422,"SOURCE_CONFLICT");
   var capability=capabilities.getIfAvailable();
   check(capability!=null&&verifier!=null,503,"CAPABILITY_NOT_VERIFIED");
   var support=new AmvpBridgeSupport(auth,capability);
   var store=new AmvpFocusRecoveryObservationStore(auth);
   new org.springframework.transaction.support.TransactionTemplate(manager).executeWithoutResult(tx->{
    AdditionalConfigApi.normalChannel(auth);
    var actor=auth.identity(request,true);
    check(actor.executor()!=null&&actor.executor().equals(report.path("executor_id").asText()),403,"FORBIDDEN_EXECUTOR");
    var binding=support.binding(actor,actor.executor(),true);
    var proof=verifier.verify(actor,binding,sessionId,operationId,original,result);
    check(proof!=null&&proof.generation()==report.path("focus_generation").asLong(-1)
      &&proof.operationId().equals(operationId)&&actor.equals(auth.identity(request,true)),409,"RELEASE_UNCONFIRMED");
    store.recordVerified(actor,binding,sessionId,proof);
   });
   return ResponseEntity.ok().header("Cache-Control","no-store")
     .body(auth.obj("stored",true,"session_id",sessionId,"operation_id",operationId));
  }catch(Failure failure){
   return error(failure.status,failure.code);
  }catch(IOException invalid){
   return error(400,"VALIDATION_FAILED");
  }catch(DataAccessException unavailable){
   return error(503,"STORE_UNCONFIRMED");
  }
 }

 private JsonNode parse(byte[] bytes)throws IOException {
  try(var parser=auth.json.getFactory().createParser(bytes)){
   parser.enable(com.fasterxml.jackson.core.JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
   JsonNode value=auth.json.readTree(parser);
   check(value!=null&&value.isObject()&&parser.nextToken()==null,400,"VALIDATION_FAILED");
   return value;
  }
 }

 @PostMapping(value="/api/v1/amvp/focus/{sessionId}/operations/{operationId}/expired-recovery",
   produces="application/json")
 ResponseEntity<?> confirm(HttpServletRequest request,@PathVariable("sessionId") String sessionId,
                            @PathVariable("operationId") String operationId) {
  try {
   check(request.getQueryString()==null&&request.getHeader("Transfer-Encoding")==null
     &&request.getContentLengthLong()<=0&&request.getInputStream().read()==-1,400,"VALIDATION_FAILED");
   MemberIntervals.uuid(sessionId);
   MemberIntervals.uuid(operationId);
   String bearer=request.getHeader("Authorization");
   check(bearer!=null&&bearer.startsWith("Bearer ")&&!bearer.substring(7).isBlank(),401,"UNAUTHENTICATED");
   var capability=capabilities.getIfAvailable();
   var source=observations.getIfAvailable();
   check(capability!=null&&source!=null,503,"CAPABILITY_NOT_VERIFIED");
   var ingress=new AmvpExpiredFocusRecoveryIngress(auth,manager,Clock.systemUTC(),capability,source);
   var ack=ingress.receive(()->{
    AdditionalConfigApi.normalChannel(auth);
    return auth.identity(request,true);
   },sessionId,operationId);
   return ResponseEntity.ok().header("Cache-Control","no-store").body(ack);
  }catch(Failure failure){
   return error(failure.status,failure.code);
  }catch(IOException invalid){
   return error(400,"VALIDATION_FAILED");
  }catch(DataAccessException unavailable){
   return error(503,"STORE_UNCONFIRMED");
  }
 }

 private ResponseEntity<?> error(int status,String code) {
  return ResponseEntity.status(status).header("Cache-Control","no-store")
    .body(auth.obj("error",Map.of("code",code,"retryable",false),"request_id",id()));
 }
}
