package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.IOException;
import java.util.Objects;
import static kr.ac.kdu.focurve.AmvpC2Registry.deny;

/** Qualifies only the grayscale evidence pinned by the protected server configuration. */
final class AmvpGrayscaleProfileVerifier implements AmvpC2Registry.Profiles {
 static final java.util.Set<String> INTERNAL_IDS=java.util.Set.of("IG-01","IG-02","IG-03","IG-04","IG-05","IG-06",
  "YT-02","YT-03","YT-04","YT-05","YT-06","YT-07","YT-08","YT-10");
 static final String URL_RESTRICTIONS_SOURCE="integration/always-url-restrictions.mjs";
 static final String ADULT_CATALOG_ID="b2778100-0b3c-4f32-9f2c-20d265e357f5";
 static final String ADULT_CATALOG_SHA256="c5de1cc649bb9fa70ab6318aca0ac9c81474b20265057070cffda90d4af6c10c";
 static final String BLUR_MODEL_ID="df62161f-b36f-490e-8557-6ad24a41190a";
 static final String BLUR_MODEL_SHA256="165d7f82de78b0bcc608e91b47d4b6b3c1b71c9731fa953705e8161207b3eb8a";
 static final String BLUR_SOURCE="models/sensitive-image/inference.js";
 private final MemberAuth auth;
 private final String evidenceSha256;

 AmvpGrayscaleProfileVerifier(MemberAuth auth,String evidenceSha256){
  this.auth=Objects.requireNonNull(auth);
  if(evidenceSha256==null||!evidenceSha256.matches("[a-f0-9]{64}"))
   throw new IllegalArgumentException("C2_GRAYSCALE_EVIDENCE_DIGEST_INVALID");
  this.evidenceSha256=evidenceSha256;
 }

 @Override public void verify(AmvpBridgeSupport.Binding binding,JsonNode content,ObjectNode selection,
   String approvalEvidence){
  if(approvalEvidence==null||!evidenceSha256.equals(MemberAuth.hash(approvalEvidence))
    ||!binding.id().equals(selection.path("owner_binding_id").asText())
    ||!binding.executor().equals(selection.path("executor_id").asText())
    ||binding.epoch()!=selection.path("owner_epoch").asLong()
    ||!"AMVP_CONTENT_2".equals(selection.path("selected").path("ADDITIONAL_CONTENT").asText()))
   throw deny("C2_PROFILE_UNCONFIRMED");
  try{
   var evidence=auth.json.readTree(approvalEvidence);
   var profiles=evidence.path("profiles");
   var blur=content.path("blur");
   if(blur.path("enabled").asBoolean()&&(
     !BLUR_SOURCE.equals(profiles.path("SENSITIVE_IMAGE_BLUR").path("source").asText())
     ||!BLUR_MODEL_ID.equals(blur.path("model_profile_id").asText())
     ||!BLUR_MODEL_SHA256.equals(blur.path("profile_sha256").asText())))
    throw deny("C2_PROFILE_UNCONFIRMED");
   if(content.path("keyword").path("enabled").asBoolean()
     &&!URL_RESTRICTIONS_SOURCE.equals(profiles.path("KEYWORD_URL").path("source").asText()))
    throw deny("C2_PROFILE_UNCONFIRMED");
   var adult=content.path("adult");
   if(adult.path("enabled").asBoolean()&&(
     !URL_RESTRICTIONS_SOURCE.equals(profiles.path("ADULT_DOMAINS").path("source").asText())
     ||!ADULT_CATALOG_ID.equals(adult.path("artifact_id").asText())
     ||!ADULT_CATALOG_SHA256.equals(adult.path("artifact_sha256").asText())))
    throw deny("C2_PROFILE_UNCONFIRMED");
   var supported=new java.util.HashSet<String>();
   for(var feature:selection.path("selected_feature_ids"))supported.add(feature.asText());
   if(!supported.contains("YT-09")||!selection.path("verified_artifact_sha256").equals(evidence.path("artifact").path("sha256")))
    throw deny("C2_PROFILE_UNCONFIRMED");
   for(String feature:supported){
    var profile=evidence.path("profiles").path(feature);
    if((!feature.equals("YT-01")&&!feature.equals("YT-09")&&!INTERNAL_IDS.contains(feature))
      ||!profile.isObject()||profile.isEmpty())
     throw deny("C2_PROFILE_UNCONFIRMED");
   }
   for(var feature:content.path("features")){
    if(feature.path("enabled").asBoolean()&&!supported.contains(feature.path("feature_id").asText()))
     throw deny("C2_PROFILE_UNCONFIRMED");
   }
  }catch(IOException invalid){
   throw deny("C2_PROFILE_UNCONFIRMED");
  }
 }
}
