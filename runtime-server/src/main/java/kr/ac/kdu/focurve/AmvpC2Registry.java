package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.*;
import java.util.*;
import java.util.function.Function;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.*;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Private inactive C2 candidate. No Bean, route, production identity, default TTL,
 * credential provisioning, execution issuer or C5 remote-revocation guarantee.
 * Registry originals and observation below are INTERNAL candidate records, not Wire DTOs.
 */
final class AmvpC2Registry {
 static final String RESPONSIBLE="김다훈";
 enum Action { APPROVE, REVOKE, EXPORT_FOCUS_ENROLLMENT, PUBLISH_FOCUS_REPLAY_RELEASE, PUBLISH_SITE_ACCESS_RELEASE }
 enum State { ACTIVE, REVOKED }
 record Approval(UUID id,Binding binding,String selectionJson,String evidenceJson,Instant notBefore,Instant expiresAt){}
 record Entry(Approval approval,String original,String sha256,long revision,State state,String eventSha256){}
 record Event(UUID operation,UUID approval,long revision,Action action,String original,String sha256){}
 record Link(UUID preparation,long sourceVersion,String sourceSha256,UUID creationRequest,String creationDigest,
             UUID approval,long approvalRevision,String approvalSha256,String receipt,String selectionSha256){}
 // Evidence of authenticated writer context: supplied only by a future trusted
 // internal authentication adapter. A claimed subject/member bearer is NOT one.
 record Writer(String subject,String responsible,Action action,String requestSha256,Instant notBefore,Instant expiresAt){}
 interface WriterAuthority { Writer authenticate(Object trusted,Action action,String exactRequestSha256); }
 interface MemberReader { Identity authenticate(Object trusted,UUID executor); }
 interface PreparationReader { AmvpP1ServerConnection.SourceRead read(Object trusted,Identity identity,Binding binding,UUID reference,long version); }
 interface Profiles { void verify(Binding binding,JsonNode content,ObjectNode selection,String approvalEvidence); }
 interface Repository {
  <T>T own(boolean write,Function<Tx,T> work);
  <T>T enlisted(boolean write,Function<Tx,T> work);
 }
 interface Tx {
  Binding ownerOf(UUID id); // Immutable locator only; lock actual owner before head/CAS.
  Entry entry(UUID id);
  List<Entry> entries(Binding binding);
  Event event(UUID operation);
  Event approvalEvent(UUID approval,long revision);
  void insert(Entry entry,Event event);
  void advance(Entry before,Entry after,Event event);
  Link link(UUID preparation);
  void insertLink(Link link);
 }
 // Separate authenticated observation; must not be flattened into SourceRead.
 record Observation(UUID approval,long approvalRevision,String approvalOriginal,String approvalSha256,
                    String selectionJson,Link preparation,Instant observedAt,Instant expiresAt){}
 private final MemberAuth auth;private final Repository repository;private final Clock clock;
 private final WriterAuthority writers;private final MemberReader members;private final PreparationReader preparations;private final Profiles profiles;
 private final Set<String> trustedFocusBuilds;
 record Enrollment(UUID operation, String reference, Approval approval){}
 private final java.util.Map<String,Enrollment> enrollments=new java.util.HashMap<>();
 private boolean firstLinkEnrollment;
 private boolean verifiedInstallationEnrollment;
 private Enrollment grayscaleEnrollment;
 private boolean automaticGrayscale;
 private java.util.function.Function<String,Enrollment> deploymentEnrollments=executor->null;

 AmvpC2Registry withDeploymentEnrollments(java.util.function.Function<String,Enrollment> source){
  deploymentEnrollments=java.util.Objects.requireNonNull(source);return this;
 }

 AmvpC2Registry withEnrollment(Enrollment configured){
  if(configured==null)return this;
  validateEnrollment(configured);
  require(enrollments.putIfAbsent(configured.approval().binding().executor(),configured)==null,
    "C2_ENROLLMENT_CONFIGURATION_INVALID");
  return this;
 }

 private void validateEnrollment(Enrollment configured){
  require(configured.operation()!=null&&!trustedFocusBuilds.isEmpty()&&configured.reference()!=null&&!configured.reference().isBlank(),
    "C2_ENROLLMENT_CONFIGURATION_INVALID");
  validate(configured.approval());
  var streams=parse(configured.approval().selectionJson()).path("selected");
  require(streams.size()==1&&"AMVP_FOCUS_CONTROL_1".equals(streams.path("FOCUS_CONTROL").asText()),
    "C2_ENROLLMENT_CONFIGURATION_INVALID");

 }

 AmvpC2Registry withFirstLinkEnrollment(boolean enabled){
  firstLinkEnrollment=enabled;
  return this;
 }

 AmvpC2Registry withVerifiedInstallationEnrollment(boolean enabled){
  verifiedInstallationEnrollment=enabled;
  return this;
 }

 AmvpC2Registry withGrayscaleEnrollment(Enrollment configured,String verifiedEvidence){
  if(configured==null)return this;
  require(grayscaleEnrollment==null&&configured.operation()!=null&&configured.reference()!=null
    &&!configured.reference().isBlank(),"C2_ENROLLMENT_CONFIGURATION_INVALID");
  validateGrayscale(configured.approval(),verifiedEvidence);
  grayscaleEnrollment=configured;
  return this;
 }

 private void validateGrayscale(Approval approval,String verifiedEvidence){
  validate(approval);
  var selected=parse(approval.selectionJson());
  var streams=selected.path("selected");
  var features=selected.path("selected_feature_ids");
  var evidence=parse(approval.evidenceJson());
  var profile=evidence.path("profiles").path("YT-09");
  var artifact=evidence.path("artifact");
  var selectedIds=new ArrayList<String>();
  features.forEach(feature->selectedIds.add(feature.asText()));
  var allIds=new TreeSet<>(AmvpGrayscaleProfileVerifier.INTERNAL_IDS);
  allIds.addAll(List.of("YT-01","YT-09"));
  require(streams.size()==2&&"AMVP_RUNTIME_PACKAGE_1".equals(streams.path("RUNTIME_POLICY").asText())
    &&"AMVP_CONTENT_2".equals(streams.path("ADDITIONAL_CONTENT").asText())
    &&(selectedIds.equals(List.of("YT-09"))||selectedIds.equals(List.of("YT-01","YT-09"))
      ||selectedIds.equals(List.copyOf(allIds)))
    &&profile.isObject()&&!profile.isEmpty()&&artifact.has("files")
    &&trustedFocusBuilds.contains(selected.path("verified_artifact_sha256").asText())
    &&hash(approval.evidenceJson()).equals(verifiedEvidence),"C2_ENROLLMENT_CONFIGURATION_INVALID");
  var installedFiles=new HashSet<String>();
  artifact.path("files").forEach(file->installedFiles.add(file.path("path").asText()));
  for(String id:selectedIds){
   if(id.equals("YT-09"))continue;
   String path=id.equals("YT-01")?"content/always-youtube-home.js":"content/always-internal.bundle.js";
   require(installedFiles.contains(path)&&path.equals(evidence.path("profiles").path(id).path("source").asText())
    &&(id.equals("YT-01")||installedFiles.contains("content/always-options/"+id+".js")),
    "C2_ENROLLMENT_CONFIGURATION_INVALID");
  }
  var initialZone=profile.get("initial_timezone");
  if(initialZone!=null)require(initialZone.isTextual()&&initialZone.asText().length()<=80
    &&ZoneId.getAvailableZoneIds().contains(initialZone.asText()),"C2_GRAYSCALE_TIMEZONE_INVALID");
 }

