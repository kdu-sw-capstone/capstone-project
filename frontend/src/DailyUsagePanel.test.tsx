import {act,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {beforeEach,expect,it,vi} from "vitest";
import DailyUsagePanel from "./DailyUsagePanel";
import {dailyUsage,type DailyUsage} from "./dailyUsageApi";
import type {ConfigRecord} from "./additionalConfigApi";
import {listSiteTimeDeletions} from "./additionalConfigApi";
import {ApiError} from "./api";
import {browserDailyQuotas} from "./executionWake";
import {kstToday} from "./siteUsagePeriodApi";
vi.mock("./dailyUsageApi",()=>({dailyUsage:vi.fn()}));
vi.mock("./additionalConfigApi",()=>({listSiteTimeDeletions:vi.fn()}));
vi.mock("./executionWake",()=>({browserDailyQuotas:vi.fn()}));
const executor="00000000-0000-4000-8000-000000000001",policy="00000000-0000-4000-8000-000000000002";
const row:ConfigRecord={config_id:policy,executor_id:executor,version:1,value:{kind:"SITE_TIME",scope:{host:"example.org"}},deleted_at:null,saved_state:"SAVED",runtime_apply_state:"PENDING",saved_runtime_revision:1,applied_runtime_revision:null,next_focus_revision:1,updated_at:"2026-10-29T00:00:00.000Z"};
const value:DailyUsage={policy_id:policy,executor_id:executor,day_start_at:"2026-10-29T00:00:00.000Z",day_end_at:"2026-10-30T00:00:00.000Z",timezone:"UTC",timezone_version:1,day_kind:"NORMAL",confirmed_ms:5000,budget_carry_debit_ms:7000,daily_limit_ms:60000,remaining_ms:null,active_reasons:[],enforcement_state:"UNKNOWN",next_usable_at:null,next_usable_status:"UNKNOWN",quality:"PARTIAL",as_of:"2026-10-29T00:00:05.000Z"};
beforeEach(()=>{vi.mocked(dailyUsage).mockReset();vi.mocked(listSiteTimeDeletions).mockReset().mockResolvedValue([]);vi.mocked(browserDailyQuotas).mockReset().mockResolvedValue(null);});
it.each([["usage",false],["usage",true],["history",false],["history",true]] as const)("expires authentication only for the current %s read (retired=%s)",async(kind,retired)=>{
 let reject!:(error:unknown)=>void;const pending=new Promise<never>((_,r)=>{reject=r;});const expired=vi.fn();window.addEventListener("focurve:authentication-expired",expired);
 try{vi.mocked(dailyUsage).mockReturnValue(pending);vi.mocked(listSiteTimeDeletions).mockReturnValue(pending);
  const view=render(<DailyUsagePanel executor={executor} records={kind==="usage"?[row]:[]}/>);if(kind==="history")fireEvent.click(screen.getByLabelText("삭제한 사이트 정책도 조회"));
  if(retired)view.unmount();await act(async()=>reject(new ApiError("UNAUTHENTICATED",401)));expect(expired).toHaveBeenCalledTimes(retired?0:1);
 }finally{window.removeEventListener("focurve:authentication-expired",expired);}
});
it("discovers deleted policy usage after reentry without keeping a browser reference",async()=>{
 const deleted={...row,version:2,deleted_at:"2026-10-30T00:00:00.000Z"};vi.mocked(listSiteTimeDeletions).mockResolvedValue([deleted]);vi.mocked(dailyUsage).mockResolvedValue(value);
 const first=render(<DailyUsagePanel executor={executor} records={[]}/>);expect(dailyUsage).not.toHaveBeenCalled();
 fireEvent.click(screen.getByLabelText("삭제한 사이트 정책도 조회"));await screen.findByText(/삭제된 정책의 과거 기록/);await screen.findByText("0분 5초");expect(screen.getByRole("option",{name:/삭제됨/})).toBeInTheDocument();
 first.unmount();render(<DailyUsagePanel executor={executor} records={[]}/>);fireEvent.click(screen.getByLabelText("삭제한 사이트 정책도 조회"));await screen.findByText("0분 5초");expect(listSiteTimeDeletions).toHaveBeenCalledTimes(2);expect(screen.getByText(/실제 제한: 미확인/)).toBeInTheDocument();
});
it("clears a historical success on listing failure and lets the user retry read-only",async()=>{
 vi.mocked(listSiteTimeDeletions).mockResolvedValueOnce([{...row,deleted_at:"2026-10-30T00:00:00.000Z"}]).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce([{...row,deleted_at:"2026-10-30T00:00:00.000Z"}]);vi.mocked(dailyUsage).mockResolvedValue(value);
 render(<DailyUsagePanel executor={executor} records={[]}/>);fireEvent.click(screen.getByLabelText("삭제한 사이트 정책도 조회"));await screen.findByText("0분 5초");fireEvent.click(screen.getByText("일일 기록 다시 조회"));await screen.findByRole("alert");expect(screen.queryByText("0분 5초")).not.toBeInTheDocument();fireEvent.click(screen.getByText("일일 기록 다시 조회"));await screen.findByText("0분 5초");
});
it("discards an old installation's delayed deleted-policy list",async()=>{
 let resolve!:(r:ConfigRecord[])=>void;vi.mocked(listSiteTimeDeletions).mockImplementationOnce(()=>new Promise(r=>{resolve=r;})).mockResolvedValue([]);
 const view=render(<DailyUsagePanel executor={executor} records={[]}/>);fireEvent.click(screen.getByLabelText("삭제한 사이트 정책도 조회"));await waitFor(()=>expect(listSiteTimeDeletions).toHaveBeenCalledOnce());view.rerender(<DailyUsagePanel executor={policy} records={[]}/>);await act(async()=>resolve([{...row,deleted_at:"2026-10-30T00:00:00.000Z"}]));expect(dailyUsage).not.toHaveBeenCalled();expect(screen.queryByRole("option",{name:/삭제됨/})).not.toBeInTheDocument();
});
it("does not query guest, foreign-installation or absent policies",()=>{
 const view=render(<DailyUsagePanel executor={executor} records={[]}/>);expect(screen.getByText("저장된 사이트 시간 정책이 없습니다.")).toBeInTheDocument();
 view.rerender(<DailyUsagePanel executor={executor} records={[{...row,executor_id:policy}]}/>);expect(dailyUsage).not.toHaveBeenCalled();
});
it("displays actual confirmed prefix and carry without computing a live remaining quota",async()=>{
 vi.mocked(dailyUsage).mockResolvedValue(value);render(<DailyUsagePanel executor={executor} records={[row]}/>);
 expect(await screen.findByText("0분 5초")).toBeInTheDocument();expect(screen.getByText("0분 7초")).toBeInTheDocument();expect(screen.queryByText("0분 48초")).not.toBeInTheDocument();expect(screen.getByText(/실제 제한: 미확인/)).toBeInTheDocument();
});
it("missing or unconfirmed data stays unknown and explicit retry is read-only",async()=>{
 vi.mocked(dailyUsage).mockRejectedValueOnce(new ApiError("RESOURCE_NOT_FOUND",404)).mockResolvedValueOnce(value);render(<DailyUsagePanel executor={executor} records={[row]}/>);
 expect(await screen.findByRole("alert")).toHaveTextContent("사용량 0 또는 이용 가능 상태를 뜻하지 않습니다");fireEvent.click(screen.getByRole("button",{name:"일일 기록 다시 조회"}));expect(await screen.findByText("0분 5초")).toBeInTheDocument();
});
it("discards delayed data from the previous installation",async()=>{
 let resolve!:(v:DailyUsage)=>void;vi.mocked(dailyUsage).mockImplementationOnce(()=>new Promise(r=>{resolve=r;})).mockRejectedValueOnce(new ApiError("CAPABILITY_NOT_VERIFIED",503));
 const view=render(<DailyUsagePanel executor={executor} records={[row]}/>);view.rerender(<DailyUsagePanel executor={policy} records={[{...row,executor_id:policy}]}/>);expect(await screen.findByRole("alert")).toBeInTheDocument();await act(async()=>resolve(value));expect(screen.queryByText("0분 5초")).not.toBeInTheDocument();
});
it("invalidates the displayed snapshot when the policy version changes",async()=>{
 vi.mocked(dailyUsage).mockResolvedValueOnce(value).mockImplementationOnce(()=>new Promise(()=>{}));const view=render(<DailyUsagePanel executor={executor} records={[row]}/>);await screen.findByText("0분 5초");view.rerender(<DailyUsagePanel executor={executor} records={[{...row,version:2,saved_runtime_revision:2}]}/>);expect(screen.queryByText("0분 5초")).not.toBeInTheDocument();await waitFor(()=>expect(dailyUsage).toHaveBeenCalledTimes(2));
});
it("shows the current Chrome quota when independent server history is missing",async()=>{
 const bound={...row,value:{...row.value,enabled:true,daily_limit_ms:60000}};
 vi.mocked(dailyUsage).mockRejectedValue(new ApiError("RESOURCE_NOT_FOUND",404));
 vi.mocked(browserDailyQuotas).mockResolvedValue([{policy_id:policy,version:1,date:kstToday(),timezone:"Asia/Seoul",used_ms:62000,daily_limit_ms:60000,remaining_ms:0,blocked:true}]);
 const view=render(<DailyUsagePanel executor={executor} records={[bound]}/>);
 expect(await screen.findByText("현재 Chrome · 1분 2초 사용 · 0분 0초 남음 · 차단 중")).toBeInTheDocument();
 expect(await screen.findByText(/서버 기록 · 이 날짜의/)).toBeInTheDocument();
 view.rerender(<DailyUsagePanel executor={executor} records={[{...bound,version:2,saved_runtime_revision:2}]}/>);
 expect(screen.queryByText(/현재 Chrome/)).not.toBeInTheDocument();
 await waitFor(()=>expect(browserDailyQuotas).toHaveBeenCalledTimes(2));
 expect(screen.queryByText(/현재 Chrome/)).not.toBeInTheDocument();
 fireEvent.change(screen.getByLabelText("정책 시간대 기준 날짜"),{target:{value:"2020-01-01"}});
 expect(screen.queryByText(/현재 Chrome/)).not.toBeInTheDocument();
});
