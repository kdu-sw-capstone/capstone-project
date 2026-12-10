package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.servlet.http.HttpServletRequest;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import org.springframework.context.annotation.Profile;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.*;
import static kr.ac.kdu.focurve.MemberAuth.*;

@RestController
@Profile("member-runtime | local-integration")
final class FocusGoalItemsApi {
 private final MemberAuth a;
 private final TransactionTemplate transactions;
 FocusGoalItemsApi(MemberAuth auth,PlatformTransactionManager manager){
  a=auth;
  transactions=new TransactionTemplate(manager);
 }
 @RequestMapping(path="/api/v1/focus-goal-items",method={RequestMethod.GET,RequestMethod.PUT})
 ResponseEntity<?> handle(HttpServletRequest request,@RequestBody(required=false) JsonNode body){
  try{
   return ResponseEntity.ok(transactions.execute(status->goals(request,body)));
  }catch(Failure failure){
   return ResponseEntity.status(failure.status).body(a.obj("error",Map.of("code",failure.code,"retryable",false),"request_id",id()));
  }
 }
 private JsonNode goals(HttpServletRequest req,JsonNode b){
  String method=req.getMethod();
  var i=a.identity(req,method.equals("PUT"));
  check(method.equals("GET")
    ?req.getParameterMap().keySet().equals(Set.of("from_date","to_date"))&&req.getParameterMap().values().stream().allMatch(values->values.length==1)
    :req.getParameterMap().isEmpty()&&b!=null&&b.isObject()&&b.size()==3,422,"VALIDATION_FAILED");
   check(i.executor()==null,403,"WEB_AUTH_REQUIRED");
   if(method.equals("GET")){
    var from=focusGoalDay(req.getParameter("from_date"));
    var to=focusGoalDay(req.getParameter("to_date"));
    check(!to.isBefore(from)&&!to.isAfter(from.plusDays(366)),422,"VALIDATION_FAILED");
    var items=a.db.query("SELECT goal_day,goal_name,saved_at_ms FROM focus_goal_items WHERE user_id=? AND goal_day BETWEEN ? AND ? ORDER BY goal_day DESC,saved_at_ms DESC,goal_name",
     (rs,n)->a.obj("day",rs.getString("goal_day"),"name",rs.getString("goal_name"),"done",false,"savedAt",rs.getLong("saved_at_ms")),i.user(),from,to);
    return a.obj("items",items);
   }
   check(b.path("day").isTextual()&&b.path("name").isTextual(),422,"VALIDATION_FAILED");
   var day=focusGoalDay(b.path("day").asText());
   var name=b.path("name").asText().strip();
   var saved=b.path("savedAt");
   check(!name.isEmpty()&&name.length()<=80&&saved.isIntegralNumber()&&saved.canConvertToLong()
    &&saved.asLong()>=0&&saved.asLong()<=System.currentTimeMillis()+300000,422,"VALIDATION_FAILED");
   a.db.update("INSERT INTO focus_goal_items(user_id,goal_day,goal_name,saved_at_ms) VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE saved_at_ms=GREATEST(saved_at_ms,?)",
    i.user(),day,name,saved.asLong(),saved.asLong());
   return a.obj("day",day.toString(),"name",name,"done",false,"savedAt",saved.asLong());
 }
 private static java.time.LocalDate focusGoalDay(String value){try{return java.time.LocalDate.parse(Objects.toString(value,""));}catch(java.time.format.DateTimeParseException error){throw new Failure(422,"VALIDATION_FAILED");}}
}
