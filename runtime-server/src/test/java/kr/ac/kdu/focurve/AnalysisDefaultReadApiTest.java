package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.Test;
import jakarta.servlet.http.Cookie;
import static org.junit.jupiter.api.Assertions.*;

/** Actual API/auth/repository/worker code; SQL, notice and provider transport are test doubles. */
class AnalysisDefaultReadApiTest {
 @Test void defaultOffReadsSavedResultAndConsentWithoutDispatchOrAnotherGeneration(){
  var f=new AnalysisJobDispatchTest.Fixture();var enabled=f.api(true,f.dispatch());
  var created=enabled.handle(f.at("POST","/api/v1/analysis-jobs"),f.body().toString());assertEquals(202,created.getStatusCode().value());String id=((JsonNode)created.getBody()).path("job_id").asText();f.queued.getFirst().run();assertEquals(1,f.latestCalls);
  var off=f.api(false,f.dispatch());
  var consent=off.handle(f.at("GET","/api/v1/analysis-consent"),null);assertEquals(200,consent.getStatusCode().value());assertTrue(((JsonNode)consent.getBody()).path("accepted").asBoolean());assertFalse(((JsonNode)consent.getBody()).path("provider_configured").asBoolean());
  var saved=off.handle(f.at("GET","/api/v1/analysis-jobs/"+id),null);assertEquals(200,saved.getStatusCode().value());assertEquals("SUCCEEDED",((JsonNode)saved.getBody()).path("status").asText());
  var list=f.at("GET","/api/v1/analysis-jobs");list.setParameter("from_date","2026-11-07");list.setParameter("to_date","2026-11-07");assertEquals(((JsonNode)saved.getBody()),((JsonNode)off.handle(list,null).getBody()).path("items").get(0));
  assertEquals(503,off.handle(f.at("POST","/api/v1/analysis-jobs"),f.body().toString()).getStatusCode().value());assertEquals(1,f.queued.size());assertEquals(1,f.latestCalls);assertEquals(1,f.data.results.size());
 }
 @Test void defaultReadRejectsBadCookieAndGetBodyBeforeLookup(){
  var f=new AnalysisJobDispatchTest.Fixture();var api=f.api(false,null);var request=f.at("GET","/api/v1/analysis-jobs");request.setCookies(new Cookie("FOCURVE_WEB","invalid"));assertEquals(401,api.handle(request,null).getStatusCode().value());
  assertEquals(422,api.handle(f.at("GET","/api/v1/analysis-consent"),"{}").getStatusCode().value());assertTrue(f.data.jobs.isEmpty());assertEquals(0,f.latestCalls);
 }
 @Test void defaultWithdrawalUsesExistingCasAndRetainsSavedJobs(){
  var f=new AnalysisConsentCompositionTest.Fixture();var enabled=f.api(true,f.dispatch());assertEquals(200,f.put(enabled,true,0,AnalysisConsentCompositionTest.A).getStatusCode().value());
  var off=f.api(false,null);assertEquals(200,f.put(off,false,1,AnalysisConsentCompositionTest.B).getStatusCode().value());assertFalse(f.current(off).path("accepted").asBoolean());assertEquals(2,f.current(off).path("version").asInt());assertEquals(0,f.latestCalls);assertTrue(f.queued.isEmpty());
 }
}
