package kr.ac.kdu.focurve;

import java.time.Clock;
import org.springframework.transaction.support.TransactionTemplate;

/** Internal composition, not a Bean/controller. Public mappings and consent admission stay OFF. */
final class AnalysisComposition {
 record Prepared(AnalysisJobBridge bridge,AnalysisJobs worker) {}
 static Prepared disabled(MemberAuth auth,TransactionTemplate tx,Clock clock){return connect(auth,tx,OpenAiAnalysisProvider.serverEnvironment(false),clock);}
 static Prepared connect(MemberAuth auth,TransactionTemplate tx,AnalysisJobs.Provider provider,Clock clock){
  return connect(auth,tx,provider,clock,null);
 }
 static Prepared connect(MemberAuth auth,TransactionTemplate tx,AnalysisJobs.Provider provider,Clock clock,String approvedNotice){
  var execution=new MemberExecution(auth,auth.json);var read=new MemberReadModel(auth,execution);
  var source=new MemberAnalysisSource(auth,read,new MemberMetrics(auth,execution,read),clock);
  var repository=new AnalysisJobRepository(auth,tx,approvedNotice);var jobs=new AnalysisJobs(repository,provider,clock);
  return new Prepared(new AnalysisJobBridge(auth,repository,jobs,source),jobs);
 }
}
