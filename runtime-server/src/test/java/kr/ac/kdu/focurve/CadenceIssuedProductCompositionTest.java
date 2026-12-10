package kr.ac.kdu.focurve;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.core.env.MapPropertySource;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.transaction.PlatformTransactionManager;
import static org.junit.jupiter.api.Assertions.*;
import static kr.ac.kdu.focurve.AmvpCadenceIssuedConnectionTest.*;
/** Current product composition; SQL, transaction and authority are explicit fixtures. No listener. */
class CadenceIssuedProductCompositionTest {
 static AnnotationConfigApplicationContext context(Fixture f,boolean flags,boolean suppliers){
  var c=new AnnotationConfigApplicationContext();c.getEnvironment().setActiveProfiles("member-runtime");
  if(flags)c.getEnvironment().getPropertySources().addFirst(new MapPropertySource("synthetic-opt-in",Map.of("focurve.additional.runtime-bridge.enabled",true,"focurve.additional.cadence-issued-read.enabled",true)));
  c.registerBean(MemberAuth.class,()->f.auth);c.registerBean(PlatformTransactionManager.class,()->f.manager);
  if(suppliers){var p=AmvpCadenceIssuedReadApiTest.providers(f,true);
   c.registerBean(AmvpBridgeSupport.CapabilitySource.class,()->p.getBean(AmvpBridgeSupport.CapabilitySource.class));
   c.registerBean(AmvpCadenceControl.Authority.class,()->p.getBean(AmvpCadenceControl.Authority.class));}
  c.register(AmvpRuntimeBridgeConfiguration.class,AmvpCadenceIssuedReadApi.class);c.refresh();return c;
 }
 @Test void actualCompositionDefaultsOffWithoutReaderOrAuthority(){var f=new Fixture();try(var c=context(f,false,false)){
  assertTrue(c.getBeansOfType(AmvpCadenceIssuedReadApi.class).isEmpty());assertTrue(c.getBeansOfType(AmvpCadenceControl.class).isEmpty());
  assertTrue(c.getBeansOfType(AdditionalConfigStore.Admission.class).isEmpty());assertEquals(0,f.data.identities);assertEquals(0,f.data.writes);
 }}
 @Test void optInWithoutOperatingProvidersStillAuthenticatesAndRejects(){var f=new Fixture();try(var c=context(f,true,false)){
  var api=c.getBean(AmvpCadenceIssuedReadApi.class);var req=new MockHttpServletRequest("GET","/");
  assertEquals(401,api.read(req,S,"PAUSE").getStatusCode().value());req.addHeader("Authorization","Bearer fixture-only-not-a-token");
  assertEquals(503,api.read(req,S,"PAUSE").getStatusCode().value());assertTrue(c.getBeansOfType(AmvpCadenceControl.class).isEmpty());assertEquals(0,f.data.writes);
 }}
 @Test void actualConfigurationAndReaderReturnExistingOriginalWithNoWrites(){var f=new Fixture();try(var c=context(f,true,true)){
  assertEquals(1,c.getBeansOfType(AmvpCadenceControl.class).size());assertEquals(0,f.data.identities);
  var response=c.getBean(AmvpCadenceIssuedReadApi.class).read(f.request(),S,"PAUSE");assertEquals(200,response.getStatusCode().value());
  var body=f.data.json.valueToTree(response.getBody());var keys=new HashSet<String>();body.fieldNames().forEachRemaining(keys::add);
  assertEquals(Set.of("issued","frozen","generation","currentVersion"),keys);assertEquals(f.data.issued,body.path("issued"));assertEquals(f.data.frozen,body.path("frozen"));assertEquals(9,body.path("generation").asLong());assertEquals(4,body.path("currentVersion").asLong());assertEquals(0,f.data.writes);
 }}
}
