package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Clock;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.transaction.support.TransactionTemplate;
import static org.assertj.core.api.Assertions.*;
import static kr.ac.kdu.focurve.MemberAuth.*;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.*;

/** In-process entry and synthetic SQL/authority only; no HTTP listener, JDBC or actual grant. */
class Rc2AttachmentSupplyTest {
 static final String ID=ServerM1PreparedAdaptersTest.ID;
 static class Db extends ServerM1PreparedAdaptersTest.Db {
  ObjectNode pack;final List<Map<String,Object>> attachments=new ArrayList<>();Map<String,Object> replay;int writes;
  @Override public List<Map<String,Object>> queryForList(String sql,Object... args){
   if(sql.contains("FROM amvp_focus_attachments"))return attachments;
   if(sql.contains("FROM amvp_packages"))return List.of(Map.of("payload_json",AdditionalConfigContract.canonical(pack),"payload_sha256",pack.path("payload_sha256").asText()));
   return super.queryForList(sql,args);
  }
  @Override public int update(String sql,Object... args){
   if(sql.startsWith("INSERT INTO amvp_focus_attachments")){attachments.add(Map.of("payload_json",args[5],"payload_sha256",args[6]));writes++;return 1;}
   if(sql.startsWith("INSERT INTO amvp_operations")){replay=Map.of("request_sha256",args[4],"state","CONFIRMED","response_json",args[5]);writes++;return 1;}
   return super.update(sql,args);
  }
 }
 static class Auth extends ServerM1PreparedAdaptersTest.Auth {
  final Db db;
  Auth(Db db)throws Exception{super(db);this.db=db;}
  @Override Identity identity(HttpServletRequest request,boolean mutation){return new Identity(1,ID);}
  @Override Map<String,Object> one(String sql,Object... args){if(sql.contains("FROM amvp_operations"))return db.replay;return super.one(sql,args);}
 }
 record Fixture(Db db,Auth auth,ServerM1PreparedAdaptersTest.Authority authority,ServerM1PreparedAdaptersTest.Tx manager,AtomicInteger proof,AmvpRuntimeBridgeApi api,ObjectNode request){}
 Fixture fixture()throws Exception{
  var db=new Db();var auth=new Auth(db);var authority=new ServerM1PreparedAdaptersTest.Authority(auth);var manager=new ServerM1PreparedAdaptersTest.Tx(db);
  var source=new AmvpPreparedCapabilitySource(auth,authority,Clock.systemUTC());new TransactionTemplate(manager).execute(t->source.recordVerified(new Identity(1,ID),new Binding(ID,ID,1,1),"ADDITIONAL_CONTENT"));
  var content=ServerM1PreparedAdaptersTest.example("ContentConfig");((ObjectNode)content.path("keyword")).put("enabled",true);((ObjectNode)content.path("keyword")).putArray("terms").add("study");
  db.pack=ServerM1PreparedAdaptersTest.example("RuntimePackage");db.pack.set("focus_defaults",content);seal(db.pack);
  var proof=new AtomicInteger();var beans=new StaticListableBeanFactory();beans.addBean("capabilities",authority);beans.addBean("focus",(AmvpFocusAttachments.FrozenFocusProof)(p,b,r)->{assertThat(r).isEqualTo(auth.ref);proof.incrementAndGet();});
  var api=new AmvpRuntimeBridgeApi(auth,manager,beans.getBeanProvider(CapabilitySource.class),beans.getBeanProvider(AmvpUsageReceiver.ClockProof.class),beans.getBeanProvider(AmvpFocusAttachments.FrozenFocusProof.class));
  var request=ServerM1PreparedAdaptersTest.example("FocusAttachmentRequest");request.set("focus_ref",auth.ref.deepCopy());return new Fixture(db,auth,authority,manager,proof,api,request);
 }
 org.springframework.http.ResponseEntity<?> issue(Fixture f){var request=new MockHttpServletRequest();request.addHeader("Idempotency-Key",ID);return f.api.attachment(request,AdditionalConfigContract.canonical(f.request));}
 @Test void authenticatedEntryPreservesKeywordOriginalRevisionAndReceipt()throws Exception{
  var f=fixture();var response=issue(f);assertThat(response.getStatusCode().value()).isEqualTo(201);var body=(ObjectNode)response.getBody();hashMatches(body);
  assertThat(body.path("content")).isEqualTo(f.db.pack.path("focus_defaults"));assertThat(body.path("config_revision").asLong()).isEqualTo(1);assertThat(body.path("focus_ref")).isEqualTo(f.auth.ref);assertThat(body.path("capability_receipt_id").asText()).isEqualTo(ID);assertThat(f.proof.get()).isEqualTo(1);assertThat(f.db.writes).isEqualTo(2);assertThat(f.db.inserts).isEqualTo(1);
 }
 @Test void changedSnapshotBytesCannotReachLiveProofOrWriter()throws Exception{var f=fixture();f.auth.snapshot.put("payload","changed");assertThat(issue(f).getStatusCode().value()).isEqualTo(409);assertThat(f.proof.get()).isZero();assertThat(f.db.writes).isZero();}
 @Test void staleRevisionCannotReachLiveProofOrWriter()throws Exception{var f=fixture();f.auth.session.put("desired_revision",2);assertThat(issue(f).getStatusCode().value()).isEqualTo(409);assertThat(f.proof.get()).isZero();assertThat(f.db.writes).isZero();}
 @Test void unknownFocusCannotReachLiveProofOrWriter()throws Exception{var f=fixture();f.auth.session.put("execution_status","UNKNOWN");assertThat(issue(f).getStatusCode().value()).isEqualTo(409);assertThat(f.proof.get()).isZero();assertThat(f.db.writes).isZero();}
 @Test void revokedCapabilityStopsBeforeFocusAndPreservesReceipt()throws Exception{var f=fixture();f.authority.revokeAt=0;assertThat(issue(f).getStatusCode().value()).isEqualTo(503);assertThat(f.proof.get()).isZero();assertThat(f.db.writes).isZero();assertThat(f.db.receipts).hasSize(1);}
 @Test void absentPersistedReceiptIsNotMintedDuringAttachment()throws Exception{var f=fixture();f.db.receipts.clear();assertThat(issue(f).getStatusCode().value()).isEqualTo(503);assertThat(f.db.receipts).isEmpty();assertThat(f.db.writes).isZero();assertThat(f.db.inserts).isEqualTo(1);}
 @Test void identicalHistoricalReplayDoesNotTurnIntoNewFocusProof()throws Exception{var f=fixture();var first=issue(f);assertThat(first.getStatusCode().value()).isEqualTo(201);f.auth.snapshot.put("payload","later changed");assertThat(AdditionalConfigContract.canonical((ObjectNode)issue(f).getBody())).isEqualTo(AdditionalConfigContract.canonical((ObjectNode)first.getBody()));assertThat(f.proof.get()).isEqualTo(1);assertThat(f.db.writes).isEqualTo(2);}
}
