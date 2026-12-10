package kr.ac.kdu.focurve;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Instant;import java.util.*;
/** Input remains MemberReadModel.accepted owner-scoped rows; no repeat reclassification. */
final class MemberMetricEvents {
 // A visit outside a focus session has no repeat classification by definition.
 static boolean repeatKnown(JsonNode row){
  return row.path("is_repeat").isBoolean() || row.path("session_id").isNull();
 }
 static List<ObjectNode> select(List<ObjectNode> all,long from,long to,String host){
  Set<String> seen=new HashSet<>();List<ObjectNode> selected=new ArrayList<>();
  for(ObjectNode row:all){long at=Instant.parse(row.path("occurred_at").asText()).toEpochMilli();
   if(at<from||at>=to||host!=null&&!row.path("target_host").asText().equals(host))continue;
   String id=row.path("event_id").asText();
   if(id.isBlank()||!seen.add(id))throw new IllegalArgumentException("METRIC_EVENT_DUPLICATE_OR_MISSING");
   selected.add(row);
  }return selected;
 }
}
