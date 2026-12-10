package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.GeneralSecurityException;
import java.security.PublicKey;
import java.security.Signature;
import java.security.interfaces.EdECPublicKey;
import java.time.Instant;
import java.util.Base64;
import java.util.HashSet;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.Binding;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Reads signed observations from the native recovery spool using a separately provisioned key. */
final class AmvpSignedRecoveryOriginals implements AmvpProtectedRecoveryObservationVerifier.Originals {
 private static final int MAX_BYTES=65536;
 private final MemberAuth auth;
 private final Path spool;
 private final PublicKey key;
 private final String executorId;

 AmvpSignedRecoveryOriginals(MemberAuth auth,Path spool,PublicKey key) {
  this(auth,spool,key,null);
 }

 AmvpSignedRecoveryOriginals(MemberAuth auth,Path spool,PublicKey key,String executorId) {
  check(key instanceof EdECPublicKey ed&&"Ed25519".equals(ed.getParams().getName()),503,"CAPABILITY_NOT_VERIFIED");
  if(executorId!=null)MemberIntervals.uuid(executorId);
  this.auth=auth;
  this.spool=spool.toAbsolutePath().normalize();
  this.key=key;
  this.executorId=executorId;
 }

 @Override public AmvpProtectedRecoveryObservationVerifier.Original current(
     Identity installation,Binding binding,String sessionId,String operationId) {
  MemberIntervals.uuid(operationId);
  MemberIntervals.uuid(sessionId);
  check(installation.user()==binding.user()&&binding.executor().equals(installation.executor()),403,"FORBIDDEN_EXECUTOR");
  check(executorId==null||executorId.equals(binding.executor()),403,"FORBIDDEN_EXECUTOR");
  Path file=spool.resolve(operationId+".json");
  try(var stream=Files.newInputStream(file,StandardOpenOption.READ,LinkOption.NOFOLLOW_LINKS)) {
   byte[] bytes=stream.readNBytes(MAX_BYTES+1);
   check(bytes.length<=MAX_BYTES,409,"SOURCE_CONFLICT");
   var envelope=object(bytes);
   check(envelope.size()==2&&envelope.path("original").isTextual()&&envelope.path("signature").isTextual(),
     409,"SOURCE_CONFLICT");
   byte[] original=envelope.path("original").textValue().getBytes(StandardCharsets.UTF_8);
   byte[] signature=Base64.getDecoder().decode(envelope.path("signature").textValue());
   var verifier=Signature.getInstance("Ed25519");
   verifier.initVerify(key);
   verifier.update(original);
   check(signature.length==64&&verifier.verify(signature),409,"RELEASE_UNCONFIRMED");
   var signed=object(original);
   check("FOCURVE_EXPIRED_FOCUS_ORIGINAL_1".equals(signed.path("kind").asText())
     &&signed.path("user_id").asLong(-1)==binding.user()&&binding.executor().equals(signed.path("executor_id").asText())
     &&binding.id().equals(signed.path("owner_binding_id").asText())&&binding.epoch()==signed.path("owner_epoch").asLong(-1)
     &&sessionId.equals(signed.path("session_id").asText())&&operationId.equals(signed.path("operation_id").asText())
     &&signed.path("observation").isTextual()&&signed.path("result").isTextual()
     &&signed.path("focus_rule_ids").isArray()&&signed.path("state").isObject(),409,"SOURCE_CONFLICT");
   var ruleIds=new HashSet<Integer>();
   for(var rule:signed.path("focus_rule_ids"))
    check(rule.isIntegralNumber()&&rule.canConvertToInt()&&rule.intValue()>0&&ruleIds.add(rule.intValue()),409,"SOURCE_CONFLICT");
   String observation=signed.path("observation").textValue();
   var proof=new AmvpExpiredFocusRecovery.Released(binding,operationId,signed.path("capability_receipt_id").asText(),
     signed.path("generation").asLong(-1),signed.path("issued_sha256").asText(),signed.path("frozen_sha256").asText(),
     signed.path("receipt_id").asText(),Instant.parse(signed.path("observed_at").asText()),hash(observation),
     (ObjectNode)signed.path("state"),signed.path("focus_rules_absent").asBoolean(false),
     signed.path("runtime_rules_unchanged").asBoolean(false));
   return new AmvpProtectedRecoveryObservationVerifier.Original(observation,signed.path("result").textValue(),ruleIds,proof);
  }catch(NoSuchFileException absent) {
   return null;
  }catch(IOException | GeneralSecurityException | IllegalArgumentException | java.time.DateTimeException invalid) {
   throw new Failure(409,"RELEASE_UNCONFIRMED");
  }
 }

 private ObjectNode object(byte[] bytes)throws IOException {
  try(var parser=auth.json.getFactory().createParser(bytes)) {
   parser.enable(com.fasterxml.jackson.core.JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
   var value=auth.json.readTree(parser);
   check(value instanceof ObjectNode&&parser.nextToken()==null,409,"SOURCE_CONFLICT");
   return (ObjectNode)value;
  }
 }
}
