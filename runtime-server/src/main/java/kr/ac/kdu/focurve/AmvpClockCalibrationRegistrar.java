package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.servlet.http.HttpServletRequest;
import java.math.*;
import java.security.GeneralSecurityException;
import java.security.PublicKey;
import java.security.Signature;
import java.security.interfaces.EdECPublicKey;
import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.*;
import static kr.ac.kdu.focurve.MemberAuth.*;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.*;

/** PRIVATE INACTIVE design candidate: no Bean, route, DDL execution or signing key.
 * Ed25519 authenticates the separately qualified calibrator's statement, not UTC
 * truth by itself. Trust/key/profile/physical-boot binding must be supplied from a
 * protected approved source; missing trust denies. Process/login time is not proof.
 * New private statement/storage semantics require adoption before activation.
 */
final class AmvpClockCalibrationRegistrar implements AmvpUsageReceiver.ClockProof {
 static final String FORMAT="FOCURVE_CLOCK_CALIBRATION_DRAFT_1";
 record Trust(String issuer,String keyId,PublicKey key,String artifactSha256,String profileSha256,
              Binding scope,String physicalBootId,Instant notBefore,Instant expiresAt,
              long maximumBracketMs,long approvedWallSkewMs) {}
 /** Historical persisted status/original, never a current COUNTED/APPLY grant. */
 record Record(String requestId,String state,long revision,String pendingSha256,String proofSha256,String original,String signature) {}
 private record Qualified(Trust trust,ObjectNode original,String bytes,String signature,String proofSha) {}
 private static final Set<String> FIELDS=Set.of("format","action","issuer","key_id","artifact_sha256","profile_sha256",
  "request_id","pending_sha256","source_sha256","user","owner_binding_id","owner_epoch","executor_id","physical_boot_id",
  "boot_id","clock_epoch","anchor_id","anchor_utc","anchor_mono_ms","not_before","expires_at","previous_proof_sha256");
 private final MemberAuth auth;private final AmvpBridgeSupport support;private final Clock clock;
 private final PlatformTransactionManager manager;private final AtomicReference<Trust> trust;private final ObjectMapper json;
 AmvpClockCalibrationRegistrar(MemberAuth auth,PlatformTransactionManager manager,Clock clock,AtomicReference<Trust> trust){
  this.auth=Objects.requireNonNull(auth);this.manager=Objects.requireNonNull(manager);this.clock=Objects.requireNonNull(clock);this.trust=Objects.requireNonNull(trust);
  support=new AmvpBridgeSupport(auth,new CapabilitySource(){public ObjectNode verifiedSelection(Identity p,Binding b,String s){throw fail("CLOCK_NOT_CAPABILITY_ISSUER");}public void verifyContentProfiles(Binding b,JsonNode c,ObjectNode s){throw fail("CLOCK_NOT_PROFILE_ISSUER");}});
  json=auth.json.copy().enable(com.fasterxml.jackson.core.JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
 }
 private static RuntimeException fail(String code){return new IllegalStateException(code);}
 private static void need(boolean ok,String code){if(!ok)throw fail(code);}
 private static String canonical(JsonNode n){return AdditionalConfigContract.canonical(n);}
 private static boolean sha(String s){return s!=null&&s.matches("[0-9a-f]{64}");}
 private void uuid(String s){support.contract.validate("Uuid",json.valueToTree(s));}
 private static String text(JsonNode n,String key){need(n.path(key).isTextual(),"CLOCK_ORIGINAL_INVALID");return n.path(key).asText();}
 private static long integer(JsonNode n,String key){var v=n.path(key);need(v.isIntegralNumber()&&v.canConvertToLong()&&v.longValue()>=0&&v.longValue()<=AdditionalConfigContract.MAX_VERSION,"CLOCK_ORIGINAL_INVALID");return v.longValue();}
 private static Instant time(String s){try{var t=Instant.parse(s);need(t.getNano()%1_000_000==0,"CLOCK_ORIGINAL_INVALID");return t;}catch(java.time.DateTimeException e){throw fail("CLOCK_ORIGINAL_INVALID");}}
 private ObjectNode parse(String raw){need(raw!=null&&raw.length()<=262144,"CLOCK_ORIGINAL_INVALID");try(var p=json.createParser(raw)){
  JsonNode n=json.readTree(p);need(n!=null&&n.isObject()&&p.nextToken()==null&&raw.equals(canonical(n)),"CLOCK_ORIGINAL_INVALID");return (ObjectNode)n;
 }catch(java.io.IOException e){throw fail("CLOCK_ORIGINAL_INVALID");}}
 private void enlisted(){need(TransactionSynchronizationManager.isActualTransactionActive()&&auth.db.getDataSource()!=null&&TransactionSynchronizationManager.hasResource(auth.db.getDataSource()),"CLOCK_STORE_UNCONFIRMED");}
 private <T>T own(Supplier<T> work){need(!TransactionSynchronizationManager.isActualTransactionActive(),"CLOCK_STORE_UNCONFIRMED");return new TransactionTemplate(manager).execute(s->{enlisted();return work.get();});}
 private Identity identity(HttpServletRequest request){AdditionalConfigApi.normalChannel(auth);var p=auth.identity(request,true);need(p.executor()!=null,"CLOCK_EXECUTOR_AUTH_REQUIRED");return p;}
 private Binding owner(Identity p,String executor){return support.binding(p,executor,true);}
 private void unchanged(HttpServletRequest request,Identity p,Binding b){need(p.equals(identity(request))&&owner(p,b.executor()).equals(b),"CLOCK_OWNER_CHANGED");}
 private Map<String,Object> pending(String request){return auth.one("SELECT * FROM amvp_clock_registration_pending WHERE request_id=? FOR UPDATE",request);}
 private Map<String,Object> head(String request){return auth.one("SELECT * FROM amvp_clock_registration_heads WHERE request_id=? FOR UPDATE",request);}
 private ObjectNode raw(ObjectNode staged){
  need(staged.path("phase").asText().equals("PENDING")&&staged.path("input").isObject(),"CLOCK_PENDING_REQUIRED");var input=(ObjectNode)staged.path("input");
  need(input.path("contract").asText().equals("DRAFT_CLOCK_REGISTRATION_INPUT_1")&&input.path("requested_verification_state").asText().equals("PENDING")
   &&input.path("ready_for_registration").isBoolean()&&!input.path("ready_for_registration").asBoolean(),"CLOCK_PENDING_REQUIRED");
  need(input.path("qualification").isObject()&&input.path("qualification").size()==7,"CLOCK_PENDING_REQUIRED");
  for(String field:List.of("calibration_profile_ref","approved_tolerance_ms","anchor_utc","anchor_mono_ms","proof_sha256","restart_proof_ref","day_allocation_ref"))need(input.path("qualification").has(field)&&input.path("qualification").get(field).isNull(),"CLOCK_PENDING_REQUIRED");
  need(input.path("original").isObject(),"CLOCK_PENDING_REQUIRED");var raw=(ObjectNode)input.path("original");
  need(raw.path("contract").asText().equals("DRAFT_CLOCK_CANDIDATE_1")&&raw.path("quality").asText().equals("UNKNOWN")
   &&raw.path("calibrated").isBoolean()&&!raw.path("calibrated").asBoolean()&&raw.path("restart_verified").isBoolean()&&!raw.path("restart_verified").asBoolean()
   &&raw.path("anomalies").isArray()&&raw.path("anomalies").isEmpty()&&raw.path("predecessor").isObject(),"CLOCK_PENDING_REQUIRED");
  String id=text(input,"request_id");uuid(id);need(id.equals(text(raw,"request_id"))&&text(staged,"key").equals("amvp:draft-clock-registration:"+id)
   &&sha(text(input,"source_sha256"))&&hash(canonical(raw)).equals(text(input,"source_sha256")),"CLOCK_PENDING_MISMATCH");
  uuid(text(raw,"owner_binding_id"));uuid(text(raw,"executor_id"));for(String k:List.of("boot_id","clock_epoch","anchor_id"))uuid(text(raw.path("proposed_identity"),k));
  var obs=raw.path("observations");need(obs.path("origin_before_ms").isNumber()&&obs.path("origin_after_ms").isNumber()
   &&obs.path("origin_before_ms").decimalValue().compareTo(obs.path("origin_after_ms").decimalValue())==0,"CLOCK_BRACKET_INVALID");
  bracket(obs);time(text(obs,"observed_wall_utc"));return raw;
 }
 private BigDecimal[] bracket(JsonNode obs){need(obs.path("mono_before_ms").isNumber()&&obs.path("mono_after_ms").isNumber(),"CLOCK_BRACKET_INVALID");
  BigDecimal lo=obs.path("mono_before_ms").decimalValue(),hi=obs.path("mono_after_ms").decimalValue();
  need(lo.signum()>=0&&hi.compareTo(lo)>=0&&hi.compareTo(BigDecimal.valueOf(AdditionalConfigContract.MAX_VERSION))<=0,"CLOCK_BRACKET_INVALID");return new BigDecimal[]{lo,hi};}
 void stage(HttpServletRequest request,ObjectNode supplied){String bytes=canonical(supplied.deepCopy());var staged=parse(bytes);var raw=raw(staged);String id=text(raw,"request_id");
  own(()->{var p=identity(request);var b=owner(p,text(raw,"executor_id"));need(b.id().equals(text(raw,"owner_binding_id"))
    &&staged.path("source").path("owner_binding_id").asText().equals(b.id())&&staged.path("source").path("executor_id").asText().equals(b.executor()),"CLOCK_PENDING_SCOPE_MISMATCH");
   String digest=hash(bytes);var prior=pending(id);
   if(prior==null)auth.db.update("INSERT INTO amvp_clock_registration_pending(request_id,owner_binding_id,executor_id,owner_epoch,user_id,pending_json,pending_sha256,source_sha256) VALUES(?,?,?,?,?,?,?,?)",id,b.id(),b.executor(),b.epoch(),b.user(),bytes,digest,text(staged.path("input"),"source_sha256"));
   else need(digest.equals(prior.get("pending_sha256"))&&bytes.equals(prior.get("pending_json")),"CLOCK_PENDING_CONFLICT");
   var saved=pending(id);need(saved!=null&&bytes.equals(saved.get("pending_json"))&&digest.equals(saved.get("pending_sha256")),"CLOCK_STORE_UNCONFIRMED");unchanged(request,p,b);return null;
  });
 }
 private Trust currentTrust(Binding b){var t=trust.get();Instant now=clock.instant();
  need(t!=null&&t.scope()!=null&&t.scope().equals(b)&&t.key() instanceof EdECPublicKey k&&k.getParams().getName().equals("Ed25519")
   &&t.issuer()!=null&&!t.issuer().isBlank()&&t.keyId()!=null&&!t.keyId().isBlank()&&sha(t.artifactSha256())&&sha(t.profileSha256())
   &&t.physicalBootId()!=null&&!t.physicalBootId().isBlank()&&t.notBefore()!=null&&t.expiresAt()!=null&&t.notBefore().isBefore(t.expiresAt())
   &&!now.isBefore(t.notBefore())&&now.isBefore(t.expiresAt())&&t.maximumBracketMs()>=0&&t.approvedWallSkewMs()>=0,"CLOCK_TRUST_UNSUPPLIED");return t;
 }
 private Qualified qualify(Binding b,Map<String,Object> row,String original,String signature,String action){
  var t=currentTrust(b);var n=parse(original);var keys=new HashSet<String>();n.fieldNames().forEachRemaining(keys::add);need(keys.equals(FIELDS),"CLOCK_ORIGINAL_INVALID");
  need(FORMAT.equals(text(n,"format"))&&action.equals(text(n,"action"))&&t.issuer().equals(text(n,"issuer"))&&t.keyId().equals(text(n,"key_id"))
   &&t.artifactSha256().equals(text(n,"artifact_sha256"))&&t.profileSha256().equals(text(n,"profile_sha256")),"CLOCK_SIGNER_MISMATCH");
  need(signature!=null&&signature.length()==86,"CLOCK_SIGNATURE_INVALID");
  try{byte[] sig=Base64.getUrlDecoder().decode(signature);need(sig.length==64&&Base64.getUrlEncoder().withoutPadding().encodeToString(sig).equals(signature),"CLOCK_SIGNATURE_INVALID");
   var verifier=Signature.getInstance("Ed25519");verifier.initVerify(t.key());verifier.update(original.getBytes(java.nio.charset.StandardCharsets.UTF_8));need(verifier.verify(sig),"CLOCK_SIGNATURE_INVALID");
  }catch(GeneralSecurityException|IllegalArgumentException e){throw fail("CLOCK_SIGNATURE_INVALID");}
  var staged=parse(row.get("pending_json").toString());var raw=raw(staged);String pendingHash=hash(canonical(staged));
  need(pendingHash.equals(row.get("pending_sha256"))&&pendingHash.equals(text(n,"pending_sha256"))
   &&text(n,"request_id").equals(row.get("request_id"))&&text(n,"source_sha256").equals(row.get("source_sha256"))
   &&text(n,"source_sha256").equals(text(staged.path("input"),"source_sha256")),"CLOCK_PENDING_MISMATCH");
  need(b.id().equals(row.get("owner_binding_id"))&&b.executor().equals(row.get("executor_id"))&&((Number)row.get("owner_epoch")).longValue()==b.epoch()
   &&((Number)row.get("user_id")).longValue()==b.user()&&text(n,"user").equals(Long.toString(b.user()))&&text(n,"owner_binding_id").equals(b.id())
   &&integer(n,"owner_epoch")==b.epoch()&&text(n,"executor_id").equals(b.executor())&&text(n,"physical_boot_id").equals(t.physicalBootId()),"CLOCK_PROOF_SCOPE_MISMATCH");
  for(String k:List.of("boot_id","clock_epoch","anchor_id"))need(text(n,k).equals(text(raw.path("proposed_identity"),k)),"CLOCK_PROOF_SCOPE_MISMATCH");
  Instant from=time(text(n,"not_before")),until=time(text(n,"expires_at")),now=clock.instant();
  need(from.isBefore(until)&&!from.isBefore(t.notBefore())&&!until.isAfter(t.expiresAt())&&!now.isBefore(from)&&now.isBefore(until),"CLOCK_PROOF_EXPIRED");
  var bracket=bracket(raw.path("observations"));long point=bracket[0].add(bracket[1]).divide(BigDecimal.valueOf(2),0,RoundingMode.FLOOR).longValueExact();
  need(BigDecimal.valueOf(point).compareTo(bracket[0])>=0&&integer(n,"anchor_mono_ms")==point
   &&bracket[1].subtract(bracket[0]).compareTo(BigDecimal.valueOf(t.maximumBracketMs()))<=0,"CLOCK_CALIBRATION_POINT_INVALID");
  Instant utc=time(text(n,"anchor_utc")),observed=time(text(raw.path("observations"),"observed_wall_utc"));
  need(Duration.between(utc,observed).abs().compareTo(Duration.ofMillis(t.approvedWallSkewMs()))<=0,"CLOCK_CALIBRATION_SKEW_INVALID");
  need(trust.get()==t&&currentTrust(b)==t,"CLOCK_TRUST_CHANGED");
  String envelope=canonical(auth.obj("original",n,"signature",signature));return new Qualified(t,n,original,signature,hash(envelope));
 }
 private Record result(Map<String,Object> h,Map<String,Object> e){need(e!=null&&h.get("request_id").equals(e.get("request_id"))&&h.get("proof_sha256").equals(e.get("proof_sha256"))&&((Number)h.get("revision")).longValue()==((Number)e.get("revision")).longValue()
  &&hash(canonical(auth.obj("original",parse(e.get("original_json").toString()),"signature",e.get("signature")))).equals(h.get("proof_sha256")),"CLOCK_STORE_UNCONFIRMED");
  return new Record(h.get("request_id").toString(),h.get("state").toString(),((Number)h.get("revision")).longValue(),h.get("pending_sha256").toString(),h.get("proof_sha256").toString(),e.get("original_json").toString(),e.get("signature").toString());}
 private Map<String,Object> event(String proof){return auth.one("SELECT * FROM amvp_clock_registration_events WHERE proof_sha256=?",proof);}
 /** Internal authenticated intake, deliberately no public route or new envelope.
  * Freeze both supplied originals before any persistence. Reject a mismatched
  * pair before staging; stage remains its own durable PENDING transaction so a
  * failed/uncertain registration cannot fabricate a qualified observation.
  * Retry uses exactly the same pending bytes and signed statement; register and
  * revoke retain their own authentication, signature, ownership and head fences.
  */
 Record accept(HttpServletRequest request,ObjectNode supplied,String original,String signature){
  var staged=parse(canonical(supplied.deepCopy()));var raw=raw(staged);var statement=parse(original);
  String requestId=text(raw,"request_id"),action=text(statement,"action");
  need(action.equals("REGISTER")||action.equals("REVOKE"),"CLOCK_ORIGINAL_INVALID");
  need(requestId.equals(text(statement,"request_id"))&&hash(canonical(staged)).equals(text(statement,"pending_sha256"))
    &&text(staged.path("input"),"source_sha256").equals(text(statement,"source_sha256")),"CLOCK_PENDING_MISMATCH");
  stage(request,staged);
  return action.equals("REGISTER")?register(request,requestId,original,signature):revoke(request,requestId,original,signature);
 }
 Record register(HttpServletRequest request,String requestId,String original,String signature){return mutate(request,requestId,original,signature,false);}
 Record revoke(HttpServletRequest request,String requestId,String original,String signature){return mutate(request,requestId,original,signature,true);}
 private Record mutate(HttpServletRequest request,String requestId,String original,String signature,boolean revoke){uuid(requestId);return own(()->{
  var p=identity(request);var row=pending(requestId);need(row!=null,"CLOCK_PENDING_ABSENT");var b=owner(p,row.get("executor_id").toString());
  var q=qualify(b,row,original,signature,revoke?"REVOKE":"REGISTER");var n=q.original();var prior=head(requestId);
  if(prior!=null&&q.proofSha().equals(prior.get("proof_sha256"))){var e=event(q.proofSha());need(e!=null&&original.equals(e.get("original_json"))&&signature.equals(e.get("signature")),"CLOCK_PROOF_CONFLICT");unchanged(request,p,b);need(currentTrust(b)==q.trust()&&clock.instant().isBefore(time(text(n,"expires_at"))),"CLOCK_PROOF_EXPIRED");return result(prior,e);}
  if(revoke)need(prior!=null&&prior.get("state").equals("VERIFIED")&&text(n,"previous_proof_sha256").equals(prior.get("proof_sha256")),"CLOCK_REVOCATION_CONFLICT");
  else need(prior==null&&n.get("previous_proof_sha256").isNull(),"CLOCK_REGISTRATION_CONFLICT");
  String anchor=text(n,"anchor_id");var existing=auth.one("SELECT * FROM amvp_clock_anchors WHERE anchor_id=? FOR UPDATE",anchor);
  if(!revoke){need(existing==null,"CLOCK_ANCHOR_CONFLICT");
   auth.db.update("INSERT INTO amvp_clock_anchors(anchor_id,owner_binding_id,executor_id,clock_epoch,boot_id,anchor_mono_ms,anchor_utc,verification_state,proof_sha256) VALUES(?,?,?,?,?,?,?,'VERIFIED',?)",anchor,b.id(),b.executor(),text(n,"clock_epoch"),text(n,"boot_id"),integer(n,"anchor_mono_ms"),Timestamp.from(time(text(n,"anchor_utc"))),q.proofSha());
  }else{need(existing!=null&&anchor.equals(prior.get("anchor_id"))&&existing.get("proof_sha256").equals(prior.get("proof_sha256")),"CLOCK_REVOCATION_CONFLICT");
   var old=event(prior.get("proof_sha256").toString());need(old!=null,"CLOCK_STORE_UNCONFIRMED");var oldOriginal=parse(old.get("original_json").toString());
   for(String k:List.of("anchor_id","anchor_utc","anchor_mono_ms","boot_id","clock_epoch","physical_boot_id"))need(n.get(k).equals(oldOriginal.get(k)),"CLOCK_REVOCATION_CONFLICT");
  }
  long rev=prior==null?1:AdditionalConfigContract.next(((Number)prior.get("revision")).longValue());String state=revoke?"REVOKED":"VERIFIED";
  auth.db.update("INSERT INTO amvp_clock_registration_events(proof_sha256,request_id,revision,action,original_json,signature) VALUES(?,?,?,?,?,?)",q.proofSha(),requestId,rev,revoke?"REVOKE":"REGISTER",original,signature);
  if(prior==null)auth.db.update("INSERT INTO amvp_clock_registration_heads(request_id,pending_sha256,anchor_id,state,revision,proof_sha256) VALUES(?,?,?,'VERIFIED',1,?)",requestId,row.get("pending_sha256"),anchor,q.proofSha());
  else need(auth.db.update("UPDATE amvp_clock_registration_heads SET state='REVOKED',revision=?,proof_sha256=? WHERE request_id=? AND state='VERIFIED' AND revision=? AND proof_sha256=?",rev,q.proofSha(),requestId,prior.get("revision"),prior.get("proof_sha256"))==1,"CLOCK_REVOCATION_CONFLICT");
  unchanged(request,p,b);need(trust.get()==q.trust()&&currentTrust(b)==q.trust(),"CLOCK_TRUST_CHANGED");need(clock.instant().isBefore(time(text(n,"expires_at"))),"CLOCK_PROOF_EXPIRED");
  var h=head(requestId);need(h!=null&&h.get("state").equals(state)&&h.get("proof_sha256").equals(q.proofSha()),"CLOCK_STORE_UNCONFIRMED");var saved=result(h,event(q.proofSha()));
  unchanged(request,p,b);need(currentTrust(b)==q.trust()&&clock.instant().isBefore(time(text(n,"expires_at"))),"CLOCK_PROOF_EXPIRED");return saved;
 });}
 Record lookup(HttpServletRequest request,String requestId){uuid(requestId);return own(()->{var p=identity(request);var row=pending(requestId);need(row!=null,"CLOCK_PENDING_ABSENT");var b=owner(p,row.get("executor_id").toString());
  need(b.id().equals(row.get("owner_binding_id"))&&((Number)row.get("owner_epoch")).longValue()==b.epoch(),"CLOCK_PROOF_SCOPE_MISMATCH");var h=head(requestId);need(h!=null,"CLOCK_NOT_REGISTERED");var e=event(h.get("proof_sha256").toString());need(e!=null,"CLOCK_STORE_UNCONFIRMED");
  var answer=result(h,e);var original=parse(answer.original());
  need(requestId.equals(answer.requestId())&&row.get("pending_sha256").equals(answer.pendingSha256())
   &&requestId.equals(text(original,"request_id"))&&answer.pendingSha256().equals(text(original,"pending_sha256")),"CLOCK_STORE_UNCONFIRMED");
  unchanged(request,p,b);return answer;});}
 @Override public AmvpUsageReceiver.VerifiedCapture verify(Identity p,Binding b,ObjectNode segment,String predecessor){
  try{enlisted();need(owner(p,b.executor()).equals(b),"CLOCK_OWNER_CHANGED");var h=auth.one("SELECT * FROM amvp_clock_registration_heads WHERE anchor_id=? FOR UPDATE",segment.path("clock").path("anchor_id").asText());
   need(h!=null&&h.get("state").equals("VERIFIED"),"CLOCK_NOT_CURRENT");var row=pending(h.get("request_id").toString());var e=event(h.get("proof_sha256").toString());need(row!=null&&e!=null,"CLOCK_STORE_UNCONFIRMED");
   var q=qualify(b,row,e.get("original_json").toString(),e.get("signature").toString(),"REGISTER");need(q.proofSha().equals(h.get("proof_sha256")),"CLOCK_STORE_UNCONFIRMED");
   var anchor=auth.one("SELECT * FROM amvp_clock_anchors WHERE anchor_id=? FOR UPDATE",text(q.original(),"anchor_id"));
   need(anchor!=null&&b.id().equals(anchor.get("owner_binding_id"))&&b.executor().equals(anchor.get("executor_id"))&&q.proofSha().equals(anchor.get("proof_sha256"))
    &&text(q.original(),"boot_id").equals(anchor.get("boot_id"))&&text(q.original(),"clock_epoch").equals(anchor.get("clock_epoch"))
    &&((Number)anchor.get("anchor_mono_ms")).longValue()==integer(q.original(),"anchor_mono_ms")&&time(instant(anchor.get("anchor_utc"))).equals(time(text(q.original(),"anchor_utc"))),"CLOCK_ANCHOR_CONFLICT");
   var answer=new AmvpRegisteredClockProof(auth,Duration.ofMillis(q.trust().approvedWallSkewMs())).verify(p,b,segment.deepCopy(),predecessor);
   var after=head(h.get("request_id").toString());need(after!=null&&after.equals(h)&&owner(p,b.executor()).equals(b)&&trust.get()==q.trust()&&currentTrust(b)==q.trust()
    &&clock.instant().isBefore(time(text(q.original(),"expires_at"))),"CLOCK_NOT_CURRENT");return answer;
  }catch(RuntimeException invalid){return AmvpUsageReceiver.VerifiedCapture.quarantine();}
 }
}
