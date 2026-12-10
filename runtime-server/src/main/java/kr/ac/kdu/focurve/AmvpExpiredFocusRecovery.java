package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Instant;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.*;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Internal verification candidate for an existing END, scoped to its historical generation. */
final class AmvpExpiredFocusRecovery {
 record Released(Binding binding,String operationId,String capabilityReceiptId,long generation,
                 String issuedSha256,String frozenSha256,String receiptId,Instant observedAt,String evidenceSha256,
                 ObjectNode state,boolean focusRulesAbsent,boolean runtimeRulesUnchanged) {}

 static void verify(Identity principal,Binding binding,ObjectNode issued,ObjectNode frozen,
                    AmvpCadenceControl.Receipt receipt,Released released,Instant now) {
  check(principal.user()==binding.user()&&binding.executor().equals(principal.executor()),
    403,"FORBIDDEN_EXECUTOR");
  var command=issued.path("command");
  var operation=command.path("operation_id");
  var ref=frozen.path("focus_ref");
  var expiry=Instant.parse(issued.path("execute_before").asText());
  check("END".equals(command.path("action").asText())&&!expiry.isAfter(now)&&released!=null,
    409,"RELEASE_UNCONFIRMED");
  check(binding.equals(released.binding())&&binding.id().equals(issued.path("owner_binding_id").asText())
    &&binding.executor().equals(issued.path("executor_id").asText())
    &&binding.epoch()==issued.path("owner_epoch").asLong(-1)&&operation.isTextual()
    &&operation.asText().equals(released.operationId())&&issued.path("capability_receipt_id").isTextual()
    &&issued.path("capability_receipt_id").asText().equals(released.capabilityReceiptId())
    &&released.generation()>0&&released.generation()==receipt.generation()
    &&sha(issued).equals(released.issuedSha256())&&sha(frozen).equals(released.frozenSha256())
    &&receipt.id().equals(released.receiptId())&&frozen.equals(receipt.frozen())&&ref.equals(command.path("focus_ref"))
    &&ref.equals(receipt.state().path("focus_ref"))&&operation.equals(receipt.state().path("operation_id")),
    409,"SOURCE_CONFLICT");
  check(released.observedAt()!=null&&released.observedAt().isAfter(expiry)&&!released.observedAt().isAfter(now)
    &&released.observedAt().equals(receipt.observedAt())&&receipt.evidenceSha()!=null
    &&receipt.evidenceSha().matches("[a-f0-9]{64}")&&receipt.evidenceSha().equals(released.evidenceSha256())
    &&"ENDED".equals(receipt.state().path("state").asText())&&receipt.state().equals(released.state())
    &&receipt.state().path("runtime_policy_unchanged").asBoolean(false)
    &&released.focusRulesAbsent()&&released.runtimeRulesUnchanged(),409,"RELEASE_UNCONFIRMED");
 }

 private static String sha(ObjectNode value) {
  return hash(AdditionalConfigContract.canonical(value));
 }
}
