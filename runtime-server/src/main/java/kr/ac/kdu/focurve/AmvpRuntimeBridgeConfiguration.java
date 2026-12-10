package kr.ac.kdu.focurve;

import org.springframework.boot.autoconfigure.condition.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.*;
import org.springframework.boot.context.properties.bind.Bindable;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.core.env.Environment;

/** Deliberately has no default CapabilitySource bean or embedded fixture issuer. */
@Configuration(proxyBeanMethods=false) @Profile("member-runtime | local-integration")
@ConditionalOnProperty(name="focurve.additional.runtime-bridge.enabled",havingValue="true")
@ConditionalOnBean(AmvpBridgeSupport.CapabilitySource.class)
class AmvpRuntimeBridgeConfiguration {
 @Bean
 @ConditionalOnProperty(name={"focurve.additional.browser-focus-authority.enabled",
   "focurve.additional.focus-preparations.enabled","focurve.additional.cadence-completion.enabled"},havingValue="true")
 @ConditionalOnMissingBean(AmvpCadenceControl.Authority.class)
 AmvpBrowserFocusAuthority amvpBrowserFocusAuthority(MemberAuth auth,AmvpBridgeSupport.CapabilitySource capabilities){
  return new AmvpBrowserFocusAuthority(auth,capabilities,java.time.Clock.systemUTC());
 }
 @Bean
 @ConditionalOnProperty(name={"focurve.additional.focus-expired-recovery.enabled",
   "focurve.additional.focus-expired-recovery.authorization.enabled"},havingValue="true")
 AmvpExpiredReleaseAuthorization amvpExpiredReleaseAuthorization(MemberAuth auth,
   Environment environment,
   @Value("${focurve.browser-focus.extension-origin}") String origin)
   throws java.io.IOException,java.security.GeneralSecurityException {
  var installations=recoveryInstallations(environment);
  if(installations.isEmpty()){
   String prefix="focurve.additional.focus-expired-recovery.";
   String executor=environment.getRequiredProperty(prefix+"executor-id");
   MemberIntervals.uuid(executor);
   var key=privateRecoveryKey(environment.getRequiredProperty(prefix+"authorization.key-file"));
   return new AmvpExpiredReleaseAuthorization(auth,executorId->executor.equals(executorId)?key:null,origin);
  }
  var keys=new java.util.HashMap<String,java.security.PrivateKey>();
  for(var installation:installations.entrySet())keys.put(installation.getKey(),privateRecoveryKey(installation.getValue().keyFile()));
  return new AmvpExpiredReleaseAuthorization(auth,java.util.Map.copyOf(keys)::get,origin);
 }

 private java.security.PrivateKey privateRecoveryKey(String keyFile)
   throws java.io.IOException,java.security.GeneralSecurityException {
  var bytes=java.nio.file.Files.readAllBytes(java.nio.file.Path.of(keyFile));
  try {
   var spec=new java.security.spec.PKCS8EncodedKeySpec(bytes);
   return java.security.KeyFactory.getInstance("Ed25519").generatePrivate(spec);
  }finally{java.util.Arrays.fill(bytes,(byte)0);}
 }
 @Bean
 @ConditionalOnProperty(name={"focurve.additional.focus-expired-recovery.enabled",
   "focurve.additional.focus-expired-recovery.signed-originals.enabled"},havingValue="true")
 @ConditionalOnMissingBean(AmvpProtectedRecoveryObservationVerifier.Originals.class)
 AmvpProtectedRecoveryObservationVerifier.Originals amvpSignedRecoveryOriginals(MemberAuth auth,Environment environment)
   throws java.security.GeneralSecurityException {
  var installations=recoveryInstallations(environment);
  if(installations.isEmpty()){
   String prefix="focurve.additional.focus-expired-recovery.";
   return recoveryOriginals(auth,environment.getRequiredProperty(prefix+"executor-id"),new RecoveryInstallation(
     null,environment.getRequiredProperty(prefix+"public-key"),environment.getRequiredProperty(prefix+"spool")));
  }
  var originals=new java.util.HashMap<String,AmvpSignedRecoveryOriginals>();
  for(var installation:installations.entrySet())originals.put(installation.getKey(),recoveryOriginals(auth,installation.getKey(),installation.getValue()));
  var byExecutor=java.util.Map.copyOf(originals);
  return (actor,binding,sessionId,operationId)->{
   var source=actor.executor()==null?null:byExecutor.get(actor.executor());
   MemberAuth.check(source!=null,403,"FORBIDDEN_EXECUTOR");
   return source.current(actor,binding,sessionId,operationId);
  };
 }

