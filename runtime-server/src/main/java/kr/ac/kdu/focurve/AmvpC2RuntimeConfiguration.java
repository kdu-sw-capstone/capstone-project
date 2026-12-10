package kr.ac.kdu.focurve;

import java.time.Clock;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.*;
import org.springframework.context.annotation.*;
import org.springframework.core.env.Environment;
import org.springframework.transaction.PlatformTransactionManager;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.CapabilitySource;

/** Enables reads of existing approvals. Approval writes require separate protected settings.
 * The default system clock is used only for authentication lifetimes.
 */
@Configuration(proxyBeanMethods=false)
@Profile("member-runtime | local-integration")
@ConditionalOnProperty(name="focurve.additional.c2.registry-source.enabled",havingValue="true")
@ConditionalOnMissingBean(CapabilitySource.class)
class AmvpC2RuntimeConfiguration {
 @Bean AmvpC2JdbcRepository amvpC2Repository(MemberAuth auth,PlatformTransactionManager manager,Environment environment){
  String local=environment.getProperty("focurve.additional.c2.local-recovery-installation");
  String schema=environment.getProperty("focurve.additional.c2.focus-schema-directory");
  if((schema!=null||local!=null)&&environment.getProperty("focurve.additional.c2.migrate-local-focus-schema",Boolean.class,false)){
   // A server can migrate the schema without registering a Windows recovery host.
   var directory=schema!=null?java.nio.file.Path.of(schema):java.nio.file.Path.of(local).resolve("control/focus-db");
   var migrations=directory.toAbsolutePath().normalize();
   if((schema!=null&&schema.isBlank())||!java.nio.file.Files.isDirectory(migrations))
    throw new IllegalArgumentException("FOCUS_SCHEMA_PACKAGE_MISSING");
   org.flywaydb.core.Flyway.configure().dataSource(auth.db.getDataSource())
     .locations("filesystem:"+migrations).table("flyway_local_focus_history")
     .baselineOnMigrate(true).baselineVersion("0").cleanDisabled(true)
     .failOnMissingLocations(true).load().migrate();
  }
  // Same exact MemberAuth DB; repository enforces active exact-DataSource enlistment.
  return new AmvpC2JdbcRepository(auth.db,manager,auth.json);
 }
 @Bean AmvpC2Registry amvpC2Registry(MemberAuth auth,AmvpC2JdbcRepository repository,ObjectProvider<Clock> clocks,
     Environment environment,ObjectProvider<AmvpC2Registry.Profiles> profiles,PlatformTransactionManager manager){
  var clock=clocks.getIfAvailable(Clock::systemUTC);
  Map<String,String> settings=new LinkedHashMap<>();
  String prefix="focurve.additional.c2.writer.";
  String[] fields={"user","subject","action","requestSha256","credentialSha256","notBefore","expiresAt"};
  if(java.util.Arrays.stream(fields).anyMatch(field->environment.containsProperty(prefix+field)))
   for(String field:fields)settings.put(field,environment.getRequiredProperty(prefix+field));
  // Reuse member authentication for read identity only; it never supplies writer approval.
  // Narrow closure exposes only an existing protected read, never P1 creation.
  // No policy handle/source is supplied: even accidental creation is deny-only.
  var p1=new AmvpP1JdbcRepository(auth.db,manager,auth.json);
  var preparationSource=new AmvpP1ServerConnection(auth,new MemberAccounts(auth),p1,clock,
    (handle,identity)->{throw new AmvpP1Preparation.Rejected("POLICY_NOT_VERIFIED");});
  String configuredBuilds=environment.getProperty("focurve.additional.c2.trusted-focus-builds","");
  var trustedFocusBuilds=configuredBuilds.isBlank()?java.util.Set.<String>of():
    java.util.Arrays.stream(configuredBuilds.split(",",-1)).map(String::strip).collect(java.util.stream.Collectors.toUnmodifiableSet());
  boolean firstLink=environment.getProperty("focurve.additional.c2.focus-first-link-enrollment",Boolean.class,false);
  var profileVerifier=profiles.getIfAvailable();
  String grayscaleEvidence=environment.getProperty("focurve.additional.c2.verified-grayscale-evidence-sha256");
  if(profileVerifier==null&&grayscaleEvidence!=null)
   profileVerifier=new AmvpGrayscaleProfileVerifier(auth,grayscaleEvidence);
  var registry=AmvpC2WebWriterAuthority.composeProtectedConfiguration(auth,repository,clock,settings,(trusted,executor)->{
   if(!(trusted instanceof jakarta.servlet.http.HttpServletRequest request)||executor==null)
    throw AmvpC2Registry.deny("C2_READER_UNAUTHENTICATED");
   AdditionalConfigApi.normalChannel(auth);
   var principal=auth.identity(request,true);
   if(principal.executor()==null||!executor.toString().equals(principal.executor()))
    throw AmvpC2Registry.deny("C2_READER_UNAUTHENTICATED");
   return principal;
  },(trusted,principal,binding,reference,version)->{
   if(!(trusted instanceof jakarta.servlet.http.HttpServletRequest request)
     ||principal.executor()==null||!principal.executor().equals(binding.executor()))
    throw AmvpC2Registry.deny("C2_READER_UNAUTHENTICATED");
   return preparationSource.readOwnedSourceEnlisted(request,java.util.UUID.fromString(binding.executor()),reference,version);
  },profileVerifier,trustedFocusBuilds).withEnrollment(loadEnrollment(auth,environment.getProperty("focurve.additional.c2.focus-enrollment-file"),firstLink)).withFirstLinkEnrollment(firstLink)
    .withVerifiedInstallationEnrollment(environment.getProperty("focurve.additional.c2.verified-installation-enrollment",Boolean.class,false));
  registry.withLocalRecoveryRegistrar(AmvpLocalFocusRecoveryRegistrar.configured(auth,environment,registry));
  String files=environment.getProperty("focurve.additional.c2.focus-installation-enrollment-files","");
  if(!files.isBlank()){
   for(String file:files.split(",",-1)){
    if(file.isBlank())throw new IllegalArgumentException("C2_ENROLLMENT_CONFIGURATION_INVALID");
    registry.withEnrollment(loadEnrollment(auth,file.strip(),firstLink));
   }
  }
  String directory=environment.getProperty("focurve.additional.c2.focus-installation-enrollment-directory");
  if(directory!=null){
   var root=java.nio.file.Path.of(directory).toAbsolutePath().normalize();
   if(!java.nio.file.Files.isDirectory(root,java.nio.file.LinkOption.NOFOLLOW_LINKS))
    throw new IllegalArgumentException("C2_ENROLLMENT_CONFIGURATION_INVALID");
   registry.withDeploymentEnrollments(executor->{
    if(!executor.matches("[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"))return null;
    var path=root.resolve(executor+".json");
    if(!java.nio.file.Files.isRegularFile(path,java.nio.file.LinkOption.NOFOLLOW_LINKS))return null;
    var enrolled=loadEnrollment(auth,path.toString(),firstLink);
    if(!executor.equals(enrolled.approval().binding().executor()))
     throw new IllegalArgumentException("C2_ENROLLMENT_CONFIGURATION_INVALID");
    return enrolled;
   });
  }
  registry.withGrayscaleEnrollment(loadEnrollment(auth,
    environment.getProperty("focurve.additional.c2.grayscale-enrollment-file"),false),grayscaleEvidence);
  registry.withAutomaticGrayscaleDeployment(loadEnrollment(auth,
    environment.getProperty("focurve.additional.c2.grayscale-installation-enrollment-file"),false));
  String grayscalePredecessor=environment.getProperty("focurve.additional.c2.grayscale-predecessor");
  if(grayscalePredecessor!=null)registry.withAutomaticGrayscalePredecessor(java.util.UUID.fromString(grayscalePredecessor));
  boolean automaticGrayscale=environment.getProperty("focurve.additional.c2.automatic-grayscale",Boolean.class,false);
  var publicRelease=loadEnrollment(auth,environment.getProperty("focurve.additional.c2.public-beta-release-file"),false);
  var previousPublicRelease=loadEnrollment(auth,environment.getProperty("focurve.additional.c2.public-beta-previous-release-file"),false);
  var legacyPublicRelease=loadEnrollment(auth,environment.getProperty("focurve.additional.c2.public-beta-legacy-release-file"),false);
  String extraFiles=environment.getProperty("focurve.additional.c2.public-beta-additional-release-files","");
  if((publicRelease!=null||previousPublicRelease!=null||legacyPublicRelease!=null||!extraFiles.isBlank())&&!automaticGrayscale)
   throw new IllegalArgumentException("C2_PUBLIC_BETA_REQUIRES_CONTENT_NEGOTIATION");
  registry.withAutomaticGrayscale(automaticGrayscale)
   .withPublicBetaRelease(publicRelease).withPublicBetaRelease(previousPublicRelease)
   .withPublicBetaRelease(legacyPublicRelease);
  if(!extraFiles.isBlank()){
   for(String file:extraFiles.split(",",-1)){
    if(file.isBlank())throw new IllegalArgumentException("C2_ENROLLMENT_CONFIGURATION_INVALID");
    registry.withPublicBetaRelease(loadEnrollment(auth,file.strip(),false));
   }
  }
  return registry;
 }
 private AmvpC2Registry.Enrollment loadEnrollment(MemberAuth auth,String file,boolean firstLink){
  if(file==null)return null;
  try(var input=java.nio.file.Files.newInputStream(java.nio.file.Path.of(file))){
   return decodeEnrollment(auth,input.readNBytes(65537),firstLink);
  }catch(java.io.IOException|RuntimeException invalid){
   throw new IllegalArgumentException("C2_ENROLLMENT_CONFIGURATION_INVALID");
  }
 }
 static AmvpC2Registry.Enrollment decodeEnrollment(MemberAuth auth,byte[] bytes,boolean firstLink){
  try{
   if(bytes.length>65536)throw new IllegalArgumentException();
   var node=auth.json.copy().enable(com.fasterxml.jackson.core.JsonParser.Feature.STRICT_DUPLICATE_DETECTION)
     .enable(com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_TRAILING_TOKENS).readTree(bytes);
   if(node==null||!node.isObject()||node.size()!=11)throw new IllegalArgumentException();
   var user=node.required("user_id");
   var epoch=node.required("owner_epoch");
   if(!user.isIntegralNumber()||!user.canConvertToLong()||!epoch.isIntegralNumber()||!epoch.canConvertToLong())
    throw new IllegalArgumentException();
   var binding=new AmvpBridgeSupport.Binding(node.required("binding_id").textValue(),node.required("executor_id").textValue(),user.longValue(),epoch.longValue());
   if(firstLink&&(epoch.longValue()!=1||!"00000000-0000-4000-8000-000000000000".equals(binding.id())))
    throw new IllegalArgumentException();
   var approval=new AmvpC2Registry.Approval(java.util.UUID.fromString(node.required("approval_id").textValue()),binding,
     AdditionalConfigContract.canonical(node.required("selection")),AdditionalConfigContract.canonical(node.required("evidence")),
     java.time.Instant.parse(node.required("not_before").textValue()),java.time.Instant.parse(node.required("expires_at").textValue()));
   return new AmvpC2Registry.Enrollment(java.util.UUID.fromString(node.required("operation_id").textValue()),
     node.required("approval_reference").textValue(),approval);
  }catch(java.io.IOException|RuntimeException invalid){
   throw new IllegalArgumentException("C2_ENROLLMENT_CONFIGURATION_INVALID");
  }
 }
 @Bean CapabilitySource amvpC2Capabilities(MemberAuth auth,AmvpC2Registry registry,ObjectProvider<Clock> clocks){
  // Real existing API ObjectProvider consumes this read-only adapter. It never mints
  // approvals/Receipts; missing persisted originals still deny. No effect execution.
  return new AmvpPreparedCapabilitySource(auth,registry.authority(),clocks.getIfAvailable(Clock::systemUTC));
 }
 @Bean AmvpC2AuthenticatedCapabilityBridge amvpC2Installations(MemberAuth auth,AmvpC2Registry registry,ObjectProvider<Clock> clocks){
  return new AmvpC2AuthenticatedCapabilityBridge(auth,registry,clocks.getIfAvailable(Clock::systemUTC));
 }
}
