package kr.ac.kdu.focurve;
import com.fasterxml.jackson.databind.JsonNode;
import jakarta.servlet.http.HttpServletRequest;
import java.util.Objects;
import java.util.function.Supplier;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Opt-in existing API-AI-01/02/03 dispatcher, NOT a Bean or a default background worker.
 * A future approved server queue is explicitly injected. Never use request owner IDs,
 * open a panel to generate, or acknowledge a queue signal before job transaction returns.
 */
final class AnalysisJobDispatch {
 interface Queue { void enqueue(long owner,String jobId,Runnable process);default boolean available(){return true;} }
 final AnalysisComposition.Prepared prepared;final Queue queue;
 AnalysisJobDispatch(AnalysisComposition.Prepared prepared,Queue queue){this.prepared=Objects.requireNonNull(prepared);check(prepared.worker()==prepared.bridge().jobs&&prepared.worker().store==prepared.bridge().repository,503,"PROVIDER_UNAVAILABLE");this.queue=queue;}
 /** Reuse a caller-owned bounded server executor; never creates threads or starts a service. */
 static AnalysisJobDispatch withExecutor(AnalysisComposition.Prepared prepared,java.util.concurrent.Executor executor){return withExecutor(prepared,executor,()->true);}
 static AnalysisJobDispatch withExecutor(AnalysisComposition.Prepared prepared,java.util.concurrent.Executor executor,java.util.function.BooleanSupplier available){Objects.requireNonNull(executor);Objects.requireNonNull(available);return new AnalysisJobDispatch(prepared,new Queue(){public boolean available(){return available.getAsBoolean();}public void enqueue(long owner,String id,Runnable process){if(!available())throw new java.util.concurrent.RejectedExecutionException("ANALYSIS_QUEUE_CLOSED");executor.execute(process);}});}
 static boolean handles(HttpServletRequest request){String path=request.getRequestURI();return path.equals("/api/v1/analysis-jobs")||path.startsWith("/api/v1/analysis-jobs/")||path.equals("/api/v1/analysis-consent")&&(request.getMethod().equals("GET")||request.getMethod().equals("PUT"));}
 ResponseEntity<?> handle(HttpServletRequest request,Supplier<JsonNode> parseBody){
  String path=request.getRequestURI(),method=request.getMethod();var bridge=prepared.bridge();
  if(path.equals("/api/v1/analysis-consent")&&method.equals("GET")){
   check(parseBody==null,422,"VALIDATION_FAILED");
   return bridge.repository.tx.execute(tx->{
    AdditionalConfigApi.normalChannel(bridge.auth);check(bridge.auth.identity(request,false).executor()==null,403,"FORBIDDEN_EXECUTOR");
    var response=bridge.consent(request);response.getBody().put("provider_configured",queue!=null&&queue.available()&&response.getBody().path("provider_configured").asBoolean());return response;
   });
  }
  if(path.equals("/api/v1/analysis-consent")&&method.equals("PUT")){
   return bridge.repository.tx.execute(tx->{
    AdditionalConfigApi.normalChannel(bridge.auth);var identity=bridge.auth.identity(request,true);check(identity.executor()==null,403,"FORBIDDEN_EXECUTOR");
    Query.allowed(request.getParameterMap());check(parseBody!=null,422,"VALIDATION_FAILED");var body=parseBody.get();
    // A withdrawal is always permitted through the old path, even if provider/queue/notice is withdrawn.
    if(body!=null&&body.path("accepted").isBoolean()&&body.path("accepted").asBoolean())check(queue!=null&&queue.available()&&prepared.worker().provider.available(),503,"PROVIDER_UNAVAILABLE");
    var value=new AnalysisSafety(bridge.auth).saveApproved(identity.user(),body,request.getHeader("If-Match"),request.getHeader("Idempotency-Key"),prepared.worker().clock.instant(),bridge.repository.approvedNotice);
    value.put("provider_configured",queue!=null&&queue.available()&&prepared.worker().provider.available()&&bridge.repository.approvedNotice!=null);
    return ResponseEntity.ok().header("Cache-Control","no-store").eTag("\""+value.path("version").asLong()+"\"").body(value);
   });
  }
  if(path.equals("/api/v1/analysis-jobs")&&method.equals("GET")){check(parseBody==null,422,"VALIDATION_FAILED");return bridge.list(request);}
  if(path.startsWith("/api/v1/analysis-jobs/")&&method.equals("GET")){check(parseBody==null,422,"VALIDATION_FAILED");return bridge.read(request,path.substring("/api/v1/analysis-jobs/".length()));}
  check(path.equals("/api/v1/analysis-jobs")&&method.equals("POST"),405,"VALIDATION_FAILED");
  bridge.repository.tx.execute(tx->{AdditionalConfigApi.normalChannel(bridge.auth);bridge.auth.identity(request,true);return null;});
  check(queue!=null&&queue.available(),503,"PROVIDER_UNAVAILABLE");check(parseBody!=null,422,"VALIDATION_FAILED");
  // This handler is deliberately outside Option12Api's legacy outer transaction.
  // Calling from a different outer transaction would return before durable queue admission.
  check(!TransactionSynchronizationManager.isActualTransactionActive(),503,"TEMPORARILY_UNAVAILABLE");
  var submitted=bridge.submitOwned(request,parseBody.get());var response=submitted.response();var job=response.getBody();
  if(job!=null&&job.path("status").asText().equals("QUEUED")){
   String id=job.path("job_id").asText();long owner=submitted.owner();
   try{queue.enqueue(owner,id,()->prepared.worker().process(owner,id));}
   catch(RuntimeException uncertain){throw new Failure(503,"TEMPORARILY_UNAVAILABLE");}
   // A queue exception can occur after admission; never delete/finish the durable job or
   // invent non-admission. Re-query/replay with the same key remains possible.
  }
  return response;
 }
}