 AmvpC2Registry withAutomaticGrayscale(boolean enabled){
  automaticGrayscale=enabled;
  return this;
 }

 private Enrollment automaticGrayscaleDeployment;
 private record PublicBetaBuild(String version,String callback){}
 private final Map<PublicBetaBuild,Enrollment> publicBetaReleases=new HashMap<>();
 private UUID automaticGrayscalePredecessor;

 AmvpC2Registry withPublicBetaRelease(Enrollment release){
  if(release!=null){
   validateEnrollment(release);
   var artifact=parse(release.approval().evidenceJson()).path("artifact");
   require(auth.origin.equals(artifact.path("origin").asText()),"C2_PUBLIC_BETA_RELEASE_ORIGIN_REQUIRED");
   var build=new PublicBetaBuild(artifact.path("version").asText(),
    "chrome-extension://"+artifact.path("extension_id").asText()+"/popup/popup.html");
   require(!publicBetaReleases.containsKey(build),"C2_PUBLIC_BETA_DUPLICATE_RELEASE");
   publicBetaReleases.put(build,release);
  }
  return this;
 }

 boolean shouldPrepareLinkedCapabilities(String executor){
  return !publicBetaReleases.isEmpty()||hasEnrollment(executor);
 }

 private Enrollment publicBetaEnrollment(Binding binding){
  if(publicBetaReleases.isEmpty())return null;
  var linked=auth.one("""
   SELECT i.client_version,
     (SELECT l.callback_uri FROM link_requests l
      WHERE l.executor_id=i.id AND l.approved_user_id=i.current_user_id AND l.consumed_at IS NOT NULL
      ORDER BY l.consumed_at DESC,l.id DESC LIMIT 1) AS callback_uri
   FROM extension_installations i WHERE i.id=? AND i.current_user_id=?
   """,binding.executor(),binding.user());
  if(linked==null)return null;
  var enrollment=publicBetaReleases.get(new PublicBetaBuild(Objects.toString(linked.get("client_version"),""),
   Objects.toString(linked.get("callback_uri"),"")));
  if(enrollment==null)return null;
  var release=enrollment.approval();
  var now=clock.instant();
  if(now.isBefore(release.notBefore())||!now.isBefore(release.expiresAt()))return null;
  // The server-owned release supplies the artifact and supported features. The
  // link is an installation/account check; its version is not remote attestation.
  var scope="public-beta:"+release.id()+":"+binding.id();
  var selection=parse(release.selectionJson()).put("executor_id",binding.executor())
   .put("owner_binding_id",binding.id()).put("owner_epoch",binding.epoch())
   .put("negotiation_id",grayscaleId(scope,"negotiation").toString())
   .put("capability_receipt_id",grayscaleId(scope,"receipt").toString())
   .put("verification_ref","public-beta-release");
  var approval=new Approval(grayscaleId(scope,"approval"),binding,canonical(selection),release.evidenceJson(),
   release.notBefore(),release.expiresAt());
  return new Enrollment(grayscaleId(scope,"operation"),"public-beta-release",approval);
 }

 AmvpC2Registry withAutomaticGrayscalePredecessor(UUID approval){
  automaticGrayscalePredecessor=approval;
  return this;
 }

 AmvpC2Registry withAutomaticGrayscaleDeployment(Enrollment configured){
  if(configured!=null)validateEnrollment(configured);
  automaticGrayscaleDeployment=configured;
  return this;
 }

 private Enrollment automaticGrayscaleFor(Binding binding){
  if(!automaticGrayscale||grayscaleEnrollment!=null)return null;
  var installed=automaticGrayscaleDeployment;
  if(installed==null||!installed.approval().binding().executor().equals(binding.executor()))
   installed=deploymentEnrollment(binding.executor());
  if(automaticGrayscaleDeployment!=null&&installed!=null&&!installed.approval().binding().equals(binding)
    &&!canEnrollVerifiedInstallation(installed,binding))installed=null;
  installed=withPublicBetaFallback(binding,installed);
  if(installed==null)return null;
  validateEnrollment(installed);
  var release=installed.approval();
  require(release.binding().executor().equals(binding.executor()),"C2_ENROLLMENT_CONFIGURATION_INVALID");
  Instant now=clock.instant();
  if(now.isBefore(release.notBefore())||!now.isBefore(release.expiresAt()))return null;
  var evidence=parse(release.evidenceJson());
  var artifact=evidence.path("artifact");
  // Require the product receiver and effect code in the verified release inventory.
  var files=new HashSet<String>();
  artifact.path("files").forEach(file->files.add(file.path("path").asText()));
  if(!files.containsAll(Set.of("background/member-a1-core.bundle.js","integration/member-a1-bootstrap.js",
     "content/grayscale.mjs","content/always-grayscale.js")))return null;
  ((ObjectNode)evidence.path("profiles")).set("YT-09",auth.obj("initial_timezone","Asia/Seoul",
   "source","content/grayscale.mjs"));
  String scope="installed-yt09:"+release.id()+":"+binding.id()+":"+artifact.path("sha256").asText();
  var selection=parse(release.selectionJson()).put("owner_binding_id",binding.id()).put("owner_epoch",binding.epoch());
  selection.put("negotiation_id",grayscaleId(scope,"negotiation").toString());
  selection.put("capability_receipt_id",grayscaleId(scope,"receipt").toString());
  selection.put("verification_ref","installed-yt09");
  selection.putObject("selected").put("RUNTIME_POLICY","AMVP_RUNTIME_PACKAGE_1").put("ADDITIONAL_CONTENT","AMVP_CONTENT_2");
  var ids=new TreeSet<String>();
  ids.add("YT-09");
  if(files.contains("content/always-youtube-home.js")){
   ids.add("YT-01");
   ((ObjectNode)evidence.path("profiles")).set("YT-01",auth.obj("source","content/always-youtube-home.js"));
   if(files.contains("content/always-internal.bundle.js")&&AmvpGrayscaleProfileVerifier.INTERNAL_IDS.stream()
     .allMatch(id->files.contains("content/always-options/"+id+".js"))){
    ids.addAll(AmvpGrayscaleProfileVerifier.INTERNAL_IDS);
    for(String id:AmvpGrayscaleProfileVerifier.INTERNAL_IDS)
     ((ObjectNode)evidence.path("profiles")).set(id,auth.obj("source","content/always-internal.bundle.js"));
    var urlSource=AmvpGrayscaleProfileVerifier.URL_RESTRICTIONS_SOURCE;
    if(files.contains(urlSource)){
     ((ObjectNode)evidence.path("profiles")).set("KEYWORD_URL",auth.obj("source",urlSource));
     ((ObjectNode)evidence.path("profiles")).set("ADULT_DOMAINS",auth.obj("source",urlSource));
    }
    var blurSource=AmvpGrayscaleProfileVerifier.BLUR_SOURCE;
    if(files.containsAll(Set.of(blurSource,"integration/always-image-blur.js",
      "content/always-image-blur.bundle.js","models/sensitive-image/model.json","models/sensitive-image/weights.bin")))
     ((ObjectNode)evidence.path("profiles")).set("SENSITIVE_IMAGE_BLUR",auth.obj("source",blurSource));
   }
  }
  var selectedFeatures=selection.putArray("selected_feature_ids");
  ids.forEach(selectedFeatures::add);
  var approval=new Approval(grayscaleId(scope,"approval"),binding,canonical(selection),canonical(evidence),
   release.notBefore(),release.expiresAt());
  validateGrayscale(approval,hash(approval.evidenceJson()));
  return new Enrollment(grayscaleId(scope,"operation"),"verified-installed-release",approval);
 }

