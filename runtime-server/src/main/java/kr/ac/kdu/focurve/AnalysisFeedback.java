package kr.ac.kdu.focurve;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import java.time.*;
import java.util.*;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Internal provider plan -> existing Result. No model-authored numbers or commands. */
final class AnalysisFeedback {
 static final ObjectMapper JSON=new ObjectMapper();
 static final String MODEL="gpt-5.6-luna", PROVIDER="OpenAI";
 static final Map<String,String> UNITS=Map.of("active_duration_ms","ms","completed_sessions","count","total_access","count","repeat_access","count","blocked_access","count");
 static final Set<String> SCREENS=Set.of("SETTING-01","LOG-01","ANALYSIS-01");
 static JsonNode parse(String raw){
  check(raw!=null&&raw.length()<=65536,503,"PROVIDER_FAILED");
  try(var p=JSON.getFactory().createParser(raw)){p.enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION);JsonNode n=JSON.readTree(p);check(n!=null&&p.nextToken()==null,503,"PROVIDER_FAILED");return n;}
  catch(java.io.IOException e){throw new Failure(503,"PROVIDER_FAILED");}
 }
 static void keys(JsonNode n,String... keys){check(n!=null&&n.isObject()&&n.size()==keys.length,503,"PROVIDER_FAILED");for(String k:keys)check(n.has(k),503,"PROVIDER_FAILED");}
 static JsonNode input(AnalysisSafety.Input input){
  check(input!=null&&hash(input.json()).equals(input.hash()),422,"VALIDATION_FAILED");
  var n=parse(input.json());keys(n,"from_date","to_date","as_of","metrics");
  var rebuilt=AnalysisSafety.freeze(n.path("from_date").asText(),n.path("to_date").asText(),n.path("as_of").asText(),n.get("metrics"));
  check(rebuilt.equals(input),422,"VALIDATION_FAILED");
  check(!LocalDate.parse(n.path("to_date").asText()).isBefore(LocalDate.parse(n.path("from_date").asText()))&&java.time.temporal.ChronoUnit.DAYS.between(LocalDate.parse(n.path("from_date").asText()),LocalDate.parse(n.path("to_date").asText()))<366,422,"VALIDATION_FAILED");
  return n;
 }
 static void eligible(AnalysisSafety.Input input){var m=input(input).path("metrics");check(m.path("completed_sessions").isIntegralNumber()&&m.path("completed_sessions").asLong()>=3&&m.path("active_duration_ms").isIntegralNumber()&&m.path("active_duration_ms").asLong()>=1800000,422,"INSUFFICIENT_DATA");}
 static String label(String id){return switch(id){case "active_duration_ms"->"확인된 집중 시간";case "completed_sessions"->"완료 세션";case "total_access"->"접근";case "repeat_access"->"반복 접근";case "blocked_access"->"차단 접근";default->throw new Failure(503,"PROVIDER_FAILED");};}
 static String metric(JsonNode item,JsonNode metrics){AnalysisPlanChecks.require(item.path("metric_id").isTextual(),AnalysisPlanChecks.Rule.METRIC_ID_FORMAT);String id=item.path("metric_id").asText();AnalysisPlanChecks.require(UNITS.containsKey(id),AnalysisPlanChecks.Rule.METRIC_NOT_ALLOWED);AnalysisPlanChecks.require(metrics.hasNonNull(id),AnalysisPlanChecks.Rule.METRIC_NOT_CONFIRMED);return id;}
 static ObjectNode result(AnalysisSafety.Input input,JsonNode plan,Instant generated){
  var source=input(input);var metrics=source.path("metrics");AnalysisPlanChecks.require(plan!=null&&plan.isObject(),AnalysisPlanChecks.Rule.PLAN_FIELDS);if(plan.has("explanations"))AnalysisPlanChecks.fields(plan,AnalysisPlanChecks.Rule.PLAN_FIELDS,"observations","suggestions","explanations");else AnalysisPlanChecks.fields(plan,AnalysisPlanChecks.Rule.PLAN_FIELDS,"observations","suggestions");
  AnalysisPlanChecks.require(plan.path("observations").isArray()&&plan.path("observations").size()>=1&&plan.path("observations").size()<=5,AnalysisPlanChecks.Rule.OBSERVATION_COUNT);AnalysisPlanChecks.require(plan.path("suggestions").isArray()&&plan.path("suggestions").size()<=3,AnalysisPlanChecks.Rule.SUGGESTION_COUNT);
  ObjectNode out=JSON.createObjectNode();var obs=out.putArray("observations");var suggestions=out.putArray("suggestions");var used=new LinkedHashSet<String>();var duplicate=new HashSet<String>();
  String period=source.path("from_date").asText()+" ~ "+source.path("to_date").asText();
  for(var item:plan.path("observations")){AnalysisPlanChecks.fields(item,AnalysisPlanChecks.Rule.OBSERVATION_FIELDS,"metric_id");String id=metric(item,metrics);AnalysisPlanChecks.require(duplicate.add(id),AnalysisPlanChecks.Rule.DUPLICATE_OBSERVATION);used.add(id);var o=obs.addObject().put("text",period+" · "+label(id)+": "+metrics.get(id).asLong()+" "+UNITS.get(id));o.putArray("metric_ids").add(id);}
  duplicate.clear();
  for(var item:plan.path("suggestions")){AnalysisPlanChecks.fields(item,AnalysisPlanChecks.Rule.SUGGESTION_FIELDS,"metric_id","screen_id");String id=metric(item,metrics),screen=item.path("screen_id").asText();AnalysisPlanChecks.require(item.path("screen_id").isTextual()&&SCREENS.contains(screen),AnalysisPlanChecks.Rule.SCREEN_NOT_ALLOWED);AnalysisPlanChecks.require(duplicate.add(screen+":"+id),AnalysisPlanChecks.Rule.DUPLICATE_SUGGESTION);used.add(id);var s=suggestions.addObject().put("text",label(id)+" 근거를 확인하고 "+switch(screen){case "SETTING-01"->"설정을 직접 검토해 보세요.";case "LOG-01"->"관련 기록을 확인해 보세요.";default->"상세 분석을 확인해 보세요.";}).put("screen_id",screen);s.putArray("metric_ids").add(id);}
  AnalysisExplanations.append(plan,source,obs,used);
  var list=out.putArray("metrics");for(String id:used)list.addObject().put("metric_id",id).put("value",metrics.get(id).asLong()).put("unit",UNITS.get(id));
  out.putArray("limitations").add("확인된 회원 집계만 사용합니다. 미확정 시간은 포함하지 않습니다.").add("AI는 근거 선택과 제안만 제공하며 설정을 자동 변경하지 않습니다.");
  if(UNITS.keySet().stream().anyMatch(id->!metrics.hasNonNull(id)))((ArrayNode)out.get("limitations")).add("일부 지표는 미수집 또는 미확인입니다.");
  return out.put("generated_at",generated.truncatedTo(java.time.temporal.ChronoUnit.MILLIS).toString());
 }
 /** Provider emits only a bounded evidence-selection plan; all displayed facts are rendered here. */
 static ObjectNode schema(){
  ObjectNode metric=JSON.createObjectNode().put("type","string");var ids=metric.putArray("enum");UNITS.keySet().stream().sorted().forEach(ids::add);
  ObjectNode observation=JSON.createObjectNode().put("type","object").put("additionalProperties",false);observation.putObject("properties").set("metric_id",metric);observation.putArray("required").add("metric_id");
  var suggestion=observation.deepCopy();ObjectNode screen=JSON.createObjectNode().put("type","string");var screens=screen.putArray("enum");SCREENS.stream().sorted().forEach(screens::add);((ObjectNode)suggestion.get("properties")).set("screen_id",screen);suggestion.withArray("required").add("screen_id");
  var schema=JSON.createObjectNode().put("type","object").put("additionalProperties",false);var properties=schema.putObject("properties");properties.putObject("observations").put("type","array").put("minItems",1).put("maxItems",5).set("items",observation);properties.putObject("suggestions").put("type","array").put("maxItems",3).set("items",suggestion);
  var explanation=JSON.createObjectNode().put("type","object").put("additionalProperties",false);var kinds=explanation.putObject("properties").putObject("kind").put("type","string").putArray("enum");AnalysisExplanations.KINDS.stream().sorted().forEach(kinds::add);explanation.putArray("required").add("kind");properties.putObject("explanations").put("type","array").put("maxItems",4).set("items",explanation);
  schema.putArray("required").add("observations").add("suggestions").add("explanations");return schema;
 }
 static ObjectNode schema(AnalysisSafety.Input input){
  var metrics=input(input).path("metrics");var schema=schema();
  for(String name:List.of("observations","suggestions")){
   var ids=(ArrayNode)schema.path("properties").path(name).path("items").path("properties").path("metric_id").path("enum");ids.removeAll();
   UNITS.keySet().stream().filter(metrics::hasNonNull).sorted().forEach(ids::add);
  }
  var eligible=AnalysisExplanations.eligibleKinds(metrics);var explanation=(ObjectNode)schema.path("properties").path("explanations");explanation.put("maxItems",Math.min(4,eligible.size()));
  if(!eligible.isEmpty()){var kinds=(ArrayNode)explanation.path("items").path("properties").path("kind").path("enum");kinds.removeAll();eligible.stream().sorted().forEach(kinds::add);}
  return schema;
 }
}
