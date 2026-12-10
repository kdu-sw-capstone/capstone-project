package kr.ac.kdu.focurve;

import java.nio.file.Path;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Profile("local-integration")
@ConditionalOnProperty(name="focurve.additional.replay-release.enabled",havingValue="true")
@RequestMapping("/api/v1/amvp/focus-replay-releases")
final class AmvpFocusReplayReleaseApi extends LocalReviewedReleaseApi {
    AmvpFocusReplayReleaseApi(MemberAuth auth,AmvpC2Registry registry,
        @Value("${focurve.additional.replay-release.manifest}") String manifest,
        @Value("${focurve.additional.replay-release.manifest-sha256}") String pin,
        @Value("${focurve.additional.replay-release.original-enrollment}") String original,
        @Value("${focurve.additional.replay-release.current-extension}") String current,
        @Value("${focurve.additional.replay-release.candidate-zip}") String archive,
        @Value("${focurve.additional.replay-release.output-directory}") String destination) {
        super(auth,registry,new FocusReplayReleaseCandidate(auth,Path.of(manifest),pin,Path.of(original),Path.of(current),Path.of(archive)),Path.of(destination));
    }
    static String requestDigest(UUID operation,String pin){return LocalReleasePurpose.FOCUS_REPLAY.requestDigest(operation,pin);}
}
