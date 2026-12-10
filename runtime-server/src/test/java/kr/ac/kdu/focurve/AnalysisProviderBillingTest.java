package kr.ac.kdu.focurve;
import org.junit.jupiter.api.Test;
import java.time.*;
import static org.assertj.core.api.Assertions.*;

/** Synthetic status/body classification; no key, network, account or billing lookup. */
class AnalysisProviderBillingTest {
 @Test void insufficientQuotaIsNotARateRetry(){int[] calls={0};var db=new AnalysisFeedbackTest.Memory();var p=new OpenAiAnalysisProvider((b,t)->{calls[0]++;return new OpenAiAnalysisProvider.Reply(429,"{\"error\":{\"code\":\"insufficient_quota\",\"type\":\"insufficient_quota\"}}");});var jobs=new AnalysisJobs(db,p,Clock.fixed(AnalysisFeedbackTest.NOW,ZoneOffset.UTC));var j=jobs.submit(1,"test-notice-only",AnalysisFeedbackTest.input());jobs.process(1,j.id());assertThat(calls[0]).isEqualTo(1);assertThat(db.get(1,j.id()).status()).isEqualTo("FAILED");}
 @Test void transientRateLimitUsesAtMostOneRetry(){int[] calls={0};var db=new AnalysisFeedbackTest.Memory();var p=new OpenAiAnalysisProvider((b,t)->++calls[0]==1?new OpenAiAnalysisProvider.Reply(429,"{\"error\":{\"code\":\"rate_limit_exceeded\"}}"):new OpenAiAnalysisProvider.Reply(200,AnalysisFeedbackTest.envelope(AnalysisFeedbackTest.plan())));var jobs=new AnalysisJobs(db,p,Clock.fixed(AnalysisFeedbackTest.NOW,ZoneOffset.UTC));var j=jobs.submit(1,"test-notice-only",AnalysisFeedbackTest.input());jobs.process(1,j.id());assertThat(calls[0]).isEqualTo(2);assertThat(db.get(1,j.id()).status()).isEqualTo("SUCCEEDED");}
 @Test void unknown429AndConflictingBillingErrorDoNotRetry(){assertThat(OpenAiAnalysisProvider.retryable(new OpenAiAnalysisProvider.Reply(429,"not json"))).isFalse();assertThat(OpenAiAnalysisProvider.retryable(new OpenAiAnalysisProvider.Reply(429,"{\"error\":{\"code\":\"rate_limit_exceeded\",\"type\":\"insufficient_quota\"}}"))).isFalse();}
}