 private static UUID grayscaleId(String scope,String kind){
  return UUID.nameUUIDFromBytes((scope+":"+kind).getBytes(java.nio.charset.StandardCharsets.UTF_8));
 }

 ObjectNode prepareAutomaticGrayscale(Identity principal,Binding binding){
  var configured=automaticGrayscaleFor(binding);
  if(configured==null)return null;
  boolean replaced=retirePreviousAutomaticGrayscale(binding,configured);
  enroll(binding,configured,Set.of("RUNTIME_POLICY","ADDITIONAL_CONTENT"));
  var enrolled=repository.enlisted(false,tx->tx.entry(configured.approval().id()));
  if(enrolled==null||enrolled.state()!=State.ACTIVE){
   require(!replaced,"C2_CAPABILITY_UNCONFIRMED");
   return null;
  }
  var receipt=new AmvpPreparedCapabilitySource(auth,authority(),clock);
  var approval=verifiedApproval(principal,binding,"RUNTIME_POLICY");
  require(approval.equals(verifiedApproval(principal,binding,"ADDITIONAL_CONTENT")),
   "C2_CAPABILITY_UNCONFIRMED");
  var selected=receipt.recordVerified(principal,binding,"RUNTIME_POLICY");
  initializeGrayscaleTimezone(binding,approval);
  var publisher=new AmvpPolicyPublisher(auth,authority(),clock);
  if(replaced)publisher.republishAfterCapabilityChange(binding.id());
  publisher.restoreReturningContent(binding);
  return selected;
 }

 private boolean retirePreviousAutomaticGrayscale(Binding binding,Enrollment configured){
  var predecessor=automaticGrayscalePredecessor;
  if(predecessor==null||automaticGrayscaleDeployment==null||
     !automaticGrayscaleDeployment.approval().binding().equals(binding))return false;
  return repository.enlisted(true,tx->{
   owner(binding,true);
   if(tx.entry(configured.approval().id())!=null)return false;
   var old=tx.entry(predecessor);
   require(old!=null&&old.state()==State.ACTIVE&&old.approval().binding().equals(binding),"C2_APPROVAL_CHANGED");
   current(old);
   var previous=parse(old.approval().selectionJson());
   var next=parse(configured.approval().selectionJson());
   var features=new HashSet<String>();
   next.path("selected_feature_ids").forEach(value->features.add(value.asText()));
   boolean sameRelease=previous.path("verified_artifact_sha256").equals(next.path("verified_artifact_sha256"));
   boolean renewal=sameRelease&&old.approval().evidenceJson().equals(configured.approval().evidenceJson())
    &&previous.path("selected_feature_ids").equals(next.path("selected_feature_ids"))
    &&configured.approval().expiresAt().isAfter(old.approval().expiresAt());
   require("installed-yt09".equals(previous.path("verification_ref").asText())
    &&previous.path("selected").equals(next.path("selected"))
    &&(!sameRelease||renewal)
    &&previous.path("selected_feature_ids").size()<=features.size(),"C2_REPLACEMENT_SCOPE_INVALID");
   previous.path("selected_feature_ids").forEach(value->require(features.contains(value.asText()),"C2_REPLACEMENT_SCOPE_INVALID"));
   var operation=grayscaleId(configured.approval().id().toString(),"retire-"+predecessor);
   String reason=renewal?"Installed content approval renewed":"Installed content build updated";
   String raw=canonical(auth.obj("approval",predecessor,"expectedRevision",old.revision(),"reason",reason));
   String digest=hash(canonical(auth.obj("operation",operation,"action",Action.REVOKE.name(),"original",parse(raw))));
   var writer=new Writer(configured.reference(),RESPONSIBLE,Action.REVOKE,digest,
    configured.approval().notBefore(),configured.approval().expiresAt());
   long revision=AdditionalConfigContract.next(old.revision());
   var event=event(operation,predecessor,revision,Action.REVOKE,raw,old.eventSha256(),writer);
   tx.advance(old,new Entry(old.approval(),old.original(),old.sha256(),revision,State.REVOKED,event.sha256()),event);
   return true;
  });
 }

 Event approveGrayscale(Object trusted,UUID operation,Approval supplied,String evidenceSha256){
  validateGrayscale(supplied,evidenceSha256);
  return approve(trusted,operation,supplied,true);
 }

 void enrollGrayscale(Binding binding,ObjectNode offer){
  var configured=grayscaleEnrollment;
  if(configured==null||!configured.approval().binding().equals(binding))return;
  var selection=parse(configured.approval().selectionJson());
  check(offer.path("negotiation_id").equals(selection.path("negotiation_id"))
    &&offer.path("artifact_sha256").equals(selection.path("verified_artifact_sha256")),503,"CAPABILITY_NOT_VERIFIED");
  enroll(binding,configured,Set.of("RUNTIME_POLICY","ADDITIONAL_CONTENT"));
 }

 void initializeGrayscaleTimezone(Binding binding,Entry approval){
  var configured=grayscaleEnrollment;
  if(configured==null||!configured.approval().equals(approval.approval()))configured=automaticGrayscaleFor(binding);
  if(configured==null||!configured.approval().equals(approval.approval())||!approval.approval().binding().equals(binding))return;
  var zone=parse(approval.approval().evidenceJson()).path("profiles").path("YT-09").get("initial_timezone");
  if(zone==null)return;
  var versions=java.time.zone.ZoneRulesProvider.getVersions(zone.asText());
  require(!versions.isEmpty(),"C2_GRAYSCALE_TIMEZONE_INVALID");
  transaction();
  // Only the approved first value. Changes use the independent day-boundary contract.
  auth.db.update("""
    INSERT INTO amvp_timezone_states(executor_id,applied_zone,applied_version,desired_zone,desired_version,effective_at,tzdb_version)
    VALUES(?,?,1,?,1,?,?) ON DUPLICATE KEY UPDATE executor_id=executor_id
    """,binding.executor(),zone.asText(),zone.asText(),LocalDateTime.ofInstant(clock.instant(),ZoneOffset.UTC),versions.lastKey());
 }

 boolean hasEnrollment(String executor){return enrollments.containsKey(executor)||deploymentEnrollments.apply(executor)!=null;}

 private Enrollment deploymentEnrollment(String executor){
  var local=enrollments.get(executor);
  return local!=null?local:deploymentEnrollments.apply(executor);
 }

 private Enrollment enrollmentFor(Binding binding){
  return withPublicBetaFallback(binding,resolveEnrollment(binding,deploymentEnrollment(binding.executor())));
 }

 private Enrollment withPublicBetaFallback(Binding binding,Enrollment manual){
  if(manual!=null&&clock.instant().isBefore(manual.approval().expiresAt()))return manual;
  return publicBetaEnrollment(binding);
 }

