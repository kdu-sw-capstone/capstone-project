package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.servlet.http.HttpServletRequest;
import java.time.*;
import java.util.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.*;
import static kr.ac.kdu.focurve.MemberAuth.*;
import static kr.ac.kdu.focurve.MemberIntervals.text;

@RestController
@Profile("member-runtime | local-integration")
final class ForegroundSiteUsageApi {
 private static final long MAX_SAMPLE_MS=25000, MAX_AGE_MS=120000, HOUR_MS=3600000;
 private static final long MAX_ONLINE_GAP_MS=12000, MAX_RECEIPT_DELAY_MS=3000, MIN_ONLINE_GAP_MS=1500;
 private static final ZoneId SEOUL=ZoneId.of("Asia/Seoul");
 private static final Set<String> PURPOSES=Set.of("FOCUS","DISTRACTION","GENERAL");
 private final MemberAuth auth;
 private final TransactionTemplate tx;
 private final Clock clock;
 private final Instant serverObservedUntil;

 ForegroundSiteUsageApi(MemberAuth auth,PlatformTransactionManager manager){
  this(auth,manager,Clock.systemUTC(),null);
 }

 @Autowired
 ForegroundSiteUsageApi(MemberAuth auth,PlatformTransactionManager manager,
  @Value("${focurve.foreground-usage.server-observed-until:}") String until){
  this(auth,manager,Clock.systemUTC(),until.isBlank()?null:Instant.parse(until));
 }

 ForegroundSiteUsageApi(MemberAuth auth,PlatformTransactionManager manager,Clock clock,Instant serverObservedUntil){
  this.auth=auth;
  tx=new TransactionTemplate(manager);
  this.clock=clock;
  this.serverObservedUntil=serverObservedUntil;
 }

 @PostMapping("/api/v1/executors/{executor}/foreground-site-usage")
 ResponseEntity<?> observe(HttpServletRequest request,@PathVariable String executor,@RequestBody JsonNode body){
  long receivedAt=clock.millis();
  return respond(()->{
   var principal=auth.identity(request,true);
   AdditionalConfigApi.normalChannel(auth);
   check(executor.equals(principal.executor()),403,"FORBIDDEN_EXECUTOR");
   auth.installation(request,executor);
   auth.one("SELECT id FROM users WHERE id=? FOR UPDATE",principal.user());
   var optIn=collectionRow(principal.user(),true);
   check(collectionEnabled(optIn),403,"USAGE_COLLECTION_DISABLED");
   boolean allSites=allSites(optIn);
   check(body.isObject()&&body.size()==5,422,"VALIDATION_FAILED");
   String id=text(body,"sample_id"),host=text(body,"host"),siteId=text(body,"site_id");
   check(id.matches("[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"),422,"VALIDATION_FAILED");
   boolean fullScope=body.path("site_id").isNull();
   check(validHost(host)&&(fullScope||siteId.matches("[1-9][0-9]{0,17}")),422,"VALIDATION_FAILED");
   check(!fullScope||allSites,403,"ALL_SITES_COLLECTION_DISABLED");
   long start=body.path("start_ms").asLong(-1),end=body.path("end_ms").asLong(-1);
   check(body.path("start_ms").isIntegralNumber()&&body.path("end_ms").isIntegralNumber()
     &&start>=receivedAt-MAX_AGE_MS&&end<=receivedAt+5000&&end>start&&end-start<=MAX_SAMPLE_MS,422,"VALIDATION_FAILED");
   var existing=auth.one("SELECT * FROM foreground_site_usage WHERE sample_id=?",id);
   if(existing!=null){
    check(principal.user()==((Number)existing.get("user_id")).longValue()&&executor.equals(existing.get("executor_id"))&&host.equals(existing.get("host"))
     &&start==((Number)existing.get("start_ms")).longValue()&&end==((Number)existing.get("end_ms")).longValue(),409,"SOURCE_CONFLICT");
    return auth.obj("sample_id",id,"stored",true);
   }
   String purpose=fullScope?lookupPurpose(principal.user(),host):registeredPurpose(principal.user(),host,siteId);
   check(auth.one("SELECT sample_id FROM foreground_site_usage WHERE executor_id=? AND start_ms<? AND end_ms>? LIMIT 1",executor,end,start)==null,409,"USAGE_OVERLAP");
   auth.db.update("INSERT INTO foreground_site_usage(sample_id,user_id,executor_id,host,purpose,start_ms,end_ms,registered_site) VALUES(?,?,?,?,?,?,?,?)",id,principal.user(),executor,host,Objects.requireNonNullElse(purpose,"GENERAL"),start,end,purpose!=null);
   if(serverObservationOpen(receivedAt)&&end-start<=MAX_ONLINE_GAP_MS&&Math.abs(receivedAt-end)<=MAX_RECEIPT_DELAY_MS){
    storeServerObservation(id,principal.user(),executor,host,start,end,receivedAt);
   }
   return auth.obj("sample_id",id,"stored",true);
  });
 }

 private boolean serverObservationOpen(long receivedAt){
  return serverObservedUntil!=null&&receivedAt<serverObservedUntil.toEpochMilli();
 }

