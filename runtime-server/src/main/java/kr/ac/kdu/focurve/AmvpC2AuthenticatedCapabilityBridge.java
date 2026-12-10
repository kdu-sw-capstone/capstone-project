package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Clock;
import java.util.*;
import static kr.ac.kdu.focurve.MemberAuth.*;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.*;

/** Private composition behind the explicitly configured C2 registry.
 * E authenticates this member/installation only. The separate registry must already
 * hold an authenticated approval; reads never create a Receipt or approval.
 * The registry/writer/profile verifier and SQL proposal remain separate prerequisites.
 */
final class AmvpC2AuthenticatedCapabilityBridge {
 private final MemberAuth auth;private final AmvpC2Registry registry;private final Clock clock;
 AmvpC2AuthenticatedCapabilityBridge(MemberAuth auth,AmvpC2Registry registry,Clock clock){
  this.auth=Objects.requireNonNull(auth);this.registry=Objects.requireNonNull(registry);this.clock=Objects.requireNonNull(clock);
 }
 ObjectNode readVerified(HttpServletRequest request,UUID executor,String stream){return access(request,executor,stream,false,null);}
 /** Persists a Receipt, enrolling a preapproved installation on explicit focus issuance. */
 ObjectNode recordAutomaticGrayscale(HttpServletRequest request,UUID executor){
  return registry.withCapabilityTransaction(auth,true,authority->{
   var principal=authenticate(request,executor);
   var support=new AmvpBridgeSupport(auth,authority);
   var binding=support.binding(principal,executor.toString(),true);
   var selected=registry.prepareAutomaticGrayscale(principal,binding);
   check(selected!=null,503,"CAPABILITY_NOT_VERIFIED");
   check(principal.equals(authenticate(request,executor)),401,"UNAUTHENTICATED");
   check(support.binding(principal,executor.toString(),false).equals(binding),409,"STALE_OWNER");
   return selected;
  });
 }
 ObjectNode recordVerified(HttpServletRequest request,UUID executor,String stream){return access(request,executor,stream,true,null);}
 /** CAP-01 produces only the exact selection already qualified by the current
  * C2 approval. An installation offer never selects or verifies itself. */
 ObjectNode negotiatePreparedFocus(HttpServletRequest request,ObjectNode supplied){
  Objects.requireNonNull(request);
  var offer=Objects.requireNonNull(supplied).deepCopy();
  new AdditionalConfigContract(auth.json).validate("CapabilityOffer",offer);
  var executor=UUID.fromString(offer.path("executor_id").textValue());
  return registry.withCapabilityTransaction(auth,true,authority->{
   var original=authenticate(request,executor);
   var support=new AmvpBridgeSupport(auth,authority);
   var binding=support.binding(original,executor.toString(),true);
   var exactApproval=registry.verifiedFocusApproval(original,binding);
   var approved=authority.verifiedSelection(original,binding,"FOCUS_CONTROL");
   check(approved!=null&&offer.path("negotiation_id").equals(approved.path("negotiation_id"))
     &&offer.path("artifact_sha256").equals(approved.path("verified_artifact_sha256")),503,"CAPABILITY_NOT_VERIFIED");
   verifyOffer(offer,approved);
   var receipts=new AmvpPreparedCapabilitySource(auth,authority,clock);
   check(receipts.recordVerified(original,binding,"FOCUS_CONTROL").equals(approved),503,"CAPABILITY_NOT_VERIFIED");
   check(original.equals(authenticate(request,executor)),401,"UNAUTHENTICATED");
   check(support.binding(original,executor.toString(),false).equals(binding),409,"STALE_OWNER");
   var current=receipts.verifiedSelection(original,binding,"FOCUS_CONTROL");
   check(current.equals(approved),503,"CAPABILITY_NOT_VERIFIED");
   check(exactApproval.equals(registry.verifiedFocusApproval(original,binding)),503,"CAPABILITY_NOT_VERIFIED");
   return current;
  });
 }

