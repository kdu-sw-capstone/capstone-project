package kr.ac.kdu.focurve;

import java.time.Clock;
import java.util.concurrent.atomic.AtomicReference;
import org.springframework.beans.factory.ListableBeanFactory;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.autoconfigure.condition.*;
import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.context.annotation.*;
import org.springframework.transaction.PlatformTransactionManager;

/** INACTIVE internal composition. A named reference is only a locator, never
 * evidence of protected source or qualified signer/key/profile. No trust/key/time
 * defaults, public Wire, route, DDL or operating setting is supplied here.
 * Null trust yields the registrar's existing quarantine/deny, never bare40ce.
 */
@AutoConfiguration(after=AmvpClockTrustSourceConfiguration.class)
@Profile("member-runtime | local-integration")
@ConditionalOnProperty(name="focurve.additional.clock.registrar.enabled",havingValue="true")
@ConditionalOnBean(value={MemberAuth.class,PlatformTransactionManager.class,Clock.class},name=AmvpClockRegistrarConfiguration.TRUST_BEAN)
class AmvpClockRegistrarConfiguration {
 static final String TRUST_BEAN="amvpClockCalibrationTrust";
 static final String PROVIDER_BEAN="amvpClockCalibrationRegistrar";
 @Bean(name=PROVIDER_BEAN)
 @SuppressWarnings("unchecked")
 AmvpClockCalibrationRegistrar amvpClockCalibrationRegistrar(MemberAuth auth,PlatformTransactionManager manager,Clock clock,
    @Qualifier(TRUST_BEAN) AtomicReference<?> supplied,ListableBeanFactory beans){
  // A selected registrar mode must never silently preserve a bare legacy provider.
  // Inspect definitions, not instances: do not call or fall back to another proof.
  for(String name:beans.getBeanNamesForType(AmvpUsageReceiver.ClockProof.class,false,false))
   if(!name.equals(PROVIDER_BEAN))throw new IllegalStateException("CLOCK_PROOF_SUPPLIER_CONFLICT");
  Object value=supplied.get();if(value!=null&&!(value instanceof AmvpClockCalibrationRegistrar.Trust))
   throw new IllegalStateException("CLOCK_TRUST_BINDING_INVALID");
  // Preserve the same reference so withdrawal is consumed on every verify.
  // Registrar retains exact-auth-DataSource enlistment and its current-head checks.
  return new AmvpClockCalibrationRegistrar(auth,manager,clock,(AtomicReference<AmvpClockCalibrationRegistrar.Trust>)supplied);
 }
}
