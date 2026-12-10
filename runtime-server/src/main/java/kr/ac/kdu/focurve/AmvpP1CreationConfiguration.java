package kr.ac.kdu.focurve;
import java.time.Clock;import java.util.UUID;import jakarta.servlet.http.HttpServletRequest;import org.springframework.boot.autoconfigure.AutoConfiguration;import org.springframework.boot.autoconfigure.condition.*;import org.springframework.context.annotation.*;import org.springframework.transaction.PlatformTransactionManager;
/** DRAFT_NOT_ADOPTED internal composition. No public create Wire, issuer/key,
 * protected settings, TTL/retention or qualification implementation is supplied.
 * Missing switch/qualified source/Clock denies supply. The creation caller also requires C2.
 */
@AutoConfiguration(after=AmvpC2RuntimeConfiguration.class)
@Profile("member-runtime | local-integration")
@ConditionalOnProperty(name="focurve.additional.p1-policy-grants.enabled",havingValue="true")
@ConditionalOnBean({MemberAuth.class,PlatformTransactionManager.class,Clock.class,AmvpP1PolicySource.Qualification.class})
class AmvpP1CreationConfiguration {
 @Bean @ConditionalOnMissingBean(AmvpP1PolicySource.class) AmvpP1PolicySource amvpP1PolicySource(MemberAuth auth,PlatformTransactionManager manager,Clock clock,AmvpP1PolicySource.Qualification qualification){return new AmvpP1PolicySource(auth,manager,clock,qualification);}
 @Bean @ConditionalOnBean(AmvpC2Registry.class) @ConditionalOnMissingBean(Creator.class) Creator amvpP1Creator(AmvpP1PolicySource source,AmvpC2Registry registry){return new Creator(source,registry);}
 static final class Creator {private final AmvpP1PolicySource source;private final AmvpC2Registry registry;Creator(AmvpP1PolicySource s,AmvpC2Registry r){source=s;registry=r;}
  AmvpP1ServerConnection.ApprovedPreparation create(HttpServletRequest request,UUID grant,AmvpP1PolicySource.Intent intent){Object handle=source.issue(request,grant,intent);return source.create(request,handle,intent,registry);}
 }
}
