package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.*;
import java.util.*;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Explicitly injected async job processor. Caller enqueues once; opening a panel never enqueues. */
final class AnalysisJobs {
 record Consent(String notice,long revision) {}
 record Job(String id,long owner,AnalysisSafety.Input input,Consent admission,String status,String result,Instant created,String error) {}
 interface Dispatch {<T>T admit(java.util.function.Supplier<T> send);}
 interface Provider {default void diagnostic(ObjectNode event){} boolean available();JsonNode generate(AnalysisSafety.Input input,Duration remaining,Dispatch dispatch);}
 interface Store {
  // Each callback MUST lock the same users row as AnalysisSafety.withdraw, in one transaction.
  <T>T locked(long owner,java.util.function.Supplier<T> work);
  Consent consent(long owner);Job get(long owner,String id);List<Job> recent(long owner);
  Job cached(long owner,AnalysisSafety.Input input,Instant at);
  void insert(Job job);boolean claim(long owner,String id);void finish(Job original,String status,String result,String error,Instant at);
 }
 final Store store;final Provider provider;final Clock clock;
 AnalysisJobs(Store store,Provider provider,Clock clock){this.store=store;this.provider=provider;this.clock=clock;}
 void current(long owner,Consent expected){Consent actual=store.consent(owner);check(expected!=null&&expected.equals(actual),403,"CONSENT_REQUIRED");}
 Job submit(long owner,String notice,AnalysisSafety.Input input){
  return store.locked(owner,()->{
   Consent consent=store.consent(owner);check(consent!=null&&consent.notice.equals(notice),403,"CONSENT_REQUIRED");
   AnalysisFeedback.eligible(input);
   Job prior=store.cached(owner,input,clock.instant());if(prior!=null)return prior;
   check(provider.available(),503,"PROVIDER_UNAVAILABLE");
   var job=new Job(UUID.randomUUID().toString(),owner,input,consent,"QUEUED",null,clock.instant().truncatedTo(java.time.temporal.ChronoUnit.MILLIS),null);store.insert(job);return job;
  });
 }
 /** Consent revision is captured at claim and checked before EVERY attempt and final commit.
  * Network is outside the transaction; withdrawal stops future attempts/result publication.
  * A request already sent cannot be recalled or represented as externally deleted. */
 void process(long owner,String id){
  Consent[] consent={null};Job job=store.locked(owner,()->{
   Job row=store.get(owner,id);check(row!=null,404,"NOT_FOUND");if(!row.status.equals("QUEUED"))return null;
   var c=store.consent(owner);if(!row.admission.equals(c)){store.finish(row,"FAILED",null,"CONSENT_REQUIRED",clock.instant());return null;}
   consent[0]=c;return store.claim(owner,id)?row:null;
  });
  if(job==null)return;
  long deadline=System.nanoTime()+Duration.ofSeconds(AnalysisSafety.TIMEOUT_SECONDS).toNanos();String error="PROVIDER_FAILED";
  try{
   AnalysisFeedback.eligible(job.input);
   for(int attempt=0;attempt<=AnalysisSafety.RETRIES;attempt++){
    store.locked(owner,()->{current(owner,consent[0]);return null;});
    Duration remaining=Duration.ofNanos(Math.max(0,deadline-System.nanoTime()));check(!remaining.isZero(),503,"PROVIDER_FAILED");
    JsonNode plan;
    try{plan=provider.generate(job.input,remaining,new Dispatch(){public <T>T admit(java.util.function.Supplier<T> send){return store.locked(owner,()->{current(owner,consent[0]);return send.get();});}});}catch(OpenAiAnalysisProvider.ProviderFailure e){if(e.retryable&&attempt<AnalysisSafety.RETRIES)continue;throw e;}
    check(System.nanoTime()<deadline,503,"PROVIDER_FAILED");
    var result=AnalysisResponseValidation.result(job.input,plan,clock.instant(),provider::diagnostic);
    store.locked(owner,()->{current(owner,consent[0]);store.finish(job,"SUCCEEDED",result.toString(),null,clock.instant());return null;});return;
   }
  }catch(Failure e){error=e.code;}catch(RuntimeException e){/* provider bodies, credentials and request payloads are never logged */}
  String failure=error;store.locked(owner,()->{store.finish(job,"FAILED",null,failure,clock.instant());return null;});
 }
 ObjectNode read(long owner,String id){Job job=store.get(owner,id);check(job!=null,404,"NOT_FOUND");return view(job);}
 static ObjectNode view(Job job){
  var source=AnalysisFeedback.input(job.input);var n=AnalysisFeedback.JSON.createObjectNode().put("job_id",job.id).put("from_date",source.path("from_date").asText()).put("to_date",source.path("to_date").asText()).put("status",job.status).put("input_hash",job.input.hash()).put("as_of",job.input.asOf()).put("model_version",AnalysisFeedback.MODEL).put("created_at",job.created.toString());
  if(job.result!=null)n.set("result",AnalysisFeedback.parse(job.result));else n.putNull("result");if(job.error!=null)n.put("error_code",job.error);return n;
 }
}
