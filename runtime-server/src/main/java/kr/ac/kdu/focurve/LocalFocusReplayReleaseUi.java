package kr.ac.kdu.focurve;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Profile("local-integration")
@ConditionalOnProperty(name="focurve.additional.replay-release.enabled",havingValue="true")
@RequestMapping("/_operator/focus-replay-release")
final class LocalFocusReplayReleaseUi extends LocalReviewedReleaseUi {
    static final String BASE="/_operator/focus-replay-release/";
    static final String SLOT="replay-release-request.json";
    static final String ACTION="PUBLISH_FOCUS_REPLAY_RELEASE";
    LocalFocusReplayReleaseUi(MemberAuth auth,AmvpFocusReplayReleaseApi releases,AmvpC2Registry registry,
        @Value("${focurve.additional.replay-release.inbox:}") String inbox){
        super(auth,releases,registry,inbox,LocalReleasePurpose.FOCUS_REPLAY,"focus-replay-release",SLOT);
    }
}
