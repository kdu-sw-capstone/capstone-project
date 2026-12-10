package kr.ac.kdu.focurve;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Profile("local-integration")
@ConditionalOnProperty(name="focurve.additional.site-access-release.enabled",havingValue="true")
@RequestMapping("/_operator/site-access-release")
final class LocalSiteAccessReleaseUi extends LocalReviewedReleaseUi {
    static final String BASE="/_operator/site-access-release/";
    static final String SLOT="site-access-release-request.json";
    static final String ACTION="PUBLISH_SITE_ACCESS_RELEASE";
    LocalSiteAccessReleaseUi(MemberAuth auth,AmvpSiteAccessReleaseApi releases,AmvpC2Registry registry,
        @Value("${focurve.additional.site-access-release.inbox:}") String inbox){
        super(auth,releases,registry,inbox,LocalReleasePurpose.SITE_ACCESS,"site-access-release",SLOT);
    }
}
