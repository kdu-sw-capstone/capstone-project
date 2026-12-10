package kr.ac.kdu.focurve;

import java.security.*;
import java.security.interfaces.EdECPublicKey;
import java.security.spec.X509EncodedKeySpec;
import java.time.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicReference;
import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.autoconfigure.condition.*;
import org.springframework.context.annotation.*;
import org.springframework.core.env.Environment;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.Binding;

/** INACTIVE private boot-input producer. Public key/pin/Bean presence proves only
 * input consistency, NOT protected origin, issuer qualification or UTC truth.
 * Operator must supply actual independently approved profile from a protected
 * process source. No key generation, defaults, signing, route, DDL or hot reload.
 */
@AutoConfiguration(before=AmvpClockRegistrarConfiguration.class)
@Profile("member-runtime | local-integration")
@ConditionalOnProperty(name={"focurve.additional.clock.trust-source.enabled","focurve.additional.clock.registrar.enabled"},havingValue="true")
@ConditionalOnProperty(prefix="focurve.additional.clock.trust",name={"issuer","keyId","publicKeyX509","keySha256","artifactSha256","profileSha256","user","ownerBindingId","executorId","ownerEpoch","physicalBootId","notBefore","expiresAt","maximumBracketMs","approvedWallSkewMs"})
@ConditionalOnBean(Clock.class)
@ConditionalOnMissingBean(name=AmvpClockRegistrarConfiguration.TRUST_BEAN)
class AmvpClockTrustSourceConfiguration {
 private static final String PREFIX="focurve.additional.clock.trust.";
 private static void require(boolean valid){if(!valid)throw new IllegalArgumentException();}
 private static String text(Environment env,String field){String value=env.getRequiredProperty(PREFIX+field);require(!value.isBlank()&&value.length()<=8192&&value.equals(value.strip())&&value.chars().noneMatch(Character::isISOControl));return value;}
 private static String sha(Environment env,String field){String value=text(env,field);require(value.matches("[0-9a-f]{64}"));return value;}
 private static long integer(Environment env,String field,boolean positive,boolean safe){String value=text(env,field);require(value.matches(positive?"[1-9][0-9]{0,18}":"0|[1-9][0-9]{0,18}"));long n=Long.parseLong(value);require(n>=0&&(!positive||n>0)&&(!safe||n<=AdditionalConfigContract.MAX_VERSION));return n;}
 private static String uuid(Environment env,String field){String value=text(env,field);require(UUID.fromString(value).toString().equals(value));return value;}
 private static Instant instant(Environment env,String field){String value=text(env,field);Instant result=Instant.parse(value);require(result.toString().equals(value)&&result.getNano()%1_000_000==0);return result;}
 @Bean(name=AmvpClockRegistrarConfiguration.TRUST_BEAN)
 AtomicReference<AmvpClockCalibrationRegistrar.Trust> amvpClockCalibrationTrust(Environment environment,Clock clock){
  try{
   String encoded=text(environment,"publicKeyX509");byte[] bytes=Base64.getDecoder().decode(encoded);
   require(Base64.getEncoder().encodeToString(bytes).equals(encoded));
   var key=KeyFactory.getInstance("Ed25519").generatePublic(new X509EncodedKeySpec(bytes));
   require(key instanceof EdECPublicKey ed&&ed.getParams().getName().equals("Ed25519")&&MessageDigest.isEqual(bytes,key.getEncoded()));
   require(MessageDigest.isEqual(MessageDigest.getInstance("SHA-256").digest(bytes),HexFormat.of().parseHex(sha(environment,"keySha256"))));
   var scope=new Binding(uuid(environment,"ownerBindingId"),uuid(environment,"executorId"),integer(environment,"user",true,false),integer(environment,"ownerEpoch",true,true));
   Instant from=instant(environment,"notBefore"),until=instant(environment,"expiresAt"),now=clock.instant();
   require(from.isBefore(until)&&!now.isBefore(from)&&now.isBefore(until));
   var profile=new AmvpClockCalibrationRegistrar.Trust(text(environment,"issuer"),text(environment,"keyId"),key,sha(environment,"artifactSha256"),sha(environment,"profileSha256"),scope,text(environment,"physicalBootId"),from,until,
    integer(environment,"maximumBracketMs",false,true),integer(environment,"approvedWallSkewMs",false,true));
   // The record and decoded JDK key are a snapshot. Preserve this same reference
   // for the existing registrar's per-consumption withdrawal checks.
   return new AtomicReference<>(profile);
  }catch(GeneralSecurityException|RuntimeException invalid){throw new IllegalStateException("CLOCK_TRUST_CONFIGURATION_INVALID");}
 }
}
