import type {ApprovedAnalysisNotice} from "./AnalysisConsent";
import {analysisNoticeWithCurrentLocation} from "./analysisDeployment";

export default function SignupAnalysisChoice({notice}:{notice?:ApprovedAnalysisNotice}){
  if(!notice)return null;
  return <div className="signup-terms">
    <label><input type="checkbox" name="analysis_consent"/> AI 집중 피드백 자동 생성에 동의합니다 (선택)</label>
    <p className="signup-helper">{analysisNoticeWithCurrentLocation(notice.text)}</p>
  </div>;
}

export function signupAnalysisSelection(form:FormData,notice?:ApprovedAnalysisNotice){
  return notice&&form.get("analysis_consent")==="on"?{analysis_notice_version:notice.version}:{};
}
