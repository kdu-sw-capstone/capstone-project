package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Instant;
import java.util.Set;
import java.util.function.Consumer;

/** Internal diagnostics; never carries response text, input, refusal text, headers or credentials. */
final class AnalysisResponseValidation {
 enum Stage { ENVELOPE_JSON, MODEL_IDENTIFIER, COMPLETION_STATUS, OUTPUT_ITEMS, STRUCTURED_JSON, BUSINESS_VALIDATION, DIAGNOSTIC_STORAGE }
 static final class Rejected extends OpenAiAnalysisProvider.ProviderFailure {
  final Stage stage;final ObjectNode diagnostic;
  Rejected(Stage stage,ObjectNode diagnostic){super(false);this.stage=stage;this.diagnostic=diagnostic.deepCopy();}
 }
 static ObjectNode event(Stage stage,String reason,ObjectNode summary){return summary.deepCopy().put("stage",stage.name()).put("reason",reason);}
 static void emit(Consumer<ObjectNode> sink,ObjectNode event){
  try{sink.accept(event.deepCopy());}catch(RuntimeException unavailable){throw new Rejected(Stage.DIAGNOSTIC_STORAGE,AnalysisFeedback.JSON.createObjectNode().put("stage","DIAGNOSTIC_STORAGE").put("reason","SAFE_EVIDENCE_WRITE_FAILED"));}
 }
 static void require(boolean ok,Stage stage,String reason,ObjectNode summary,Consumer<ObjectNode> sink){
  if(!ok){var e=event(stage,reason,summary);emit(sink,e);throw new Rejected(stage,e);}
 }
 static ObjectNode summary(JsonNode envelope){
  var out=AnalysisFeedback.JSON.createObjectNode().put("expected_model",AnalysisFeedback.MODEL);
  var model=envelope.path("model");out.put("model_matches",model.isTextual()&&model.asText().equals(AnalysisFeedback.MODEL));
  out.put("model_is_string",model.isTextual());out.put("model_id",model.isTextual()&&model.asText().equals(AnalysisFeedback.MODEL)?AnalysisFeedback.MODEL:"UNRECOGNIZED_OR_ABSENT");
  String status=envelope.path("status").asText();out.put("completion_status",Set.of("completed","incomplete","failed","queued","in_progress","cancelled").contains(status)?status:"UNRECOGNIZED_OR_ABSENT");
  String reason=envelope.path("incomplete_details").path("reason").asText();out.put("incomplete_reason",Set.of("max_output_tokens","content_filter").contains(reason)?reason:"UNRECOGNIZED_OR_ABSENT");
  for(String name:Set.of("input_tokens","output_tokens","total_tokens")){var n=envelope.path("usage").path(name);if(n.isIntegralNumber()&&n.canConvertToLong()&&n.asLong()>=0&&n.asLong()<=1000000000L)out.put(name,n.asLong());}
  out.put("output_is_array",envelope.path("output").isArray());if(envelope.path("output").isArray())out.put("output_items",envelope.path("output").size());
  return out;
 }
 static JsonNode decode(String raw,Consumer<ObjectNode> sink){
  JsonNode envelope;
  try{envelope=AnalysisFeedback.parse(raw);}catch(RuntimeException invalid){var e=event(Stage.ENVELOPE_JSON,"INVALID_ENVELOPE",AnalysisFeedback.JSON.createObjectNode());emit(sink,e);throw new Rejected(Stage.ENVELOPE_JSON,e);}
  var summary=summary(envelope);
  // Persist the safe envelope facts BEFORE any downstream validation can throw.
  emit(sink,event(Stage.ENVELOPE_JSON,"PARSED",summary));
  require(envelope.isObject(),Stage.ENVELOPE_JSON,"OBJECT_REQUIRED",summary,sink);
  require(envelope.path("model").isTextual()&&envelope.path("model").asText().equals(AnalysisFeedback.MODEL),Stage.MODEL_IDENTIFIER,"EXACT_MODEL_REQUIRED",summary,sink);
  require(envelope.path("status").asText().equals("completed"),Stage.COMPLETION_STATUS,"COMPLETED_REQUIRED",summary,sink);
  require(envelope.path("output").isArray(),Stage.OUTPUT_ITEMS,"OUTPUT_ARRAY_REQUIRED",summary,sink);
  String text=null;
  for(var item:envelope.path("output")){
   if(item.path("type").asText().equals("reasoning"))continue;
   require(item.path("type").asText().equals("message")&&item.path("role").asText().equals("assistant")&&item.path("status").asText().equals("completed")&&item.path("content").isArray(),Stage.OUTPUT_ITEMS,"COMPLETED_ASSISTANT_MESSAGE_REQUIRED",summary,sink);
   for(var c:item.path("content")){
    require(!c.path("type").asText().equals("refusal"),Stage.OUTPUT_ITEMS,"MODEL_REFUSAL",summary,sink);
    require(text==null&&c.path("type").asText().equals("output_text")&&c.path("text").isTextual(),Stage.OUTPUT_ITEMS,"SINGLE_OUTPUT_TEXT_REQUIRED",summary,sink);
    text=c.path("text").asText();
   }
  }
  require(text!=null,Stage.OUTPUT_ITEMS,"OUTPUT_TEXT_MISSING",summary,sink);
  JsonNode plan;
  try{plan=AnalysisFeedback.parse(text);}catch(RuntimeException invalid){var e=event(Stage.STRUCTURED_JSON,"INVALID_OR_DUPLICATE_JSON",summary);emit(sink,e);throw new Rejected(Stage.STRUCTURED_JSON,e);}
  require(plan.isObject(),Stage.STRUCTURED_JSON,"OBJECT_REQUIRED",summary,sink);
  emit(sink,event(Stage.STRUCTURED_JSON,"PLAN_PARSED",summary));return plan;
 }
 static ObjectNode result(AnalysisSafety.Input input,JsonNode plan,Instant at,Consumer<ObjectNode> sink){
  final ObjectNode result;
  try{result=AnalysisFeedback.result(input,plan,at);}catch(AnalysisPlanChecks.Rejected invalid){var summary=AnalysisFeedback.JSON.createObjectNode().put("rule",invalid.rule.name());for(String name:java.util.List.of("observations","suggestions","explanations")){if(plan!=null&&plan.path(name).isArray())summary.put(name+"_count",plan.path(name).size());}var e=event(Stage.BUSINESS_VALIDATION,"INVALID_EVIDENCE_PLAN",summary);emit(sink,e);throw new Rejected(Stage.BUSINESS_VALIDATION,e);}catch(RuntimeException unconfirmed){var e=event(Stage.BUSINESS_VALIDATION,"BUSINESS_EXCEPTION_UNCONFIRMED",AnalysisFeedback.JSON.createObjectNode());emit(sink,e);throw new Rejected(Stage.BUSINESS_VALIDATION,e);}
  emit(sink,event(Stage.BUSINESS_VALIDATION,"VALIDATED",AnalysisFeedback.JSON.createObjectNode()));return result;
 }
}
