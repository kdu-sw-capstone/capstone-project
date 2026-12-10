import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen,waitFor,within,act} from "@testing-library/react";
import Panel from "./AnalysisFeedbackPanel";
import StatisticsPage from "./StatisticsPage";
import {request,ApiError} from "./api";
import fixtureText from "./fixtures/analysisFeedbackStored.mock.json?raw";
vi.mock("./api",async original=>({...await original<typeof import("./api")>(),request:vi.fn()}));
const get=vi.mocked(request),from="2026-11-10",to="2026-11-16",saved={...JSON.parse(fixtureText).job,from_date:from,to_date:to},consent={accepted:true,notice_version:"fixture",provider_configured:true};
beforeEach(()=>{get.mockReset();get.mockImplementation(async p=>p==="/analysis-consent"?consent:{items:[saved]});});afterEach(()=>{cleanup();vi.restoreAllMocks()});
const host=(navigate=vi.fn())=><Panel owner="A" from={from} to={to} entry="statistics" onNavigate={navigate}/>;
async function introduction(){fireEvent.click(screen.getByRole("button",{name:"AI 집중 피드백"}));return screen.findByRole("dialog",{name:"AI 집중 피드백"});}
it("통계 진입과 취소는 조회·생성을 시작하지 않고 원래 버튼으로 돌아간다",async()=>{render(host());const trigger=screen.getByRole("button",{name:"AI 집중 피드백"});trigger.focus();const dialog=await introduction();expect(within(dialog).getByText(new RegExp(from))).toBeVisible();expect(get).not.toHaveBeenCalled();fireEvent.click(within(dialog).getByRole("button",{name:"취소"}));expect(screen.queryByRole("dialog")).not.toBeInTheDocument();await waitFor(()=>expect(trigger).toHaveFocus());expect(get).not.toHaveBeenCalled();});
it("전송 항목·동의는 기존 설정으로만 이동하고 동의를 생성하지 않는다",async()=>{const navigate=vi.fn();render(host(navigate));const d=await introduction();fireEvent.click(within(d).getByText("전송 항목·동의"));expect(navigate).toHaveBeenCalledWith("SETTING-01");expect(get).not.toHaveBeenCalled();expect(screen.queryByRole("dialog")).not.toBeInTheDocument();});
it.each(["이전 결과","근거와 결과 보기"])("%s는 같은 기간의 기존 패널 GET만 실행한다",async label=>{render(host());const d=await introduction();fireEvent.click(within(d).getByRole("button",{name:label}));const panel=await screen.findByRole("dialog",{name:"AI 집중 피드백"});expect(panel).toHaveClass("analysis-feedback-panel");await within(panel).findByText(/전체 접근은 0회/);expect(get.mock.calls.map(x=>x[0]).sort()).toEqual(["/analysis-consent",`/analysis-jobs?from_date=${from}&to_date=${to}`].sort());expect(get.mock.calls.every(x=>x[1]==="GET")).toBe(true);});
it("기간·owner가 바뀌면 열린 안내와 이전 결과 문맥을 폐기한다",async()=>{const v=render(host());await introduction();v.rerender(<Panel owner="B" from={from} to={to} entry="statistics" onNavigate={()=>{}}/>);expect(screen.queryByRole("dialog")).not.toBeInTheDocument();await introduction();v.rerender(<Panel owner="B" from="2026-11-11" to={to} entry="statistics" onNavigate={()=>{}}/>);expect(screen.queryByRole("dialog")).not.toBeInTheDocument();expect(get).not.toHaveBeenCalled();});
it("닫은 패널의 늦은 401을 격리하고 현재 401은 인증 만료로 전달한다",async()=>{
 const pending:Array<(error:unknown)=>void>=[];
 const expired=vi.fn();
 window.addEventListener("focurve:authentication-expired",expired);
 try{
  get.mockImplementation(p=>p==="/analysis-consent"?Promise.resolve(consent):new Promise((_,reject)=>pending.push(reject)));
  render(host());
  let dialog=await introduction();
  fireEvent.click(within(dialog).getByText("이전 결과"));
  const panel=await screen.findByRole("dialog",{name:"AI 집중 피드백"});
  await waitFor(()=>expect(pending).toHaveLength(1));
  fireEvent.click(within(panel).getByRole("button",{name:"AI 집중 피드백"}));
  await act(async()=>pending[0](new ApiError("UNAUTHENTICATED",401)));
  expect(expired).not.toHaveBeenCalled();
  dialog=await introduction();
  fireEvent.click(within(dialog).getByText("이전 결과"));
  await waitFor(()=>expect(pending).toHaveLength(2));
  await act(async()=>pending[1](new ApiError("UNAUTHENTICATED",401)));
  expect(expired).toHaveBeenCalledTimes(1);
  expect(await screen.findByRole("alert")).toHaveTextContent("인증이 만료");
  expect(screen.queryByText(/전체 접근은 0회/)).not.toBeInTheDocument();
 }finally{
  window.removeEventListener("focurve:authentication-expired",expired);
 }
});
it("통계에서 선택한 기간으로 연결하고 다른 통계 조회는 재시작하지 않는다",async()=>{get.mockImplementation(async p=>p.startsWith("/access-events?")||p.startsWith("/sessions?")||p.startsWith("/sites?")?{items:[],next_cursor:null}:p==="/extension-installations"?[]:p.startsWith("/statistics/targets")?{items:[],has_more:false,next_cursor:null}:p.startsWith("/statistics/hourly")?Array(24).fill({quality:"NO_DATA"}):p.startsWith("/amvp/")?{scope:"ACCOUNT_TOTAL",quota_debit:false,aggregation:"SUM_OF_DEVICE_USAGE",from_date:from,to_date:to,browser_ms:null,focus_ms:null,repeat_count:null,repeat_ratio:null,quality:"NOT_COLLECTED",as_of:"2026-11-16T00:00:00.000Z"}:{quality:"NO_DATA"});render(<StatisticsPage owner="A" initialRange={{from,to}} records={()=>{}} settings={()=>{}} quotaSettings={()=>{}}/>);await waitFor(()=>expect(get.mock.calls.length).toBeGreaterThanOrEqual(4));expect(screen.queryByRole("button",{name:"AI 집중 피드백"})).not.toBeInTheDocument();expect(screen.queryByRole("button",{name:"행동 변화와 이용시간"})).not.toBeInTheDocument();expect(get.mock.calls.every(c=>!c[0].startsWith("/analysis"))).toBe(true);});