 private AmvpSignedRecoveryOriginals recoveryOriginals(MemberAuth auth,String executorId,RecoveryInstallation installation)
   throws java.security.GeneralSecurityException {
  var spec=new java.security.spec.X509EncodedKeySpec(java.util.Base64.getDecoder().decode(installation.publicKey()));
  var key=java.security.KeyFactory.getInstance("Ed25519").generatePublic(spec);
  return new AmvpSignedRecoveryOriginals(auth,java.nio.file.Path.of(installation.spool()),key,executorId);
 }

 record RecoveryInstallation(String keyFile,String publicKey,String spool){}

 private java.util.Map<String,RecoveryInstallation> recoveryInstallations(Environment environment){
  var installations=Binder.get(environment).bind("focurve.additional.focus-expired-recovery.installations",
    Bindable.mapOf(String.class,RecoveryInstallation.class)).orElse(java.util.Map.of());
  installations.keySet().forEach(MemberIntervals::uuid);
  return installations;
 }
 @Bean
 @ConditionalOnProperty(name="focurve.additional.focus-expired-recovery.enabled",havingValue="true")
 @ConditionalOnBean(AmvpProtectedRecoveryObservationVerifier.Originals.class)
 @ConditionalOnMissingBean(AmvpExpiredFocusRecoveryApi.ObservationVerifier.class)
 AmvpProtectedRecoveryObservationVerifier amvpProtectedRecoveryObservationVerifier(MemberAuth auth,
   AmvpProtectedRecoveryObservationVerifier.Originals originals){
  return new AmvpProtectedRecoveryObservationVerifier(auth,originals);
 }
 @Bean
 @ConditionalOnProperty(name="focurve.additional.focus-expired-recovery.enabled",havingValue="true")
 @ConditionalOnMissingBean(AmvpExpiredFocusRecoveryIngress.ProtectedSource.class)
 AmvpFocusRecoveryObservationStore amvpFocusRecoveryObservations(MemberAuth auth){
  return new AmvpFocusRecoveryObservationStore(auth);
 }
 @Bean AdditionalConfigStore.Admission amvpCanonicalPublisher(MemberAuth auth,AmvpBridgeSupport.CapabilitySource source){return new AmvpCadenceAdmission(auth,new AmvpScheduleBridge(auth,new AmvpPolicyPublisher(auth,source),null,java.time.Clock.systemUTC()),source);}
 @Bean @ConditionalOnBean(AmvpPreparedCadenceAuthority.ProtectedSource.class)
 @ConditionalOnMissingBean(AmvpCadenceControl.Authority.class)
 AmvpCadenceControl.Authority amvpPreparedFocusAuthority(MemberAuth auth,AmvpBridgeSupport.CapabilitySource capabilities,
   AmvpPreparedCadenceAuthority.ProtectedSource originals,
   @Value("${focurve.additional.focus-preparations.enabled:false}") boolean persistPreparation){
  var clock=java.time.Clock.systemUTC();
  var preparations=persistPreparation?new AmvpFocusPreparationStore(auth,clock):null;
  return new AmvpPreparedCadenceAuthority(new AmvpBridgeSupport(auth,capabilities),originals,clock,preparations);
 }
 @Bean @ConditionalOnBean(AmvpCadenceControl.Authority.class)
 AmvpCadenceControl amvpFocusControl(MemberAuth auth,org.springframework.transaction.PlatformTransactionManager manager,AmvpBridgeSupport.CapabilitySource source,AmvpCadenceControl.Authority authority){return new AmvpCadenceControl(auth,manager,source,authority,java.time.Clock.systemUTC());}
}
