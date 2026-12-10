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
@ConditionalOnProperty(name="focurve.additional.site-access-release.enabled",havingValue="true")
@RequestMapping("/api/v1/amvp/site-access-releases")
final class AmvpSiteAccessReleaseApi extends LocalReviewedReleaseApi {
    AmvpSiteAccessReleaseApi(MemberAuth auth,AmvpC2Registry registry,
        @Value("${focurve.additional.site-access-release.manifest}") String manifest,
        @Value("${focurve.additional.site-access-release.manifest-sha256}") String pin,
        @Value("${focurve.additional.site-access-release.original-enrollment}") String original,
        @Value("${focurve.additional.site-access-release.current-extension}") String current,
        @Value("${focurve.additional.site-access-release.candidate-zip}") String archive,
        @Value("${focurve.additional.site-access-release.output-directory}") String destination,
        @Value("${focurve.additional.site-access-release.predecessor-publication}") String predecessor,
        @Value("${focurve.additional.site-access-release.predecessor-publication-sha256}") String previousPin) {
        super(auth,registry,new FocusReplayReleaseCandidate(auth,Path.of(manifest),pin,Path.of(original),Path.of(current),Path.of(archive),Path.of(predecessor),previousPin),Path.of(destination));
    }
    static String requestDigest(UUID operation,String pin){return LocalReleasePurpose.SITE_ACCESS.requestDigest(operation,pin);}
}