 private void storeServerObservation(String id,long user,String executor,String host,long start,long end,long receivedAt){
  // A sample can establish a baseline only when received near its reported end.
  // Credit the overlap of the reported foreground interval and the two server receipts.
  var previous=auth.one("""
   SELECT server_received_ms FROM foreground_site_usage
   WHERE user_id=? AND executor_id=? AND host=? AND end_ms=?
     AND start_ms>=? AND start_ms<?
     AND server_received_ms BETWEEN ? AND ?
     AND server_received_ms>COALESCE((SELECT observation_reset_ms FROM foreground_usage_opt_in WHERE user_id=?),0)
   ORDER BY server_received_ms DESC LIMIT 1
   """,user,executor,host,start,start-MAX_SAMPLE_MS,start,
   receivedAt-MAX_ONLINE_GAP_MS,receivedAt-MIN_ONLINE_GAP_MS,user);
  long observed=previous==null?0:Math.max(0,Math.min(end,receivedAt)
   -Math.max(start,((Number)previous.get("server_received_ms")).longValue()));
  Long observedEnd=observed==0?null:Math.min(end,receivedAt);
  auth.db.update("""
   UPDATE foreground_site_usage SET server_received_ms=?,server_observed_end_ms=?,server_observed_ms=? WHERE sample_id=?
   """,receivedAt,observedEnd,observed,id);
 }

 private Long serverObservedTotal(long user,long from,long to){
  if(serverObservedUntil==null)return null;
  return auth.db.queryForObject("""
   SELECT SUM(LEAST(server_observed_end_ms,?) - GREATEST(server_observed_end_ms-server_observed_ms,?))
   FROM foreground_site_usage
   WHERE user_id=? AND server_observed_end_ms>? AND server_observed_end_ms<?
     AND server_observed_end_ms-server_observed_ms<?
   """,Long.class,to,from,user,from,to+MAX_ONLINE_GAP_MS,to);
 }

 private static boolean validHost(String host){
  if(host.length()>253||!host.equals(host.toLowerCase(Locale.ROOT))||host.endsWith("."))return false;
  if(host.matches("[a-z0-9_](?:[a-z0-9._-]*[a-z0-9_])?"))return !host.contains("..");
  if(!host.startsWith("[")||!host.endsWith("]"))return false;
  try{return host.equals(java.net.URI.create("https://"+host).getHost());}
  catch(IllegalArgumentException invalid){return false;}
 }

 private static boolean included(Map<String,Object> site,String host){
  String canonical=site.get("canonical_host").toString();
  return host.equals(canonical)||flag(site.get("include_subdomains"))&&host.endsWith("."+canonical);
 }

 private String lookupPurpose(long user,String host){
  List<Object> args=new ArrayList<>();
  args.add(user);
  for(String suffix=host;;){
   args.add(suffix);
   int separator=suffix.indexOf('.');
   if(separator<0)break;
   suffix=suffix.substring(separator+1);
  }
  String placeholders=String.join(",",Collections.nCopies(args.size()-1,"?"));
  var sites=auth.db.queryForList("SELECT canonical_host,include_subdomains,purpose FROM sites WHERE user_id=? AND deleted_at IS NULL AND canonical_host IN ("+placeholders+") ORDER BY CHAR_LENGTH(canonical_host) DESC",args.toArray());
  return sites.stream().filter(site->included(site,host)).map(site->site.get("purpose").toString())
   .filter(PURPOSES::contains).findFirst().orElse(null);
 }

 private String registeredPurpose(long user,String host,String siteId){
  var site=auth.one("SELECT canonical_host,include_subdomains,purpose FROM sites WHERE id=? AND user_id=? AND deleted_at IS NULL",Long.parseLong(siteId),user);
  check(site!=null&&included(site,host)&&PURPOSES.contains(site.get("purpose").toString()),422,"SITE_NOT_REGISTERED");
  return site.get("purpose").toString();
 }

 private Map<String,Object> collectionRow(long user,boolean lock){
  return auth.one("SELECT all_sites,collection_enabled FROM foreground_usage_opt_in WHERE user_id=?"+(lock?" FOR UPDATE":""),user);
 }

 private static boolean flag(Object value){
  return Boolean.TRUE.equals(value)||value instanceof Number n&&n.intValue()!=0;
 }

 private static boolean collectionEnabled(Map<String,Object> row){
  return row==null||flag(row.get("collection_enabled"));
 }

 private static boolean allSites(Map<String,Object> row){
  return row==null||collectionEnabled(row)&&flag(row.get("all_sites"));
 }

 private JsonNode collectionState(long user){
  var row=collectionRow(user,false);
  return auth.obj("enabled",collectionEnabled(row),"all_sites",allSites(row));
 }
 @GetMapping("/api/v1/statistics/foreground-site-usage/collection")
 ResponseEntity<?> collection(HttpServletRequest request){
  return respond(()->collectionState(auth.identity(request,false).user()));
 }

