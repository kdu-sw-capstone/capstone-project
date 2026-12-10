package kr.ac.kdu.focurve;
import com.fasterxml.jackson.databind.ObjectMapper;import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;import java.time.Instant;import java.util.*;
import static org.assertj.core.api.Assertions.*;
class MemberMetricEventsTest {
 final ObjectMapper json=new ObjectMapper();final long from=Instant.parse("2026-11-11T15:00:00Z").toEpochMilli(),to=from+86400000;
 ObjectNode e(String id,long offset,boolean repeat){return json.createObjectNode().put("event_id",id).put("occurred_at",Instant.ofEpochMilli(from+offset).toString()).put("target_host","example.com").put("is_repeat",repeat);}
 @Test void halfOpenKstRangeAndHostFilterReuseOriginalRepeatFlag(){var rows=MemberMetricEvents.select(List.of(e("prior",-1,false),e("first",0,true),e("next",86400000,true)),from,to,"example.com");assertThat(rows).hasSize(1);assertThat(rows.get(0).path("is_repeat").asBoolean()).isTrue();assertThat(MemberMetricEvents.select(rows,from,to,"other.com")).isEmpty();}
 @Test void duplicateReceiptIsRejectedRatherThanInflatingDenominator(){var a=e("a",1,false);assertThatThrownBy(()->MemberMetricEvents.select(List.of(a,a),from,to,null)).hasMessage("METRIC_EVENT_DUPLICATE_OR_MISSING");}
 @Test void lateReceiptRequeryChangesOnlyCurrentAcceptedDenominator(){var a=e("a",1,false);var b=e("late",2,true);var first=MemberMetricEvents.select(List.of(a),from,to,null);var next=MemberMetricEvents.select(List.of(b,a),from,to,null);assertThat(first).hasSize(1);assertThat(next).hasSize(2);long repeat=next.stream().filter(x->x.path("is_repeat").asBoolean()).count();assertThat((double)repeat/next.size()).isEqualTo(.5);assertThat(MemberMetricEvents.select(List.of(a,b),from,to,null)).hasSameElementsAs(next);}
 @Test void emptyAcceptedInputStaysEmptyForExistingCoverageDecision(){assertThat(MemberMetricEvents.select(List.of(),from,to,null)).isEmpty();}
}
