package kr.ac.kdu.focurve;

import java.time.*;
import java.sql.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.transaction.support.*;
import jakarta.servlet.http.Cookie;
import static org.assertj.core.api.Assertions.*;

/** Real auth/read model/bridge/repository/worker code. SQL rows and provider are in-memory doubles. */
class AnalysisConnectionTest {
 static final String KEY="00000000-0000-0000-0000-000000000001";
 static class Data extends MemberAnalysisSourceTest.Data {
  Map<String,Map<String,Object>> jobs=new LinkedHashMap<>(),idem=new HashMap<>();Map<String,String> results=new HashMap<>();boolean accepted=true;
  @Override public List<Map<String,Object>> queryForList(String sql,Object...args){
   if(sql.contains("FROM web_sessions"))return args[0].equals(MemberAuth.hash("fixture-cookie"))?List.of(Map.of("user_id",1L,"expires_at",Timestamp.from(Instant.now().plusSeconds(3600)),"csrf_hash",MemberAuth.hash("fixture-csrf"))):List.of();
   if(sql.contains("FROM analysis_consents"))return List.of(Map.of("accepted",accepted,"notice_version","fixture-notice","version",2L,"updated_at",Timestamp.from(MemberAnalysisSourceTest.AT)));
   if(sql.contains("FROM idempotency_keys")){var r=idem.get(args[0]+":"+args[2]);return r==null?List.of():List.of(r);}
   if(sql.contains("FROM analysis_jobs j")){
    var out=new ArrayList<Map<String,Object>>();for(var j:jobs.values()){
     if(!j.get("user_id").equals(args[0]))continue;
     if(sql.contains("j.id=?")&&!j.get("id").equals(args[1]))continue;
     if(sql.contains("j.input_hash=?")&&(!j.get("input_hash").equals(args[1])||!j.get("status").equals("SUCCEEDED")))continue;
     var r=new HashMap<>(j);r.put("result",results.get(j.get("id")));out.add(r);
    }Collections.reverse(out);return out;
   }
   return super.queryForList(sql,args);
  }
  @Override public int update(String sql,Object...args){
   if(sql.startsWith("INSERT INTO analysis_jobs")){var r=new HashMap<String,Object>();String[] keys={"id","user_id","from_date","to_date","input_hash","input_snapshot","consent_version","provider","model_version","created_at"};for(int n=0;n<keys.length;n++)r.put(keys[n],args[n]);r.put("status","QUEUED");jobs.put(args[0].toString(),r);return 1;}
   if(sql.startsWith("INSERT INTO idempotency_keys")){idem.put(args[0]+":"+args[2],Map.of("body_hash",args[3],"response",args[4]));return 1;}
   if(sql.startsWith("UPDATE analysis_jobs SET status='RUNNING'")){var j=jobs.get(args[1]);if(j==null||!j.get("user_id").equals(args[0])||!j.get("status").equals("QUEUED"))return 0;j.put("status","RUNNING");return 1;}
   if(sql.startsWith("UPDATE analysis_jobs SET status=?")){var j=jobs.get(args[4]);if(j==null||!j.get("user_id").equals(args[3]))return 0;j.put("status",args[0]);j.put("error_code",args[2]);return 1;}
   if(sql.startsWith("INSERT INTO analysis_results")){if(results.containsKey(args[0]))throw new AssertionError("immutable result overwritten");results.put(args[0].toString(),args[1].toString());return 1;}
   throw new AssertionError("Unexpected write: "+sql);
  }
 }
 static class Fixture {
  Data data=new Data();int calls=0;AnalysisComposition.Prepared candidate;
  Fixture(){this(MemberAnalysisSourceTest.AT);}
  Fixture(Instant at){
   for(int i=1;i<=3;i++)data.session(i,1,"executor-A",MemberAnalysisSourceTest.AT.minusSeconds(3600-i*600),10,"ENDED","COMPLETE");
   var auth=new MemberAuth(data,AnalysisFeedback.JSON,"https://fixture.invalid","AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=","");
   var tx=new TransactionTemplate(){@Override public <T>T execute(TransactionCallback<T> work){return work.doInTransaction(new SimpleTransactionStatus());}};
   var provider=new OpenAiAnalysisProvider((body,remaining)->{calls++;var plan=AnalysisFeedbackTest.plan().deepCopy();((com.fasterxml.jackson.databind.node.ObjectNode)plan).putArray("explanations").addObject().put("kind","NO_ACCESS");return new OpenAiAnalysisProvider.Reply(200,AnalysisFeedbackTest.envelope(plan));});
   candidate=AnalysisComposition.connect(auth,tx,provider,Clock.fixed(at,ZoneOffset.UTC),"fixture-notice");
  }
  MockHttpServletRequest request(String method){var r=new MockHttpServletRequest(method,"/api/v1/analysis-jobs");r.setCookies(new Cookie("FOCURVE_WEB","fixture-cookie"));r.addHeader("Origin","https://fixture.invalid");r.addHeader("X-CSRF-Token","fixture-csrf");r.addHeader("Idempotency-Key",KEY);return r;}
  com.fasterxml.jackson.databind.JsonNode body(){return AnalysisFeedback.parse("{\"from_date\":\"2026-11-07\",\"to_date\":\"2026-11-07\",\"consent_version\":\"fixture-notice\"}");}
 }
 @Test void sourceSubmitStoredResultReadAndCacheUseTheSameWire()throws Exception{
  var f=new Fixture();var response=f.candidate.bridge().submit(f.request("POST"),f.body());assertThat(response.getStatusCode().value()).isEqualTo(202);var queued=response.getBody();String id=queued.path("job_id").asText();assertThat(queued.path("status").asText()).isEqualTo("QUEUED");assertThat(f.calls).isZero();
  f.candidate.worker().process(1,id);var saved=f.candidate.bridge().read(f.request("GET"),id).getBody();assertThat(saved.path("status").asText()).isEqualTo("SUCCEEDED");assertThat(saved.path("result").path("observations").toString()).contains("0회","판단할 수 없습니다");
  assertThat(saved.path("input_hash").asText()).isEqualTo(queued.path("input_hash").asText());assertThat(f.data.results).hasSize(1);assertThat(f.calls).isEqualTo(1);
  var replay=f.candidate.bridge().submit(f.request("POST"),f.body()).getBody();assertThat(replay.path("job_id").asText()).isEqualTo(id);var again=f.request("POST");again.removeHeader("Idempotency-Key");again.addHeader("Idempotency-Key","00000000-0000-0000-0000-000000000002");assertThat(f.candidate.bridge().submit(again,f.body()).getBody().path("job_id").asText()).isEqualTo(id);assertThat(f.calls).isEqualTo(1);
  var list=f.request("GET");list.setParameter("from_date","2026-11-07");list.setParameter("to_date","2026-11-07");assertThat(f.candidate.bridge().list(list).getBody().path("items").get(0)).isEqualTo(saved);
  String output=System.getProperty("analysis.connection.sample");if(output!=null)java.nio.file.Files.writeString(java.nio.file.Path.of(output),AnalysisFeedback.JSON.createObjectNode().put("evidence_kind","MOCK_ONLY_NOT_MODEL_ANALYSIS").set("job",saved).toPrettyString());
 }
 @Test void realCookieAndCsrfFunctionsRejectBeforeQueueing(){var f=new Fixture();var bad=f.request("POST");bad.setCookies(new Cookie("FOCURVE_WEB","wrong"));assertThatThrownBy(()->f.candidate.bridge().submit(bad,f.body())).hasMessage("UNAUTHENTICATED");var csrf=f.request("POST");csrf.removeHeader("X-CSRF-Token");assertThatThrownBy(()->f.candidate.bridge().submit(csrf,f.body())).hasMessage("CSRF_REJECTED");assertThat(f.data.jobs).isEmpty();assertThat(f.calls).isZero();}
 @Test void insufficientConfirmedTimeCannotCreateAJob(){var f=new Fixture();f.data.intervals.remove(2);assertThatThrownBy(()->f.candidate.bridge().submit(f.request("POST"),f.body())).hasMessage("INSUFFICIENT_DATA");assertThat(f.data.jobs).isEmpty();assertThat(f.calls).isZero();}
 @Test void withdrawalBetweenAdmissionAndWorkerPreservesRecordsWithoutSending(){var f=new Fixture();String id=f.candidate.bridge().submit(f.request("POST"),f.body()).getBody().path("job_id").asText();f.data.accepted=false;f.candidate.worker().process(1,id);assertThat(f.candidate.bridge().read(f.request("GET"),id).getBody().path("error_code").asText()).isEqualTo("CONSENT_REQUIRED");assertThat(f.calls).isZero();assertThat(f.data.sessions).hasSize(3);assertThat(f.data.results).isEmpty();}
 @Test void createdAndGeneratedTimesAreStableAtExistingDatabasePrecision(){var f=new Fixture(MemberAnalysisSourceTest.AT.plusNanos(123456789));var first=f.candidate.bridge().submit(f.request("POST"),f.body()).getBody();String id=first.path("job_id").asText();assertThat(first.path("created_at").asText()).isEqualTo("2026-11-07T12:00:00.123Z");f.candidate.worker().process(1,id);var saved=f.candidate.bridge().read(f.request("GET"),id).getBody();assertThat(saved.path("created_at")).isEqualTo(first.path("created_at"));assertThat(saved.path("result").path("generated_at").asText()).isEqualTo("2026-11-07T12:00:00.123Z");}
 @Test void configuredProviderCannotReuseUnapprovedNoticeAsTransmissionConsent(){var f=new Fixture();var auth=new MemberAuth(f.data,AnalysisFeedback.JSON,"https://fixture.invalid","AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=","");var tx=new TransactionTemplate(){@Override public <T>T execute(TransactionCallback<T> work){return work.doInTransaction(new SimpleTransactionStatus());}};var provider=new OpenAiAnalysisProvider((b,t)->{throw new AssertionError("must not dispatch");});for(String approved:new String[]{null,"different-approved-notice"}){var c=AnalysisComposition.connect(auth,tx,provider,Clock.fixed(MemberAnalysisSourceTest.AT,ZoneOffset.UTC),approved);assertThatThrownBy(()->c.bridge().submit(f.request("POST"),f.body())).hasMessage("CONSENT_REQUIRED");}assertThat(f.data.jobs).isEmpty();}
}
