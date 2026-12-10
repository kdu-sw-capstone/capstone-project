package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.*;
import jakarta.servlet.http.HttpServletRequest;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.interfaces.EdECPublicKey;
import java.time.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicReference;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import static kr.ac.kdu.focurve.AmvpP1PolicySource.*;

/** DRAFT_NOT_ADOPTED P1-only signed qualification consumer. No Bean, route,
 * issuer, key, credential, approval, clock truth or state provisioning exists.
 * State must be supplied by an independently qualified protected producer.
 * A signature/pin/configuration match alone does not establish that eligibility.
 * Local state withdrawal blocks this consumer, not remote effects or cleanup.
 */
final class AmvpP1SignedQualification implements Qualification {
 static final String FORMAT="DRAFT_P1_SIGNED_QUALIFICATION_1";
 record Scope(long user,UUID executor,UUID binding,long epoch) {}
 record Original(String format,UUID proofId,UUID profileId,String issuer,String subject,
   String keyId,Action action,String requestSha256,Scope scope,String artifactSha256,
   String profileSha256,Instant notBefore,Instant expiresAt) {}
 record Envelope(String original,String signature,String requestOriginal) {}
 private record Registration(UUID operation,String action,Grant grant) {}
 private record Revocation(UUID operation,String action,UUID grant,long expectedRevision,String reason) {}
 private record GrantOriginal(Grant grant,String original,String sha256,UUID registration,String eventOriginal) {}
 record Input(HttpServletRequest request,String envelope) {}
 record Profile(UUID id,String issuer,String subject,String keyId,PublicKey key,
   String keySha256,String artifactSha256,String profileSha256,Scope scope,
   Set<Action> actions,Instant notBefore,Instant expiresAt) {
  Profile { actions=Set.copyOf(actions); }
 }
 enum Status { ACTIVE, WITHDRAWN }
 record Head(long revision,String envelopeSha256,Status status) {}
 record State(long revision,Profile profile,Map<UUID,Head> heads) {
  State { heads=Map.copyOf(heads); }
 }
 /** DRAFT restore input, never an authority or a public Wire. */
 record Checkpoint(long revision,String stateOriginal,String profileOriginal,Map<UUID,String> proofHashes,Set<UUID> withdrawn) {
  Checkpoint {proofHashes=Collections.unmodifiableMap(new TreeMap<>(proofHashes));withdrawn=Collections.unmodifiableSet(new TreeSet<>(withdrawn));}
 }
 record Capture(State state,Checkpoint checkpoint) {}
 private record Verified(State state,Original original,String envelope,Revocation revocation,GrantOriginal grantOriginal) {}
 private final MemberAuth auth;
 private final Clock clock;
 private final AtomicReference<State> protectedState;
 private final ObjectMapper json;
 private final AmvpBridgeSupport owners;
 // Process lifetime only. This is not durable restore/antirollback or C5.
 // Access only under observationLock; rejected validation never changes it.
 private final Object observationLock=new Object();
 private long observedRevision;
 private String observedState,observedProfile;
 private final Map<UUID,String> observedProofs=new HashMap<>();
 private final Set<UUID> withdrawnProofs=new HashSet<>();