 @PutMapping("/api/v1/statistics/foreground-site-usage/collection")
 ResponseEntity<?> updateCollection(HttpServletRequest request,@RequestBody JsonNode body){
  return respond(()->{
   var actor=auth.identity(request,true);
   check(actor.executor()==null,403,"WEB_AUTH_REQUIRED");
   check(body.isObject()&&body.path("enabled").isBoolean()&&
    (body.size()==1||body.size()==2&&body.path("all_sites").isBoolean()),422,"VALIDATION_FAILED");
   auth.one("SELECT id FROM users WHERE id=? FOR UPDATE",actor.user());
   var previous=collectionRow(actor.user(),true);
   boolean enabled=body.path("enabled").asBoolean(), allSites=enabled&&body.path("all_sites").asBoolean(true);
   auth.db.update("INSERT INTO foreground_usage_opt_in(user_id,all_sites,collection_enabled) VALUES(?,?,?) ON DUPLICATE KEY UPDATE all_sites=?,collection_enabled=?",
    actor.user(),allSites,enabled,allSites,enabled);
   long changedAt=clock.millis();
   if(serverObservationOpen(changedAt)&&(enabled!=collectionEnabled(previous)||allSites!=allSites(previous))){
    auth.db.update("UPDATE foreground_usage_opt_in SET observation_reset_ms=? WHERE user_id=?",changedAt,actor.user());
   }
   return collectionState(actor.user());
  });
 }

 @GetMapping("/api/v1/statistics/foreground-site-usage")
 ResponseEntity<?> query(HttpServletRequest request){
  return respond(()->{
   var principal=auth.identity(request,false);
   check(principal.executor()==null,403,"WEB_AUTH_REQUIRED");
   Query.allowed(request.getParameterMap(),"from_date","to_date");
   var params=new HashMap<>(request.getParameterMap());
   params.put("scope",new String[]{"ACCOUNT_TOTAL"});
   var bounds=AdditionalUsageStatistics.Range.parse(params);
   long from=bounds.from().atStartOfDay(SEOUL).toInstant().toEpochMilli();
   long to=bounds.to().plusDays(1).atStartOfDay(SEOUL).toInstant().toEpochMilli();
   var sites=new TreeMap<String,Map<String,long[]>>();
   var purposes=new TreeMap<String,long[]>();
   var registeredPurposes=new TreeMap<String,long[]>();
   var recordedDays=new HashSet<LocalDate>();
   for(String purpose:PURPOSES){
    purposes.put(purpose,new long[24]);
    registeredPurposes.put(purpose,new long[24]);
   }
   var catalogue=auth.db.queryForList("SELECT canonical_host,include_subdomains FROM sites WHERE user_id=? AND deleted_at IS NULL",principal.user());
   var legacyHosts=new HashMap<String,Boolean>();
   auth.db.query("SELECT host,purpose,start_ms,end_ms,registered_site FROM foreground_site_usage WHERE user_id=? AND start_ms>=? AND start_ms<? AND end_ms>?",rs->{
    long at=Math.max(from,rs.getLong("start_ms")),end=Math.min(to,rs.getLong("end_ms"));
    String purpose=rs.getString("purpose");
    String host=rs.getString("host");
    Object registered=rs.getObject("registered_site");
    boolean classified=registered==null?!"GENERAL".equals(purpose)||legacyHosts.computeIfAbsent(host,
     h->catalogue.stream().anyMatch(site->included(site,h))):flag(registered);
    var byHost=sites.computeIfAbsent(host,unused->new TreeMap<>())
     .computeIfAbsent(purpose,unused->new long[24]);
    var byPurpose=purposes.get(purpose);
    while(at<end){
     var local=Instant.ofEpochMilli(at).atZone(SEOUL);
     int hour=local.getHour();
     long split=Math.min(end,(Math.floorDiv(at,HOUR_MS)+1)*HOUR_MS);
     recordedDays.add(local.toLocalDate());
     byHost[hour]+=split-at;
     byPurpose[hour]+=split-at;
     if(classified)registeredPurposes.get(purpose)[hour]+=split-at;
     at=split;
    }
   },principal.user(),from-MAX_SAMPLE_MS,to,from);
   var collection=collectionRow(principal.user(),false);
   return auth.obj("from_date",bounds.from().toString(),"to_date",bounds.to().toString(),
    "purpose_hours_ms",purposes,"registered_purpose_hours_ms",registeredPurposes,"site_hours_ms",sites,"recorded_day_count",recordedDays.size(),"collection_enabled",collectionEnabled(collection),"all_sites",allSites(collection),
    "server_observed_usage_ms",serverObservedTotal(principal.user(),from,to));
  });
 }

 private ResponseEntity<?> respond(java.util.function.Supplier<JsonNode> action){
  try{return ResponseEntity.ok().header("Cache-Control","no-store").body(tx.execute(status->action.get()));}
  catch(Failure failure){return ResponseEntity.status(failure.status).body(MemberMvpApi.error(auth,failure.code));}
  catch(org.springframework.dao.DataAccessException failure){return ResponseEntity.status(503).body(MemberMvpApi.error(auth,"TEMPORARILY_UNAVAILABLE"));}
 }
}

