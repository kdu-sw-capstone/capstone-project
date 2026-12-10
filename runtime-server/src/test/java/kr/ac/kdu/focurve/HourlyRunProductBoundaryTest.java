package kr.ac.kdu.focurve;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import java.util.*;import java.util.concurrent.atomic.AtomicInteger;
import static org.assertj.core.api.Assertions.*;
class HourlyRunProductBoundaryTest {
 @Test void authenticationFailureStopsBeforeEitherEventOrRunQuery(){
  var reads=new AtomicInteger();var db=new JdbcTemplate(){@Override public List<Map<String,Object>> queryForList(String sql,Object...args){reads.incrementAndGet();throw new AssertionError("Unauthenticated read");}};
  var json=new ObjectMapper();var auth=new MemberAuth(db,json,"https://synthetic.invalid",Base64.getEncoder().encodeToString(new byte[32]),""){@Override Identity identity(HttpServletRequest request,boolean mutation){throw new Failure(401,"UNAUTHENTICATED");}};
  var execution=new MemberExecution(auth,json);var read=new MemberReadModel(auth,execution);var api=new MemberHourlyStatisticsApi(auth,read,new MemberHourlyRunRouteTest.MemoryTx());
  var response=api.get(new MockHttpServletRequest());assertThat(response.getStatusCode().value()).isEqualTo(401);assertThat(response.getHeaders().getCacheControl()).isEqualTo("no-store");assertThat(reads.get()).isZero();
 }
 @Test void bothReadSourcesShareTheOriginalRepeatableReadTransactionAndOwner(){
  var fixture=new MemberHourlyRunRouteTest();var reads=new AtomicInteger();var rows=fixture.new Rows(){@Override public List<Map<String,Object>> queryForList(String sql,Object...args){assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isTrue();assertThat(TransactionSynchronizationManager.getCurrentTransactionIsolationLevel()).isEqualTo(TransactionDefinition.ISOLATION_REPEATABLE_READ);reads.incrementAndGet();return super.queryForList(sql,args);}};
  var response=fixture.query(rows,"E");assertThat(response.getStatusCode().value()).isEqualTo(200);assertThat(reads.get()).isEqualTo(3);assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
 }
}
