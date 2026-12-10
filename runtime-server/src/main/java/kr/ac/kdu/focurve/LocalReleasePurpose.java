package kr.ac.kdu.focurve;

import java.util.Map;
import java.util.UUID;

/** Each grant, public request, and seal belongs to one purpose. */
enum LocalReleasePurpose {
    FOCUS_REPLAY(AmvpC2Registry.Action.PUBLISH_FOCUS_REPLAY_RELEASE,"FOCURVE_FOCUS_REPLAY","FoCurve local replay publication event key v1"),
    SITE_ACCESS(AmvpC2Registry.Action.PUBLISH_SITE_ACCESS_RELEASE,"FOCURVE_SITE_ACCESS","FoCurve local site access publication event key v1");

    final AmvpC2Registry.Action action;
    final String candidateContract,eventContract,sealLabel;
    LocalReleasePurpose(AmvpC2Registry.Action action,String contract,String sealLabel){
        this.action=action;this.candidateContract=contract+"_CANDIDATE_1";this.eventContract=contract+"_RELEASE_1";this.sealLabel=sealLabel;
    }
    String requestDigest(UUID operation,String pin){
        return MemberAuth.hash("{\"action\":\""+action.name()+"\",\"manifest_sha256\":\""+pin+"\",\"operation_id\":\""+operation+"\"}");
    }
    AmvpC2Registry.Writer authorize(AmvpC2Registry registry,Object request,UUID operation,String pin){
        return this==FOCUS_REPLAY?registry.authorizeReplayRelease(request,operation,pin):registry.authorizeSiteAccessRelease(request,operation,pin);
    }
    Map<String,String> window(AmvpC2Registry registry,long user,UUID operation,String pin,String credential){
        return this==FOCUS_REPLAY?registry.replayReleaseWindow(user,operation,pin,credential):registry.siteAccessReleaseWindow(user,operation,pin,credential);
    }
}
