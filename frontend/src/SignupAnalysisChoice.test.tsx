import {cleanup,fireEvent,render,screen} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import SignupAnalysisChoice,{signupAnalysisSelection} from "./SignupAnalysisChoice";

afterEach(cleanup);

it("does not send an analysis notice version until a signup user opts in",()=>{
  const notice={version:"automatic-v2",text:"전송되는 집계값과 자동 생성 안내"};
  const submitted=vi.fn();
  render(<form onSubmit={e=>{
    e.preventDefault();
    submitted(signupAnalysisSelection(new FormData(e.currentTarget),notice));
  }}><SignupAnalysisChoice notice={notice}/><button>가입</button></form>);
  const choice=screen.getByRole("checkbox",{name:/자동 생성에 동의/});
  expect(choice).not.toBeChecked();
  expect(choice).not.toBeRequired();
  expect(screen.getByText(notice.text)).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:"가입"}));
  fireEvent.click(choice);
  fireEvent.click(screen.getByRole("button",{name:"가입"}));
  expect(submitted.mock.calls).toEqual([[{}],[{analysis_notice_version:notice.version}]]);
});

it("updates the dashboard location without altering the approved transmission details or version",()=>{
  const originalLocation="통계 분석 화면을 열면 선택한 기간의 집중 기록이 충분할 때 AI 집중 피드백을 자동으로 생성합니다.";
  const transmission=" 분석 기간과 집계값을 OpenAI에 전송합니다.";
  const notice={version:"2026-12-03-v2",text:originalLocation+transmission};
  render(<SignupAnalysisChoice notice={notice}/>);
  const corrected="대시보드의 ‘AI 피드백 보기’를 열면 선택한 기간의 집중 기록이 충분할 때 AI 집중 피드백이 자동으로 생성됩니다.";
  expect(screen.getByText(corrected+transmission)).toBeVisible();
  expect(screen.queryByText(originalLocation+transmission)).not.toBeInTheDocument();
  const form=new FormData();
  form.set("analysis_consent","on");
  expect(signupAnalysisSelection(form,notice)).toEqual({analysis_notice_version:notice.version});
});
