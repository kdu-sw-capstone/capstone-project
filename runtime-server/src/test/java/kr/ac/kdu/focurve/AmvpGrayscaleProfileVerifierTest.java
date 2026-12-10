package kr.ac.kdu.focurve;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static kr.ac.kdu.focurve.AmvpC2AuthenticatedCapabilityBridgeTest.F;
import static kr.ac.kdu.focurve.MemberAuth.hash;

class AmvpGrayscaleProfileVerifierTest {
 @Test void installedUrlProfilesRequireTheirPinnedCatalogAndDoNotAuthorizeBlur() throws Exception {
  var fixture=new F();
  var selection=fixture.selection.deepCopy();
  selection.putArray("selected_feature_ids").add("YT-09");
  var source=fixture.auth.obj("source",AmvpGrayscaleProfileVerifier.URL_RESTRICTIONS_SOURCE);
  var evidence=fixture.auth.obj("artifact",fixture.auth.obj("sha256",selection.path("verified_artifact_sha256")),
    "profiles",fixture.auth.obj("YT-09",fixture.auth.obj("ref","profile"),"KEYWORD_URL",source,"ADULT_DOMAINS",source));
  var raw=AdditionalConfigContract.canonical(evidence);
  var verifier=new AmvpGrayscaleProfileVerifier(fixture.auth,hash(raw));
  var content=fixture.auth.obj("keyword",fixture.auth.obj("enabled",true),"adult",fixture.auth.obj("enabled",true,
    "artifact_id",AmvpGrayscaleProfileVerifier.ADULT_CATALOG_ID,
    "artifact_sha256",AmvpGrayscaleProfileVerifier.ADULT_CATALOG_SHA256));
  assertDoesNotThrow(()->verifier.verify(fixture.binding,content,selection,raw));

  var wrongCatalog=content.deepCopy();
  wrongCatalog.withObject("/adult").put("artifact_sha256","a".repeat(64));
  assertThrows(AmvpC2Registry.Rejected.class,()->verifier.verify(fixture.binding,wrongCatalog,selection,raw));
  content.putObject("blur").put("enabled",true);
  assertThrows(AmvpC2Registry.Rejected.class,()->verifier.verify(fixture.binding,content,selection,raw));
 }

 @Test void onlyPinnedEvidenceForThisInstallationAndGrayscaleQualifies() throws Exception {
  var fixture=new F();
  var selection=fixture.selection.deepCopy();
  selection.putArray("selected_feature_ids").add("YT-09");
  var evidence=fixture.auth.obj("artifact",fixture.auth.obj("sha256",selection.path("verified_artifact_sha256")),
    "license",fixture.auth.obj("ref","test-license"),
    "profiles",fixture.auth.obj("YT-09",fixture.auth.obj("ref","test-profile")));
  var raw=AdditionalConfigContract.canonical(evidence);
  var verifier=new AmvpGrayscaleProfileVerifier(fixture.auth,hash(raw));
  var content=fixture.auth.obj("kind","CONTENT","features",java.util.List.of(
    fixture.auth.obj("feature_id","YT-09","enabled",true,"required",true)));
  assertDoesNotThrow(()->verifier.verify(fixture.binding,content,selection,raw));

  assertThrows(AmvpC2Registry.Rejected.class,()->verifier.verify(fixture.binding,content,selection,raw+" "));
  assertThrows(AmvpC2Registry.Rejected.class,()->verifier.verify(fixture.binding,content,
    selection.deepCopy().put("owner_epoch",fixture.binding.epoch()+1),raw));
  assertThrows(AmvpC2Registry.Rejected.class,()->verifier.verify(fixture.binding,content,
    selection.deepCopy().put("verified_artifact_sha256","a".repeat(64)),raw));
  var other=content.deepCopy();
  other.withArray("features").add(fixture.auth.obj("feature_id","IG-06","enabled",true,"required",true));
  assertThrows(AmvpC2Registry.Rejected.class,()->verifier.verify(fixture.binding,other,selection,raw));
  var keyword=content.deepCopy();
  keyword.putObject("keyword").put("enabled",true);
  assertThrows(AmvpC2Registry.Rejected.class,()->verifier.verify(fixture.binding,keyword,selection,raw));
  assertThrows(IllegalArgumentException.class,()->new AmvpGrayscaleProfileVerifier(fixture.auth,"not-a-hash"));
 }
}
