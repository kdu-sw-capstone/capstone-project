package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.transaction.PlatformTransactionManager;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class AmvpRuntimeBridgeConfigurationTest {
 @Test void deployedReaderCanUseExistingApprovalsWithoutWriterCredentialsOrClockBean(){
  new ApplicationContextRunner().withUserConfiguration(AmvpC2RuntimeConfiguration.class,AmvpRuntimeBridgeConfiguration.class)
   .withBean(MemberAuth.class,()->new AmvpRuntimeBridgeApiTest().auth(true))
   .withBean(PlatformTransactionManager.class,()->mock(PlatformTransactionManager.class))
   .withPropertyValues("spring.profiles.active=member-runtime",
    "focurve.additional.c2.registry-source.enabled=true",
    "focurve.additional.runtime-bridge.enabled=true",
    "focurve.additional.browser-focus-authority.enabled=true",
    "focurve.additional.focus-preparations.enabled=true",
    "focurve.additional.cadence-completion.enabled=true")
   .run(context->assertThat(context).hasSingleBean(AmvpC2AuthenticatedCapabilityBridge.class)
    .hasSingleBean(AmvpBrowserFocusAuthority.class).hasSingleBean(AmvpCadenceControl.class));
 }
 @Test void recoveryCanVerifySignedOriginalsOnlyWithExplicitProvisioning(
   @org.junit.jupiter.api.io.TempDir java.nio.file.Path spool)throws Exception{
  var pair=java.security.KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
  String publicKey=java.util.Base64.getEncoder().encodeToString(pair.getPublic().getEncoded());
  var recovery=runner().withPropertyValues("focurve.additional.runtime-bridge.enabled=true",
      "focurve.additional.focus-expired-recovery.enabled=true")
    .withBean(AmvpBridgeSupport.CapabilitySource.class,()->mock(AmvpBridgeSupport.CapabilitySource.class));
  recovery.run(context->assertThat(context).hasSingleBean(AmvpFocusRecoveryObservationStore.class)
    .doesNotHaveBean(AmvpExpiredFocusRecoveryApi.ObservationVerifier.class));
  recovery.withPropertyValues("focurve.additional.focus-expired-recovery.signed-originals.enabled=true",
    "focurve.additional.focus-expired-recovery.spool="+spool,
    "focurve.additional.focus-expired-recovery.executor-id=11111111-1111-4111-8111-111111111111",
    "focurve.additional.focus-expired-recovery.public-key="+publicKey).run(context->
      assertThat(context).hasSingleBean(AmvpSignedRecoveryOriginals.class)
        .hasSingleBean(AmvpExpiredFocusRecoveryApi.ObservationVerifier.class));
 }
 @Test void legacyRecoverySignerOnlySignsForTheConfiguredExecutor(
   @org.junit.jupiter.api.io.TempDir java.nio.file.Path root)throws Exception{
  var fixture=new AmvpCadenceIssuedConnectionTest.Fixture();
  AmvpChromeFocusCompletionApiTest.completion(fixture);
  String executor=AmvpCadenceIssuedConnectionTest.EX;
  String session=AmvpCadenceIssuedConnectionTest.S;
  var release=fixture.auth.obj("frozen_sha256",fixture.data.run.get("frozen_sha256"),"session_id",session,
    "executor_id",executor,"recovery_operation_id",AmvpCadenceIssuedConnectionTest.OP);
  var pair=java.security.KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
  var key=java.nio.file.Files.write(root.resolve("authorization.pkcs8"),pair.getPrivate().getEncoded());
  String prefix="focurve.additional.focus-expired-recovery.";
  var configuration=new ApplicationContextRunner().withUserConfiguration(AmvpRuntimeBridgeConfiguration.class)
   .withBean(MemberAuth.class,()->fixture.auth)
   .withBean(AmvpBridgeSupport.CapabilitySource.class,()->mock(AmvpBridgeSupport.CapabilitySource.class))
   .withPropertyValues("spring.profiles.active=member-runtime","focurve.additional.runtime-bridge.enabled=true",
     prefix+"enabled=true",prefix+"authorization.enabled=true",prefix+"authorization.key-file="+key,
     "focurve.browser-focus.extension-origin="+AmvpChromeFocusCompletionApiTest.ORIGIN);
  configuration.run(context->assertThat(context).hasFailed());
  configuration.withPropertyValues(prefix+"executor-id="+executor).run(context->{
   assertThat(context).hasSingleBean(AmvpExpiredReleaseAuthorization.class);
   var authorization=context.getBean(AmvpExpiredReleaseAuthorization.class);
   assertThatThrownBy(()->authorization.authorize(
     new MemberAuth.Identity(1,"11111111-1111-4111-8111-111111111111"),session,null))
    .isInstanceOfSatisfying(MemberAuth.Failure.class,error->{
     assertThat(error.status).isEqualTo(503);
     assertThat(error.code).isEqualTo("CAPABILITY_NOT_VERIFIED");
    });
   var result=authorization.authorize(new MemberAuth.Identity(1,executor),session,release)
     .path("observation_authority");
   var verifier=java.security.Signature.getInstance("Ed25519");
   verifier.initVerify(pair.getPublic());
   verifier.update(result.path("original").asText().getBytes(java.nio.charset.StandardCharsets.UTF_8));
   assertThat(verifier.verify(java.util.Base64.getDecoder().decode(result.path("signature").asText()))).isTrue();
  });
 }

 @Test void recoveryRoutesTwoInstallationsByAuthenticatedExecutor(
   @org.junit.jupiter.api.io.TempDir java.nio.file.Path root)throws Exception{
  String first="11111111-1111-4111-8111-111111111111";
  String second="22222222-2222-4222-8222-222222222222";
  String unknown="33333333-3333-4333-8333-333333333333";
  String session="44444444-4444-4444-8444-444444444444";
  var properties=new java.util.ArrayList<>(java.util.List.of(
    "focurve.additional.runtime-bridge.enabled=true",
    "focurve.additional.focus-expired-recovery.enabled=true",
    "focurve.additional.focus-expired-recovery.signed-originals.enabled=true",
    "focurve.additional.focus-expired-recovery.authorization.enabled=true",
    "focurve.browser-focus.extension-origin=chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"));
  for(String executor:java.util.List.of(first,second)){
   var pair=java.security.KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
   var directory=java.nio.file.Files.createDirectory(root.resolve(executor));
   var key=java.nio.file.Files.write(directory.resolve("authorization.pkcs8"),pair.getPrivate().getEncoded());
   String prefix="focurve.additional.focus-expired-recovery.installations["+executor+"].";
   properties.add(prefix+"key-file="+key);
   properties.add(prefix+"public-key="+java.util.Base64.getEncoder().encodeToString(pair.getPublic().getEncoded()));
   properties.add(prefix+"spool="+directory);
  }
  runner().withPropertyValues(properties.toArray(String[]::new))
   .withBean(AmvpBridgeSupport.CapabilitySource.class,()->mock(AmvpBridgeSupport.CapabilitySource.class))
   .run(context->{
    assertThat(context).hasSingleBean(AmvpProtectedRecoveryObservationVerifier.Originals.class)
     .hasSingleBean(AmvpExpiredReleaseAuthorization.class);
    var source=context.getBean(AmvpProtectedRecoveryObservationVerifier.Originals.class);
    for(String executor:java.util.List.of(first,second)){
     assertThat(source.current(new MemberAuth.Identity(1,executor),
       new AmvpBridgeSupport.Binding(session,executor,1,1),session,session)).isNull();
    }
    assertThatThrownBy(()->source.current(new MemberAuth.Identity(1,unknown),
      new AmvpBridgeSupport.Binding(session,unknown,1,1),session,session)).isInstanceOf(MemberAuth.Failure.class);
    assertThatThrownBy(()->context.getBean(AmvpExpiredReleaseAuthorization.class)
      .authorize(new MemberAuth.Identity(1,unknown),session,null)).isInstanceOf(MemberAuth.Failure.class);
   });
 }
 ApplicationContextRunner runner(){return new ApplicationContextRunner().withUserConfiguration(AmvpRuntimeBridgeConfiguration.class).withBean(MemberAuth.class,()->new AmvpRuntimeBridgeApiTest().auth(true)).withPropertyValues("spring.profiles.active=member-runtime");}
 @Test void flagAndProducerAreBothRequired(){
  runner().run(context->assertThat(context).doesNotHaveBean(AdditionalConfigStore.Admission.class));
  runner().withPropertyValues("focurve.additional.runtime-bridge.enabled=true").run(context->assertThat(context).doesNotHaveBean(AdditionalConfigStore.Admission.class));
 }
 @Test void verifiedProducerCanConnectExistingConfigStoreWithoutEditingIt(){
  runner().withPropertyValues("focurve.additional.runtime-bridge.enabled=true").withBean(AmvpBridgeSupport.CapabilitySource.class,()->new AmvpBridgeSupport.CapabilitySource(){
   public ObjectNode verifiedSelection(MemberAuth.Identity principal,AmvpBridgeSupport.Binding binding,String stream){throw new AssertionError("No synthetic selection may be queried at startup");}
   public void verifyContentProfiles(AmvpBridgeSupport.Binding binding,JsonNode content,ObjectNode selection){throw new AssertionError("No effect at startup");}
  }).run(context->assertThat(context).hasSingleBean(AdditionalConfigStore.Admission.class));
 }
 @Test void onlyAnExplicitProtectedSourceEnablesThePreparedAuthority(){
  var capability=mock(AmvpBridgeSupport.CapabilitySource.class);
  var originals=mock(AmvpPreparedCadenceAuthority.ProtectedSource.class);
  var runner=runner().withPropertyValues("focurve.additional.runtime-bridge.enabled=true")
    .withBean(PlatformTransactionManager.class,()->mock(PlatformTransactionManager.class))
    .withBean(AmvpBridgeSupport.CapabilitySource.class,()->capability);
  runner.run(context->assertThat(context).doesNotHaveBean(AmvpCadenceControl.Authority.class)
    .doesNotHaveBean(AmvpCadenceControl.class));
  runner.withBean(AmvpPreparedCadenceAuthority.ProtectedSource.class,()->originals).run(context->{
   assertThat(context).hasSingleBean(AmvpCadenceControl.Authority.class).hasSingleBean(AmvpCadenceControl.class);
   assertThat(context.getBean(AmvpCadenceControl.Authority.class)).isInstanceOf(AmvpPreparedCadenceAuthority.class);
   verifyNoInteractions(capability,originals);
  });
 }
 @Test void explicitlyProvidedAuthorityKeepsItsRoleWhenAProtectedSourceAlsoExists(){
  var explicit=mock(AmvpCadenceControl.Authority.class);
  runner().withPropertyValues("focurve.additional.runtime-bridge.enabled=true")
   .withBean(PlatformTransactionManager.class,()->mock(PlatformTransactionManager.class))
   .withBean(AmvpBridgeSupport.CapabilitySource.class,()->mock(AmvpBridgeSupport.CapabilitySource.class))
   .withBean(AmvpPreparedCadenceAuthority.ProtectedSource.class,()->mock(AmvpPreparedCadenceAuthority.ProtectedSource.class))
   .withBean(AmvpCadenceControl.Authority.class,()->explicit).run(context->{
    assertThat(context).hasSingleBean(AmvpCadenceControl.Authority.class).hasSingleBean(AmvpCadenceControl.class);
    assertThat(context.getBean(AmvpCadenceControl.Authority.class)).isSameAs(explicit);
   });
 }
}
