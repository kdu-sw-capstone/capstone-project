package kr.ac.kdu.focurve;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.core.env.MapPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.junit.jupiter.api.Assertions.*;
import static kr.ac.kdu.focurve.AmvpCadenceIssuedConnectionTest.*;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.*;
class AmvpCadenceIssuedReadApiTest {
 static String path(String action){return "/api/v1/amvp/focus/"+S+"/issued/"+action;}
 static MockHttpServletRequestBuilder request(String action){return get(path(action)).header("Authorization","Bearer fixture-only-not-a-token");}
 static StaticListableBeanFactory providers(Fixture f,boolean present){
  var beans=new StaticListableBeanFactory();
  if(present){
   beans.addBean("capability",new CapabilitySource(){
    public ObjectNode verifiedSelection(MemberAuth.Identity p,Binding b,String stream){return f.data.selection.deepCopy();}
    public void verifyContentProfiles(Binding b,JsonNode c,ObjectNode s){throw new AssertionError("No content effects");}
   });
   beans.addBean("authority",new AmvpCadenceControl.Authority(){
    public AmvpCadenceControl.Bootstrap inspect(MemberAuth.Identity p,Binding b,ObjectNode frozen){return new AmvpCadenceControl.Bootstrap(9,f.data.state.deepCopy());}
    public void verify(MemberAuth.Identity p,Binding b,ObjectNode i,ObjectNode frozen,AmvpCadenceControl.Receipt r){throw new AssertionError("No receipt/effect");}
   });
  }return beans;
 }
 static AmvpCadenceIssuedReadApi api(Fixture f,boolean present){var beans=providers(f,present);return new AmvpCadenceIssuedReadApi(f.auth,f.manager,beans.getBeanProvider(CapabilitySource.class),beans.getBeanProvider(AmvpCadenceControl.Authority.class));}
 static MockMvc mvc(Fixture f,boolean present){return MockMvcBuilders.standaloneSetup(api(f,present)).build();}
 static ObjectNode json(Fixture f,org.springframework.mock.web.MockHttpServletResponse response)throws Exception{return (ObjectNode)f.data.json.readTree(response.getContentAsString());}
 static void action(Fixture f,String action){
  var command=(ObjectNode)f.data.issued.path("command");
  command.put("action",action);
  if(action.equals("START")){
   command.put("duration_minutes",25).put("expected_version",1);
   f.data.row.put("expected_version",1L);
   f.data.run.put("version",2L);
  }
  f.data.row.put("command_json",f.data.issued.toString());
  f.data.outbox.put("payload_json",AdditionalConfigContract.canonical(f.data.issued));
  f.data.outbox.put("payload_sha256",MemberAuth.hash(AdditionalConfigContract.canonical(f.data.issued)));
 }
 @Test void optInNeedsBothFlagsAndApprovedProfile(){
  for(int bits=0;bits<8;bits++)try(var c=new AnnotationConfigApplicationContext()){
   c.getEnvironment().setActiveProfiles((bits&4)!=0?"member-runtime":"unrelated");
   c.getEnvironment().getPropertySources().addFirst(new MapPropertySource("test",Map.of(
    "focurve.additional.runtime-bridge.enabled",(bits&1)!=0,
    "focurve.additional.cadence-issued-read.enabled",(bits&2)!=0)));
   var f=new Fixture();c.registerBean(MemberAuth.class,()->f.auth);
   c.registerBean(org.springframework.transaction.PlatformTransactionManager.class,()->f.manager);
   c.register(AmvpCadenceIssuedReadApi.class);c.refresh();
   assertEquals(bits==7,c.getBeansOfType(AmvpCadenceIssuedReadApi.class).size()==1);
   assertEquals(0,f.data.identities);assertEquals(0,f.data.writes);
  }
  try(var c=new AnnotationConfigApplicationContext()){
   c.getEnvironment().setActiveProfiles("member-runtime");c.register(AmvpCadenceIssuedReadApi.class);c.refresh();
   assertTrue(c.getBeansOfType(AmvpCadenceIssuedReadApi.class).isEmpty());
  }
 }
 @Test void actualMappingSerializesOnlyFourDetachedFieldsForAllIssuedActions()throws Exception{
  for(String value:List.of("START","PAUSE","RESUME","END")){
   var f=new Fixture();action(f,value);var r=mvc(f,true).perform(request(value)).andReturn().getResponse();
   assertEquals(200,r.getStatus());assertTrue(r.getContentType().startsWith("application/json"));
   assertEquals("no-store",r.getHeader("Cache-Control"));var body=json(f,r);
   var keys=new HashSet<String>();body.fieldNames().forEachRemaining(keys::add);
   assertEquals(Set.of("issued","frozen","generation","currentVersion"),keys);
   assertEquals(f.data.issued,body.path("issued"));assertEquals(f.data.frozen,body.path("frozen"));
   assertEquals(body.path("issued").path("command").path("expected_version").asLong()+1,body.path("currentVersion").asLong());
   assertNotEquals(body.path("issued").path("request_id"),body.path("issued").path("command").path("operation_id"));
   assertEquals(0,f.data.writes);
  }
 }
 @Test void controlClockIsOptInAndStartOfferDoesNotApplyToPause() throws Exception {
  var f=new Fixture();
  var mvc=mvc(f,true);
  var before=java.time.Instant.now();
  var timed=mvc.perform(request("PAUSE").header("X-Focurve-Control-Clock","1")).andReturn().getResponse();
  assertEquals(200,timed.getStatus());
  var clock=java.time.Instant.parse(json(f,timed).path("server_time").asText());
  assertFalse(clock.isBefore(before));
  assertFalse(clock.isAfter(java.time.Instant.now()));
  var rejected=mvc.perform(request("PAUSE").header("X-Focurve-Start-Delivery","offer")).andReturn().getResponse();
  assertEquals(400,rejected.getStatus());
  assertEquals(0,f.data.writes);
 }
 @Test void unknownActionsRejectBeforeReaderAndStartCannotReadPause()throws Exception{
  var f=new Fixture();var mvc=mvc(f,true);
  for(String action:List.of("STARTING","PAUSING","pause"))assertEquals(422,mvc.perform(request(action)).andReturn().getResponse().getStatus());
  assertEquals(0,f.data.identities);assertEquals(0,f.data.writes);
  assertEquals(409,mvc.perform(request("START")).andReturn().getResponse().getStatus());
 }
 @Test void noEAndRevokedE401ForeignOwner404AndActionConflict409()throws Exception{
  var f=new Fixture();var mvc=mvc(f,true);
  assertEquals(401,mvc.perform(get(path("PAUSE"))).andReturn().getResponse().getStatus());
  f.data.token=false;assertEquals(401,mvc.perform(request("PAUSE")).andReturn().getResponse().getStatus());
  f.data.token=true;f.data.owner=false;assertEquals(404,mvc.perform(request("PAUSE")).andReturn().getResponse().getStatus());
  f.data.owner=true;assertEquals(409,mvc.perform(request("RESUME")).andReturn().getResponse().getStatus());
  assertEquals(0,f.data.writes);
 }
 @Test void missingSuppliersNeverReturnNullAndStillRequireE()throws Exception{
  var f=new Fixture();var mvc=mvc(f,false);
  assertEquals(401,mvc.perform(get(path("PAUSE"))).andReturn().getResponse().getStatus());
  var r=mvc.perform(request("PAUSE")).andReturn().getResponse();assertEquals(503,r.getStatus());
  assertEquals("CAPABILITY_NOT_VERIFIED",json(f,r).path("error").path("code").asText());assertEquals(0,f.data.writes);
 }
 @Test void finalCredentialRevocationAndLocatorChangeStillReject()throws Exception{
  var f=new Fixture();f.data.revokeAfterRead=true;
  assertEquals(401,mvc(f,true).perform(request("PAUSE")).andReturn().getResponse().getStatus());assertEquals(0,f.data.writes);
  var changed=new Fixture();changed.data.replaceAfterRead=true;
  assertNotEquals(200,mvc(changed,true).perform(request("PAUSE")).andReturn().getResponse().getStatus());assertEquals(0,changed.data.writes);
 }
 @Test void queryBodyAndWriteMethodCannotBroadenReadContract()throws Exception{
  var f=new Fixture();var mvc=mvc(f,true);
  assertEquals(400,mvc.perform(request("PAUSE").queryParam("operation_id",OP)).andReturn().getResponse().getStatus());
  assertEquals(400,mvc.perform(request("PAUSE").content("{}")).andReturn().getResponse().getStatus());
  assertEquals(405,mvc.perform(post(path("PAUSE"))).andReturn().getResponse().getStatus());assertEquals(0,f.data.writes);
 }
 @Test void unknownLengthRequiresAnActuallyEmptyStreamAndInspectionFailureIsUnconfirmed(){
  for(boolean content:List.of(false,true)){
   var f=new Fixture();var req=new org.springframework.mock.web.MockHttpServletRequest("GET","/"){
    @Override public long getContentLengthLong(){return -1;}
    @Override public int getContentLength(){return -1;}
   };
   req.addHeader("Authorization","Bearer fixture-only-not-a-token");
   req.setContent(content?new byte[]{123,125}:new byte[0]);
   assertEquals(content?400:200,api(f,true).read(req,S,"PAUSE").getStatusCode().value());
   if(content)assertEquals(0,f.data.identities);assertEquals(0,f.data.writes);
  }
  var f=new Fixture();var disguised=new org.springframework.mock.web.MockHttpServletRequest("GET","/"){
   @Override public long getContentLengthLong(){return 0;}
   @Override public int getContentLength(){return 0;}
  };
  disguised.addHeader("Authorization","Bearer fixture-only-not-a-token");disguised.setContent(new byte[]{123});
  assertEquals(400,api(f,true).read(disguised,S,"PAUSE").getStatusCode().value());assertEquals(0,f.data.identities);
  var failed=new org.springframework.mock.web.MockHttpServletRequest("GET","/"){
   @Override public jakarta.servlet.ServletInputStream getInputStream(){return new jakarta.servlet.ServletInputStream(){
    public boolean isFinished(){return false;}public boolean isReady(){return true;}
    public void setReadListener(jakarta.servlet.ReadListener ignored){}
    public int read()throws java.io.IOException{throw new java.io.IOException("fixture detail must not escape");}
   };}
  };
  failed.addHeader("Authorization","Bearer fixture-only-not-a-token");
  var response=api(f,true).read(failed,S,"PAUSE");assertEquals(503,response.getStatusCode().value());
  assertFalse(response.getBody().toString().contains("fixture detail"));assertEquals(0,f.data.identities);assertEquals(0,f.data.writes);
 }
}
