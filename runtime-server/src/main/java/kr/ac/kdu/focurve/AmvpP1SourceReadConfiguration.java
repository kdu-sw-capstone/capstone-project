package kr.ac.kdu.focurve;
import java.time.Clock;
import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.autoconfigure.condition.*;
import org.springframework.context.annotation.*;
import org.springframework.transaction.PlatformTransactionManager;
/** Inactive supply of the existing read-only endpoint's actual dispatch.
 * Agreement remains an independent REQUIRED source with no default Bean.
 * No writer policy, creation handle, credential, Clock default or route change.
 */
@AutoConfiguration
@Profile("member-runtime | local-integration")
@ConditionalOnProperty(name="focurve.additional.p1-source-read.enabled",havingValue="true")
@ConditionalOnBean({MemberAuth.class,PlatformTransactionManager.class,Clock.class})
@ConditionalOnMissingBean(AmvpP1SourceDispatch.class)
class AmvpP1SourceReadConfiguration {
 @Bean AmvpP1SourceDispatch amvpP1ReadSource(MemberAuth auth,PlatformTransactionManager manager,Clock clock){
  var repository=new AmvpP1JdbcRepository(auth.db,manager,auth.json);
  var connection=new AmvpP1ServerConnection(auth,new MemberAccounts(auth),repository,clock,
    (handle,identity)->{throw new AmvpP1Preparation.Rejected("POLICY_NOT_VERIFIED");});
  return new AmvpP1SourceDispatch(auth,connection);
 }
}
