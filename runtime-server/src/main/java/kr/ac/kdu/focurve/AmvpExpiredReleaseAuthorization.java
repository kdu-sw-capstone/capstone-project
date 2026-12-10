package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.PrivateKey;
import java.security.Signature;
import java.util.Base64;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Authenticates the frozen rule scope to the installation's native observer. */
final class AmvpExpiredReleaseAuthorization {
 private final MemberAuth auth;
 private final java.util.function.Function<String,PrivateKey> signingKey;
 private final String origin;

 AmvpExpiredReleaseAuthorization(MemberAuth auth,PrivateKey key,String origin) {
  this(auth,executor->key,origin);
 }

 AmvpExpiredReleaseAuthorization(MemberAuth auth,java.util.function.Function<String,PrivateKey> signingKey,String origin) {
  this.auth=auth;
  this.signingKey=signingKey;
  this.origin=origin;
 }

 ObjectNode authorize(Identity actor,String sessionId,ObjectNode release) {
  var key=actor.executor()==null?null:signingKey.apply(actor.executor());
  check(key!=null,503,"CAPABILITY_NOT_VERIFIED");
  var row=auth.one("SELECT frozen_json,frozen_sha256 FROM amvp_focus_runs WHERE session_uuid=?",sessionId);
  check(row!=null&&release.path("frozen_sha256").asText().equals(row.get("frozen_sha256")),409,"SOURCE_CONFLICT");
  try {
   var frozen=auth.json.readTree(row.get("frozen_json").toString());
   check(hash(AdditionalConfigContract.canonical(frozen)).equals(row.get("frozen_sha256")),409,"SOURCE_CONFLICT");
   var snapshot=auth.json.readTree(frozen.path("snapshot_raw").asText());
   var rules=AmvpChromeFocusRules.rules(snapshot,frozen,actor,origin);
   String original=AdditionalConfigContract.canonical(auth.obj(
     "contract","FOCURVE_EXPIRED_RELEASE_AUTHORIZATION_1","owner_user_id",Long.toString(actor.user()),
     "extension_origin",origin,"release",release,"expected_rules",rules));
   var signer=Signature.getInstance("Ed25519");
   signer.initSign(key);
   signer.update(original.getBytes(StandardCharsets.UTF_8));
   var envelope=auth.obj("original",original,"signature",Base64.getEncoder().encodeToString(signer.sign()));
   return release.deepCopy().set("observation_authority",envelope);
  }catch(java.io.IOException | GeneralSecurityException invalid){
   throw new Failure(503,"CAPABILITY_NOT_VERIFIED");
  }
 }
}
