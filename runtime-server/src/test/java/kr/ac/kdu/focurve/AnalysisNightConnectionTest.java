package kr.ac.kdu.focurve;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.*;
import java.util.*;
import java.nio.file.*;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.support.*;
import org.springframework.mock.web.MockHttpServletRequest;
import static org.junit.jupiter.api.Assertions.*;

/** Latest reviewed dynamic schema/diagnostics + real composition/read-model/repository code.
 * Recording SQL, cookie credential, provider completion and transactions remain synthetic.
 */
class AnalysisNightConnectionTest {
 static class Fixture extends AnalysisConnectionTest.Fixture {
  String mode="SUCCESS";final List<ObjectNode> safe=new ArrayList<>();ObjectNode lastRequest;int latestCalls;
  Fixture(){
   super();var auth=new MemberAuth(data,AnalysisFeedback.JSON,"https://fixture.invalid","AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=","");
   var tx=new TransactionTemplate(){@Override public <T>T execute(TransactionCallback<T> work){return work.doInTransaction(new SimpleTransactionStatus());}};
   var provider=new OpenAiAnalysisProvider((body,remaining)->{
    latestCalls++;lastRequest=body.deepCopy();assertEquals("gpt-5.6-luna",body.path("model").asText());assertFalse(remaining.isNegative());
    assertTrue(body.path("instructions").asText().contains("observations + explanations <= 5"));
    ObjectNode plan=(ObjectNode)AnalysisFeedback.parse("{\"observations\":[{\"metric_id\":\"active_duration_ms\"}],\"suggestions\":[{\"metric_id\":\"active_duration_ms\",\"screen_id\":\"LOG-01\"}],\"explanations\":[{\"kind\":\"NO_ACCESS\"}]}");
    if(mode.equals("REVOKE"))data.accepted=false;
    if(mode.equals("INVALID"))((ObjectNode)plan.path("observations").get(0)).put("metric_id","UNTRUSTED_METRIC");
    return new OpenAiAnalysisProvider.Reply(200,AnalysisFeedbackTest.envelope(plan));
   },event->safe.add(event.deepCopy()));
   candidate=AnalysisComposition.connect(auth,tx,provider,Clock.fixed(MemberAnalysisSourceTest.AT,ZoneOffset.UTC),"fixture-notice");
  }
  String queue(String key){var req=request("POST");req.removeHeader("Idempotency-Key");req.addHeader("Idempotency-Key",key);return candidate.bridge().submit(req,body()).getBody().path("job_id").asText();}
  ObjectNode stored(String id){return candidate.bridge().read(request("GET"),id).getBody();}
  ObjectNode list(){var r=request("GET");r.setParameter("from_date","2026-11-07");r.setParameter("to_date","2026-11-07");return candidate.bridge().list(r).getBody();}
  void changeAggregate(){data.session(4,1,"executor-A",MemberAnalysisSourceTest.AT.minusSeconds(120),1,"ENDED","COMPLETE");}
 }
 @Test void latestSchemaFlowsThroughStoredReadCacheAndPanelWire()throws Exception{
  var f=new Fixture();String id=f.queue("00000000-0000-0000-0000-000000000010");assertEquals(0,f.latestCalls);
  f.candidate.worker().process(1,id);var saved=f.stored(id);assertEquals("SUCCEEDED",saved.path("status").asText());assertEquals(1,f.latestCalls);assertEquals(1,f.data.results.size());
  assertTrue(f.lastRequest.path("text").path("format").path("schema").path("properties").path("explanations").toString().contains("NO_ACCESS"));
  assertTrue(saved.path("result").path("observations").toString().contains("0회"));assertTrue(saved.path("result").path("observations").toString().contains("2026-11-07 ~ 2026-11-07"));
  var metrics=saved.path("result").path("metrics");assertTrue(metrics.toString().contains("1800000"));assertFalse(saved.toString().contains("fixture-cookie"));
  String cached=f.queue("00000000-0000-0000-0000-000000000011");assertEquals(id,cached);assertEquals(1,f.latestCalls);
  // Recompose worker/read bridge over the same stored-row double: no second generation.
  var original=f.candidate;var auth=original.bridge().auth;var repo=original.bridge().repository;
  var unavailable=new AnalysisJobs.Provider(){public boolean available(){return false;}public JsonNode generate(AnalysisSafety.Input i,Duration d,AnalysisJobs.Dispatch a){throw new AssertionError("must read/cache without generation");}};
  f.candidate=AnalysisComposition.connect(auth,repo.tx,unavailable,Clock.fixed(MemberAnalysisSourceTest.AT,ZoneOffset.UTC),"fixture-notice");
  assertEquals(saved,f.stored(id));assertEquals(id,f.queue("00000000-0000-0000-0000-000000000012"));assertEquals(saved,f.list().path("items").get(0));assertEquals(1,f.latestCalls);
  String output=System.getProperty("analysis.night.panelWire");if(output!=null){var fixture=AnalysisFeedback.JSON.createObjectNode().put("evidence_kind","LOCAL_SQL_DOUBLE_SYNTHETIC_PROVIDER_NOT_REAL_ANALYSIS");fixture.set("saved",saved);fixture.set("list",f.list());fixture.set("consent",AnalysisFeedback.parse("{\"accepted\":true,\"notice_version\":\"fixture-notice\",\"provider_configured\":true}"));Files.writeString(Path.of(output),fixture.toPrettyString());}
 }
 @Test void invalidPlanRulePreservesEarlierStoredResultAndDoesNotRetry(){
  var f=new Fixture();String old=f.queue("00000000-0000-0000-0000-000000000020");f.candidate.worker().process(1,old);String original=f.data.results.get(old);
  f.changeAggregate();f.mode="INVALID";String id=f.queue("00000000-0000-0000-0000-000000000021");f.candidate.worker().process(1,id);
  assertEquals("FAILED",f.stored(id).path("status").asText());assertEquals("PROVIDER_FAILED",f.stored(id).path("error_code").asText());assertEquals(original,f.data.results.get(old));assertFalse(f.data.results.containsKey(id));assertEquals(2,f.latestCalls);
  assertTrue(f.safe.stream().anyMatch(e->"METRIC_NOT_ALLOWED".equals(e.path("rule").asText())));assertFalse(f.safe.toString().contains("UNTRUSTED_METRIC"));
 }
 @Test void withdrawalAfterDispatchRejectsPublicationAndRetainsOldResult(){
  var f=new Fixture();String old=f.queue("00000000-0000-0000-0000-000000000030");f.candidate.worker().process(1,old);String original=f.data.results.get(old);
  f.changeAggregate();String id=f.queue("00000000-0000-0000-0000-000000000031");f.mode="REVOKE";f.candidate.worker().process(1,id);
  assertEquals("CONSENT_REQUIRED",f.stored(id).path("error_code").asText());assertEquals(original,f.data.results.get(old));assertFalse(f.data.results.containsKey(id));assertEquals(2,f.latestCalls);assertEquals(4,f.data.sessions.size());
 }
}