 // Both enrollment and native registration must derive the same owner-specific identity.
 private Enrollment resolveEnrollment(Binding binding,Enrollment enrollment){
  if(enrollment==null)return null;
  validateEnrollment(enrollment);
  var expected=enrollment.approval();
  if(expected.binding().equals(binding))return enrollment;
  if(canEnrollVerifiedInstallation(enrollment,binding)){
   var scope="installed-focus:"+expected.id()+":"+binding.id();
   var selection=parse(expected.selectionJson()).put("owner_binding_id",binding.id()).put("owner_epoch",binding.epoch())
    .put("negotiation_id",grayscaleId(scope,"negotiation").toString())
    .put("capability_receipt_id",grayscaleId(scope,"receipt").toString());
   var approval=new Approval(grayscaleId(scope,"approval"),binding,canonical(selection),expected.evidenceJson(),
    expected.notBefore(),expected.expiresAt());
   validate(approval);
   return new Enrollment(grayscaleId(scope,"operation"),enrollment.reference(),approval);
  }
  if(!firstLinkEnrollment||binding.epoch()!=1||binding.user()!=expected.binding().user()
    ||!binding.executor().equals(expected.binding().executor()))return null;
  var selection=parse(expected.selectionJson()).put("owner_binding_id",binding.id());
  var approval=new Approval(expected.id(),binding,canonical(selection),expected.evidenceJson(),
    expected.notBefore(),expected.expiresAt());
  validate(approval);
  return new Enrollment(enrollment.operation(),enrollment.reference(),approval);
 }

 boolean matchesPinnedRecoveryEnrollment(Enrollment pinned,Approval persisted){
  var expected=pinned;
  if(!pinned.approval().equals(persisted)){
   var binding=persisted.binding();
   if(!pinned.approval().binding().executor().equals(binding.executor())
     ||!pinned.equals(deploymentEnrollment(binding.executor())))return false;
   expected=resolveEnrollment(binding,pinned);
   if(expected==null||!expected.approval().equals(persisted))return false;
  }
  var expectedIssuance=expected;
  return repository.enlisted(false,tx->{
   var entry=tx.entry(persisted.id());
   return entry!=null&&entry.state()==State.ACTIVE&&entry.approval().equals(persisted)
     &&verifiedIssuance(tx,entry).equals(expectedIssuance);
  });
 }

 private boolean canEnrollVerifiedInstallation(Enrollment deployment,Binding binding){
  return verifiedInstallationEnrollment&&deployment.approval().binding().executor().equals(binding.executor());
 }

 void ensureLinkedOwnerBinding(long user,String executor){
  transaction();
  // Both token exchange and refresh hold the installation row lock.
  var active=auth.db.queryForList("""
    SELECT user_id FROM amvp_owner_bindings
    WHERE executor_id=? AND state='ACTIVE' AND closed_at IS NULL FOR UPDATE
    """,executor);
  if(!active.isEmpty()){
   check(active.size()==1&&((Number)active.getFirst().get("user_id")).longValue()==user,409,"STALE_OWNER");
   return;
  }
  long epoch=auth.db.queryForObject("SELECT COALESCE(MAX(owner_epoch),0) FROM amvp_owner_bindings WHERE executor_id=?",Long.class,executor);
  int inserted=auth.db.update("""
    INSERT INTO amvp_owner_bindings(binding_id,executor_id,user_id,owner_epoch,state,created_at,closed_at)
    VALUES(?,?,?,?,'ACTIVE',?,NULL)
    """,MemberAuth.id(),executor,user,Math.addExact(epoch,1),LocalDateTime.ofInstant(clock.instant(),ZoneOffset.UTC));
  require(inserted==1,"C2_FIRST_BINDING_UNCONFIRMED");
 }

 void enroll(Binding binding){
  enroll(binding,enrollmentFor(binding),Set.of("FOCUS_CONTROL"));
 }

