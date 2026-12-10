package kr.ac.kdu.focurve;
import jakarta.servlet.http.HttpServletRequest;import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;import org.springframework.context.annotation.Profile;
import org.springframework.http.ResponseEntity;import org.springframework.web.bind.annotation.*;
import java.util.*;import java.util.function.BooleanSupplier;
/** DRAFT public meaning. Property absent => controller NOT registered; agreement and source absent => deny. */
@RestController @Profile("member-runtime | local-integration")
@ConditionalOnProperty(name="focurve.additional.p1-source-read.enabled",havingValue="true")
final class AmvpP1SourceApi {
 interface Agreement extends BooleanSupplier {} // Trusted composition only; NO default Bean.
 private final MemberAuth auth;private final ObjectProvider<AmvpP1SourceDispatch> source;private final ObjectProvider<Agreement> agreement;
 AmvpP1SourceApi(MemberAuth auth,ObjectProvider<AmvpP1SourceDispatch> source,ObjectProvider<Agreement> agreement){this.auth=auth;this.source=source;this.agreement=agreement;}
 @PostMapping("/api/v1/amvp/preparation-sources/read")
 ResponseEntity<?> read(HttpServletRequest request,@RequestBody String raw){
  try{
   var allowed=agreement.getIfAvailable();var dispatch=source.getIfAvailable();
   if(allowed==null||!allowed.getAsBoolean()||dispatch==null)return error(503,"UNSUPPORTED_CONTRACT");
   if(!request.getParameterMap().isEmpty())return error(400,"VALIDATION_FAILED");
   if(raw==null)return error(400,"VALIDATION_FAILED");
   if(raw.getBytes(java.nio.charset.StandardCharsets.UTF_8).length>1048576)return error(413,"TOO_LARGE");
   try(var parser=auth.json.getFactory().createParser(raw)){
    parser.enable(com.fasterxml.jackson.core.JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
    com.fasterxml.jackson.databind.JsonNode input=auth.json.readTree(parser);
    if(!fields(input,Set.of("executor","readAttempt","reference","expectedSourceVersion"))||!fields(input.path("readAttempt"),Set.of("requestId","original"))||parser.nextToken()!=null)return error(400,"VALIDATION_FAILED");
    for(var id:List.of(input.path("executor"),input.path("reference"),input.path("readAttempt").path("requestId")))
     if(!id.isTextual()||!id.asText().matches("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"))return error(400,"VALIDATION_FAILED");
    var v=input.path("expectedSourceVersion");
    if(!v.isIntegralNumber()||!v.canConvertToLong()||v.asLong()<1||v.asLong()>AmvpP1Preparation.MAX_SAFE||!input.path("readAttempt").path("original").isTextual())return error(400,"VALIDATION_FAILED");
    String expected=AdditionalConfigContract.canonical(auth.obj("sourceRef",auth.obj("id",input.path("reference").asText(),"version",v.asLong())));
    if(!expected.equals(input.path("readAttempt").path("original").asText()))return error(400,"VALIDATION_FAILED");
   }catch(java.io.IOException e){return error(400,"VALIDATION_FAILED");}
   var value=dispatch.readAuthenticatedSource(request,raw);if(value==null)return ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore()).body(com.fasterxml.jackson.databind.node.NullNode.instance); // Adopted: authenticated owner/executor scoped absence only; never error-to-null.
   var q=auth.json.readTree(raw);
   if(!value.sourceRef().equals(q.path("reference").asText())||value.sourceVersion()!=q.path("expectedSourceVersion").asLong()
     ||value.sourceVersion()<1||value.sourceVersion()>AmvpP1Preparation.MAX_SAFE||value.ownerEpoch()<1||value.ownerEpoch()>AmvpP1Preparation.MAX_SAFE
     ||value.expiresAt()<1||value.expiresAt()>AmvpP1Preparation.MAX_SAFE||!MemberAuth.hash(value.raw()).equals(value.rawSha256())
     ||!value.executorId().equals(q.path("executor").asText()))return error(503,"STORAGE_UNCONFIRMED");
   UUID.fromString(value.sourceRef());UUID.fromString(value.bindingId());UUID.fromString(value.executorId());
   if(!validOriginal(value))return error(503,"STORAGE_UNCONFIRMED");
   return ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore()).body(auth.json.valueToTree(value));
  }catch(MemberAuth.Failure e){return error(e.status,e.code);}
  catch(AmvpP1Preparation.Rejected e){return switch(e.internalReason){
   case "INVALID_REQUEST","INVALID_REVISION"->error(400,"VALIDATION_FAILED");
   // Private reasons currently conflate input/version/journal failures. Never claim absence/currentness.
   case "SOURCE_CONFLICT","SOURCE_NOT_FOUND","SOURCE_UNCONFIRMED","SOURCE_UNAVAILABLE"->error(503,"STORAGE_UNCONFIRMED");
   case "AUTHENTICATED_EXECUTOR_MISMATCH"->error(403,"FORBIDDEN_EXECUTOR");
   default->error(503,"STORAGE_UNCONFIRMED");};}
  catch(Exception e){return error(503,"STORAGE_UNCONFIRMED");}
 }
 private boolean validOriginal(AmvpP1ServerConnection.SourceRead value)throws Exception{
  try(var parser=auth.json.getFactory().createParser(value.raw())){
   parser.enable(com.fasterxml.jackson.core.JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
   com.fasterxml.jackson.databind.JsonNode o=auth.json.readTree(parser);
   if(parser.nextToken()!=null||!fields(o,Set.of("reference","executor","user","requestId","requestDigest","binding","snapshot","policyId","createdAt","expiresAt"))||!AdditionalConfigContract.canonical(o).equals(value.raw()))return false;
   var binding=o.path("binding");var snapshot=o.path("snapshot");
   if(!fields(binding,Set.of("bindingId","epoch"))||!fields(snapshot,Set.of("format","bytes","settingsVersion")))return false;
   if(!o.path("reference").isTextual()||!o.path("reference").asText().equals(value.sourceRef())||!o.path("executor").isTextual()||!o.path("executor").asText().equals(value.executorId())
    ||!o.path("user").isTextual()||!o.path("user").asText().matches("[1-9][0-9]*")||!o.path("requestDigest").isTextual()||!o.path("requestDigest").asText().matches("[0-9a-f]{64}")
    ||!binding.path("bindingId").asText().equals(value.bindingId())||!binding.path("epoch").isIntegralNumber()||!binding.path("epoch").canConvertToLong()||binding.path("epoch").asLong()!=value.ownerEpoch()
    ||!snapshot.path("bytes").isTextual()||!Set.of("1.1","1.2","AMVP_P1_SETTINGS_SOURCE_1").contains(snapshot.path("format").asText())
    ||!snapshot.path("settingsVersion").isIntegralNumber()||!snapshot.path("settingsVersion").canConvertToLong()||snapshot.path("settingsVersion").asLong()<1||snapshot.path("settingsVersion").asLong()>AmvpP1Preparation.MAX_SAFE
    ||!o.path("policyId").isTextual()||o.path("policyId").asText().isBlank())return false;
   if(!o.path("requestId").isTextual()||!o.path("requestId").asText().matches("[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"))return false;
   if(!o.path("createdAt").isTextual()||!o.path("expiresAt").isTextual()||!o.path("createdAt").asText().endsWith("Z")||!o.path("expiresAt").asText().endsWith("Z"))return false;
   var created=java.time.Instant.parse(o.path("createdAt").asText());var expires=java.time.Instant.parse(o.path("expiresAt").asText());
   return created.isBefore(expires)&&expires.toEpochMilli()==value.expiresAt();
  }
 }
 private static boolean fields(com.fasterxml.jackson.databind.JsonNode n,Set<String> keys){if(n==null||!n.isObject()||n.size()!=keys.size())return false;for(String k:keys)if(!n.has(k))return false;return true;}
 private ResponseEntity<?> error(int status,String code){return ResponseEntity.status(status).cacheControl(org.springframework.http.CacheControl.noStore()).body(auth.obj("error",Map.of("code",code,"retryable",false),"request_id",MemberAuth.id()));}
}
