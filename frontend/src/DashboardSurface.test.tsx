import {render,screen,fireEvent,cleanup,within} from "@testing-library/react";
import {afterEach,beforeEach,it,expect,vi} from "vitest";
import {readSessionGoal,saveSessionGoal,saveSessionGoalDraft} from './sessionGoalStorage';
import {browserAccountStatus,browserFocusCadence} from './executionWake';
import DashboardSurface from "./DashboardSurface";
vi.mock('./executionWake',()=>({browserFocusCadence:vi.fn(),browserAccountStatus:vi.fn()}));
beforeEach(()=>{vi.mocked(browserFocusCadence).mockResolvedValue(null);});
afterEach(()=>{cleanup();localStorage.clear();vi.resetAllMocks();});
it("unknown summary never becomes zero or fictional session count",()=>{render(<DashboardSurface current={null} loaded={false} summary={null} openFocus={()=>{}} goal={<p>목표 조회 중</p>}/>);expect(screen.getByText("확인 중")).toBeInTheDocument();expect(screen.getAllByText("미확인")).toHaveLength(3);expect(screen.getByText("미수집")).toBeInTheDocument();expect(screen.queryByText("0회")).not.toBeInTheDocument();});
it("existing focus navigation is not a START command and actual counts remain exact",()=>{const open=vi.fn();render(<DashboardSurface current={{execution_status:"STARTING",record_status:"PARTIAL",duration_minutes:25}} loaded summary={{total_access:8,blocked_access:3,repeat_access:2}} completed={12} openFocus={open} goal={<p>목표 미설정</p>}/>);expect(screen.getByText("시작 확인 중")).toBeInTheDocument();expect(screen.getByText("12회")).toBeInTheDocument();expect(screen.getByText("8회")).toBeInTheDocument();fireEvent.click(screen.getByRole("button",{name:"집중 세션 상세"}));expect(open).toHaveBeenCalledTimes(1);expect(screen.queryByRole("button",{name:"집중 시작"})).not.toBeInTheDocument();});

const active={session_id:"session",execution_status:"RUNNING",record_status:"PARTIAL",duration_minutes:25};
const surface=(owner:string,current:NonNullable<React.ComponentProps<typeof DashboardSurface>["current"]>=active)=><DashboardSurface owner={owner} current={current} loaded summary={null}
 openFocus={()=>{}} goal={<p>하루 목표</p>}/>;

it("shows the active session goal without borrowing an account's draft or another session's goal",()=>{
 saveSessionGoal("A","session","보고서 검토");
 saveSessionGoalDraft("B","다음 목표 초안");
 const page=render(surface("A"));
 expect(screen.getByText("보고서 검토")).toBeInTheDocument();
 page.rerender(surface("B"));
 expect(screen.getByText("목표 미설정")).toBeInTheDocument();
 expect(screen.queryByText("보고서 검토")).toBeNull();
 expect(screen.queryByText("다음 목표 초안")).toBeNull();
});

it("shows the original goal in a later round only when Chrome confirms the same current session",async()=>{
 const current={...active,execution_mode:"COORDINATED",executor_id:"installed"};
 saveSessionGoal("A","first","반복 집중 목표");
 vi.mocked(browserFocusCadence).mockResolvedValue({session_id:"session",goal_session_id:"first",phase:"FOCUS",index:2,cycles:2,due_at:null,rest_minutes:5});
 const page=render(surface("A",current));
 await screen.findByText("반복 집중 목표");
 expect(browserFocusCadence).toHaveBeenCalledWith("A","installed");
 page.rerender(surface("A",{...current,session_id:"different"}));
 expect(screen.queryByText("반복 집중 목표")).toBeNull();
 expect(screen.getByText("목표 미설정")).toBeInTheDocument();
});

