package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Instant;
import java.time.ZoneId;
import java.util.Comparator;
import java.util.HashMap;
import java.util.Locale;
import java.util.PriorityQueue;
import org.springframework.context.annotation.Profile;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import static kr.ac.kdu.focurve.MemberAuth.*;

@RestController
@Profile("member-runtime | local-integration")
final class SiteUsageIntervalsApi {
 private static final long MAX_SAMPLE_MS=25000;
 private static final ZoneId SEOUL=ZoneId.of("Asia/Seoul");
 private final MemberAuth auth;
 private final TransactionTemplate tx;

 SiteUsageIntervalsApi(MemberAuth auth, PlatformTransactionManager manager){
  this.auth=auth;
  tx=new TransactionTemplate(manager);
 }

 private record UsageSpan(String purpose, long startMs, long endMs) {}

 @GetMapping("/api/v1/statistics/foreground-site-usage/intervals")
 ResponseEntity<?> intervals(HttpServletRequest request){
  return respond(()->{
   var principal=auth.identity(request,false);
   check(principal.executor()==null,403,"WEB_AUTH_REQUIRED");
   Query.allowed(request.getParameterMap(),"from_date","to_date","host");
   String host=request.getParameter("host");
   check(host!=null&&validHost(host),422,"VALIDATION_FAILED");
   var params=new HashMap<>(request.getParameterMap());
   params.remove("host");
   params.put("scope",new String[]{"ACCOUNT_TOTAL"});
   var bounds=AdditionalUsageStatistics.Range.parse(params);
   long from=bounds.from().atStartOfDay(SEOUL).toInstant().toEpochMilli();
   long to=bounds.to().plusDays(1).atStartOfDay(SEOUL).toInstant().toEpochMilli();
   int limit=50;
   var order=Comparator.comparingLong(UsageSpan::startMs).thenComparingLong(UsageSpan::endMs);
   var recent=new PriorityQueue<UsageSpan>(order);
   var open=new HashMap<String,UsageSpan>();
   int[] total={0};
   java.util.function.Consumer<UsageSpan> retain=span->{
    total[0]++;
    recent.add(span);
    if(recent.size()>limit)recent.poll();
   };
   auth.db.query("SELECT executor_id,purpose,start_ms,end_ms FROM foreground_site_usage "+
    "WHERE user_id=? AND host=? AND start_ms>=? AND start_ms<? AND end_ms>? ORDER BY start_ms, end_ms",rs->{
     String executor=rs.getString("executor_id"),purpose=rs.getString("purpose");
     long start=Math.max(from,rs.getLong("start_ms")),end=Math.min(to,rs.getLong("end_ms"));
     var previous=open.get(executor);
     if(previous!=null&&previous.purpose().equals(purpose)&&previous.endMs()==start){
      open.put(executor,new UsageSpan(purpose,previous.startMs(),end));
     }else{
      if(previous!=null)retain.accept(previous);
      open.put(executor,new UsageSpan(purpose,start,end));
     }
    },principal.user(),host,from-MAX_SAMPLE_MS,to,from);
   open.values().forEach(retain);
   var items=recent.stream().sorted(order.reversed()).map(span->auth.obj(
    "started_at",Instant.ofEpochMilli(span.startMs()).toString(),
    "ended_at",Instant.ofEpochMilli(span.endMs()).toString(),"purpose",span.purpose(),
    "duration_ms",span.endMs()-span.startMs())).toList();
   return auth.obj("items",items,"has_more",total[0]>limit,"browser_count",open.size());
  });
 }

 private static boolean validHost(String host){
  if(host.length()>253||!host.equals(host.toLowerCase(Locale.ROOT))||host.endsWith("."))return false;
  if(host.matches("[a-z0-9_](?:[a-z0-9._-]*[a-z0-9_])?"))return !host.contains("..");
  if(!host.startsWith("[")||!host.endsWith("]"))return false;
  try{return host.equals(java.net.URI.create("https://"+host).getHost());}
  catch(IllegalArgumentException invalid){return false;}
 }

 private ResponseEntity<?> respond(java.util.function.Supplier<JsonNode> action){
  try{return ResponseEntity.ok().header("Cache-Control","no-store").body(tx.execute(status->action.get()));}
  catch(Failure failure){return ResponseEntity.status(failure.status).body(MemberMvpApi.error(auth,failure.code));}
  catch(org.springframework.dao.DataAccessException failure){return ResponseEntity.status(503).body(MemberMvpApi.error(auth,"TEMPORARILY_UNAVAILABLE"));}
 }
}