 AmvpP1SignedQualification(MemberAuth auth,Clock clock,AtomicReference<State> protectedState){
  this.auth=Objects.requireNonNull(auth);this.clock=Objects.requireNonNull(clock);
  this.protectedState=Objects.requireNonNull(protectedState);
  json=auth.json.copy().findAndRegisterModules().disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)
   .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
   .enable(com.fasterxml.jackson.core.JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
  owners=new AmvpBridgeSupport(auth,new AmvpBridgeSupport.CapabilitySource(){
   public com.fasterxml.jackson.databind.node.ObjectNode verifiedSelection(MemberAuth.Identity p,AmvpBridgeSupport.Binding b,String s){throw rejected();}
   public void verifyContentProfiles(AmvpBridgeSupport.Binding b,JsonNode c,com.fasterxml.jackson.databind.node.ObjectNode s){throw rejected();}
  });
 }
 private static AmvpP1Preparation.Rejected rejected(){return new AmvpP1Preparation.Rejected("P1_SIGNATURE_UNQUALIFIED");}
 private static void need(boolean ok){if(!ok)throw rejected();}
 private static void text(String s){need(s!=null&&!s.isBlank()&&s.equals(s.strip())&&s.length()<=512&&s.chars().noneMatch(Character::isISOControl));}
 private static void digest(String s){need(s!=null&&s.matches("[0-9a-f]{64}"));}
 private static void instant(Instant t){need(t!=null&&t.getNano()%1_000_000==0&&t.toEpochMilli()>=0&&t.toEpochMilli()<=AmvpP1Preparation.MAX_SAFE);}
 private static void scope(Scope s){need(s!=null&&s.user()>0&&s.user()<=AmvpP1Preparation.MAX_SAFE&&s.executor()!=null&&s.binding()!=null&&s.epoch()>0&&s.epoch()<=AmvpP1Preparation.MAX_SAFE);}
 private String raw(Object value){return AdditionalConfigContract.canonical(json.valueToTree(value));}
 private <T>T parse(String value,Class<T> type){
  need(value!=null&&!value.isBlank()&&value.length()<=262144);
  try(var p=json.createParser(value)){T result=json.readValue(p,type);need(p.nextToken()==null&&raw(result).equals(value));return result;}
  catch(java.io.IOException|IllegalArgumentException invalid){throw rejected();}
 }
 private static String keyHash(PublicKey key){try{return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(key.getEncoded()));}catch(GeneralSecurityException invalid){throw rejected();}}
 private void enlisted(){var ds=auth.db.getDataSource();need(ds!=null&&TransactionSynchronizationManager.isActualTransactionActive()&&!TransactionSynchronizationManager.isCurrentTransactionReadOnly()&&TransactionSynchronizationManager.hasResource(ds));}
 private void owner(Scope s){var binding=owners.binding(new MemberAuth.Identity(s.user(),s.executor().toString()),s.executor().toString(),true);need(binding.user()==s.user()&&binding.id().equals(s.binding().toString())&&binding.epoch()==s.epoch());}
 private void live(Instant from,Instant until){instant(from);instant(until);var now=clock.instant();need(from.isBefore(until)&&!now.isBefore(from)&&now.isBefore(until));}
 private String profileOriginal(Profile p){
  return raw(auth.obj("id",p.id(),"issuer",p.issuer(),"subject",p.subject(),"keyId",p.keyId(),
   "keyX509",Base64.getEncoder().encodeToString(p.key().getEncoded()),"keySha256",p.keySha256(),
   "artifactSha256",p.artifactSha256(),"profileSha256",p.profileSha256(),"scope",json.valueToTree(p.scope()),
   "actions",p.actions().stream().map(Enum::name).sorted().toList(),"notBefore",p.notBefore().toString(),"expiresAt",p.expiresAt().toString()));
 }
 private String stateOriginal(State state,String profile){
  var heads=new TreeMap<String,Object>();
  need(state.revision()>0&&state.revision()<=AmvpP1Preparation.MAX_SAFE);
  for(var entry:state.heads().entrySet()){
   var head=entry.getValue();need(entry.getKey()!=null&&head!=null&&head.revision()>0&&head.revision()<=AmvpP1Preparation.MAX_SAFE&&head.status()!=null);digest(head.envelopeSha256());
   heads.put(entry.getKey().toString(),json.valueToTree(head));
  }
  return raw(auth.obj("revision",state.revision(),"profile",profile,"heads",heads));
 }
 Capture capture(){
  synchronized(observationLock){
   var state=protectedState.get();need(state!=null&&observedRevision>0&&state.revision()==observedRevision);
   need(profileOriginal(state.profile()).equals(observedProfile)&&stateOriginal(state,observedProfile).equals(observedState));
   need(protectedState.compareAndSet(state,state));
   return new Capture(state,new Checkpoint(observedRevision,observedState,observedProfile,observedProofs,withdrawnProofs));
  }
 }
 static AmvpP1SignedQualification restored(MemberAuth auth,Clock clock,AtomicReference<State> state,Checkpoint checkpoint){
  var verifier=new AmvpP1SignedQualification(auth,clock,state);
  synchronized(verifier.observationLock){
   var s=state.get();need(s!=null&&checkpoint!=null&&s.revision()==checkpoint.revision());verifier.checkProfile(s.profile());
   String profile=verifier.profileOriginal(s.profile());need(profile.equals(checkpoint.profileOriginal())&&verifier.stateOriginal(s,profile).equals(checkpoint.stateOriginal()));
   for(var entry:checkpoint.proofHashes().entrySet()){need(entry.getKey()!=null);digest(entry.getValue());}
   need(checkpoint.proofHashes().keySet().containsAll(checkpoint.withdrawn()));
   for(var entry:s.heads().entrySet()){
    need(entry.getValue().envelopeSha256().equals(checkpoint.proofHashes().get(entry.getKey())));
    need(!checkpoint.withdrawn().contains(entry.getKey())||entry.getValue().status()==Status.WITHDRAWN);
    need(entry.getValue().status()!=Status.WITHDRAWN||checkpoint.withdrawn().contains(entry.getKey()));
   }
   verifier.observedRevision=checkpoint.revision();verifier.observedState=checkpoint.stateOriginal();verifier.observedProfile=checkpoint.profileOriginal();
   verifier.observedProofs.putAll(checkpoint.proofHashes());verifier.withdrawnProofs.addAll(checkpoint.withdrawn());
  }
  return verifier;
 }
 private boolean consume(Verified verified){
  var state=verified.state();var original=verified.original();String profile=profileOriginal(state.profile());String bytes=stateOriginal(state,profile);
  synchronized(observationLock){
   need(observedProfile==null||observedProfile.equals(profile));
   need(state.revision()>=observedRevision);
   if(state.revision()==observedRevision)need(bytes.equals(observedState));
   // Validate the whole transition before changing even the first local field.
   for(var entry:state.heads().entrySet()){
    String prior=observedProofs.get(entry.getKey());var head=entry.getValue();
    need(prior==null||prior.equals(head.envelopeSha256()));
    need(!withdrawnProofs.contains(entry.getKey())||head.status()==Status.WITHDRAWN);
   }
   live(original.notBefore(),original.expiresAt());live(state.profile().notBefore(),state.profile().expiresAt());
   // External producers do not share our lock. CAS is the snapshot identity
   // linearization point; equal-content new snapshots are allowed across calls,
   // but a replacement during this call still rejects without an observation.
   need(protectedState.compareAndSet(state,state));
   observedRevision=state.revision();observedState=bytes;observedProfile=profile;
   for(var entry:state.heads().entrySet()){
    observedProofs.put(entry.getKey(),entry.getValue().envelopeSha256());
    if(entry.getValue().status()==Status.WITHDRAWN)withdrawnProofs.add(entry.getKey());
   }
   // A fully verified withdrawal is an authoritative local denial observation.
   // Bad proof/auth/owner/time/content/state checks above never reach this commit.
   return state.heads().get(original.proofId()).status()==Status.ACTIVE;
  }
 }
 private GrantOriginal protectedGrant(Revocation request){
  need(request.operation()!=null&&"REVOKE".equals(request.action())&&request.grant()!=null&&request.expectedRevision()>0&&request.expectedRevision()<=AmvpP1Preparation.MAX_SAFE);text(request.reason());
  // Read only the existing protected immutable original/registration event. The
  // existing Source owns CAS, head state, idempotency and mutation transaction.
  var row=auth.one("SELECT * FROM amvp_p1_policy_grants WHERE grant_id=? FOR UPDATE",request.grant().toString());
  need(row!=null);var grant=parse(Objects.toString(row.get("original_json"),null),Grant.class);String bytes=raw(grant),hash=MemberAuth.hash(bytes);
  need(request.grant().equals(grant.id())&&hash.equals(row.get("original_sha256")));
  UUID registration;
  try{registration=UUID.fromString(Objects.toString(row.get("registration_operation"),""));}catch(IllegalArgumentException invalid){throw rejected();}
  var saved=auth.one("SELECT * FROM amvp_p1_policy_events WHERE operation_id=? FOR UPDATE",registration.toString());need(saved!=null);
  var event=parse(Objects.toString(saved.get("event_json"),null),Event.class);String eventBytes=raw(event);
  need(MemberAuth.hash(eventBytes).equals(saved.get("event_sha256"))&&registration.equals(event.operation())&&request.grant().equals(event.grant())
   &&event.action()==Action.REGISTER&&event.revision()==1&&hash.equals(event.grantSha256())
   &&raw(auth.obj("operation",registration,"action","REGISTER","grant",json.valueToTree(grant))).equals(event.requestOriginal()));
  // Do not require the historical REGISTER qualification to remain live: an
  // expired/withdrawn grant can still have a separately qualified REVOKE.
  return new GrantOriginal(grant,bytes,hash,registration,eventBytes);
 }
 private void checkProfile(Profile profile){
  need(profile!=null&&profile.id()!=null);scope(profile.scope());
  text(profile.issuer());text(profile.subject());text(profile.keyId());digest(profile.keySha256());digest(profile.artifactSha256());digest(profile.profileSha256());
  need(!profile.actions().isEmpty()&&profile.key() instanceof EdECPublicKey k&&k.getParams().getName().equals("Ed25519"));
  need(keyHash(profile.key()).equals(profile.keySha256()));
  live(profile.notBefore(),profile.expiresAt());
 }
 private Verified verify(String envelope){
  enlisted();var state=protectedState.get();need(state!=null&&state.revision()>0);
  var profile=state.profile();checkProfile(profile);
  var wrapper=parse(envelope,Envelope.class);var original=parse(wrapper.original(),Original.class);
  need(FORMAT.equals(original.format())&&original.proofId()!=null&&profile.id().equals(original.profileId())
   &&profile.issuer().equals(original.issuer())&&profile.subject().equals(original.subject())&&profile.keyId().equals(original.keyId())
   &&original.action()!=null&&profile.actions().contains(original.action())&&profile.scope().equals(original.scope())
   &&profile.artifactSha256().equals(original.artifactSha256())&&profile.profileSha256().equals(original.profileSha256()));
  digest(original.requestSha256());live(original.notBefore(),original.expiresAt());
  need(wrapper.requestOriginal()!=null&&MemberAuth.hash(wrapper.requestOriginal()).equals(original.requestSha256()));
  Grant grant;Revocation revocation=null;GrantOriginal protectedOriginal=null;
  if(original.action()==Action.REGISTER){
   var request=parse(wrapper.requestOriginal(),Registration.class);need(request.operation()!=null&&"REGISTER".equals(request.action()));grant=request.grant();
  }else{
   need(original.action()==Action.REVOKE);revocation=parse(wrapper.requestOriginal(),Revocation.class);protectedOriginal=protectedGrant(revocation);grant=protectedOriginal.grant();
  }
  need(grant!=null&&grant.intent()!=null&&grant.intent().binding()!=null
   &&grant.user()==original.scope().user()&&Objects.equals(grant.intent().executor(),original.scope().executor())
   &&Objects.equals(grant.intent().binding().bindingId(),original.scope().binding())&&grant.intent().binding().epoch()==original.scope().epoch()
   &&Objects.equals(grant.issuer(),original.issuer())&&Objects.equals(grant.subject(),original.subject()));
  need(!original.notBefore().isBefore(profile.notBefore())&&!original.expiresAt().isAfter(profile.expiresAt()));
  var head=state.heads().get(original.proofId());need(head!=null&&head.revision()>0&&head.status()!=null&&MemberAuth.hash(envelope).equals(head.envelopeSha256()));
  try{
   need(wrapper.signature()!=null);byte[] signature=Base64.getDecoder().decode(wrapper.signature());
   need(signature.length==64&&Base64.getEncoder().encodeToString(signature).equals(wrapper.signature()));
   var verifier=Signature.getInstance("Ed25519");verifier.initVerify(profile.key());verifier.update(wrapper.original().getBytes(StandardCharsets.UTF_8));need(verifier.verify(signature));
  }catch(GeneralSecurityException|IllegalArgumentException invalid){throw rejected();}
  owner(original.scope());live(original.notBefore(),original.expiresAt());live(profile.notBefore(),profile.expiresAt());
  if(revocation!=null)need(protectedOriginal.equals(protectedGrant(revocation)));
  live(original.notBefore(),original.expiresAt());live(profile.notBefore(),profile.expiresAt());
  need(protectedState.get()==state);
  return new Verified(state,original,envelope,revocation,protectedOriginal);
 }
 @Override public Attestation authenticate(Object trusted,Action action,String exactRequestSha256){
  need(trusted instanceof Input);var input=(Input)trusted;need(input.request()!=null);digest(exactRequestSha256);
  var verified=verify(input.envelope());var original=verified.original();
  need(original.action()==action&&original.requestSha256().equals(exactRequestSha256));
  AdditionalConfigApi.normalChannel(auth);var principal=auth.identity(input.request(),true);
  need(principal.user()==original.scope().user()&&original.scope().executor().toString().equals(principal.executor()));
  // Identity lookup can wait: recheck protected state, owner and time afterwards.
  owner(original.scope());live(original.notBefore(),original.expiresAt());
  if(verified.revocation()!=null)need(verified.grantOriginal().equals(protectedGrant(verified.revocation())));
  live(original.notBefore(),original.expiresAt());
  need(protectedState.get()==verified.state());
  need(consume(verified));
  return new Attestation(original.issuer(),original.subject(),original.action(),original.requestSha256(),
   original.notBefore(),original.expiresAt(),verified.envelope(),MemberAuth.hash(verified.envelope()));
 }
 @Override public boolean current(Attestation attestation){
  if(attestation==null)return false;
  try{
   need(attestation.proofOriginal()!=null&&MemberAuth.hash(attestation.proofOriginal()).equals(attestation.proofSha256()));
   var v=verify(attestation.proofOriginal());var o=v.original();
   need(new Attestation(o.issuer(),o.subject(),o.action(),o.requestSha256(),o.notBefore(),o.expiresAt(),v.envelope(),MemberAuth.hash(v.envelope())).equals(attestation));
   return consume(v);
  }catch(AmvpP1Preparation.Rejected invalid){return false;}
 }
}
