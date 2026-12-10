package kr.ac.kdu.focurve;

import java.time.Instant;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;

class AnalysisExplanationsTest {
 AnalysisSafety.Input input(long total,long repeat){return AnalysisSafety.freeze("2026-11-01","2026-11-07","2026-11-07T12:00:00Z",AnalysisFeedback.JSON.createObjectNode().put("completed_sessions",4).put("active_duration_ms",1800000).put("total_access",total).put("repeat_access",repeat).put("blocked_access",3));}
 com.fasterxml.jackson.databind.node.ObjectNode plan(String kind){var p=(com.fasterxml.jackson.databind.node.ObjectNode)AnalysisFeedbackTest.plan();p.putArray("explanations").addObject().put("kind",kind);return p;}
 @Test void recordsRelationshipAndRoundedRatioAreComputedOnlyByServer()throws Exception{var result=AnalysisFeedback.result(input(42,12),plan("REPEAT_SHARE"),Instant.parse("2026-11-07T12:00:00Z"));var observation=result.path("observations").get(1);assertThat(observation.path("text").asText()).contains("42회","12회(28.6%)","이 집계만으로 알 수 없습니다");assertThat(observation.path("metric_ids").toString()).isEqualTo("[\"total_access\",\"repeat_access\"]");String path=System.getProperty("analysis.explanation.sample");if(path!=null)java.nio.file.Files.writeString(java.nio.file.Path.of(path),AnalysisFeedback.JSON.createObjectNode().put("evidence_kind","SYNTHETIC_FORMAT_SAMPLE_NOT_AI_ANALYSIS").set("result",result).toPrettyString());}
 @Test void impossibleCountsCannotGeneratePlausibleNarrative(){assertThatThrownBy(()->AnalysisFeedback.result(input(3,12),plan("REPEAT_SHARE"),Instant.now())).hasMessage("PROVIDER_FAILED");}
 @Test void noAccessRequiresAnActualKnownZero(){assertThatThrownBy(()->AnalysisFeedback.result(input(42,12),plan("NO_ACCESS"),Instant.now())).hasMessage("PROVIDER_FAILED");var i=AnalysisSafety.freeze("2026-11-01","2026-11-07","2026-11-07T12:00:00Z",AnalysisFeedback.JSON.createObjectNode().putNull("total_access").put("completed_sessions",4).put("active_duration_ms",1800000));var p=plan("NO_ACCESS");p.putArray("suggestions");assertThatThrownBy(()->AnalysisFeedback.result(i,p,Instant.now())).hasMessage("PROVIDER_FAILED");}
 @Test void arbitraryModelExplanationAndUnsupportedRankingAreRejected(){var p=plan("SITE_RANKING");assertThatThrownBy(()->AnalysisFeedback.result(input(42,12),p,Instant.now())).hasMessage("PROVIDER_FAILED");var q=plan("REPEAT_SHARE");((com.fasterxml.jackson.databind.node.ObjectNode)q.path("explanations").get(0)).put("text","made-up cause");assertThatThrownBy(()->AnalysisFeedback.result(input(42,12),q,Instant.now())).hasMessage("PROVIDER_FAILED");}
}