it("records the original goal for a later basic round so focus statistics can read it",async()=>{
 saveSessionGoal("A","first","반복 집중 목표");
 vi.mocked(browserFocusCadence).mockResolvedValue({session_id:"session",goal_session_id:"first",phase:"FOCUS",index:2,cycles:2,due_at:null,rest_minutes:1});
 render(surface("A",{...active,executor_id:"installed"}));
 await screen.findByText("반복 집중 목표");
 expect(readSessionGoal("A","session")).toBe("반복 집중 목표");
});

it("binds a goal selected before a popup start on the matching installation",async()=>{
 saveSessionGoalDraft("A","선택한 집중 목표");
 const current={...active,executor_id:"installed",started_at:new Date(Date.now()+1000).toISOString()};
 vi.mocked(browserAccountStatus).mockResolvedValue({linked:true,executor_id:"installed"});
 render(surface("A",current));
 expect(await screen.findByText("선택한 집중 목표")).toBeInTheDocument();
});

it("reads the selected goal when the cadence check fails but the installation is confirmed",async()=>{
 saveSessionGoalDraft("A","이번 집중 목표 확인");
 vi.mocked(browserFocusCadence).mockRejectedValue(new Error("cadence temporarily unavailable"));
 vi.mocked(browserAccountStatus).mockResolvedValue({linked:true,executor_id:"installed"});
 render(surface("A",{...active,execution_mode:"COORDINATED",executor_id:"installed",
  started_at:new Date(Date.now()+1000).toISOString()}));
 expect(await screen.findByText("이번 집중 목표 확인")).toBeInTheDocument();
});

it("keeps the same card, controls and protection row across focus transitions",()=>{
 saveSessionGoal("A","session","테스트 시작");
 const session={...active,started_at:"2026-11-23T15:34:00Z",planned_end_at:"2026-11-23T15:59:00Z"};
 const page=render(<DashboardSurface owner="A" current={null} loaded summary={null} openFocus={()=>{}} goal={<p>하루 목표</p>}/>);
 const card=screen.getByRole("region",{name:"현재 집중과 오늘의 성과"});
 const action=within(card).getByRole("button",{name:"집중 세션으로"});
 const details=within(card).getByRole("button",{name:"집중 세션 상세"});
 const policy=within(card).getByText("시작 예정 보호 설정");
 page.rerender(surface("A",session));
 expect(within(card).getByRole("button",{name:"집중 세션으로"})).toBe(action);
 expect(within(card).getByRole("button",{name:"집중 세션 상세"})).toBe(details);
 expect(within(card).getByText("남은 집중 시간")).toBe(policy);
 expect(within(card).getByRole("heading",{name:"테스트 시작"})).toBeInTheDocument();
 expect(within(card).getByText("집중 중", {exact:true})).toBeInTheDocument();
 expect(within(card).queryByRole("button",{name:"세션 관리"})).not.toBeInTheDocument();
 expect(within(card).queryByText("이번 세션")).toBeNull();
 expect(card.querySelector(".dashboard-focus-meta time")).toBeNull();
 expect(within(card).queryByRole("timer")).toBeNull();
 expect(card).not.toHaveTextContent(/\d+:\d+:\d+|설정 시간|남은 시간/);
 page.rerender(surface("A",{...session,execution_status:"PAUSED"}));
 expect(within(card).getByText("집중 전용 제한 해제 · 상시 차단 유지")).toBeInTheDocument();
 expect(within(card).getByRole("heading",{name:"테스트 시작"})).toBeInTheDocument();
});

it("shows the running deadline and replaces zero with an end confirmation state",()=>{
 const props={loaded:true,summary:null,openFocus:vi.fn(),goal:null};
 const current={execution_status:"RUNNING",duration_minutes:25,record_status:"PENDING",planned_end_at:new Date(Date.now()+120000).toISOString()};
 const {rerender}=render(<DashboardSurface {...props} current={current}/>);
 expect(screen.getByText("02:00 남음")).toBeVisible();
 rerender(<DashboardSurface {...props} current={{...current,planned_end_at:new Date(Date.now()-1000).toISOString()}}/>);
 expect(screen.getByText("종료 상태 확인 중")).toBeVisible();
});
