package kr.ac.kdu.focurve;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.*;import java.util.*;import java.util.concurrent.*;import java.util.function.*;
import org.springframework.boot.autoconfigure.condition.*;import org.springframework.context.annotation.*;
import org.springframework.beans.factory.ObjectProvider;import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.core.env.Environment;
import org.springframework.transaction.PlatformTransactionManager;import org.springframework.transaction.support.TransactionTemplate;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** OFF unless the existing feature flag AND a trusted server-owned notice deployment are supplied.
 * No default notice, credential, datasource, executor bean or provider activation is declared here.
 * ApprovedNotice is a deployment input, not authentication or proof that a human approved anything. */
@Configuration(proxyBeanMethods=false) @Profile("member-runtime | local-integration")
@ConditionalOnProperty(name="focurve.option12.analysis.enabled",havingValue="true",matchIfMissing=false)
@Conditional(AnalysisRuntimeConfiguration.NoticeAvailable.class)
class AnalysisRuntimeConfiguration {
 static final class NoticeAvailable extends AnyNestedCondition {
  NoticeAvailable(){super(ConfigurationPhase.REGISTER_BEAN);}
  @ConditionalOnBean(ApprovedNotice.class) static class SuppliedNotice {}
  @ConditionalOnProperty(name="focurve.option12.analysis.member-transmission-approved",havingValue="true")
  static class DeploymentNotice {}
 }
 record ApprovedNotice(String version,String text,String textSha256,boolean memberTransmissionApproved){
  void validate(){check(memberTransmissionApproved&&version!=null&&!version.isBlank()&&version.length()<=40&&text!=null&&!text.isBlank()&&textSha256!=null&&textSha256.matches("[0-9a-f]{64}")&&MemberAuth.hash(text).equals(textSha256),503,"PROVIDER_UNAVAILABLE");}
 }
 interface ProviderFactory {OpenAiAnalysisProvider create(Consumer<ObjectNode> safeDiagnostics);}
 interface QueueOwner extends java.util.concurrent.Executor {default boolean accepts(){return true;}boolean stop(Duration grace)throws InterruptedException;}
 static final class BoundedQueue implements QueueOwner {
  private final Object gate=new Object();private volatile boolean accepting=true;
  final ThreadPoolExecutor pool=new ThreadPoolExecutor(1,1,30,TimeUnit.SECONDS,new ArrayBlockingQueue<>(16),r->{var thread=new Thread(r,"focurve-analysis");thread.setDaemon(false);return thread;},new ThreadPoolExecutor.AbortPolicy());
  BoundedQueue(){pool.allowCoreThreadTimeOut(true);} // No prestart and no model work during composition.
  public boolean accepts(){return accepting;}
  public void execute(Runnable task){synchronized(gate){if(!accepting)throw new RejectedExecutionException("ANALYSIS_QUEUE_CLOSED");pool.execute(()->{synchronized(gate){if(!accepting)return;}task.run();});}}
  public boolean stop(Duration grace)throws InterruptedException{
   synchronized(gate){accepting=false;pool.getQueue().clear();pool.shutdown();} // Only unstarted memory callbacks removed; DB QUEUED jobs/keys stay untouched.
   return pool.awaitTermination(grace.toMillis(),TimeUnit.MILLISECONDS);
  } // never shutdownNow/interrupt/delete jobs; a job already admitted by the worker may finish within60s

 }
 static final class Runtime implements AutoCloseable {
  final AnalysisComposition.Prepared prepared;final AnalysisJobDispatch dispatch;final QueueOwner queue;final OpenAiAnalysisProvider provider;
  Runtime(AnalysisComposition.Prepared p,QueueOwner q,OpenAiAnalysisProvider provider){prepared=p;queue=q;this.provider=provider;dispatch=AnalysisJobDispatch.withExecutor(p,q,q::accepts);}
  public void close(){
   try{if(!queue.stop(Duration.ofSeconds(65)))throw new IllegalStateException("ANALYSIS_STOP_UNCONFIRMED");provider.close();}
   catch(InterruptedException interrupted){Thread.currentThread().interrupt();throw new IllegalStateException("ANALYSIS_STOP_UNCONFIRMED");}
  }
 }
 static Runtime prepare(MemberAuth auth,PlatformTransactionManager manager,ApprovedNotice notice,ProviderFactory providers,Supplier<QueueOwner> queues,Clock clock){
  Objects.requireNonNull(auth);Objects.requireNonNull(clock);check(notice!=null,503,"PROVIDER_UNAVAILABLE");notice.validate();
  // Reuse the exact MemberAuth JDBC source and its transaction manager. Never open a second DB.
  check(manager instanceof DataSourceTransactionManager&&auth.db.getDataSource()!=null&&((DataSourceTransactionManager)manager).getDataSource()==auth.db.getDataSource(),503,"PROVIDER_UNAVAILABLE");
  var provider=Objects.requireNonNull(providers).create(AnalysisRuntimeConfiguration::safeAudit);check(provider!=null&&provider.available(),503,"PROVIDER_UNAVAILABLE");
  QueueOwner queue=null;
  try{queue=Objects.requireNonNull(queues.get());var prepared=AnalysisComposition.connect(auth,new TransactionTemplate(manager),provider,clock,notice.version());return new Runtime(prepared,queue,provider);}
  catch(RuntimeException failed){if(queue!=null)try{queue.stop(Duration.ZERO);}catch(InterruptedException interrupted){Thread.currentThread().interrupt();}provider.close();throw failed;}
 }
 /** Only validator-produced fixed fields are logged; no raw request/response, key, owner or payload. */
 static void safeAudit(ObjectNode event){
  var safe=AnalysisFeedback.JSON.createObjectNode();
  Set<String> stages=new HashSet<>();for(var value:AnalysisResponseValidation.Stage.values())stages.add(value.name());stages.add("HTTP_STATUS");
  if(stages.contains(event.path("stage").asText()))safe.put("stage",event.path("stage").asText());
  for(String name:List.of("httpStatus","input_tokens","output_tokens","total_tokens","observations_count","suggestions_count","explanations_count")){var n=event.path(name);if(n.isIntegralNumber()&&n.canConvertToLong()&&n.asLong()>=0&&n.asLong()<=1000000000L)safe.put(name,n.asLong());}
  // These already-sanitized diagnostics originate only in our validator/HTTP allowlist.
  Set<String> reasons=Set.of("RECEIVED","NON_200","PARSED","PLAN_PARSED","VALIDATED","INVALID_EVIDENCE_PLAN","BUSINESS_EXCEPTION_UNCONFIRMED","SAFE_EVIDENCE_WRITE_FAILED","INVALID_ENVELOPE","OBJECT_REQUIRED","EXACT_MODEL_REQUIRED","COMPLETED_REQUIRED","OUTPUT_ARRAY_REQUIRED","COMPLETED_ASSISTANT_MESSAGE_REQUIRED","MODEL_REFUSAL","SINGLE_OUTPUT_TEXT_REQUIRED","OUTPUT_TEXT_MISSING","INVALID_OR_DUPLICATE_JSON");
  if(reasons.contains(event.path("reason").asText()))safe.put("reason",event.path("reason").asText());
  String rule=event.path("rule").asText();for(var known:AnalysisPlanChecks.Rule.values())if(known.name().equals(rule))safe.put("rule",rule);
  // request id/error/header fields are validated by SafeOpenAiFailure before this sink; never pass arbitrary fields.
  if(event.path("httpStatus").isInt()){
   String code=event.path("errorCode").asText(),type=event.path("errorType").asText();
   Map<String,List<String>> headers=new HashMap<>();event.path("limitHeaders").fields().forEachRemaining(e->{if(e.getValue().isTextual())headers.put(e.getKey(),List.of(e.getValue().asText()));});
   if(event.path("requestId").isTextual())headers.put("x-request-id",List.of(event.path("requestId").asText()));
   var sanitized=SafeOpenAiFailure.capture(event.path("httpStatus").asInt(),AnalysisFeedback.JSON.createObjectNode().set("error",AnalysisFeedback.JSON.createObjectNode().put("code",code).put("type",type)).toString(),headers);
   safe.set("errorCode",sanitized.get("errorCode"));safe.set("errorType",sanitized.get("errorType"));
   safe.set("limitHeaders",sanitized.get("limitHeaders"));safe.set("requestId",sanitized.get("requestId"));safe.set("classification",sanitized.get("classification"));
  }
  org.slf4j.LoggerFactory.getLogger(AnalysisRuntimeConfiguration.class).info("analysis-stage {}",safe);
 }
 @Bean(destroyMethod="close") @ConditionalOnMissingBean(Runtime.class)
 Runtime option12AnalysisRuntime(MemberAuth auth,PlatformTransactionManager manager,ObjectProvider<ApprovedNotice> notices,
                                 ObjectProvider<ProviderFactory> factories,Environment environment){
  var notice=notices.getIfAvailable(()->new ApprovedNotice(
   environment.getProperty("focurve.option12.analysis.notice-version"),
   environment.getProperty("focurve.option12.analysis.notice-text"),
   environment.getProperty("focurve.option12.analysis.notice-sha256"),
   environment.getProperty("focurve.option12.analysis.member-transmission-approved",Boolean.class,false)));
  ProviderFactory factory=factories.getIfAvailable(()->sink->OpenAiAnalysisProvider.serverEnvironment(true,sink));
  return prepare(auth,manager,notice,factory,BoundedQueue::new,Clock.systemUTC());
 }
 @Bean @ConditionalOnMissingBean(AnalysisJobDispatch.class)
 AnalysisJobDispatch option12AnalysisDispatch(Runtime runtime){return runtime.dispatch;}
}
