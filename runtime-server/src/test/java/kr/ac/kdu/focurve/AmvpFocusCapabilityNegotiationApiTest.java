package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;
import static org.junit.jupiter.api.Assertions.*;
import static kr.ac.kdu.focurve.AmvpC2AuthenticatedCapabilityBridgeTest.F;

class AmvpFocusCapabilityNegotiationApiTest {
 @Test void linkedInstallationCanObtainTheReceiptForItsExistingApproval() throws Exception {
  var source=new F();var api=api(source,true);
  assertEquals(503,api.issueFocusApproval(source.request(),source.binding.executor()).getStatusCode().value());
  source.approve();
  var issued=api.issueFocusApproval(source.request(),source.binding.executor());
  assertEquals(200,issued.getStatusCode().value());
  assertEquals(source.selection,issued.getBody());
  assertEquals(403,api.issueFocusApproval(source.request(),UUID.randomUUID().toString()).getStatusCode().value());
  assertEquals(200,api.issueFocusApproval(source.request(),source.binding.executor()).getStatusCode().value());
  assertEquals(1,source.db.writes);
 }
 private static ObjectNode offer(F source) throws Exception {
  try(var examples=AmvpFocusCapabilityNegotiationApiTest.class.getResourceAsStream("/amvp/rc2/examples.json")){
   var offer=(ObjectNode)source.auth.json.readTree(examples).path("definitions").path("CapabilityOffer").deepCopy();
   offer.put("executor_id",source.binding.executor());
   for(var feature:source.selection.path("selected_feature_ids"))
    offer.withArray("supported_feature_ids").add(feature);
   return offer;
  }
 }
 private static AmvpFocusCapabilityNegotiationApi api(F source,boolean configured){
  return api(source,configured,false);
 }
 private static AmvpFocusCapabilityNegotiationApi api(F source,boolean configured,boolean contentEnabled){
  var beans=new StaticListableBeanFactory();
  if(configured)beans.addBean("bridge",source.bridge);
  return new AmvpFocusCapabilityNegotiationApi(source.auth,beans.getBeanProvider(AmvpC2AuthenticatedCapabilityBridge.class),contentEnabled);
 }
 private static ResponseEntity<?> send(F source,AmvpFocusCapabilityNegotiationApi api,ObjectNode offer) {
  var request=source.request();request.setContent(offer.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
  return api.negotiate(request);
 }
 @Test void cap01RequiresPriorApprovalAndReturnsOnlyTheImmutableSelection() throws Exception {
  var source=new F();var api=api(source,true);var offer=offer(source);
  assertEquals(503,send(source,api,offer).getStatusCode().value());
  assertTrue(source.db.receipts.isEmpty());
  source.approve();
  var initial=send(source,api,offer);assertEquals(200,initial.getStatusCode().value());assertEquals(source.selection,initial.getBody());
  var replay=send(source,api,offer);assertEquals(200,replay.getStatusCode().value());assertEquals(initial.getBody(),replay.getBody());
  assertEquals(1,source.db.writes);assertEquals(1,source.repo.events.size());
  source.registry.revoke(source.operator,UUID.randomUUID(),source.approval.id(),1,"fixture withdrawal");
  assertEquals(503,send(source,api,offer).getStatusCode().value());
  assertEquals(1,source.db.receipts.size());
 }
 @Test void offerAndBearerMustMatchApprovalBeforeAnyReceiptWrite() throws Exception {
  var source=new F();source.approve();var api=api(source,true);
  var noToken=new MockHttpServletRequest();
  assertEquals(401,api.negotiate(noToken).getStatusCode().value());
  assertEquals(403,send(source,api,offer(source).put("executor_id",UUID.randomUUID().toString())).getStatusCode().value());
  assertEquals(503,send(source,api,offer(source).put("artifact_sha256","a".repeat(64))).getStatusCode().value());
  assertEquals(503,send(source,api,offer(source).put("negotiation_id",UUID.randomUUID().toString())).getStatusCode().value());
  var unsupported=offer(source);((ObjectNode)unsupported.path("supported")).remove("FOCUS_CONTROL");
  var rejected=send(source,api,unsupported);
  assertEquals(503,rejected.getStatusCode().value());
  assertEquals("UNSUPPORTED_CONTRACT",source.auth.json.valueToTree(rejected.getBody()).path("error").path("code").asText());
  assertEquals(503,send(source,api(source,false),offer(source)).getStatusCode().value());
  assertTrue(source.db.receipts.isEmpty());assertEquals(0,source.db.writes);
 }
 @Test void contentOfferRequiresOnePriorApprovalForBothStreams() throws Exception {
  var source=new F(true,true,true,selection->{
   ((ObjectNode)selection.path("selected")).remove("FOCUS_CONTROL");
   selection.putArray("selected_feature_ids").add("YT-09");
  });
  var api=api(source,true,true);
  var contentOffer=offer(source);
  ((ObjectNode)contentOffer.path("supported")).remove("FOCUS_CONTROL");

  assertEquals(503,send(source,api,contentOffer).getStatusCode().value());
  assertTrue(source.db.receipts.isEmpty());
  source.approve();
  assertEquals(503,send(source,api(source,true,false),contentOffer).getStatusCode().value());

  var unsupported=contentOffer.deepCopy();
  unsupported.putArray("supported_feature_ids");
  assertEquals(503,send(source,api,unsupported).getStatusCode().value());
  assertEquals(503,send(source,api,contentOffer.deepCopy().put("artifact_sha256","a".repeat(64))).getStatusCode().value());
  assertTrue(source.db.receipts.isEmpty());

  var issued=send(source,api,contentOffer);
  assertEquals(200,issued.getStatusCode().value());
  assertEquals(source.selection,issued.getBody());
  assertEquals(source.selection,source.bridge.readVerified(source.request(),UUID.fromString(source.binding.executor()),"RUNTIME_POLICY"));
  assertEquals(source.selection,source.bridge.readVerified(source.request(),UUID.fromString(source.binding.executor()),"ADDITIONAL_CONTENT"));
  assertEquals(200,send(source,api,contentOffer).getStatusCode().value());
  assertEquals(1,source.db.writes);

  source.registry.revoke(source.operator,UUID.randomUUID(),source.approval.id(),1,"fixture withdrawal");
  assertEquals(503,send(source,api,contentOffer).getStatusCode().value());
  assertEquals(1,source.db.writes);
 }

 @Test void protectedGrayscaleEnrollmentUsesTheExactLinkedInstallation() throws Exception {
  var source=new F();
  var extensionId="a".repeat(32);
  var auth=new MemberAuth(source.db,source.auth.json,source.auth.origin,
    java.util.Base64.getEncoder().encodeToString(new byte[32]),"chrome-extension://"+extensionId+"/popup/popup.html");
  var files=auth.json.createArrayNode().add(auth.obj("path","manifest.json","sha256","1".repeat(64)));
  var artifact=auth.obj("extension_id",extensionId,"version","1","files",files);
  var artifactHash=MemberAuth.hash(AdditionalConfigContract.canonical(artifact));
  artifact.put("sha256",artifactHash);
  var selection=source.selection.deepCopy().put("verified_artifact_sha256",artifactHash);
  selection.putObject("selected").put("RUNTIME_POLICY","AMVP_RUNTIME_PACKAGE_1").put("ADDITIONAL_CONTENT","AMVP_CONTENT_2");
  selection.putArray("selected_feature_ids").add("YT-09");
  var evidence=AdditionalConfigContract.canonical(auth.obj("artifact",artifact,"license",auth.obj("source","fixture"),
    "profiles",auth.obj("YT-09",auth.obj("id","fixture"))));
  var approval=new AmvpC2Registry.Approval(source.approval.id(),source.binding,
    AdditionalConfigContract.canonical(selection),evidence,source.approval.notBefore(),source.approval.expiresAt());
  var enrollment=new AmvpC2Registry.Enrollment(UUID.randomUUID(),"fixture release",approval);
  var registry=new AmvpC2Registry(auth,source.repo,source.time,null,null,null,null,java.util.Set.of(artifactHash));
  assertThrows(AmvpC2Registry.Rejected.class,()->registry.withGrayscaleEnrollment(enrollment,"f".repeat(64)));
  registry.withGrayscaleEnrollment(enrollment,MemberAuth.hash(evidence));
  var bridge=new AmvpC2AuthenticatedCapabilityBridge(auth,registry,source.time);
  var offer=offer(source).put("artifact_sha256",artifactHash);
  offer.putObject("supported").putArray("RUNTIME_POLICY").add("AMVP_RUNTIME_PACKAGE_1");
  ((ObjectNode)offer.path("supported")).putArray("ADDITIONAL_CONTENT").add("AMVP_CONTENT_2");
  offer.putArray("supported_feature_ids").add("YT-09");

  assertThrows(MemberAuth.Failure.class,()->bridge.negotiatePreparedContent(source.request(),
    offer.deepCopy().put("artifact_sha256","2".repeat(64))));
  assertTrue(source.repo.approvals.isEmpty());
  assertEquals(selection,bridge.negotiatePreparedContent(source.request(),offer));
  assertEquals(selection,bridge.negotiatePreparedContent(source.request(),offer));
  assertEquals(1,source.repo.events.size());
  assertEquals(1,source.db.writes);
  assertThrows(AmvpC2Registry.Rejected.class,()->bridge.readVerified(source.request(),UUID.fromString(source.binding.executor()),"FOCUS_CONTROL"));
 }
}
