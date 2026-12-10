package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import java.util.function.Supplier;
import org.springframework.transaction.support.TransactionTemplate;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Existing V10 tables only. Explicit composition required; never an auto-enabled Bean. */
final class AnalysisJobRepository implements AnalysisJobs.Store {
 final MemberAuth auth;final TransactionTemplate tx;final String approvedNotice;
 AnalysisJobRepository(MemberAuth auth,TransactionTemplate tx){this(auth,tx,null);}
 AnalysisJobRepository(MemberAuth auth,TransactionTemplate tx,String approvedNotice){check(approvedNotice==null||!approvedNotice.isBlank()&&approvedNotice.length()<=40,422,"VALIDATION_FAILED");this.auth=auth;this.tx=tx;this.approvedNotice=approvedNotice;}
 public <T>T locked(long owner,Supplier<T> work){return tx.execute(status->{new DailyFocusGoal(auth).owner(owner);return work.get();});}
 public AnalysisJobs.Consent consent(long owner){var c=new AnalysisSafety(auth).consent(owner);return approvedNotice!=null&&approvedNotice.equals(c.path("notice_version").asText())&&c.path("accepted").asBoolean()?new AnalysisJobs.Consent(c.path("notice_version").asText(),c.path("version").asLong()):null;}
 AnalysisJobs.Job row(Map<String,Object> r){
  if(r==null)return null;
  JsonNode snapshot=AnalysisFeedback.parse(r.get("input_snapshot").toString());
  // admission revision is private immutable metadata, not notice_version or a new API field.
  AnalysisFeedback.keys(snapshot,"aggregate","consent_revision");
  check(snapshot.path("consent_revision").isIntegralNumber()&&snapshot.path("consent_revision").asLong()>0,503,"READ_UNCONFIRMED");
  var aggregate=snapshot.path("aggregate");var input=AnalysisSafety.freeze(aggregate.path("from_date").asText(),aggregate.path("to_date").asText(),aggregate.path("as_of").asText(),aggregate.path("metrics"));check(input.hash().equals(r.get("input_hash")),503,"READ_UNCONFIRMED");AnalysisFeedback.keys(aggregate,"from_date","to_date","as_of","metrics");
  check(aggregate.path("from_date").asText().equals(r.get("from_date").toString())&&aggregate.path("to_date").asText().equals(r.get("to_date").toString()),503,"READ_UNCONFIRMED");
  return new AnalysisJobs.Job(r.get("id").toString(),((Number)r.get("user_id")).longValue(),input,new AnalysisJobs.Consent(r.get("consent_version").toString(),snapshot.path("consent_revision").asLong()),r.get("status").toString(),r.get("result")==null?null:r.get("result").toString(),Instant.parse(instant(r.get("created_at"))),r.get("error_code")==null?null:r.get("error_code").toString());
 }
 static final String SELECT="SELECT j.*,r.result FROM analysis_jobs j LEFT JOIN analysis_results r ON r.job_id=j.id ";
 public AnalysisJobs.Job get(long owner,String id){return row(auth.one(SELECT+"WHERE j.user_id=? AND j.id=? AND j.provider=? AND j.model_version=?",owner,id,AnalysisFeedback.PROVIDER,AnalysisFeedback.MODEL));}
 public List<AnalysisJobs.Job> recent(long owner){return auth.db.queryForList(SELECT+"WHERE j.user_id=? AND j.provider=? AND j.model_version=? ORDER BY j.created_at DESC,j.id DESC LIMIT 20",owner,AnalysisFeedback.PROVIDER,AnalysisFeedback.MODEL).stream().map(this::row).toList();}
 public AnalysisJobs.Job cached(long owner,AnalysisSafety.Input input,Instant at){
  var rows=auth.db.queryForList(SELECT+"WHERE j.user_id=? AND j.input_hash=? AND j.provider=? AND j.model_version=? AND j.status='SUCCEEDED' AND j.created_at>? AND j.created_at<=? ORDER BY j.created_at DESC LIMIT 1",owner,input.hash(),AnalysisFeedback.PROVIDER,AnalysisFeedback.MODEL,Timestamp.from(at.minus(Duration.ofHours(24))),Timestamp.from(at));
  if(rows.isEmpty())return null;var prior=row(rows.getFirst());return prior.result()!=null&&AnalysisSafety.reusable(prior.input(),input,prior.created(),at,AnalysisFeedback.MODEL,AnalysisFeedback.MODEL)?prior:null;
 }
 public void insert(AnalysisJobs.Job j){
  var input=AnalysisFeedback.input(j.input());var snapshot=AnalysisFeedback.JSON.createObjectNode();snapshot.set("aggregate",input);snapshot.put("consent_revision",j.admission().revision());
  auth.db.update("INSERT INTO analysis_jobs(id,user_id,from_date,to_date,input_hash,input_snapshot,status,consent_version,provider,model_version,created_at) VALUES(?,?,?,?,?,?,'QUEUED',?,?,?,?)",j.id(),j.owner(),input.path("from_date").asText(),input.path("to_date").asText(),j.input().hash(),snapshot.toString(),j.admission().notice(),AnalysisFeedback.PROVIDER,AnalysisFeedback.MODEL,Timestamp.from(j.created()));
 }
 public boolean claim(long owner,String id){return auth.db.update("UPDATE analysis_jobs SET status='RUNNING' WHERE user_id=? AND id=? AND status='QUEUED'",owner,id)==1;}
 public void finish(AnalysisJobs.Job j,String status,String result,String error,Instant at){
  check(Set.of("FAILED","SUCCEEDED").contains(status),503,"READ_UNCONFIRMED");
  Instant generated=null;if(status.equals("SUCCEEDED")){check(result!=null,503,"PROVIDER_FAILED");generated=Instant.parse(AnalysisFeedback.parse(result).path("generated_at").asText());}
  int changed=auth.db.update("UPDATE analysis_jobs SET status=?,completed_at=?,error_code=? WHERE user_id=? AND id=? AND status IN ('QUEUED','RUNNING')",status,Timestamp.from(at),error,j.owner(),j.id());
  check(changed==1,409,"VERSION_CONFLICT");
  if(status.equals("SUCCEEDED"))auth.db.update("INSERT INTO analysis_results(job_id,result,generated_at) VALUES(?,?,?)",j.id(),result,Timestamp.from(generated));
  // No DELETE/overwrite of past results, even when the latest generation fails.
 }
 /** Authenticated admission caller supplies a UUID key. Replay returns the original job, never a new generation. */
 AnalysisJobs.Job replay(long owner,String notice,String from,String to,String key){
  check(key!=null&&key.matches("[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}"),422,"VALIDATION_FAILED");
  var prior=auth.one("SELECT body_hash,response FROM idempotency_keys WHERE owner_key=? AND method='POST' AND path=? AND request_key=?","MEMBER:"+owner,"/api/v1/analysis-jobs",key);
  if(prior==null)return null;
  check(hash(notice+":"+from+":"+to).equals(prior.get("body_hash")),409,"IDEMPOTENCY_CONFLICT");var stored=AnalysisFeedback.parse(prior.get("response").toString());var job=get(owner,stored.path("job_id").asText());check(job!=null,503,"READ_UNCONFIRMED");return job;
 }
 AnalysisJobs.Job submit(AnalysisJobs jobs,long owner,String notice,AnalysisSafety.Input input,String key){
  check(key!=null&&key.matches("[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}"),422,"VALIDATION_FAILED");
  return locked(owner,()->{
   var body=AnalysisFeedback.input(input);String fp=hash(notice+":"+body.path("from_date").asText()+":"+body.path("to_date").asText()),scope="MEMBER:"+owner,path="/api/v1/analysis-jobs";
   var prior=replay(owner,notice,body.path("from_date").asText(),body.path("to_date").asText(),key);if(prior!=null)return prior;
   var job=jobs.submit(owner,notice,input);auth.db.update("INSERT INTO idempotency_keys VALUES(?,'POST',?,?,?,?,?)",scope,path,key,fp,AnalysisFeedback.JSON.createObjectNode().put("job_id",job.id()).toString(),after(604800));return job;
  });
 }
}
