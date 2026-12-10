package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.time.Instant;
import java.util.Map;
import java.util.Set;
import java.util.HashSet;
import java.util.UUID;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.dao.DataAccessException;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Dedicated entry for the existing single-request C2 operator rule. */
@RestController
@Profile("member-runtime | local-integration")
@ConditionalOnProperty(name="focurve.additional.focus-approval.enabled",havingValue="true")
final class AmvpFocusApprovalApi {
 private static final int MAX_APPROVAL_BYTES=48*1024;
 private final MemberAuth auth;
 private final ObjectProvider<AmvpC2Registry> registries;
 private final String grayscaleEvidenceSha256;
 AmvpFocusApprovalApi(MemberAuth auth,ObjectProvider<AmvpC2Registry> registries,
   @Value("${focurve.additional.c2.verified-grayscale-evidence-sha256:}") String grayscaleEvidenceSha256){
  this.auth=auth;
  this.registries=registries;
  this.grayscaleEvidenceSha256=grayscaleEvidenceSha256;
 }

 @PostMapping(value="/api/v1/amvp/focus-approvals/{operationId}",consumes="application/json",produces="application/json")
 ResponseEntity<?> approve(HttpServletRequest request,@PathVariable("operationId") String operationId){
  return approve(request,operationId,false);
 }

