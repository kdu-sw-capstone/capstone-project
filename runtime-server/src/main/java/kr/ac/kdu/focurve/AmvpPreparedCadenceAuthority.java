package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Clock;
import java.time.Instant;
import java.util.Objects;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.*;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Adopts independently verified originals for the current active authority.
 * Cleanup/recovery after expiry or retirement is outside this verifier, even
 * when the earlier command was END. No producer or transport is registered. */
final class AmvpPreparedCadenceAuthority implements AmvpCadenceControl.Authority {
 record Prepared(Binding binding,String capabilityReceiptId,String frozenSha256,
                 long generation,Instant expiresAt,ObjectNode initialState) {}
 record Observation(Binding binding,String capabilityReceiptId,String issuedSha256,
                    String receiptId,long generation,Instant observedAt,
                    String evidenceSha256,ObjectNode state) {}

 interface ProtectedSource {
  // Implementations that issue preparation records do so under the same
  // transaction and writer fence as the subsequent current() check.
  default void prepareStart(Binding binding,String capabilityReceiptId,ObjectNode frozen,
                            AmvpFocusPreparationStore.Issued issued) {}
  // Returns proof obtained under the independent writer/owner fence. A retired
  // generation or unavailable producer must return no proof.
  Prepared current(Binding binding,String sessionId);
  // Reads an independently authenticated Core observation for this operation.
  // The inbound completion and legacy session projection are not originals.
  Observation observed(Binding binding,String sessionId,String operationId);
 }

 private final AmvpBridgeSupport support;
 private final ProtectedSource source;
 private final Clock clock;
 private final AmvpFocusPreparationStore preparations;

 AmvpPreparedCadenceAuthority(AmvpBridgeSupport support,ProtectedSource source,Clock clock) {
  this(support,source,clock,null);
 }

 AmvpPreparedCadenceAuthority(AmvpBridgeSupport support,ProtectedSource source,Clock clock,
                              AmvpFocusPreparationStore preparations) {
  this.support=Objects.requireNonNull(support);
  this.source=Objects.requireNonNull(source);
  this.clock=Objects.requireNonNull(clock);
  this.preparations=preparations;
 }

 private Prepared prepared(Identity principal,Binding binding,ObjectNode frozen) {
  check(principal.user()==binding.user()&&(principal.executor()==null||principal.executor().equals(binding.executor())),
    403,"FORBIDDEN_EXECUTOR");
  var selected=support.capability(principal,binding,"FOCUS_CONTROL");
  var ref=frozen.path("focus_ref");
  var value=source.current(binding,ref.path("session_id").asText());
  check(value!=null&&value.initialState()!=null&&value.expiresAt()!=null&&value.expiresAt().isAfter(clock.instant()),
    503,"CAPABILITY_NOT_VERIFIED");
  check(binding.equals(value.binding())&&value.capabilityReceiptId()!=null
    &&value.capabilityReceiptId().equals(selected.path("capability_receipt_id").textValue()),
    409,"STALE_OWNER");
  var state=value.initialState().deepCopy();
  check(value.generation()>0&&value.generation()<=AdditionalConfigContract.MAX_VERSION
    &&sha(frozen).equals(value.frozenSha256())&&ref.equals(state.path("focus_ref")),409,"SOURCE_CONFLICT");
  return new Prepared(binding,value.capabilityReceiptId(),value.frozenSha256(),value.generation(),value.expiresAt(),state);
 }

 @Override public void prepareStart(Identity principal,Binding binding,ObjectNode frozen) {
  check(principal.executor()==null&&principal.user()==binding.user(),403,"FORBIDDEN_EXECUTOR");
  var selection=support.capability(principal,binding,"FOCUS_CONTROL");
  var issued=preparations==null?null:preparations.reserve(binding,selection,frozen);
  source.prepareStart(binding,selection.path("capability_receipt_id").textValue(),frozen.deepCopy(),issued);
  if(issued!=null){
   var original=prepared(principal,binding,frozen);
   check(issued.generation()==original.generation()&&!original.expiresAt().isAfter(issued.expiresAt()),
     409,"SOURCE_CONFLICT");
  }
 }

 @Override public void reserveStart(Identity principal,Binding binding,ObjectNode frozen) {
  check(principal.executor()==null&&principal.user()==binding.user(),403,"FORBIDDEN_EXECUTOR");
  check(preparations!=null,503,"CAPABILITY_NOT_VERIFIED");
  preparations.reserve(binding,support.capability(principal,binding,"FOCUS_CONTROL"),frozen);
 }

 @Override public AmvpCadenceControl.Bootstrap inspect(Identity principal,Binding binding,ObjectNode frozen) {
  var proof=prepared(principal,binding,frozen);
  return new AmvpCadenceControl.Bootstrap(proof.generation(),proof.initialState());
 }

 @Override public void verify(Identity principal,Binding binding,ObjectNode issued,ObjectNode frozen,
                             AmvpCadenceControl.Receipt receipt) {
  var proof=prepared(principal,binding,frozen);
  var command=issued.path("command");
  check(principal.executor()!=null&&proof.generation()==receipt.generation()
    &&sameScope(issued,binding,proof)&&Objects.equals(receipt.frozen(),frozen)
    &&command.path("focus_ref").equals(frozen.path("focus_ref")),409,"SOURCE_CONFLICT");
  var observation=source.observed(binding,command.path("focus_ref").path("session_id").asText(),
    command.path("operation_id").asText());
  check(observation!=null,503,"CAPABILITY_NOT_VERIFIED");
  check(binding.equals(observation.binding())&&proof.capabilityReceiptId().equals(observation.capabilityReceiptId())
    &&proof.generation()==observation.generation()&&sha(issued).equals(observation.issuedSha256())
    &&receipt.id().equals(observation.receiptId())&&receipt.observedAt().equals(observation.observedAt())
    &&receipt.evidenceSha().equals(observation.evidenceSha256())&&receipt.state().equals(observation.state()),
    409,"SOURCE_CONFLICT");
  check(proof.equals(prepared(principal,binding,frozen)),409,"STALE_OWNER");
 }

 private static boolean sameScope(ObjectNode issued,Binding binding,Prepared proof) {
  return binding.id().equals(issued.path("owner_binding_id").asText())
    &&binding.executor().equals(issued.path("executor_id").asText())
    &&binding.epoch()==issued.path("owner_epoch").asLong(-1)
    &&proof.capabilityReceiptId().equals(issued.path("capability_receipt_id").asText());
 }

 private static String sha(ObjectNode value) {
  return hash(AdditionalConfigContract.canonical(value));
 }
}
