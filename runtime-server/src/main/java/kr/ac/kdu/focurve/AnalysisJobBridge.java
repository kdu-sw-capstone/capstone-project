package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.servlet.http.HttpServletRequest;
import java.time.*;
import java.util.*;
import org.springframework.http.ResponseEntity;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Existing analysis-jobs wire, deliberately NOT a controller/Bean.
 * Admission requires a real aggregate source and an approved notice; neither is synthesized here.
 * The Option12Api production refusal remains until separately approved composition/transfer activation.
 */
final class AnalysisJobBridge {
 interface Source {AnalysisSafety.Input freeze(MemberAuth.Identity identity,LocalDate from,LocalDate to);}
 final MemberAuth auth;final AnalysisJobRepository repository;final AnalysisJobs jobs;final Source source;
 AnalysisJobBridge(MemberAuth auth,AnalysisJobRepository repository,AnalysisJobs jobs,Source source){this.auth=auth;this.repository=repository;this.jobs=jobs;this.source=source;}
 record Submitted(long owner,ResponseEntity<ObjectNode> response){}
 ResponseEntity<ObjectNode> submit(HttpServletRequest request,JsonNode body){return submitOwned(request,body).response();}
 Submitted submitOwned(HttpServletRequest request,JsonNode body){
  check(request.getMethod().equals("POST"),405,"VALIDATION_FAILED");Query.allowed(request.getParameterMap());
  check(body!=null&&body.isObject()&&body.size()==3&&body.has("from_date")&&body.has("to_date")&&body.has("consent_version"),422,"VALIDATION_FAILED");
  check(body.path("from_date").isTextual()&&body.path("to_date").isTextual()&&body.path("consent_version").isTextual(),422,"VALIDATION_FAILED");
  LocalDate from=LocalDate.parse(body.path("from_date").asText()),to=LocalDate.parse(body.path("to_date").asText());
  check(!to.isBefore(from)&&java.time.temporal.ChronoUnit.DAYS.between(from,to)<366,422,"VALIDATION_FAILED");
  return repository.tx.execute(status->{
   AdditionalConfigApi.normalChannel(auth);var identity=auth.identity(request,true);new DailyFocusGoal(auth).owner(identity.user());
   String key=request.getHeader("Idempotency-Key"),notice=body.path("consent_version").asText();var replay=repository.replay(identity.user(),notice,from.toString(),to.toString(),key);
   if(replay!=null)return new Submitted(identity.user(),ResponseEntity.accepted().header("Cache-Control","no-store").body(AnalysisJobs.view(replay)));
   check(source!=null,503,"PROVIDER_UNAVAILABLE");var input=source.freeze(identity,from,to);var original=AnalysisFeedback.input(input);
   check(original.path("from_date").asText().equals(from.toString())&&original.path("to_date").asText().equals(to.toString()),503,"READ_UNCONFIRMED");
   // Source is Server-owned, constrained to the authenticated identity (including executor).
   var job=repository.submit(jobs,identity.user(),notice,input,key);
   return new Submitted(identity.user(),ResponseEntity.accepted().header("Cache-Control","no-store").body(AnalysisJobs.view(job)));
  });
 }
 ResponseEntity<ObjectNode> read(HttpServletRequest request,String id){check(request.getMethod().equals("GET"),405,"VALIDATION_FAILED");Query.allowed(request.getParameterMap());MemberIntervals.uuid(id);return repository.tx.execute(status->{AdditionalConfigApi.normalChannel(auth);var identity=auth.identity(request,false);return ResponseEntity.ok().header("Cache-Control","no-store").body(jobs.read(identity.user(),id));});}
 ResponseEntity<ObjectNode> consent(HttpServletRequest request){check(request.getMethod().equals("GET"),405,"VALIDATION_FAILED");Query.allowed(request.getParameterMap());return repository.tx.execute(status->{AdditionalConfigApi.normalChannel(auth);var identity=auth.identity(request,false);return ResponseEntity.ok().header("Cache-Control","no-store").body(new AnalysisSafety(auth).consent(identity.user()).put("provider_configured",jobs.provider.available()&&repository.approvedNotice!=null));});}
 ResponseEntity<ObjectNode> list(HttpServletRequest request){return repository.tx.execute(status->{
  check(request.getMethod().equals("GET"),405,"VALIDATION_FAILED");
  AdditionalConfigApi.normalChannel(auth);var identity=auth.identity(request,false);var q=request.getParameterMap();Query.allowed(q,"from_date","to_date","cursor","limit");var dates=Query.dates(q);
  String context="ANALYSIS:"+identity.user()+":"+dates[0]+":"+dates[1];long offset=Query.cursor(q,context);int limit=Query.limit(q);check(offset<=Integer.MAX_VALUE,422,"VALIDATION_FAILED");
  var rows=auth.db.queryForList(AnalysisJobRepository.SELECT+"WHERE j.user_id=? AND j.from_date=? AND j.to_date=? AND j.provider=? AND j.model_version=? ORDER BY j.created_at DESC,j.id DESC LIMIT ? OFFSET ?",identity.user(),dates[0],dates[1],AnalysisFeedback.PROVIDER,AnalysisFeedback.MODEL,limit+1,offset);
  var items=auth.json.createArrayNode();for(int n=0;n<Math.min(limit,rows.size());n++)items.add(AnalysisJobs.view(repository.row(rows.get(n))));boolean more=rows.size()>limit;
  return ResponseEntity.ok().header("Cache-Control","no-store").body(Query.page(auth,items,more,more?Query.encode(context,offset+limit):null));
 });}
}