 @PostMapping(value="/api/v1/amvp/focus-approvals/{operationId}/export",consumes="application/json",produces="application/json")
 ResponseEntity<?> exportFocusEnrollment(HttpServletRequest request,@PathVariable("operationId") String operationId) {
  try {
   AdditionalConfigApi.normalChannel(auth);
   check(request.getQueryString()==null,400,"VALIDATION_FAILED");
   check(request.getHeader("Authorization")==null&&
     request.getHeader(AmvpC2WebWriterAuthority.HEADER)!=null,401,"UNAUTHENTICATED");
   MemberIntervals.uuid(operationId);
   final int maximum=2048;
   check(request.getContentLengthLong()<=maximum,413,"TOO_LARGE");
   byte[] bytes=request.getInputStream().readNBytes(maximum+1);
   check(bytes.length<=maximum,413,"TOO_LARGE");
   JsonNode body;
   try(var parser=auth.json.getFactory().createParser(bytes)){
    parser.enable(com.fasterxml.jackson.core.JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
    body=auth.json.readTree(parser);
    check(body!=null&&body.isObject()&&parser.nextToken()==null,400,"VALIDATION_FAILED");
   }
   var fields=new HashSet<String>();
   body.fieldNames().forEachRemaining(fields::add);
   check(fields.equals(Set.of("binding_id","executor_id","owner_epoch","user_id","capability_receipt_id")),400,"VALIDATION_FAILED");
   for(String field:new String[]{"binding_id","executor_id","capability_receipt_id"}){
    var value=body.path(field).textValue();
    check(value!=null,422,"VALIDATION_FAILED");
    MemberIntervals.uuid(value);
   }
   for(String field:new String[]{"owner_epoch","user_id"}){
    var value=body.path(field);
    check(value.isIntegralNumber()&&value.canConvertToLong()&&value.asLong()>0,422,"VALIDATION_FAILED");
   }
   var registry=registries.getIfAvailable();
   check(registry!=null,503,"CAPABILITY_NOT_VERIFIED");
   var binding=new AmvpBridgeSupport.Binding(body.path("binding_id").asText(),body.path("executor_id").asText(),
     body.path("user_id").asLong(),body.path("owner_epoch").asLong());
   var enrollment=registry.exportFocusEnrollment(request,UUID.fromString(operationId),binding,
     UUID.fromString(body.path("capability_receipt_id").asText()));
   return ResponseEntity.ok().header("Cache-Control","no-store").body(enrollment);
  } catch(Failure failure) {
   return error(failure.status,failure.code);
  } catch(AmvpC2Registry.Rejected rejected) {
   String code=rejected.getMessage();
   return error("C2_WRITER_UNAUTHENTICATED".equals(code)?403:409,code);
  } catch(IOException invalid) {
   return error(400,"VALIDATION_FAILED");
  } catch(DataAccessException unavailable) {
   return error(503,"STORE_UNCONFIRMED");
  }
 }

 @PostMapping(value="/api/v1/amvp/grayscale-approvals/{operationId}",consumes="application/json",produces="application/json")
 ResponseEntity<?> approveGrayscale(HttpServletRequest request,@PathVariable("operationId") String operationId){
  return approve(request,operationId,true);
 }

 private ResponseEntity<?> approve(HttpServletRequest request,String operationId,boolean grayscale){
  try {
   AdditionalConfigApi.normalChannel(auth);
   check(request.getQueryString()==null,400,"VALIDATION_FAILED");
   check(request.getHeader("Authorization")==null&&
     request.getHeader(AmvpC2WebWriterAuthority.HEADER)!=null,401,"UNAUTHENTICATED");
   MemberIntervals.uuid(operationId);
   byte[] bytes=request.getInputStream().readNBytes(MAX_APPROVAL_BYTES+1);
   check(bytes.length<=MAX_APPROVAL_BYTES,413,"TOO_LARGE");
   JsonNode body;
   try(var parser=auth.json.getFactory().createParser(bytes)){
    parser.enable(com.fasterxml.jackson.core.JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
    body=auth.json.readTree(parser);
    check(body!=null&&body.isObject()&&body.size()==9&&parser.nextToken()==null,400,"VALIDATION_FAILED");
   }
   for(String field:new String[]{"approval_id","binding_id","executor_id"})
    MemberIntervals.uuid(body.path(field).asText());
   var selection=body.path("selection");
   var evidence=body.path("evidence");
   check(body.path("user_id").isIntegralNumber()&&body.path("user_id").canConvertToLong()
     &&body.path("owner_epoch").isIntegralNumber()&&body.path("owner_epoch").canConvertToLong()
     &&selection.isObject()&&evidence.isObject(),422,"VALIDATION_FAILED");
   if(!grayscale)check(selection.path("selected").size()==1
     &&"AMVP_FOCUS_CONTROL_1".equals(selection.path("selected").path("FOCUS_CONTROL").asText()),422,"VALIDATION_FAILED");
   var binding=new AmvpBridgeSupport.Binding(body.path("binding_id").asText(),body.path("executor_id").asText(),
     body.path("user_id").asLong(),body.path("owner_epoch").asLong());
   var approval=new AmvpC2Registry.Approval(UUID.fromString(body.path("approval_id").asText()),binding,
     AdditionalConfigContract.canonical(selection),AdditionalConfigContract.canonical(evidence),
     Instant.parse(body.path("not_before").asText()),Instant.parse(body.path("expires_at").asText()));
   var registry=registries.getIfAvailable();
   check(registry!=null,503,"CAPABILITY_NOT_VERIFIED");
   var operation=UUID.fromString(operationId);
   if(grayscale){
    check(grayscaleEvidenceSha256!=null&&grayscaleEvidenceSha256.matches("[a-f0-9]{64}"),503,"CAPABILITY_NOT_VERIFIED");
    var event=registry.approveGrayscale(request,operation,approval,grayscaleEvidenceSha256);
    var issued=((com.fasterxml.jackson.databind.node.ObjectNode)body).deepCopy();
    issued.put("operation_id",event.operation().toString());
    issued.put("approval_reference",auth.json.readTree(event.original()).path("writerSubject").textValue());
    return ResponseEntity.ok().header("Cache-Control","no-store").body(issued);
   }
   var event=registry.approve(request,operation,approval);
   return ResponseEntity.ok().header("Cache-Control","no-store")
     .body(auth.obj("approval_id",event.approval(),"revision",event.revision(),"operation_id",event.operation()));
  }catch(Failure failure){
   return error(failure.status,failure.code);
  }catch(AmvpC2Registry.Rejected rejected){
   String code=rejected.getMessage();
   return error("C2_WRITER_UNAUTHENTICATED".equals(code)?403:409,code);
  }catch(IOException | java.time.DateTimeException invalid){
   return error(400,"VALIDATION_FAILED");
  }catch(DataAccessException unavailable){
   return error(503,"STORE_UNCONFIRMED");
  }
 }

 private ResponseEntity<?> error(int status,String code){
  return ResponseEntity.status(status).header("Cache-Control","no-store")
    .body(auth.obj("error",Map.of("code",code,"retryable",false),"request_id",id()));
 }
}
