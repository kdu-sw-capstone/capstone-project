package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import java.math.*;
import java.util.*;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Bounded, grounded relationships. No inferred causes, motivation, site ranking or time trends. */
final class AnalysisExplanations {
 static final Set<String> KINDS=Set.of("REPEAT_SHARE","BLOCKED_SHARE","NO_ACCESS");
 static AnalysisPlanChecks.Rule unavailable(String kind,JsonNode metrics){
  if(!metrics.path("total_access").isIntegralNumber())return AnalysisPlanChecks.Rule.EXPLANATION_TOTAL_UNCONFIRMED;
  long total=metrics.path("total_access").asLong();
  if(kind.equals("NO_ACCESS"))return total==0?null:AnalysisPlanChecks.Rule.NO_ACCESS_REQUIRES_ZERO;
  String id=kind.equals("REPEAT_SHARE")?"repeat_access":"blocked_access";
  if(!metrics.path(id).isIntegralNumber())return AnalysisPlanChecks.Rule.EXPLANATION_METRIC_UNCONFIRMED;
  if(total<=0)return AnalysisPlanChecks.Rule.SHARE_REQUIRES_POSITIVE_TOTAL;
  long count=metrics.path(id).asLong();return count<0||count>total?AnalysisPlanChecks.Rule.SHARE_COUNT_OUT_OF_RANGE:null;
 }
 static Set<String> eligibleKinds(JsonNode metrics){var result=new HashSet<String>();for(String kind:KINDS)if(unavailable(kind,metrics)==null)result.add(kind);return result;}
 static void append(JsonNode plan,JsonNode source,ArrayNode observations,Set<String> used){
  if(!plan.has("explanations"))return;
  var explanations=plan.get("explanations");AnalysisPlanChecks.require(explanations.isArray(),AnalysisPlanChecks.Rule.EXPLANATION_COLLECTION);AnalysisPlanChecks.require(observations.size()+explanations.size()<=5,AnalysisPlanChecks.Rule.COMBINED_OBSERVATION_LIMIT);
  var metrics=source.path("metrics");var seen=new HashSet<String>();String period=source.path("from_date").asText()+" ~ "+source.path("to_date").asText();
  for(var item:explanations){
   AnalysisPlanChecks.fields(item,AnalysisPlanChecks.Rule.EXPLANATION_FIELDS,"kind");String kind=item.path("kind").asText();AnalysisPlanChecks.require(item.path("kind").isTextual()&&KINDS.contains(kind),AnalysisPlanChecks.Rule.EXPLANATION_KIND);AnalysisPlanChecks.require(seen.add(kind),AnalysisPlanChecks.Rule.DUPLICATE_EXPLANATION);
   var unavailable=unavailable(kind,metrics);if(unavailable!=null)throw new AnalysisPlanChecks.Rejected(unavailable);long total=metrics.path("total_access").asLong();
   String text;List<String> ids;
   if(kind.equals("NO_ACCESS")){ids=List.of("total_access");text="기록된 접근은 0회입니다. 접근 기록이 없다는 사실만으로 집중도나 제한 성공을 판단할 수 없습니다.";}
   else{
    String id=kind.equals("REPEAT_SHARE")?"repeat_access":"blocked_access";long count=metrics.path(id).asLong();
    String percentage=BigDecimal.valueOf(count).multiply(BigDecimal.valueOf(100)).divide(BigDecimal.valueOf(total),1,RoundingMode.HALF_UP).toPlainString();
    ids=List.of("total_access",id);text="전체 접근 "+total+"회 중 "+(kind.equals("REPEAT_SHARE")?"반복":"차단")+" 접근은 "+count+"회("+percentage+"%)였습니다. "+(kind.equals("REPEAT_SHARE")?"반복된 이유나 특정 사이트의 영향은 이 집계만으로 알 수 없습니다.":"이 비율은 관측된 접근의 처리 결과이며 모든 제한의 성공률을 뜻하지 않습니다.");
   }
   var row=observations.addObject().put("text",period+" · "+text);var refs=row.putArray("metric_ids");ids.forEach(id->{used.add(id);refs.add(id);});
  }
 }
}
