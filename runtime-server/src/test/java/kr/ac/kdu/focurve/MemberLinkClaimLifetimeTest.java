package kr.ac.kdu.focurve;
import com.fasterxml.jackson.databind.*;import com.fasterxml.jackson.databind.node.*;import org.junit.jupiter.api.*;import org.springframework.jdbc.core.JdbcTemplate;import org.springframework.mock.web.MockHttpServletRequest;import java.util.*;import java.time.*;import java.sql.Timestamp;import java.nio.charset.StandardCharsets;import java.security.MessageDigest;
import static org.assertj.core.api.Assertions.*;
class MemberLinkClaimLifetimeTest {
 static final String ID="11111111-1111-4111-8111-111111111111",EX="22222222-2222-4222-8222-222222222222",STATE="fixture-state-".repeat(4),PROOF="fixture-proof-".repeat(4),VERIFIER="a".repeat(43);
 static class Data extends JdbcTemplate {
  final Map<String,Object> row=new HashMap<>(),install=new HashMap<>();int issued=0;
  @Override public int update(String sql,Object... args){
   if(sql.startsWith("UPDATE link_requests SET approved_user_id=")){row.put("approved_user_id",args[0]);row.put("approved_auth_version",args[1]);if(sql.contains("code_hash=")){row.put("code_hash",args[2]);row.put("code_cipher",args[3]);row.put("code_expires_at",args[4]);issued++;}return 1;}
   if(sql.startsWith("UPDATE link_requests SET code_hash=")){row.put("code_hash",args[0]);row.put("code_cipher",args[1]);row.put("code_expires_at",args[2]);issued++;return 1;}
   if(sql.startsWith("UPDATE link_requests SET consumed_at=")){row.put("consumed_at",args[0]);row.put("code_cipher",null);return 1;}
   if(sql.startsWith("UPDATE extension_installations SET current_user_id=")){install.put("current_user_id",args[0]);return 1;}
   if(sql.startsWith("UPDATE web_sessions SET logout_executor_id="))return 1;
   throw new AssertionError("unexpected fixture SQL");
  }
 }
 static class Auth extends MemberAuth {
  final Data data;long webUser=7,version=1;
  Auth(Data d){super(d,new ObjectMapper(),"https://fixture.invalid",Base64.getEncoder().encodeToString(new byte[32]),"chrome-extension://"+"a".repeat(32)+"/popup/popup.html");data=d;}
  @Override Map<String,Object> one(String sql,Object...args){if(sql.contains("FROM link_requests"))return data.row;if(sql.contains("FROM extension_installations"))return data.install;if(sql.contains("FROM active_execution_locks"))return null;throw new AssertionError("unexpected fixture read");}
  @Override Map<String,Object> web(jakarta.servlet.http.HttpServletRequest req,boolean mutate,boolean loggedIn){return Map.of("user_id",webUser,"auth_version",version,"id_hash","fixture-web");}
  @Override long authVersion(long user){return version;}
  @Override ObjectNode mint(String ex,long user,String family,long generation){return obj("fixture_minted",true);}
 }
 Data d;Auth a;MockHttpServletRequest req;
 @BeforeEach void setup()throws Exception {d=new Data();a=new Auth(d);req=new MockHttpServletRequest("POST","/fixture");req.addHeader("X-Installation-Proof",PROOF);d.row.put("id",ID);d.row.put("executor_id",EX);d.row.put("expires_at",Timestamp.from(Instant.now().plusSeconds(127)));d.row.put("execution_evidence","{}");d.row.put("state_hash",MemberAuth.hash(STATE));d.row.put("code_challenge",Base64.getUrlEncoder().withoutPadding().encodeToString(MessageDigest.getInstance("SHA-256").digest(VERIFIER.getBytes(StandardCharsets.UTF_8))));d.install.put("id",EX);d.install.put("proof_hash",MemberAuth.hash(PROOF));}
 void approved(){d.row.put("approved_user_id",7L);d.row.put("approved_auth_version",1L);}
 ObjectNode claim(){return a.linkAction(req,ID,"claim",a.obj("state",STATE));}
 void codeAt(Instant at){d.row.put("code_hash",MemberAuth.hash("fixture-code"));d.row.put("code_cipher",a.crypt("fixture-code",true));d.row.put("code_expires_at",Timestamp.from(at));}
 @Test void approvalDoesNotStartCodeClock(){a.linkAction(req,ID,"approval",a.obj("approve",true));assertThat(d.row.get("approved_user_id")).isEqualTo(7L);assertThat(d.row.get("code_hash")).isNull();assertThat(d.row.get("code_cipher")).isNull();assertThat(d.row.get("code_expires_at")).isNull();assertThat(d.issued).isZero();}
 @Test void firstClaimAfterApprovalDelayWithinRequestGetsCode(){approved();Instant before=Instant.now();var result=claim();Instant after=Instant.now();assertThat(result.path("status").asText()).isEqualTo("APPROVED");assertThat(result.path("state").asText()).isEqualTo(STATE);Instant until=((Timestamp)d.row.get("code_expires_at")).toInstant();assertThat(until).isBetween(before.plusSeconds(60),after.plusSeconds(60));assertThat(MemberAuth.hash(result.path("code").asText())).isEqualTo(d.row.get("code_hash"));assertThat(d.issued).isEqualTo(1);}
 @Test void repeatClaimKeepsOriginalCodeAndDeadline(){approved();var first=claim();Object expiry=d.row.get("code_expires_at");var again=claim();assertThat(again).isEqualTo(first);assertThat(d.row.get("code_expires_at")).isEqualTo(expiry);assertThat(d.issued).isEqualTo(1);}
 @Test void expiredIssuedCodeNeverReissues(){approved();codeAt(Instant.now().minusSeconds(28));Object expiry=d.row.get("code_expires_at");assertThatThrownBy(this::claim).hasMessage("LINK_EXPIRED");assertThat(d.row.get("code_expires_at")).isEqualTo(expiry);assertThat(d.issued).isZero();}
 @Test void alreadyIssuedCodeRetainsExistingDeadline(){approved();codeAt(Instant.now().plusSeconds(20));Object expiry=d.row.get("code_expires_at");assertThat(claim().path("code").asText()).isEqualTo("fixture-code");assertThat(d.row.get("code_expires_at")).isEqualTo(expiry);assertThat(d.issued).isZero();}
 @Test void expiredRequestCannotIssueFirstCode(){approved();d.row.put("expires_at",Timestamp.from(Instant.now().minusSeconds(1)));assertThatThrownBy(this::claim).hasMessage("LINK_EXPIRED");assertThat(d.issued).isZero();}
 @Test void pendingApprovalDoesNotIssue(){assertThat(claim().path("status").asText()).isEqualTo("PENDING");assertThat(d.issued).isZero();}
 @Test void badProofStateAndRevokedGenerationCannotIssue(){approved();req.removeHeader("X-Installation-Proof");req.addHeader("X-Installation-Proof","wrong");assertThatThrownBy(this::claim).hasMessage("INVALID_INSTALLATION");req.removeHeader("X-Installation-Proof");req.addHeader("X-Installation-Proof",PROOF);assertThatThrownBy(()->a.linkAction(req,ID,"claim",a.obj("state","wrong"))).hasMessage("INVALID_STATE");a.version=2;assertThatThrownBy(this::claim).hasMessage("INVALID_GRANT");assertThat(d.issued).isZero();}
 @Test void partialIssuedStateDoesNotMintReplacement(){approved();d.row.put("code_hash",MemberAuth.hash("fixture-code"));assertThatThrownBy(this::claim).isInstanceOf(MemberAuth.Failure.class);assertThat(d.issued).isZero();}
 @Test void reapprovalCannotChangeOwnerOrExtendIssuedCode(){approved();codeAt(Instant.now().plusSeconds(20));Object expiry=d.row.get("code_expires_at");a.linkAction(req,ID,"approval",a.obj("approve",true));assertThat(d.row.get("code_expires_at")).isEqualTo(expiry);a.webUser=8;assertThatThrownBy(()->a.linkAction(req,ID,"approval",a.obj("approve",true))).isInstanceOf(MemberAuth.Failure.class);assertThat(d.row.get("approved_user_id")).isEqualTo(7L);assertThat(d.issued).isZero();}
 @Test void tokenExchangeRemainsPkceBoundAndSingleUse(){approved();var code=claim();var bad=a.obj("link_request_id",ID,"code",code.path("code").asText(),"code_verifier","b".repeat(43));assertThatThrownBy(()->a.token(req,bad)).hasMessage("INVALID_GRANT");assertThat(d.row.get("consumed_at")).isNull();var body=a.obj("link_request_id",ID,"code",code.path("code").asText(),"code_verifier",VERIFIER);assertThat(a.token(req,body).path("fixture_minted").asBoolean()).isTrue();assertThatThrownBy(()->a.token(req,body)).hasMessage("INVALID_GRANT");assertThatThrownBy(this::claim).hasMessage("LINK_EXPIRED");}
}
