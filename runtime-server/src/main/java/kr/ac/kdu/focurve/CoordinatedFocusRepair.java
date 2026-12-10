package kr.ac.kdu.focurve;

import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Component
@Profile("member-runtime | local-integration")
@ConditionalOnProperty(name="focurve.additional.repair-confirmed-focus",havingValue="true")
final class CoordinatedFocusRepair implements ApplicationRunner {
 private final MemberExecution execution;
 private final TransactionTemplate transaction;

 CoordinatedFocusRepair(MemberExecution execution,PlatformTransactionManager manager){
  this.execution=execution;
  this.transaction=new TransactionTemplate(manager);
 }

 @Override public void run(ApplicationArguments arguments){
  var auth=execution.a;
  var ids=auth.db.queryForList("""
   SELECT id FROM focus_sessions
   WHERE execution_status='ENDED' AND record_status='PARTIAL'
      AND JSON_UNQUOTE(JSON_EXTRACT(body,'$.execution_mode'))='COORDINATED'
   ORDER BY id
   """,Long.class);
  int repaired=0;
  for(long id:ids){
   if(Boolean.TRUE.equals(transaction.execute(status->{
    var row=auth.one("SELECT body FROM focus_sessions WHERE id=? AND execution_status='ENDED' AND record_status='PARTIAL' FOR UPDATE",id);
    if(row==null)return false;
    var session=execution.parse(row.get("body"));
    if(!MemberExecution.coordinated(session)||!session.hasNonNull("policy_released_at")||
      !session.path("policy_released_at").equals(session.path("ended_at"))||
      !CoordinatedFocusIntervals.store(execution,id,session,null))return false;
    execution.save(session.put("record_status","COMPLETE"));
    return true;
   })))repaired++;
  }
  org.slf4j.LoggerFactory.getLogger(getClass()).info("Repaired {} confirmed coordinated focus records",repaired);
 }
}
