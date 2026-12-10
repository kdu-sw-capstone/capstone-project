package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.*;
import java.security.*;
import java.security.interfaces.EdECPublicKey;
import java.security.spec.X509EncodedKeySpec;
import java.time.Clock;
import java.util.*;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Function;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import static kr.ac.kdu.focurve.AmvpP1SignedQualification.*;
import static kr.ac.kdu.focurve.AmvpP1PolicySource.*;

/** DRAFT_NOT_ADOPTED protected state store/boot contract candidate. No Bean,
 * actual repository, source verifier, issuer, key, SQL, filesystem or boot route.
 * Source must independently qualify exact state/checkpoint and the latest head.
 * Hashes/readback alone do not establish protection or restart freshness.
 */
final class AmvpP1ProtectedStateBoot {
 static final String FORMAT="DRAFT_P1_PROTECTED_STATE_1";
 record Saved(UUID operation,String original,String sha256) {}
 /** Outermost atomic callback; a return is a committed result. Append and head
  * CAS must commit together or roll back together. Lost reply remains unknown.
  * No grant tables may be reinterpreted as this repository.
  */
 interface Repository {<T>T own(boolean write,Function<Tx,T> work);}
 interface Tx {Saved head();Saved operation(UUID operation);Saved digest(String sha256);void append(Saved saved);boolean advance(String expectedSha256,Saved saved);}
 interface Source {
  void verifySnapshot(Object qualifiedInput,String exactState,String stateSha256,String exactCheckpoint,String checkpointSha256);
  void verifyLatest(Object currentInput,Saved exactCommittedHead);
 }
 record ProfileWire(UUID id,String issuer,String subject,String keyId,String publicKeyX509,String keySha256,
   String artifactSha256,String profileSha256,Scope scope,Set<AmvpP1PolicySource.Action> actions,java.time.Instant notBefore,java.time.Instant expiresAt) {
  ProfileWire {actions=Collections.unmodifiableSet(new TreeSet<>(actions));}
 }
 record StateWire(long revision,ProfileWire profile,Map<UUID,Head> heads) {}
 record Body(String format,UUID operation,String previousSha256,String stateOriginal,Checkpoint checkpoint) {}
 record Boot(Qualification qualification,AtomicReference<State> protectedState,Saved original) {}
 private final MemberAuth auth;private final Clock clock;private final Repository repository;private final Source source;private final ObjectMapper json;
 private final ThreadLocal<Boolean> transactionOpen=new ThreadLocal<>();
 AmvpP1ProtectedStateBoot(MemberAuth auth,Clock clock,Repository repository,Source source){
  this.auth=Objects.requireNonNull(auth);this.clock=Objects.requireNonNull(clock);this.repository=Objects.requireNonNull(repository);this.source=Objects.requireNonNull(source);
  json=auth.json.copy().findAndRegisterModules().disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS).enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES).enable(com.fasterxml.jackson.core.JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
 }
 private static void need(boolean ok){if(!ok)throw new AmvpP1Preparation.Rejected("P1_PROTECTED_RESTORE_UNCONFIRMED");}
 private String raw(Object object){return AdditionalConfigContract.canonical(json.valueToTree(object));}
 private <T>T parse(String bytes,Class<T> type){
  need(bytes!=null&&!bytes.isBlank()&&bytes.length()<=4194304);
  try(var p=json.createParser(bytes)){T value=json.readValue(p,type);need(p.nextToken()==null&&raw(value).equals(bytes));return value;}
  catch(java.io.IOException|IllegalArgumentException invalid){throw new AmvpP1Preparation.Rejected("P1_PROTECTED_RESTORE_UNCONFIRMED");}
 }
 private String encode(State state){
  var p=state.profile();var profile=new ProfileWire(p.id(),p.issuer(),p.subject(),p.keyId(),Base64.getEncoder().encodeToString(p.key().getEncoded()),p.keySha256(),p.artifactSha256(),p.profileSha256(),p.scope(),Collections.unmodifiableSet(new TreeSet<>(p.actions())),p.notBefore(),p.expiresAt());
  return raw(new StateWire(state.revision(),profile,Collections.unmodifiableMap(new TreeMap<>(state.heads()))));
 }
 private State decode(String bytes){
  var state=parse(bytes,StateWire.class);var p=state.profile();need(p!=null&&p.publicKeyX509()!=null&&p.keySha256()!=null);
  try{
   byte[] encoded=Base64.getDecoder().decode(p.publicKeyX509());need(Base64.getEncoder().encodeToString(encoded).equals(p.publicKeyX509()));
   var key=KeyFactory.getInstance("Ed25519").generatePublic(new X509EncodedKeySpec(encoded));
   need(key instanceof EdECPublicKey ed&&ed.getParams().getName().equals("Ed25519")&&MessageDigest.isEqual(encoded,key.getEncoded())
    &&HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(encoded)).equals(p.keySha256()));
   var result=new State(state.revision(),new Profile(p.id(),p.issuer(),p.subject(),p.keyId(),key,p.keySha256(),p.artifactSha256(),p.profileSha256(),p.scope(),p.actions(),p.notBefore(),p.expiresAt()),state.heads());
   need(encode(result).equals(bytes));return result;
  }catch(GeneralSecurityException|IllegalArgumentException invalid){throw new AmvpP1Preparation.Rejected("P1_PROTECTED_RESTORE_UNCONFIRMED");}
 }
 private Body body(Saved saved){need(saved!=null&&saved.operation()!=null&&saved.original()!=null&&MemberAuth.hash(saved.original()).equals(saved.sha256()));var body=parse(saved.original(),Body.class);need(FORMAT.equals(body.format())&&saved.operation().equals(body.operation())&&body.checkpoint()!=null);return body;}
 private void transition(Checkpoint previous,Checkpoint next){
  if(previous==null)return;
  need(previous.profileOriginal().equals(next.profileOriginal())&&next.revision()>=previous.revision());
  if(previous.revision()==next.revision())need(raw(previous).equals(raw(next)));
  need(next.proofHashes().entrySet().containsAll(previous.proofHashes().entrySet())&&next.withdrawn().containsAll(previous.withdrawn()));
 }
 private void coherent(Body body){
  var state=decode(body.stateOriginal());var reference=new AtomicReference<>(state);
  // Reuse the actual consumer's restore invariants, not a parallel verifier.
  var verifier=AmvpP1SignedQualification.restored(auth,clock,reference,body.checkpoint());
  need(verifier.capture().checkpoint().equals(body.checkpoint()));
 }
 private <T>T own(boolean write,Function<Tx,T> work){
  need(!TransactionSynchronizationManager.isActualTransactionActive()&&transactionOpen.get()==null);transactionOpen.set(true);
  try{return repository.own(write,actual->{final boolean[] open={true};Thread owner=Thread.currentThread();
   Runnable check=()->need(open[0]&&owner==Thread.currentThread());
   Tx scoped=new Tx(){public Saved head(){check.run();return actual.head();}public Saved operation(UUID op){check.run();return actual.operation(op);}public Saved digest(String sha){check.run();return actual.digest(sha);}public void append(Saved s){check.run();need(write);actual.append(s);}public boolean advance(String sha,Saved s){check.run();need(write);return actual.advance(sha,s);}};
   try{T value=work.apply(scoped);check.run();return value;}finally{open[0]=false;}
  });}finally{transactionOpen.remove();}
 }
 private Saved readChain(Tx tx){
  Saved head=tx.head();need(head!=null);Saved record=head;var seen=new HashSet<String>();Checkpoint newer=null;
  while(record!=null){need(seen.add(record.sha256())&&record.equals(tx.operation(record.operation()))&&record.equals(tx.digest(record.sha256())));var b=body(record);coherent(b);
   if(newer!=null)transition(b.checkpoint(),newer);newer=b.checkpoint();
   if(b.previousSha256()==null)break;record=tx.digest(b.previousSha256());need(record!=null);
  }
  need(head.equals(tx.head()));return head;
 }
 private void qualified(Object input,Body body){String checkpoint=raw(body.checkpoint());source.verifySnapshot(input,body.stateOriginal(),MemberAuth.hash(body.stateOriginal()),checkpoint,MemberAuth.hash(checkpoint));}
 private State boundConsumer(Object currentInput,Saved head,Body body,AmvpP1SignedQualification verifier,AtomicReference<State> publication,State expected){
  // Source verifies an independently supplied current witness. No Repository.own
  // here: the policy consumer can already be inside the owning auth transaction.
  source.verifyLatest(currentInput,head);
  var published=publication.get();need(published!=null&&(expected==null||published==expected)&&encode(published).equals(body.stateOriginal()));
  var capture=verifier.capture();need(capture.checkpoint().equals(body.checkpoint())&&encode(capture.state()).equals(body.stateOriginal()));
  var p=capture.state().profile();var now=clock.instant();need(!now.isBefore(p.notBefore())&&now.isBefore(p.expiresAt()));
  need(publication.compareAndSet(published,published));
  return published;
 }
 private void liveAttestation(Attestation attestation){
  need(attestation!=null&&attestation.notBefore()!=null&&attestation.expiresAt()!=null);
  var now=clock.instant();need(!now.isBefore(attestation.notBefore())&&now.isBefore(attestation.expiresAt()));
 }
 Saved commit(UUID operation,String expectedPrevious,AmvpP1SignedQualification producer,Object qualifiedInput,Object currentInput){
  Objects.requireNonNull(operation);var capture=producer.capture();var b=new Body(FORMAT,operation,expectedPrevious,encode(capture.state()),capture.checkpoint());coherent(b);
  String bytes=raw(b);var candidate=new Saved(operation,bytes,MemberAuth.hash(bytes));qualified(qualifiedInput,b);
  Saved committed=own(true,tx->{
   var prior=tx.operation(operation);
   if(prior!=null){need(prior.equals(candidate)&&prior.equals(readChain(tx)));qualified(qualifiedInput,body(prior));return prior;}
   var old=tx.head();need(Objects.equals(old==null?null:old.sha256(),expectedPrevious));
   if(old!=null){need(old.equals(readChain(tx)));transition(body(old).checkpoint(),b.checkpoint());}
   tx.append(candidate);need(tx.advance(expectedPrevious,candidate));need(candidate.equals(readChain(tx)));qualified(qualifiedInput,b);return candidate;
  });
  // Separate committed readback. Failure here never fabricates rollback/success:
  // exact operation recovery must find the preserved same original.
  Saved readback=own(false,this::readChain);need(readback.equals(committed));qualified(qualifiedInput,body(readback));source.verifyLatest(currentInput,readback);return readback;
 }
 /** Inactive owning caller. No operation/head is generated or silently renewed.
  * Any commit/boot/CAS failure preserves the selected consumer reference. A
  * preserved old reference is not authority: its existing gate rejects a stale
  * head. Retry must supply the same operation/original/expected predecessor.
  */
 Boot stageCommitAndPublish(AtomicReference<Boot> publication,Boot expectedConsumer,UUID operation,String expectedPrevious,
   AmvpP1SignedQualification stagedProducer,Object qualifiedInput,Object currentInput){
  Objects.requireNonNull(publication);Objects.requireNonNull(operation);Objects.requireNonNull(stagedProducer);
  need(publication.get()==expectedConsumer);
  need(expectedConsumer==null?expectedPrevious==null:
   expectedConsumer.original()!=null&&Objects.equals(expectedConsumer.original().sha256(),expectedPrevious));
  Saved committed=commit(operation,expectedPrevious,stagedProducer,qualifiedInput,currentInput);
  Boot candidate=boot(qualifiedInput,currentInput);
  need(committed.equals(candidate.original()));
  // Only the exact fully validated result can replace the expected selection.
  // Never roll back the durable head or overwrite another caller's selection.
  need(publication.compareAndSet(expectedConsumer,candidate));
  return candidate;
 }
 Boot boot(Object qualifiedInput,Object currentInput){
  Saved head=own(false,this::readChain);var b=body(head);qualified(qualifiedInput,b);source.verifyLatest(currentInput,head);
  var state=new AtomicReference<>(decode(b.stateOriginal()));
  // Publication/staging and committed working snapshot are separate references.
  // Even a race after the pre-gate cannot let the delegate observe an uncommitted
  // State and poison its otherwise valid restored observation baseline.
  var verifier=AmvpP1SignedQualification.restored(auth,clock,new AtomicReference<>(state.get()),b.checkpoint());
  need(head.equals(own(false,this::readChain)));qualified(qualifiedInput,b);source.verifyLatest(currentInput,head);
  // This is the real candidate boot endpoint. No consumer is returned before
  // protected commit/readback, qualified latest-head checks and baseline restore.
  Qualification consumer=new Qualification(){
   public Attestation authenticate(Object trusted,Action action,String requestSha256){
    var published=boundConsumer(currentInput,head,b,verifier,state,null);
    var attestation=verifier.authenticate(trusted,action,requestSha256);
    // A failed delegate returns/throws its original denial; positive consumption
    // alone reaches the post-check. No late check masks the first failure.
    boundConsumer(currentInput,head,b,verifier,state,published);liveAttestation(attestation);return attestation;
   }
   public boolean current(Attestation attestation){
    if(attestation==null)return false;
    try{
     var published=boundConsumer(currentInput,head,b,verifier,state,null);
     if(!verifier.current(attestation))return false;
     boundConsumer(currentInput,head,b,verifier,state,published);liveAttestation(attestation);return true;
    }catch(AmvpP1Preparation.Rejected denied){return false;}
   }
  };
  // Raw producer/capture is not published as this consumer. A dirty memory
  // snapshot must be staged/committed and booted separately, never auto-issued.
  return new Boot(consumer,state,head);
 }
}
