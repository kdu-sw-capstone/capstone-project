package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import java.time.Instant;
import java.util.Set;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.Binding;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Compares an upload with independent, installation-bound recovery evidence. */
final class AmvpProtectedRecoveryObservationVerifier implements AmvpExpiredFocusRecoveryApi.ObservationVerifier {
 interface Originals {
  Original current(Identity installation,Binding binding,String sessionId,String operationId);
 }

 record Original(String observation,String result,Set<Integer> focusRuleIds,
                 AmvpExpiredFocusRecovery.Released proof) {
  Original {
   focusRuleIds=Set.copyOf(focusRuleIds);
  }
 }

 private static final Set<String> SCOPE=Set.of("session_id","executor_id","owner_binding_id",
   "owner_epoch","focus_generation","obligation_id","recovery_operation_id","observed_at");
 private final MemberAuth auth;
 private final Originals originals;

 AmvpProtectedRecoveryObservationVerifier(MemberAuth auth,Originals originals) {
  this.auth=auth;
  this.originals=originals;
 }

 @Override public AmvpExpiredFocusRecovery.Released verify(Identity installation,Binding binding,
   String sessionId,String operationId,String observation,String result) {
  check(installation.user()==binding.user()&&binding.executor().equals(installation.executor()),403,"FORBIDDEN_EXECUTOR");
  var original=originals.current(installation,binding,sessionId,operationId);
  check(original!=null&&observation.equals(original.observation())&&result.equals(original.result()),
    409,"RELEASE_UNCONFIRMED");
  try {
   JsonNode observed=auth.json.readTree(observation), report=auth.json.readTree(result);
   var proof=original.proof();
   check(proof!=null&&binding.equals(proof.binding())&&operationId.equals(proof.operationId())
     &&proof.focusRulesAbsent()&&proof.runtimeRulesUnchanged()
     &&"1".equals(report.path("version").asText())
     &&"FOCUS_SESSION_RELEASE_CONFIRMED".equals(report.path("kind").asText())
     &&SCOPE.stream().allMatch(field->report.hasNonNull(field)&&report.path(field).equals(observed.path(field)))
     &&sessionId.equals(report.path("session_id").asText())&&operationId.equals(report.path("recovery_operation_id").asText())
     &&binding.executor().equals(report.path("executor_id").asText())
     &&binding.id().equals(report.path("owner_binding_id").asText())
     &&binding.epoch()==report.path("owner_epoch").asLong(-1)
     &&proof.generation()==report.path("focus_generation").asLong(-1)
     &&Instant.parse(report.path("observed_at").asText()).equals(proof.observedAt())
     &&hash(observation).equals(proof.evidenceSha256()),409,"SOURCE_CONFLICT");
   var remaining=observed.path("observed_session_rule_ids");
   check(remaining.isArray(),409,"SOURCE_CONFLICT");
   int previous=0;
   for(var rule:remaining) {
    check(rule.isIntegralNumber()&&rule.canConvertToInt()&&rule.intValue()>previous
      &&!original.focusRuleIds().contains(rule.intValue()),409,"RELEASE_UNCONFIRMED");
    previous=rule.intValue();
   }
   return proof;
  } catch(java.io.IOException | java.time.DateTimeException invalid) {
   throw new Failure(409,"SOURCE_CONFLICT");
  }
 }
}
