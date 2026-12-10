package kr.ac.kdu.focurve;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.util.Map;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.dao.DataAccessException;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** CAP-01 for previously qualified focus or content selections. */
@RestController
@Profile("member-runtime | local-integration")
@ConditionalOnProperty(name="focurve.additional.focus-capability-negotiation.enabled",havingValue="true")
final class AmvpFocusCapabilityNegotiationApi {
 private static final int MAXIMUM=32768;
 private final MemberAuth auth;
 private final ObjectProvider<AmvpC2AuthenticatedCapabilityBridge> bridge;
 private final boolean contentEnabled;
 AmvpFocusCapabilityNegotiationApi(MemberAuth auth,ObjectProvider<AmvpC2AuthenticatedCapabilityBridge> bridge,
   @Value("${focurve.additional.content-capability-negotiation.enabled:false}") boolean contentEnabled){
  this.auth=auth;this.bridge=bridge;this.contentEnabled=contentEnabled;
 }

 @PostMapping(value="/api/v1/amvp/capabilities/focus/{executorId}",produces="application/json")
 ResponseEntity<?> issueFocusApproval(HttpServletRequest request,@PathVariable("executorId") String executorId){
  return issueInstalled(request,executorId,false);
 }

 @PostMapping(value="/api/v1/amvp/capabilities/grayscale/{executorId}",produces="application/json")
 ResponseEntity<?> issueAutomaticGrayscale(HttpServletRequest request,@PathVariable("executorId") String executorId){
  return issueInstalled(request,executorId,true);
 }

 private ResponseEntity<?> issueInstalled(HttpServletRequest request,String executorId,boolean grayscale){
  try{
   check(request.getQueryString()==null&&request.getHeader("Transfer-Encoding")==null
     &&request.getContentLengthLong()<=0&&request.getInputStream().read()==-1,400,"VALIDATION_FAILED");
   MemberIntervals.uuid(executorId);
   var header=request.getHeader("Authorization");
   check(header!=null&&header.startsWith("Bearer ")&&!header.substring(7).isBlank(),401,"UNAUTHENTICATED");
   var qualified=bridge.getIfAvailable();
   check(qualified!=null&&(!grayscale||contentEnabled),503,"CAPABILITY_NOT_VERIFIED");
   var executor=java.util.UUID.fromString(executorId);
   return ResponseEntity.ok().header("Cache-Control","no-store")
     .body(grayscale?qualified.recordAutomaticGrayscale(request,executor):qualified.recordVerified(request,executor,"FOCUS_CONTROL"));
  }catch(Failure failure){
   return error(failure.status,failure.code);
  }catch(IOException invalid){
   return error(400,"VALIDATION_FAILED");
  }catch(AmvpC2Registry.Rejected rejected){
   return error(503,"CAPABILITY_NOT_VERIFIED");
  }catch(DataAccessException unavailable){
   return error(503,"TEMPORARILY_UNAVAILABLE");
  }
 }

 @PostMapping(value="/api/v1/amvp/capabilities/negotiations",consumes="application/json",produces="application/json")
 ResponseEntity<?> negotiate(HttpServletRequest request){
  try{
   check(request.getQueryString()==null,400,"VALIDATION_FAILED");
   var header=request.getHeader("Authorization");
   check(header!=null&&header.startsWith("Bearer ")&&!header.substring(7).isBlank(),401,"UNAUTHENTICATED");
   check(request.getContentLengthLong()<=MAXIMUM,413,"TOO_LARGE");
   byte[] bytes=request.getInputStream().readNBytes(MAXIMUM+1);
   check(bytes.length<=MAXIMUM,413,"TOO_LARGE");
   ObjectNode offer;
   try(var parser=auth.json.getFactory().createParser(bytes)){
    parser.enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
    var parsed=auth.json.readTree(parser);
    check(parsed!=null&&parsed.isObject()&&parser.nextToken()==null,400,"VALIDATION_FAILED");
    offer=(ObjectNode)parsed;
   }
   var qualified=bridge.getIfAvailable();
   check(qualified!=null,503,"CAPABILITY_NOT_VERIFIED");
   boolean focus=offer.path("supported").has("FOCUS_CONTROL");
   check(focus||contentEnabled,503,"UNSUPPORTED_CONTRACT");
   var selection=focus
     ?qualified.negotiatePreparedFocus(request,offer)
     :qualified.negotiatePreparedContent(request,offer);
   return ResponseEntity.ok().header("Cache-Control","no-store").body(selection);
  }catch(Failure failure){
   return error(failure.status,failure.code);
  }catch(IOException invalid){
   return error(400,"VALIDATION_FAILED");
  }catch(AmvpC2Registry.Rejected rejected){
   return error(503,"CAPABILITY_NOT_VERIFIED");
  }catch(DataAccessException unavailable){
   return error(503,"TEMPORARILY_UNAVAILABLE");
  }
 }
 private ResponseEntity<?> error(int status,String code){
  return ResponseEntity.status(status).header("Cache-Control","no-store")
   .body(auth.obj("error",Map.of("code",code,"retryable",false),"request_id",id()));
 }
}
