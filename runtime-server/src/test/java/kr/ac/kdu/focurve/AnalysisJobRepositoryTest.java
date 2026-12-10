package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import java.sql.Timestamp;
import java.sql.Date;
import java.util.*;
import static org.assertj.core.api.Assertions.*;

/** SQL is recorded, never executed. Real MySQL/transaction rollback remains NOT_RUN. */
class AnalysisJobRepositoryTest {
 static class Sql extends JdbcTemplate {
  String sql;Object[] args;int changes=1;List<Map<String,Object>> result=List.of();Deque<List<Map<String,Object>>> replies=new ArrayDeque<>();
  @Override public List<Map<String,Object>> queryForList(String sql,Object...args){this.sql=sql;this.args=args;return replies.isEmpty()?result:replies.removeFirst();}
  @Override public int update(String sql,Object...args){this.sql=sql;this.args=args;return changes;}
 }
 final Sql sql=new Sql();
 final MemberAuth auth=new MemberAuth(sql,AnalysisFeedback.JSON,"https://fixture.invalid","AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=","");
 final AnalysisJobRepository repo=new AnalysisJobRepository(auth,null);
 Map<String,Object> row(){var i=AnalysisFeedbackTest.input();var wrapper=AnalysisFeedback.JSON.createObjectNode().put("consent_revision",2);wrapper.set("aggregate",AnalysisFeedback.parse(i.json()));var r=new HashMap<String,Object>();r.put("id","fixture-job");r.put("user_id",1L);r.put("from_date",Date.valueOf("2026-11-01"));r.put("to_date",Date.valueOf("2026-11-07"));r.put("input_hash",i.hash());r.put("input_snapshot",wrapper.toString());r.put("consent_version","fixture-notice");r.put("status","QUEUED");r.put("created_at",Timestamp.from(AnalysisFeedbackTest.NOW));return r;}
 @Test void mysqlJsonKeyOrderDoesNotChangeImmutableInput(){var r=row();var wrapper=AnalysisFeedback.parse(r.get("input_snapshot").toString());var original=wrapper.path("aggregate");var reordered=AnalysisFeedback.JSON.createObjectNode();reordered.set("metrics",original.get("metrics"));reordered.set("as_of",original.get("as_of"));reordered.set("to_date",original.get("to_date"));reordered.set("from_date",original.get("from_date"));((com.fasterxml.jackson.databind.node.ObjectNode)wrapper).set("aggregate",reordered);r.put("input_snapshot",wrapper.toString());assertThat(repo.row(r).input()).isEqualTo(AnalysisFeedbackTest.input());}
 @Test void changedInputHashCannotBeReadAsSuccess(){var r=row();r.put("input_hash","0".repeat(64));assertThatThrownBy(()->repo.row(r)).hasMessage("READ_UNCONFIRMED");}
 @Test void missingOrWrongConsentAdmissionMetadataFailsClosed(){var r=row();r.put("input_snapshot",AnalysisFeedbackTest.input().json());assertThatThrownBy(()->repo.row(r)).hasMessage("PROVIDER_FAILED");var wrong=row();var w=AnalysisFeedback.parse(wrong.get("input_snapshot").toString());((com.fasterxml.jackson.databind.node.ObjectNode)w).put("consent_revision",0);wrong.put("input_snapshot",w.toString());assertThatThrownBy(()->repo.row(wrong)).hasMessage("READ_UNCONFIRMED");}
 @Test void periodCannotDifferFromFrozenInput(){var r=row();r.put("from_date",Date.valueOf("2026-10-01"));assertThatThrownBy(()->repo.row(r)).hasMessage("READ_UNCONFIRMED");}
 @Test void readsBindOwnerProviderAndExactModel(){assertThat(repo.get(9,"other-job")).isNull();assertThat(sql.sql).contains("j.user_id=?","j.id=?","j.provider=?","j.model_version=?");assertThat(sql.args).containsExactly(9L,"other-job","OpenAI","gpt-5.6-luna");}
 @Test void insertPreservesPrivateConsentRevisionAndImmutableHash(){var j=new AnalysisJobs.Job("job",1,AnalysisFeedbackTest.input(),new AnalysisJobs.Consent("fixture-notice",8),"QUEUED",null,AnalysisFeedbackTest.NOW,null);repo.insert(j);assertThat(sql.sql).startsWith("INSERT INTO analysis_jobs");assertThat(sql.args[4]).isEqualTo(j.input().hash());assertThat(AnalysisFeedback.parse(sql.args[5].toString()).path("consent_revision").asLong()).isEqualTo(8);assertThat(sql.args).contains("OpenAI","gpt-5.6-luna");}
 @Test void failedGenerationNeverDeletesOldResultsAndSuccessUsesInsert(){var j=new AnalysisJobs.Job("job",1,AnalysisFeedbackTest.input(),new AnalysisJobs.Consent("fixture-notice",8),"RUNNING",null,AnalysisFeedbackTest.NOW,null);repo.finish(j,"FAILED",null,"PROVIDER_FAILED",AnalysisFeedbackTest.NOW);assertThat(sql.sql).startsWith("UPDATE analysis_jobs").doesNotContain("analysis_results","DELETE");repo.finish(j,"SUCCEEDED",AnalysisFeedback.result(j.input(),AnalysisFeedbackTest.plan(),AnalysisFeedbackTest.NOW).toString(),null,AnalysisFeedbackTest.NOW);assertThat(sql.sql).startsWith("INSERT INTO analysis_results").doesNotContain("DUPLICATE","DELETE");}
 @Test void originalIdempotentJobCanBeReadBeforeAnyNewSnapshotOrProvider(){sql.replies.add(List.of(Map.of("body_hash",MemberAuth.hash("fixture-notice:2026-11-01:2026-11-07"),"response","{\"job_id\":\"fixture-job\"}")));sql.replies.add(List.of(row()));assertThat(repo.replay(1,"fixture-notice","2026-11-01","2026-11-07","00000000-0000-0000-0000-000000000001").id()).isEqualTo("fixture-job");assertThat(sql.replies).isEmpty();}
 @Test void reusedKeyWithChangedPeriodIsConflict(){sql.replies.add(List.of(Map.of("body_hash",MemberAuth.hash("fixture-notice:2026-11-01:2026-11-07"),"response","{\"job_id\":\"fixture-job\"}")));assertThatThrownBy(()->repo.replay(1,"fixture-notice","2026-11-02","2026-11-07","00000000-0000-0000-0000-000000000001")).hasMessage("IDEMPOTENCY_CONFLICT");}
 @Test void resultTimestampColumnIsBoundToImmutableResultNotLaterCommitClock(){var j=new AnalysisJobs.Job("job",1,AnalysisFeedbackTest.input(),new AnalysisJobs.Consent("fixture-notice",8),"RUNNING",null,AnalysisFeedbackTest.NOW,null);var result=AnalysisFeedback.result(j.input(),AnalysisFeedbackTest.plan(),AnalysisFeedbackTest.NOW.plusNanos(123456789));repo.finish(j,"SUCCEEDED",result.toString(),null,AnalysisFeedbackTest.NOW.plusSeconds(2));assertThat(result.path("generated_at").asText()).isEqualTo("2026-11-07T00:00:00.123Z");assertThat(sql.args[2]).isEqualTo(Timestamp.from(java.time.Instant.parse(result.path("generated_at").asText())));}
}
