import fixtureText from "./fixtures/analysisFeedbackStored.mock.json?raw";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import Panel from "./AnalysisFeedbackPanel";
import MemberApp from "./MemberApp";
import {request} from "./api";
vi.mock("./api",async original=>({...await original<typeof import("./api")>(),request:vi.fn()}));
vi.mock("./DailyFocusGoal",()=>({default:()=>null}));
vi.mock("./HourlyAccessPattern",()=>({default:()=>null}));
vi.mock("./BrowserUsageStatistics",()=>({default:()=>null}));
vi.mock("./Settings",()=>({default:()=> <h3>설정 연결 대상</h3>}));
vi.mock("./BehaviorRecords",()=>({AccessRecords:({initialRange}:{initialRange:{from:string;to:string}})=><section aria-label="행동 기록 연결 대상"><h3>행동 기록 연결 대상</h3><p>{initialRange.from} ~ {initialRange.to}</p></section>}));
// Produced by the real Server source/bridge/repository/worker code with SQL/model doubles.
const evidence=JSON.parse(fixtureText);
const saved=evidence.job,get=vi.mocked(request),consent={accepted:true,notice_version:"fixture-notice",provider_configured:true};
beforeEach(()=>{window.history.replaceState(null,"","/");get.mockReset();vi.useFakeTimers({toFake:["Date"]});vi.setSystemTime(new Date("2026-11-07T12:00:00Z"));get.mockImplementation(async path=>{
 if(path==="/auth/me")return {user_id:"1",display_name:"모의 검증",providers:["EMAIL"]};
 if(path==="/analysis-consent")return consent;
 if(path.startsWith("/analysis-jobs"))return {items:[saved],next_cursor:null,has_more:false};
 if(path==="/dashboard")return {current_session:null,recent_sessions:[],recent_access:[],summary:{quality:"NO_DATA"}};
 if(path==="/extension-installations")return [];
 if(path.startsWith("/sites")||path.startsWith("/statistics/targets"))return {items:[],next_cursor:null,has_more:false};
 if(path.startsWith("/statistics"))return {quality:"NO_DATA"};
 throw Error("Unexpected fixture request: "+path);
});});
afterEach(()=>{cleanup();vi.useRealTimers();window.history.replaceState(null,"","/");});
it("does not fetch on launcher render; opens the source panel with GET only and Esc restores focus",async()=>{
 render(<Panel owner="1" from="2026-11-07" to="2026-11-07" onNavigate={()=>{}}/>);expect(get).not.toHaveBeenCalled();const launch=screen.getByText("AI 피드백 보기");fireEvent.click(launch);const dialog=await screen.findByRole("dialog",{name:"AI 집중 피드백"});await within(dialog).findByText(/전체 접근은 0회/);expect(evidence.evidence_kind).toBe("MOCK_ONLY_NOT_MODEL_ANALYSIS");expect(get.mock.calls.every(c=>c[1]==="GET")).toBe(true);expect(dialog).toHaveFocus();fireEvent.keyDown(window,{key:"Escape"});expect(screen.queryByRole("dialog")).not.toBeInTheDocument();await waitFor(()=>expect(launch).toHaveFocus());
});
it("shows the dashboard suggestion and opens statistics without generation or reload controls",async()=>{
 render(<MemberApp/>);
 fireEvent.click(await screen.findByRole("button",{name:"AI 피드백 보기"}));
 const dialog=await screen.findByRole("dialog");
 await within(dialog).findByRole("heading",{name:/30분 동안 집중했어요/});
 expect(within(dialog).queryByRole("button",{name:"새 피드백 생성"})).not.toBeInTheDocument();
 expect(within(dialog).queryByText("분석 정보 · 다시 조회")).not.toBeInTheDocument();
 fireEvent.click(within(dialog).getByRole("button",{name:"통계 열기"}));
 await screen.findByRole("heading",{name:"통계 분석"});
 expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
 expect(get.mock.calls.some(c=>c[1]==="POST"||c[1]==="PUT")).toBe(false);
});
it("owner change closes the old panel and never displays the prior owner's saved result",async()=>{get.mockImplementation(async path=>path==="/analysis-consent"?consent:{items:[]});const view=render(<Panel owner="1" from="2026-11-07" to="2026-11-07" onNavigate={()=>{}}/>);fireEvent.click(screen.getByText("AI 피드백 보기"));await screen.findByRole("dialog");view.rerender(<Panel owner="2" from="2026-11-07" to="2026-11-07" onNavigate={()=>{}}/>);expect(screen.queryByRole("dialog")).not.toBeInTheDocument();expect(screen.queryByText(/전체 접근은 0회/)).not.toBeInTheDocument();});
