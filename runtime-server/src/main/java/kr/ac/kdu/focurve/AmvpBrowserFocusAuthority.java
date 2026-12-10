package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Clock;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.*;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Authority for the authenticated, site-only Chrome completion route. */
final class AmvpBrowserFocusAuthority implements AmvpCadenceControl.Authority {
 private final AmvpBridgeSupport support;
 private final AmvpFocusPreparationStore preparations;

 AmvpBrowserFocusAuthority(MemberAuth auth,CapabilitySource capabilities,Clock clock){
  support=new AmvpBridgeSupport(auth,capabilities);
  preparations=new AmvpFocusPreparationStore(auth,clock);
 }

 @Override public void reserveStart(Identity principal,Binding binding,ObjectNode frozen){
  check(principal.user()==binding.user()&&(principal.executor()==null||binding.executor().equals(principal.executor())),403,"FORBIDDEN_EXECUTOR");
  check(frozen.path("attachment").isNull(),422,"UNSUPPORTED_POLICY");
  preparations.reserve(binding,support.capability(principal,binding,"FOCUS_CONTROL"),frozen);
 }

 @Override public AmvpCadenceControl.Bootstrap inspect(Identity principal,Binding binding,ObjectNode frozen){
  var selection=support.capability(principal,binding,"FOCUS_CONTROL");
  var ref=frozen.path("focus_ref");
  var session=ref.path("session_id").asText();
  var preparation=preparations.readForAuthority(binding,selection,session);
  var ready=support.auth.one("""
    SELECT ready_operation_id,writer_fence_id FROM amvp_focus_preparations
    WHERE session_uuid=? AND generation=?
    """,session,preparation.path("generation").asLong());
  check(ready!=null&&ready.get("ready_operation_id")!=null&&ready.get("writer_fence_id")!=null,
    503,"CAPABILITY_NOT_VERIFIED");
  check(frozen.path("attachment").isNull()&&hash(AdditionalConfigContract.canonical(frozen))
    .equals(preparation.path("frozen_sha256").asText()),409,"SOURCE_CONFLICT");
  var state=support.auth.obj("operation_id",ready.get("ready_operation_id"),"focus_ref",ref,"state","STARTING",
    "confirmed_ms",0,"remaining_ms",frozen.path("cadence").path("focus_minutes").asLong()*60000,
    "runtime_policy_unchanged",true,"last_error_code",null);
  return new AmvpCadenceControl.Bootstrap(preparation.path("generation").asLong(),state);
 }

 @Override public void verify(Identity principal,Binding binding,ObjectNode issued,ObjectNode frozen,
                              AmvpCadenceControl.Receipt receipt){
  check(binding.executor().equals(principal.executor())&&binding.user()==principal.user(),403,"FORBIDDEN_EXECUTOR");
  check(receipt.chromeOperation()!=null,409,"RELEASE_UNCONFIRMED");
  var prepared=inspect(principal,binding,frozen);
  var completion=AmvpChromeFocusCompletion.decode(support.contract,receipt.chromeOperation(),issued,frozen);
  check(prepared.generation()==receipt.generation()&&completion.generation()==receipt.generation()
    &&completion.receiptId().equals(receipt.id())&&completion.observedAt().equals(receipt.observedAt())
    &&completion.evidenceHash().equals(receipt.evidenceSha())&&completion.state().equals(receipt.state()),
    409,"SOURCE_CONFLICT");
 }
}