 private void enroll(Binding binding,Enrollment configured,Set<String> streams){
  if(configured==null)return;
  var approval=configured.approval();
  Instant now=clock.instant();
  if(now.isBefore(approval.notBefore())||!now.isBefore(approval.expiresAt()))return;
  var operation=configured.operation();
  String raw=original(approval);
  String digest=hash(canonical(auth.obj("operation",operation,"action",Action.APPROVE.name(),"original",parse(raw))));
  repository.enlisted(true,tx->{
   owner(binding,true);
   if(replay(tx,operation,approval.id(),Action.APPROVE,raw)!=null)return null;
   for(var entry:tx.entries(binding)){
    var selected=parse(entry.approval().selectionJson()).path("selected");
    if(entry.state()==State.ACTIVE&&now.isBefore(entry.approval().expiresAt())
      &&streams.stream().anyMatch(selected::has))return null;
   }
   require(tx.entry(approval.id())==null,"C2_APPROVAL_ID_REUSE");
   var writer=new Writer(configured.reference(),RESPONSIBLE,Action.APPROVE,digest,approval.notBefore(),approval.expiresAt());
   var event=event(operation,approval.id(),1,Action.APPROVE,raw,null,writer);
   tx.insert(new Entry(approval,raw,hash(raw),1,State.ACTIVE,event.sha256()),event);
   return null;
  });
 }
 private final ObjectMapper json;private final AdditionalConfigContract contract;
 AmvpC2Registry(MemberAuth auth,Repository repository,Clock clock,WriterAuthority writers,
                MemberReader members,PreparationReader preparations,Profiles profiles){
  this(auth,repository,clock,writers,members,preparations,profiles,Set.of());
 }
 AmvpC2Registry(MemberAuth auth,Repository repository,Clock clock,WriterAuthority writers,
                MemberReader members,PreparationReader preparations,Profiles profiles,Set<String> trustedFocusBuilds){
  this.trustedFocusBuilds=Set.copyOf(trustedFocusBuilds);
  if(this.trustedFocusBuilds.stream().anyMatch(digest->!digest.matches("[a-f0-9]{64}")))
   throw new IllegalArgumentException("C2_TRUSTED_BUILD_DIGEST_INVALID");
  this.auth=Objects.requireNonNull(auth);this.repository=Objects.requireNonNull(repository);this.clock=Objects.requireNonNull(clock);
  this.writers=writers==null?(t,a,h)->{throw deny("C2_WRITER_UNAUTHENTICATED");}:writers;
  this.members=members==null?(t,e)->{throw deny("C2_READER_UNAUTHENTICATED");}:members;
  this.preparations=preparations==null?(t,p,b,r,v)->{throw deny("C2_PREPARATION_UNCONFIRMED");}:preparations;
  this.profiles=profiles==null?(b,c,s,e)->{throw deny("C2_PROFILE_UNCONFIRMED");}:profiles;
  json=auth.json.copy().enable(com.fasterxml.jackson.core.JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
  contract=new AdditionalConfigContract(json);
 }
 // Intentional registry denial, distinct from unrelated programming exceptions.
 static final class Rejected extends IllegalStateException {Rejected(String code){super(code);}}
 static RuntimeException deny(String code){return new Rejected(code);}
 private static void require(boolean ok,String code){if(!ok)throw deny(code);}
 private String canonical(JsonNode value){return AdditionalConfigContract.canonical(value);}
 private ObjectNode parse(String raw){try(var parser=json.createParser(raw)){
  JsonNode n=json.readTree(parser);require(n!=null&&n.isObject()&&parser.nextToken()==null,"C2_ORIGINAL_INVALID");
  require(raw.equals(canonical(n)),"C2_NONCANONICAL_ORIGINAL");return (ObjectNode)n;
 }catch(java.io.IOException e){throw deny("C2_ORIGINAL_INVALID");}}
 private String original(Approval a){return canonical(auth.obj("approval",a.id(),"responsible",RESPONSIBLE,
  "owner",Long.toString(a.binding().user()),"executor",a.binding().executor(),"binding",a.binding().id(),"epoch",a.binding().epoch(),
  "selection",parse(a.selectionJson()),"evidence",parse(a.evidenceJson()),"notBefore",a.notBefore().toString(),"expiresAt",a.expiresAt().toString()));}
 private void validate(Approval a){
  require(a!=null&&a.id()!=null&&a.binding()!=null,"C2_APPROVAL_INVALID");
  contract.validate("Uuid",json.valueToTree(a.binding().id()));contract.validate("Uuid",json.valueToTree(a.binding().executor()));
  require(a.binding().user()>0&&a.binding().epoch()>0,"C2_APPROVAL_INVALID");
  require(a.notBefore()!=null&&a.expiresAt()!=null&&a.notBefore().isBefore(a.expiresAt())
    &&a.notBefore().getNano()%1_000_000==0&&a.expiresAt().getNano()%1_000_000==0,"C2_EXPLICIT_LIFETIME_REQUIRED");
  var s=parse(a.selectionJson());contract.validate("CapabilitySelection",s);
  require(s.path("executor_id").asText().equals(a.binding().executor())&&s.path("owner_binding_id").asText().equals(a.binding().id())
    &&s.path("owner_epoch").asLong()==a.binding().epoch()&&Instant.parse(s.path("expires_at").asText()).equals(a.expiresAt()),"C2_SELECTION_SCOPE_MISMATCH");
  // Exact approval of this entire evidence original must come from writers.
  // This code never labels an arbitrary document/hash as verified artifact/license evidence.
  var evidence=parse(a.evidenceJson());var keys=new HashSet<String>();evidence.fieldNames().forEachRemaining(keys::add);
  require(keys.equals(Set.of("artifact","license","profiles"))&&evidence.path("artifact").isObject()&&!evidence.path("artifact").isEmpty()
    &&evidence.path("license").isObject()&&!evidence.path("license").isEmpty()&&evidence.path("profiles").isObject()&&!evidence.path("profiles").isEmpty()
    &&evidence.path("artifact").path("sha256").asText().equals(s.path("verified_artifact_sha256").asText()),"C2_APPROVAL_EVIDENCE_REQUIRED");
  var artifact=(ObjectNode)evidence.path("artifact");
  if(!trustedFocusBuilds.isEmpty()&&s.path("selected").has("FOCUS_CONTROL"))
   require(artifact.has("files")&&trustedFocusBuilds.contains(artifact.path("sha256").asText()),
     "C2_FOCUS_BUILD_NOT_TRUSTED");
  if(artifact.has("files"))validateInstalledBuild(artifact);
 }
 private void validateInstalledBuild(ObjectNode artifact){
  String extension=artifact.path("extension_id").asText();
  String version=artifact.path("version").asText();
  var files=artifact.path("files");
  require(extension.matches("[a-p]{32}")&&version.matches("[0-9]+([.][0-9]+){0,3}")
    &&auth.callbacks.contains("chrome-extension://"+extension+"/popup/popup.html")
    &&files.isArray()&&!files.isEmpty(),"C2_INSTALLED_BUILD_INVALID");
  String previous="";
  boolean manifest=false;
  for(var file:files){
   String path=file.path("path").asText();
   require(file.isObject()&&file.size()==2&&path.compareTo(previous)>0
     &&!path.contains("\\")&&!path.startsWith("/")&&!path.contains(":")
     &&Arrays.stream(path.split("/",-1)).noneMatch(part->part.isBlank()||part.equals(".")||part.equals(".."))
     &&file.path("sha256").asText().matches("[a-f0-9]{64}"),"C2_INSTALLED_BUILD_INVALID");
   manifest|=path.equals("manifest.json");
   previous=path;
  }
  var build=auth.obj("extension_id",extension,"version",version,"files",files);
  if(artifact.has("origin")){
   require(auth.origin.equals(artifact.path("origin").asText()),"C2_INSTALLED_BUILD_INVALID");
   for(var file:files)require(!Set.of("release-config.js","launch-context.json")
     .contains(file.path("path").asText()),"C2_INSTALLED_BUILD_INVALID");
   build.put("origin",auth.origin);
  }
  require(manifest&&hash(canonical(build)).equals(artifact.path("sha256").asText()),"C2_INSTALLED_BUILD_INVALID");
 }

 private java.util.function.Consumer<Approval> recoveryRegistrar;
 private UUID registeredRecoveryApproval;
 private final AmvpFocusRecoveryRegistrationQueue recoveryRegistrations=
   new AmvpFocusRecoveryRegistrationQueue(this::registerQueuedRecovery);

 AmvpC2Registry withLocalRecoveryRegistrar(java.util.function.Consumer<Approval> registrar){
  recoveryRegistrar=registrar;
  return this;
 }

 void registerRecoveryAfterCommit(Identity principal,Binding binding){
  if(recoveryRegistrar==null)return;
  org.springframework.transaction.support.TransactionSynchronizationManager.registerSynchronization(
   new org.springframework.transaction.support.TransactionSynchronization(){
    @Override public void afterCommit(){
     recoveryRegistrations.submit(principal,binding);
    }
   });
 }

 private void registerQueuedRecovery(AmvpFocusRecoveryRegistrationQueue.Request request){
  var binding=request.binding();
  registeredRecoveryApproval=withCapabilityTransaction(auth,true,authority->{
   owner(binding,true);
   var approval=verifiedFocusApproval(request.principal(),binding).approval();
   if(!approval.id().equals(registeredRecoveryApproval))recoveryRegistrar.accept(approval);
   return approval.id();
  });
 }

 void prepareFocusForLinkedInstallation(long user,String executor){
  ensureLinkedOwnerBinding(user,executor);
  if(trustedFocusBuilds.isEmpty())return;
  var principal=new Identity(user,executor);
  var support=new AmvpBridgeSupport(auth,authority());
  Binding binding;
  try{
   binding=support.binding(principal,executor,true);
   prepareAutomaticGrayscale(principal,binding);
   enroll(binding);
   verifiedFocusApproval(principal,binding);
  }catch(Failure failure){
   if("STALE_OWNER".equals(failure.code))return;
   throw failure;
  }catch(Rejected rejected){
   if("C2_CAPABILITY_UNCONFIRMED".equals(rejected.getMessage()))return;
   throw rejected;
  }
  new AmvpPreparedCapabilitySource(auth,authority(),clock)
    .recordVerified(principal,binding,"FOCUS_CONTROL");
  registerRecoveryAfterCommit(principal,binding);
 }

 void closeDisconnectedBinding(long user,String executor){
  transaction();
  auth.db.update("""
    UPDATE amvp_owner_bindings SET state='CLOSED',closed_at=?
    WHERE user_id=? AND executor_id=? AND state='ACTIVE' AND closed_at IS NULL
    """,java.time.LocalDateTime.ofInstant(clock.instant(),java.time.ZoneOffset.UTC),user,executor);
 }

 private void owner(Binding b,boolean lock){
  var p=new Identity(b.user(),b.executor());
  require(new AmvpBridgeSupport(auth,authority()).binding(p,b.executor(),lock).equals(b),"C2_STALE_OWNER");
 }
 private Writer writer(Object t,Action action,String requestHash){
  var w=writers.authenticate(t,action,requestHash);Instant now=clock.instant();
  require(w!=null&&w.subject()!=null&&!w.subject().isBlank()&&RESPONSIBLE.equals(w.responsible())&&w.action()==action
    &&requestHash.equals(w.requestSha256())&&w.notBefore()!=null&&w.expiresAt()!=null
    &&!now.isBefore(w.notBefore())&&now.isBefore(w.expiresAt()),"C2_WRITER_UNAUTHENTICATED");return w;
 }
 private void intact(Entry e){
  require(e!=null,"C2_APPROVAL_ABSENT");validate(e.approval());
  require(e.revision()>0&&e.revision()<=AdditionalConfigContract.MAX_VERSION&&e.original().equals(original(e.approval()))
    &&e.sha256().equals(hash(e.original())),"C2_REGISTRY_UNCONFIRMED");
 }
 private void current(Entry e){
  intact(e);Instant now=clock.instant();require(e.state()==State.ACTIVE&&!now.isBefore(e.approval().notBefore())&&now.isBefore(e.approval().expiresAt()),"C2_APPROVAL_NOT_CURRENT");
 }
 private Event event(UUID op,UUID id,long revision,Action action,String request,String previous,Writer w){
  String raw=canonical(auth.obj("operation",op,"approval",id,"revision",revision,"action",action.name(),
    "request",parse(request),"previous",previous,"writerSubject",w.subject(),"writerRequestSha256",w.requestSha256(),"responsible",w.responsible(),"at",clock.instant().toString()));
  return new Event(op,id,revision,action,raw,hash(raw));
 }
 private Event replay(Tx tx,UUID op,UUID id,Action action,String request){
  var prior=tx.event(op);if(prior==null)return null;
  require(prior.approval().equals(id)&&prior.action()==action&&prior.sha256().equals(hash(prior.original()))
    &&parse(prior.original()).path("request").equals(parse(request)),"C2_OPERATION_CONFLICT");return prior;
 }
 Event approve(Object trusted,UUID operation,Approval supplied){
  return approve(trusted,operation,supplied,false);
 }
 private Event approve(Object trusted,UUID operation,Approval supplied,boolean currentReplay){
  Objects.requireNonNull(operation);validate(supplied);String raw=original(supplied);
  String requestHash=hash(canonical(auth.obj("operation",operation,"action",Action.APPROVE.name(),"original",parse(raw))));
  Writer before=writer(trusted,Action.APPROVE,requestHash);
  return repository.own(true,tx->{owner(supplied.binding(),true);var prior=replay(tx,operation,supplied.id(),Action.APPROVE,raw);
   if(prior!=null){
    if(currentReplay)current(tx.entry(supplied.id()));
    require(before.equals(writer(trusted,Action.APPROVE,requestHash)),"C2_WRITER_CHANGED");
    return prior;
   }
   require(tx.entry(supplied.id())==null,"C2_APPROVAL_ID_REUSE");
   Instant now=clock.instant();require(!now.isBefore(supplied.notBefore())&&now.isBefore(supplied.expiresAt()),"C2_APPROVAL_NOT_CURRENT");
   var selected=parse(supplied.selectionJson());
   for(var other:tx.entries(supplied.binding())){
    if(other.state()!=State.ACTIVE||!now.isBefore(other.approval().expiresAt()))continue;
    var existing=parse(other.approval().selectionJson());var streams=selected.path("selected").fieldNames();
    while(streams.hasNext())require(!existing.path("selected").has(streams.next()),"C2_AMBIGUOUS_APPROVAL");
   }
   var ev=event(operation,supplied.id(),1,Action.APPROVE,raw,null,before);
   tx.insert(new Entry(supplied,raw,hash(raw),1,State.ACTIVE,ev.sha256()),ev);
   owner(supplied.binding(),true);require(before.equals(writer(trusted,Action.APPROVE,requestHash)),"C2_WRITER_CHANGED");return ev;
  });
 }
 Event revoke(Object trusted,UUID operation,UUID approval,long expectedRevision,String reason){
  require(operation!=null&&approval!=null&&expectedRevision>0&&reason!=null&&!reason.isBlank(),"C2_REVOCATION_INVALID");
  String raw=canonical(auth.obj("approval",approval,"expectedRevision",expectedRevision,"reason",reason));
  String h=hash(canonical(auth.obj("operation",operation,"action",Action.REVOKE.name(),"original",parse(raw))));
  Writer before=writer(trusted,Action.REVOKE,h);
  return repository.own(true,tx->{var binding=tx.ownerOf(approval);require(binding!=null,"C2_APPROVAL_ABSENT");
   // Negative-only retirement: authenticated C2 writer may revoke an old scope.
   // This lock grants neither old binding rights nor cleanup/effect authority.
   require(auth.one("SELECT id FROM extension_installations WHERE id=? FOR UPDATE",binding.executor())!=null,"C2_STALE_OWNER");
   var e=tx.entry(approval);require(e!=null&&e.approval().binding().equals(binding),"C2_REGISTRY_UNCONFIRMED");
   intact(e);
   var prior=replay(tx,operation,approval,Action.REVOKE,raw);if(prior!=null){require(before.equals(writer(trusted,Action.REVOKE,h)),"C2_WRITER_CHANGED");return prior;}
   require(e.state()==State.ACTIVE&&e.revision()==expectedRevision,"C2_REVISION_CONFLICT");long next=AdditionalConfigContract.next(e.revision());
   var ev=event(operation,approval,next,Action.REVOKE,raw,e.eventSha256(),before);
   tx.advance(e,new Entry(e.approval(),e.original(),e.sha256(),next,State.REVOKED,ev.sha256()),ev);
   require(auth.one("SELECT id FROM extension_installations WHERE id=? FOR UPDATE",binding.executor())!=null,"C2_STALE_OWNER");
   require(before.equals(writer(trusted,Action.REVOKE,h)),"C2_WRITER_CHANGED");return ev;
  });
 }
 private Entry selected(Tx tx,Identity p,Binding b,String stream){
  require(p.user()==b.user()&&(p.executor()==null||p.executor().equals(b.executor())),"C2_FORBIDDEN_EXECUTOR");owner(b,false);
  var found=new ArrayList<Entry>();
  for(var e:tx.entries(b))if(e.state()==State.ACTIVE&&parse(e.approval().selectionJson()).path("selected").has(stream)){
   if(!clock.instant().isBefore(e.approval().expiresAt()))continue;current(e);found.add(e);
  }
  require(found.size()==1,"C2_CAPABILITY_UNCONFIRMED");return found.getFirst();
 }
 // Private authenticated caller owns this exact registry transaction. No activation.
 <T> T withCapabilityTransaction(MemberAuth authenticated,boolean write,Function<CapabilitySource,T> work){
  require(authenticated==auth,"C2_AUTH_SOURCE_MISMATCH");
  return repository.own(write,tx->{
   var source=auth.db.getDataSource();
   require(source!=null&&org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive()
     &&org.springframework.transaction.support.TransactionSynchronizationManager.hasResource(source),"C2_AUTH_STORE_UNENLISTED");
   return work.apply(authority());
  });
 }
 // Private immutable source pair, NOT a public SourceRead or a Core source ref.
 // Profiles are qualified only by the existing trusted verifier, never JSON presence.
 record VerifiedContentOriginals(UUID approval,long approvalRevision,String approvalOriginal,
   String approvalSha256,String selectionJson,String profileEvidenceJson,Instant expiresAt){}
 private VerifiedContentOriginals contentOriginals(Entry e){return new VerifiedContentOriginals(
   e.approval().id(),e.revision(),e.original(),e.sha256(),e.approval().selectionJson(),e.approval().evidenceJson(),e.approval().expiresAt());}
 VerifiedContentOriginals verifiedContentOriginals(Identity principal,Binding binding,JsonNode supplied,ObjectNode selection){
  var content=Objects.requireNonNull(supplied).deepCopy();var expected=Objects.requireNonNull(selection).deepCopy();
  return repository.enlisted(false,tx->{var before=selected(tx,principal,binding,"ADDITIONAL_CONTENT");
   require(parse(before.approval().selectionJson()).equals(expected),"C2_SELECTION_SCOPE_MISMATCH");
   // Reuse existing schema/selected-feature/profile qualification in this transaction.
   new AmvpBridgeSupport(auth,authority()).content(binding,content,expected);
   require(before.equals(selected(tx,principal,binding,"ADDITIONAL_CONTENT")),"C2_APPROVAL_CHANGED");
   return contentOriginals(before);
  });
 }
 void verifyContentOriginalsCurrent(Identity principal,Binding binding,VerifiedContentOriginals originals){
  repository.enlisted(false,tx->{var current=selected(tx,principal,binding,"ADDITIONAL_CONTENT");
   require(contentOriginals(current).equals(originals),"C2_APPROVAL_CHANGED");return null;
  });
 }
 // Export is a narrowly authorized read. It never enrolls or replaces an approval.
 Writer authorizeReplayRelease(Object request,UUID operation,String manifestDigest){
  return writer(request,Action.PUBLISH_FOCUS_REPLAY_RELEASE,AmvpFocusReplayReleaseApi.requestDigest(operation,manifestDigest));
 }
 Map<String,String> replayReleaseWindow(long user,UUID operation,String manifestDigest,String credentialDigest){
  if(!(writers instanceof AmvpC2WebWriterAuthority web))return Map.of();
  return web.window(Action.PUBLISH_FOCUS_REPLAY_RELEASE,user,
    AmvpFocusReplayReleaseApi.requestDigest(operation,manifestDigest),credentialDigest);
 }
 Writer authorizeSiteAccessRelease(Object request,UUID operation,String manifestDigest){
  return writer(request,Action.PUBLISH_SITE_ACCESS_RELEASE,LocalReleasePurpose.SITE_ACCESS.requestDigest(operation,manifestDigest));
 }
 Map<String,String> siteAccessReleaseWindow(long user,UUID operation,String manifestDigest,String credentialDigest){
  if(!(writers instanceof AmvpC2WebWriterAuthority web))return Map.of();
  return web.window(Action.PUBLISH_SITE_ACCESS_RELEASE,user,
    LocalReleasePurpose.SITE_ACCESS.requestDigest(operation,manifestDigest),credentialDigest);
 }
 Map<String,String> exportWindow(Identity member,UUID operation,JsonNode original,String requestDigest,String credentialDigest){
  if(member.executor()!=null||member.user()!=original.path("user_id").asLong()
      ||!(writers instanceof AmvpC2WebWriterAuthority web))return Map.of();
  String exact=hash(canonical(auth.obj("operation",operation,"action",Action.EXPORT_FOCUS_ENROLLMENT.name(),"original",original)));
  if(!exact.equals(requestDigest))return Map.of();
  return web.exportWindow(member.user(),exact,credentialDigest);
 }
 ObjectNode exportFocusEnrollment(Object trusted,UUID operation,Binding binding,UUID receipt){
  Objects.requireNonNull(operation);
  Objects.requireNonNull(binding);
  Objects.requireNonNull(receipt);
  var scope=auth.obj("binding_id",binding.id(),"executor_id",binding.executor(),
    "owner_epoch",binding.epoch(),"user_id",binding.user(),"capability_receipt_id",receipt);
  var action=Action.EXPORT_FOCUS_ENROLLMENT;
  String requestHash=hash(canonical(auth.obj("operation",operation,"action",action.name(),"original",scope)));
  var before=writer(trusted,action,requestHash);
  return repository.own(false,tx->{
   owner(binding,true);
   var principal=new Identity(binding.user(),binding.executor());
   var entry=selected(tx,principal,binding,"FOCUS_CONTROL");
   var approval=entry.approval();
   var selection=parse(approval.selectionJson());
   var methods=selection.path("selected");
   require(methods.size()==1&&"AMVP_FOCUS_CONTROL_1".equals(methods.path("FOCUS_CONTROL").asText())
     &&receipt.toString().equals(selection.path("capability_receipt_id").asText()),"C2_ENROLLMENT_SCOPE_UNCONFIRMED");
   var evidence=parse(approval.evidenceJson());
   require(trustedFocusBuilds.contains(evidence.path("artifact").path("sha256").asText()),"C2_FOCUS_BUILD_NOT_TRUSTED");
   var persisted=new AmvpPreparedCapabilitySource(auth,authority(),clock).verifiedSelection(principal,binding,"FOCUS_CONTROL");
   require(selection.equals(persisted),"C2_ENROLLMENT_SCOPE_UNCONFIRMED");
   var issuance=verifiedIssuance(tx,entry);
   require(entry.equals(selected(tx,principal,binding,"FOCUS_CONTROL")),"C2_APPROVAL_CHANGED");
   require(before.equals(writer(trusted,action,requestHash)),"C2_WRITER_CHANGED");
   return auth.obj("approval_id",approval.id(),"operation_id",issuance.operation(),"approval_reference",issuance.reference(),
     "binding_id",binding.id(),"executor_id",binding.executor(),"owner_epoch",binding.epoch(),"user_id",binding.user(),
     "selection",selection,"evidence",evidence,"not_before",approval.notBefore().toString(),"expires_at",approval.expiresAt().toString());
  });
 }
 private Enrollment verifiedIssuance(Tx tx,Entry entry){
  var approval=entry.approval();
  var issuance=tx.approvalEvent(approval.id(),1);
  require(issuance!=null&&issuance.operation()!=null&&issuance.approval().equals(approval.id())
    &&issuance.revision()==1&&issuance.action()==Action.APPROVE&&entry.revision()==1
    &&hash(issuance.original()).equals(issuance.sha256())&&issuance.sha256().equals(entry.eventSha256()),
    "C2_REGISTRY_UNCONFIRMED");
  var originalEvent=parse(issuance.original());
  require(originalEvent.path("request").equals(parse(entry.original()))
    &&issuance.operation().toString().equals(originalEvent.path("operation").asText())
    &&approval.id().toString().equals(originalEvent.path("approval").asText())
    &&originalEvent.path("revision").asLong()==1
    &&Action.APPROVE.name().equals(originalEvent.path("action").asText()),"C2_REGISTRY_UNCONFIRMED");
  var reference=originalEvent.path("writerSubject").textValue();
  require(reference!=null&&!reference.isBlank()&&reference.length()<=256
    &&reference.chars().noneMatch(Character::isISOControl),"C2_REGISTRY_UNCONFIRMED");
  return new Enrollment(issuance.operation(),reference,approval);
 }
 Entry verifiedFocusApproval(Identity principal,Binding binding){
  return verifiedApproval(principal,binding,"FOCUS_CONTROL");
 }
 Entry verifiedApproval(Identity principal,Binding binding,String stream){
  return repository.enlisted(false,tx->selected(tx,principal,binding,stream));
 }
 CapabilitySource authority(){return new CapabilitySource(){
  public ObjectNode verifiedSelection(Identity p,Binding b,String stream){return repository.enlisted(false,tx->{var e=selected(tx,p,b,stream);return parse(e.approval().selectionJson());});}
  public void verifyContentProfiles(Binding b,JsonNode content,ObjectNode selection){repository.enlisted(false,tx->{
   var e=selected(tx,new Identity(b.user(),b.executor()),b,"ADDITIONAL_CONTENT");require(parse(e.approval().selectionJson()).equals(selection),"C2_SELECTION_SCOPE_MISMATCH");
   var installed=automaticGrayscaleFor(b);
   if(installed!=null&&installed.approval().equals(e.approval()))
    new AmvpGrayscaleProfileVerifier(auth,hash(installed.approval().evidenceJson()))
      .verify(b,content.deepCopy(),selection.deepCopy(),e.approval().evidenceJson());
   else profiles.verify(b,content.deepCopy(),selection.deepCopy(),e.approval().evidenceJson());current(tx.entry(e.approval().id()));owner(b,false);return null;
  });}
 };}
 private AmvpP1ServerConnection.SourceRead source(Object trusted,Identity p,Binding b,UUID id,long version){
  require(version>0&&version<=AdditionalConfigContract.MAX_VERSION,"C2_SOURCE_VERSION_INVALID");
  var s=preparations.read(trusted,p,b,id,version);require(s!=null,"C2_PREPARATION_ABSENT");
  require(s.sourceRef().equals(id.toString())&&s.sourceVersion()==version&&s.executorId().equals(b.executor())
    &&s.bindingId().equals(b.id())&&s.ownerEpoch()==b.epoch()&&s.expiresAt()>0&&s.expiresAt()<=AdditionalConfigContract.MAX_VERSION
    &&hash(s.raw()).equals(s.rawSha256()),"C2_PREPARATION_CONFLICT");
  var raw=parse(s.raw());require(raw.path("user").asText().equals(Long.toString(p.user()))&&raw.path("reference").asText().equals(id.toString())
    &&raw.path("executor").asText().equals(b.executor())&&raw.path("binding").path("bindingId").asText().equals(b.id())
    &&raw.path("binding").path("epoch").asLong()==b.epoch()&&Instant.parse(raw.path("expiresAt").asText()).toEpochMilli()==s.expiresAt(),"C2_PREPARATION_CONFLICT");
  require(clock.instant().isBefore(Instant.parse(raw.path("expiresAt").asText())),"C2_PREPARATION_EXPIRED");return s;
 }
 // Explicitly enlisted by the future preparation owner transaction. Does NOT
 // create a session or mutate/reinterpret historical preparation replay.
 Link bindInTransaction(Object trusted,Identity p,Binding b,UUID approval,long approvalRevision,
                        UUID reference,long version,AmvpPreparedCapabilitySource receipts,String stream){
  return repository.enlisted(true,tx->{owner(b,true);var e=selected(tx,p,b,stream);current(e);
   require(e.approval().id().equals(approval)&&e.revision()==approvalRevision,"C2_REVISION_CONFLICT");
   var selected=receipts.recordVerified(p,b,stream);require(selected.equals(parse(e.approval().selectionJson())),"C2_SELECTION_SCOPE_MISMATCH");
   var s=source(trusted,p,b,reference,version);var raw=parse(s.raw());
   require(!Instant.parse(raw.path("expiresAt").asText()).isAfter(e.approval().expiresAt()),"C2_PREPARATION_OUTLIVES_APPROVAL");
   Link link=new Link(reference,version,s.rawSha256(),UUID.fromString(raw.path("requestId").asText()),raw.path("requestDigest").asText(),
     approval,e.revision(),e.sha256(),selected.path("capability_receipt_id").asText(),hash(canonical(selected)));
   var prior=tx.link(reference);if(prior==null)tx.insertLink(link);else require(prior.equals(link),"C2_PREPARATION_LINK_CONFLICT");
   var after=selected(tx,p,b,stream);require(after.equals(e),"C2_APPROVAL_CHANGED");
   require(source(trusted,p,b,reference,version).equals(s),"C2_PREPARATION_CHANGED");
   // The final external preparation callback may change observed approval/owner state.
   require(e.equals(selected(tx,p,b,stream)),"C2_APPROVAL_CHANGED");return prior==null?link:prior;
  });
 }
 Observation readPreparationApproval(Object trusted,UUID executor,UUID reference,long expectedVersion,String stream){
  require(expectedVersion>0&&expectedVersion<=AdditionalConfigContract.MAX_VERSION,"C2_SOURCE_VERSION_INVALID");
  return repository.own(false,tx->{var p=members.authenticate(trusted,executor);require(p!=null&&p.executor()!=null&&p.executor().equals(executor.toString()),"C2_READER_UNAUTHENTICATED");
   var b=new AmvpBridgeSupport(auth,authority()).binding(p,executor.toString(),false);var link=tx.link(reference);
   require(link!=null,"C2_APPROVAL_LINK_ABSENT");var e=selected(tx,p,b,stream);
   require(link.approval().equals(e.approval().id())&&link.approvalRevision()==e.revision()&&link.approvalSha256().equals(e.sha256())
     &&link.sourceVersion()==expectedVersion,"C2_APPROVAL_LINK_STALE");
   var s=source(trusted,p,b,reference,expectedVersion);var selected=parse(e.approval().selectionJson());var persisted=new AmvpBridgeSupport(auth,authority()).capability(p,b,stream);
   require(persisted.equals(selected)&&link.selectionSha256().equals(hash(canonical(selected)))&&link.receipt().equals(selected.path("capability_receipt_id").asText())
     &&link.sourceSha256().equals(s.rawSha256())&&link.creationRequest().toString().equals(parse(s.raw()).path("requestId").asText())
     &&link.creationDigest().equals(parse(s.raw()).path("requestDigest").asText()),"C2_APPROVAL_LINK_CONFLICT");
   require(e.equals(selected(tx,p,b,stream)),"C2_APPROVAL_CHANGED");
   require(p.equals(members.authenticate(trusted,executor)),"C2_READER_CHANGED");
   require(source(trusted,p,b,reference,expectedVersion).equals(s),"C2_PREPARATION_CHANGED");
   require(e.equals(selected(tx,p,b,stream)),"C2_APPROVAL_CHANGED");
   Instant end=Instant.parse(parse(s.raw()).path("expiresAt").asText());
   if(e.approval().expiresAt().isBefore(end))end=e.approval().expiresAt();
   require(clock.instant().isBefore(end),"C2_PREPARATION_EXPIRED");
   return new Observation(e.approval().id(),e.revision(),e.original(),e.sha256(),e.approval().selectionJson(),link,clock.instant(),end);
  });
 }
}
