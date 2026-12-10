package kr.ac.kdu.focurve;
import com.fasterxml.jackson.databind.JsonNode;
/** Stable private reason codes only. Never attach model values or original input. */
final class AnalysisPlanChecks {
 enum Rule { PLAN_FIELDS, OBSERVATION_COUNT, SUGGESTION_COUNT, OBSERVATION_FIELDS, SUGGESTION_FIELDS, METRIC_ID_FORMAT, METRIC_NOT_ALLOWED, METRIC_NOT_CONFIRMED, DUPLICATE_OBSERVATION, SCREEN_NOT_ALLOWED, DUPLICATE_SUGGESTION, EXPLANATION_COLLECTION, COMBINED_OBSERVATION_LIMIT, EXPLANATION_FIELDS, EXPLANATION_KIND, DUPLICATE_EXPLANATION, EXPLANATION_TOTAL_UNCONFIRMED, NO_ACCESS_REQUIRES_ZERO, EXPLANATION_METRIC_UNCONFIRMED, SHARE_REQUIRES_POSITIVE_TOTAL, SHARE_COUNT_OUT_OF_RANGE }
 static final class Rejected extends MemberAuth.Failure {final Rule rule;Rejected(Rule rule){super(503,"PROVIDER_FAILED");this.rule=rule;}}
 static void require(boolean condition,Rule rule){if(!condition)throw new Rejected(rule);}
 static void fields(JsonNode value,Rule rule,String... fields){require(value!=null&&value.isObject()&&value.size()==fields.length,rule);for(String name:fields)require(value.has(name),rule);}
}
