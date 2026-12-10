package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.net.URI;
import java.net.http.*;
import java.time.Duration;
import java.util.concurrent.*;
import java.util.function.Supplier;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Server only. No Bean, startup dispatch, key retention in a DTO, or implicit network activation. */
final class OpenAiAnalysisProvider implements AnalysisJobs.Provider,AutoCloseable {
 interface Transport { Reply send(ObjectNode body,Duration remaining) throws Exception; }
 interface AsyncTransport {CompletableFuture<Reply> begin(ObjectNode body,Duration remaining);}
 record Reply(int status,String body) {}
 static final class Unavailable extends RuntimeException {}
 static class ProviderFailure extends RuntimeException {final boolean retryable;ProviderFailure(boolean retryable){super("PROVIDER_FAILED");this.retryable=retryable;}}
 final AsyncTransport transport;
 private volatile boolean closed;private Runnable release=()->{};
 java.util.function.Consumer<ObjectNode> diagnosticSink=event->{};
 public void diagnostic(ObjectNode event){diagnosticSink.accept(event.deepCopy());}
 OpenAiAnalysisProvider(Transport transport,java.util.function.Consumer<ObjectNode> sink){this(transport);this.diagnosticSink=java.util.Objects.requireNonNull(sink);}
 OpenAiAnalysisProvider(Transport transport){this.transport=transport==null?null:(b,t)->{try{return CompletableFuture.completedFuture(transport.send(b,t));}catch(Exception e){return CompletableFuture.failedFuture(e);}};}
 private OpenAiAnalysisProvider(AsyncTransport transport,boolean async){this.transport=transport;}
 /** Future composition must supply explicit dispatch approval AND approved notice/consent gates. */
 static OpenAiAnalysisProvider serverEnvironment(boolean externalTransmissionApproved){return serverEnvironment(externalTransmissionApproved,null);}
 static OpenAiAnalysisProvider serverEnvironment(boolean externalTransmissionApproved,java.util.function.Consumer<ObjectNode> sink){
  if(!externalTransmissionApproved||sink==null)return new OpenAiAnalysisProvider(null);
  String key=System.getenv("OPENAI_API_KEY");if(key==null||key.isBlank())return new OpenAiAnalysisProvider(null);
  HttpClient client=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).followRedirects(HttpClient.Redirect.NEVER).build();
  var provider=new OpenAiAnalysisProvider((body,remaining)->{
   var request=HttpRequest.newBuilder(URI.create("https://api.openai.com/v1/responses")).timeout(remaining).header("Authorization","Bearer "+key).header("Content-Type","application/json").POST(HttpRequest.BodyPublishers.ofString(body.toString())).build();
   return client.sendAsync(request,HttpResponse.BodyHandlers.ofString()).thenApply(r->safeReply(r.statusCode(),r.body(),r.headers().map(),sink));
  },true);provider.diagnosticSink=sink;provider.release=client::close;return provider;
 }
 static Reply safeReply(int status,String body,java.util.Map<String,java.util.List<String>> headers,java.util.function.Consumer<ObjectNode> sink){
  var safe=SafeOpenAiFailure.capture(status,body,headers).put("stage","HTTP_STATUS").put("reason",status==200?"RECEIVED":"NON_200");
  safe.remove("retryAllowed"); // Runtime retry uses the existing typed provider policy, not a probe-only diagnostic flag.
  AnalysisResponseValidation.emit(sink,safe);return new Reply(status,body);
 }
 public void close(){closed=true;release.run();}
 public boolean available(){return transport!=null&&!closed;}
 public JsonNode generate(AnalysisSafety.Input input,Duration remaining){
  return generate(input,remaining,new AnalysisJobs.Dispatch(){public <T>T admit(Supplier<T> send){return send.get();}});
 }
 public JsonNode generate(AnalysisSafety.Input input,Duration remaining,AnalysisJobs.Dispatch dispatch){
  if(!available())throw new Unavailable();check(!remaining.isNegative()&&!remaining.isZero()&&remaining.compareTo(Duration.ofSeconds(60))<=0,503,"PROVIDER_FAILED");
  long deadline=System.nanoTime()+remaining.toNanos();
  var source=AnalysisFeedback.input(input);
  var body=AnalysisFeedback.JSON.createObjectNode().put("model",AnalysisFeedback.MODEL).put("store",false).put("max_output_tokens",2048);
  body.put("instructions","Select the most relevant evidence for short focus feedback. Use only supplied non-null metric IDs. Suggest review screens, never execute actions. Use each unique observation metric_id at most once. Use each unique suggestion (screen_id, metric_id) at most once. Explanation kinds must be unique and eligible in the supplied schema. Keep observations + explanations <= 5. Return all required fields, use empty arrays when no suggestion/explanation is justified, and return only the JSON schema; do not invent measurements, forecasts or user data.");
  body.put("input",source.toString());body.putArray("tools");
  body.putObject("text").putObject("format").put("type","json_schema").put("name","focus_evidence_plan").put("strict",true).set("schema",AnalysisFeedback.schema(input));
  // Only request initiation is fenced by the users-row transaction; waiting never holds that lock.
  CompletableFuture<Reply> pending=dispatch.admit(()->{long left=deadline-System.nanoTime();check(left>0,503,"PROVIDER_FAILED");return transport.begin(body,Duration.ofNanos(left));});Reply reply;
  try{long left=deadline-System.nanoTime();if(left<=0)throw new TimeoutException();reply=pending.get(left,TimeUnit.NANOSECONDS);}
  catch(InterruptedException e){pending.cancel(true);Thread.currentThread().interrupt();throw new ProviderFailure(false);}
  catch(TimeoutException e){pending.cancel(true);throw new ProviderFailure(true);}
  catch(ExecutionException e){if(e.getCause() instanceof ProviderFailure p)throw p;throw new ProviderFailure(e.getCause() instanceof java.io.IOException);}
  if(reply.status()!=200)throw new ProviderFailure(retryable(reply));
  return AnalysisResponseValidation.decode(reply.body(),this::diagnostic);
 }
 static boolean retryable(Reply reply){
  if(reply.status()>=500&&reply.status()<=599)return true;
  if(reply.status()!=429)return false;
  try{
   var error=AnalysisFeedback.parse(reply.body()).path("error");String code=error.path("code").asText(),type=error.path("type").asText();
   var billing=java.util.Set.of("insufficient_quota","billing_hard_limit_reached","billing_not_active","usage_limit_reached");
   if(billing.contains(code)||billing.contains(type))return false;
   return code.equals("rate_limit_exceeded")||type.equals("rate_limit_error");
  }catch(RuntimeException unknown){return false;} // unknown/billing failures are never blindly retried
 }
}