 /** A content-only offer can enroll a Receipt for the exact prior approval.
  * The two streams must refer to the same live approval, not two selections
  * joined by the client. This does not issue an approval or qualify a profile.
  */
 ObjectNode negotiatePreparedContent(HttpServletRequest request,ObjectNode supplied){
  Objects.requireNonNull(request);
  var offer=Objects.requireNonNull(supplied).deepCopy();
  new AdditionalConfigContract(auth.json).validate("CapabilityOffer",offer);
  check(offer.path("supported").has("RUNTIME_POLICY")&&offer.path("supported").has("ADDITIONAL_CONTENT"),
   503,"UNSUPPORTED_CONTRACT");
  var executor=UUID.fromString(offer.path("executor_id").textValue());
  return registry.withCapabilityTransaction(auth,true,authority->{
   var principal=authenticate(request,executor);
   var support=new AmvpBridgeSupport(auth,authority);
   var binding=support.binding(principal,executor.toString(),true);
   registry.enrollGrayscale(binding,offer);
   var approval=registry.verifiedApproval(principal,binding,"RUNTIME_POLICY");
   check(approval.equals(registry.verifiedApproval(principal,binding,"ADDITIONAL_CONTENT")),503,"CAPABILITY_NOT_VERIFIED");
   var approved=authority.verifiedSelection(principal,binding,"RUNTIME_POLICY");
   check(approved!=null&&offer.path("negotiation_id").equals(approved.path("negotiation_id"))
     &&offer.path("artifact_sha256").equals(approved.path("verified_artifact_sha256")),503,"CAPABILITY_NOT_VERIFIED");
   verifyOffer(offer,approved);
   var receipts=new AmvpPreparedCapabilitySource(auth,authority,clock);
   check(receipts.recordVerified(principal,binding,"RUNTIME_POLICY").equals(approved),503,"CAPABILITY_NOT_VERIFIED");
   check(principal.equals(authenticate(request,executor)),401,"UNAUTHENTICATED");
   check(support.binding(principal,executor.toString(),false).equals(binding),409,"STALE_OWNER");
   var current=receipts.verifiedSelection(principal,binding,"ADDITIONAL_CONTENT");
   check(current.equals(approved)
     &&approval.equals(registry.verifiedApproval(principal,binding,"RUNTIME_POLICY"))
     &&approval.equals(registry.verifiedApproval(principal,binding,"ADDITIONAL_CONTENT")),503,"CAPABILITY_NOT_VERIFIED");
   registry.initializeGrayscaleTimezone(binding,approval);
   return current;
  });
 }
 private static void verifyOffer(ObjectNode offer,ObjectNode approved){
  for(var entry:approved.path("selected").properties())
   check(contains(offer.path("supported").path(entry.getKey()),entry.getValue()),503,"UNSUPPORTED_CONTRACT");
  for(var feature:approved.path("selected_feature_ids"))
   check(contains(offer.path("supported_feature_ids"),feature),503,"UNSUPPORTED_CONTRACT");
 }
 private static boolean contains(com.fasterxml.jackson.databind.JsonNode list,com.fasterxml.jackson.databind.JsonNode item){
  for(var value:list)if(value.equals(item))return true;
  return false;
 }
 void verifyContentProfiles(HttpServletRequest request,UUID executor,ObjectNode supplied){
  // Freeze caller input before transaction/auth/profile callbacks. No model or policy rewrite.
  var content=Objects.requireNonNull(supplied).deepCopy();access(request,executor,"ADDITIONAL_CONTENT",false,content);
 }
 /** Read-only authenticated originals for an inactive Core importer; no ref or authority issuance. */
 AmvpC2Registry.VerifiedContentOriginals readContentOriginals(HttpServletRequest request,UUID executor,ObjectNode supplied){
  Objects.requireNonNull(request);Objects.requireNonNull(executor);var content=Objects.requireNonNull(supplied).deepCopy();
  return registry.withCapabilityTransaction(auth,false,authority->{
   var original=authenticate(request,executor);var support=new AmvpBridgeSupport(auth,authority);
   var binding=support.binding(original,executor.toString(),false);
   var receipts=new AmvpPreparedCapabilitySource(auth,authority,clock);
   var selected=receipts.verifiedSelection(original,binding,"ADDITIONAL_CONTENT");
   var originals=registry.verifiedContentOriginals(original,binding,content,selected);
   var current=receipts.verifiedSelection(original,binding,"ADDITIONAL_CONTENT");
   check(AdditionalConfigContract.canonical(current).equals(AdditionalConfigContract.canonical(selected)),503,"CAPABILITY_NOT_VERIFIED");
   check(original.equals(authenticate(request,executor)),401,"UNAUTHENTICATED");
   check(support.binding(original,executor.toString(),false).equals(binding),409,"STALE_OWNER");
   // Final token/owner callbacks cannot substitute an equal selection at a new registry revision.
   registry.verifyContentOriginalsCurrent(original,binding,originals);return originals;
  });
 }
 private Identity authenticate(HttpServletRequest request,UUID executor){
  transaction();AdditionalConfigApi.normalChannel(auth);
  String bearer=request.getHeader("Authorization");
  check(bearer!=null&&bearer.startsWith("Bearer ")&&!bearer.substring(7).isBlank(),401,"UNAUTHENTICATED");
  var p=auth.identity(request,false);check(p.executor()!=null&&p.executor().equals(executor.toString()),403,"FORBIDDEN_EXECUTOR");return p;
 }
 private ObjectNode access(HttpServletRequest request,UUID executor,String stream,boolean persist,ObjectNode content){
  Objects.requireNonNull(request);Objects.requireNonNull(executor);
  check(Set.of("RUNTIME_POLICY","ADDITIONAL_CONTENT","FOCUS_CONTROL").contains(stream),422,"VALIDATION_FAILED");
  return registry.withCapabilityTransaction(auth,persist,authority->{
   var original=authenticate(request,executor);var support=new AmvpBridgeSupport(auth,authority);
   var binding=support.binding(original,executor.toString(),persist);
   if(persist&&stream.equals("FOCUS_CONTROL"))registry.enroll(binding);
   var focusApproval=stream.equals("FOCUS_CONTROL")?registry.verifiedFocusApproval(original,binding):null;
   var receipts=new AmvpPreparedCapabilitySource(auth,authority,clock);
   var selected=persist?receipts.recordVerified(original,binding,stream):receipts.verifiedSelection(original,binding,stream);
   if(content!=null)new AmvpBridgeSupport(auth,receipts).content(binding,content,selected);
   // Revalidation only: a read never invokes recordVerified or repairs prior rows.
   var current=receipts.verifiedSelection(original,binding,stream);
   check(AdditionalConfigContract.canonical(current).equals(AdditionalConfigContract.canonical(selected)),503,"CAPABILITY_NOT_VERIFIED");
   check(original.equals(authenticate(request,executor)),401,"UNAUTHENTICATED");
   check(support.binding(original,executor.toString(),false).equals(binding),409,"STALE_OWNER");
   if(focusApproval!=null)
    check(focusApproval.equals(registry.verifiedFocusApproval(original,binding)),503,"CAPABILITY_NOT_VERIFIED");
   if(persist&&focusApproval!=null)registry.registerRecoveryAfterCommit(original,binding);
   return current.deepCopy();
  });
 }
}
