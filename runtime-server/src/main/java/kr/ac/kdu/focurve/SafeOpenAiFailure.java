package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.*;

/** Allowlisted diagnostics only: never serialize body, message, arbitrary headers or exceptions. */
public final class SafeOpenAiFailure {
 private static final ObjectMapper JSON=new ObjectMapper();
 private static final Set<String> CODES=Set.of("invalid_api_key","model_not_found","insufficient_quota","billing_not_active","billing_hard_limit_reached","permission_denied","insufficient_permissions","rate_limit_exceeded","usage_limit_reached","credit_balance_exhausted","organization_spend_limit_exceeded","project_spend_limit_exceeded","organization_usage_limit_exceeded","usage_limit_exceeded","slow_down","server_is_overloaded");
 private static final Set<String> TYPES=Set.of("insufficient_quota","rate_limit_error","invalid_request_error","authentication_error","permission_error","server_error","service_unavailable_error","billing_error");
 private static final Set<String> QUOTA=Set.of("insufficient_quota","billing_not_active","billing_hard_limit_reached","usage_limit_reached","credit_balance_exhausted","organization_spend_limit_exceeded","project_spend_limit_exceeded","organization_usage_limit_exceeded","usage_limit_exceeded");
 private static final Set<String> HEADERS=Set.of("retry-after","x-ratelimit-limit-requests","x-ratelimit-limit-tokens","x-ratelimit-remaining-requests","x-ratelimit-remaining-tokens","x-ratelimit-reset-requests","x-ratelimit-reset-tokens");
 public static ObjectNode capture(int status,String body,Map<String,List<String>> headers){
  ObjectNode out=JSON.createObjectNode().put("httpStatus",status);
  JsonNode error=JSON.nullNode();
  try {error=JSON.readTree(body).path("error");}catch(Exception ignored){}
  String code=error.path("code").asText(),type=error.path("type").asText();
  out.put("errorCode",CODES.contains(code)?code:"UNRECOGNIZED_OR_ABSENT");
  out.put("errorType",TYPES.contains(type)?type:"UNRECOGNIZED_OR_ABSENT");
  String classification="UNCONFIRMED";
  boolean quota=QUOTA.contains(code)||type.equals("insufficient_quota");
  boolean rate=Set.of("rate_limit_exceeded","slow_down").contains(code)||type.equals("rate_limit_error");
  if(status==429&&quota&&!rate)classification="BILLING_OR_QUOTA";
  if(status==429&&rate&&!quota)classification="TRANSIENT_RATE_LIMIT";
  out.put("classification",classification).put("retryAllowed",false);
  ObjectNode safe=out.putObject("limitHeaders");
  out.put("requestId","NOT_AVAILABLE_OR_REJECTED");
  headers.forEach((name,values)->{
   String n=name.toLowerCase(Locale.ROOT);
   if(values.size()!=1)return;
   String value=values.get(0);
   if(n.equals("x-request-id")&&value.matches("req_[A-Za-z0-9_-]{1,128}"))out.put("requestId",value);
   if(HEADERS.contains(n)&&value.length()<=64&&value.matches("[0-9]+(?:\\.[0-9]+)?(?:ms|s|m|h)?(?:[0-9]+(?:\\.[0-9]+)?(?:ms|s|m|h))*"))safe.put(n,value);
  });
  return out;
 }
}
