import {render,screen,waitFor,fireEvent,cleanup,within} from "@testing-library/react";
import {afterEach,beforeEach,it,expect,vi} from "vitest";
import FocusSessions from "./FocusSessions";
import {useCadenceControl} from "./useCadenceControl";
import {browserFocusCadence,browserFocusState,type FocusCadence} from "./executionWake";
vi.mock("./executionWake",async(importOriginal)=>{
 const original=await importOriginal<typeof import("./executionWake")>();
 return {...original,browserFocusState:vi.fn(),browserFocusCadence:vi.fn()};
});
import type {FocusView} from "./cadenceControlApi";
vi.mock("./useCadenceControl",()=>({useCadenceControl:vi.fn()}));
const id="10000000-0000-4000-8000-000000000001",executor="10000000-0000-4000-8000-000000000002";
const json=(body:unknown)=>new Response(JSON.stringify(body),{headers:{"Content-Type":"application/json"}});
type CadenceRead=FocusCadence|null|undefined;
type BrowserProbe={read:()=>Promise<CadenceRead>;executor?:string;plan?:{planned_end_at:string;owner_user_id:string;source:string;origin:string}};
function setup(state:FocusView['state']['state'],error="",lastError=state==="UNKNOWN"?"CORE_UNCONFIRMED":null,browser?:BrowserProbe,releaseObservation?:FocusView['context']['release_observation']){
 if(browser){
   vi.mocked(browserFocusState).mockResolvedValue({executor:browser.executor??executor,session:id,start:false,end:true,coordinatedStart:true,basicRepeat:false});
   vi.mocked(browserFocusCadence).mockImplementation(browser.read);
 }
 const send=vi.fn().mockResolvedValue(undefined),recheck=vi.fn().mockResolvedValue(undefined),frame:FocusView={state:{operation_id:crypto.randomUUID(),focus_ref:{session_id:id,snapshot_id:crypto.randomUUID(),snapshot_format:"1.1",snapshot_sha256:"a".repeat(64),desired_revision:1},state,confirmed_ms:120000,remaining_ms:1380000,runtime_policy_unchanged:true,last_error_code:state==="UNKNOWN"?"CORE_UNCONFIRMED":null},context:{owner_binding_id:crypto.randomUUID(),executor_id:executor,owner_epoch:1,capability_receipt_id:crypto.randomUUID(),attachment_id:null,version:5,start_allowed:false,execute_before:"2026-10-30T10:00:05.000Z"}};
 frame.state.last_error_code=lastError;
 frame.context.release_observation=releaseObservation;
 vi.mocked(useCadenceControl).mockReturnValue({identity:`${id}:${executor}`,frame,managed:true,error,busy:false,send,recheck});
 const fetcher=vi.fn(async(path:string)=>{if(path.endsWith("/sessions/current"))return json({session_id:id,executor_id:executor,execution_status:"RUNNING",...(browser?{execution_mode:"COORDINATED"}:{}),...browser?.plan,record_status:"PARTIAL",duration_minutes:25,active_duration_ms:120000});if(path.endsWith("/extension-installations"))return json(browser?.executor&&browser.executor!==executor?[{executor_id:executor},{executor_id:browser.executor}]:[{executor_id:executor}]);if(path.endsWith("/policy"))return json({sites:[]});if(path.endsWith("/note"))return json({text:"",version:0});if(path.includes("/amvp/configs?"))return json({items:[],has_more:false,next_cursor:null});return json({items:[],next_cursor:null});});vi.stubGlobal("fetch",fetcher);render(<FocusSessions owner={browser?"1":undefined} browserAccount={browser?"linked":undefined} settings={()=>{}} records={()=>{}}/>);return {send,fetcher,recheck};
}
beforeEach(()=>{
 vi.mocked(useCadenceControl).mockReset();
 vi.mocked(browserFocusState).mockReset();
 vi.mocked(browserFocusCadence).mockReset();
});afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.unstubAllEnvs();});
it("waits for confirmation before PAUSE and keeps coordinated END",async({onTestFinished})=>{
 const timerClock=vi.spyOn(performance,"now").mockReturnValue(performance.now());
 onTestFinished(()=>timerClock.mockRestore());
 const {send,fetcher}=setup("RUNNING");
 const timer=screen.getByRole("region",{name:"집중 타이머"});
 const pause=await within(timer).findByRole("button",{name:"일시정지"});
 await waitFor(()=>expect(pause).toBeEnabled());
 fireEvent.click(pause);
 const dialog=screen.getByRole("dialog",{name:"집중을 일시정지할까요?"});
 expect(send).not.toHaveBeenCalled();
 fireEvent.click(within(dialog).getByRole("button",{name:"세션으로 돌아가기"}));
 expect(send).not.toHaveBeenCalled();
 fireEvent.click(pause);
 fireEvent.click(within(screen.getByRole("dialog")).getByRole("button",{name:"일시정지"}));
 await waitFor(()=>expect(send).toHaveBeenCalledWith("PAUSE"));
 fireEvent.click(within(timer).getByRole("button",{name:"초기화"}));
 fireEvent.click(within(screen.getByRole("dialog")).getByRole("button",{name:"초기화"}));
 await waitFor(()=>expect(send).toHaveBeenCalledWith("END"));
 expect(fetcher.mock.calls.some(([path])=>path.endsWith("/end"))).toBe(false);
 expect(within(timer).getByText("00:23:00")).toBeInTheDocument();
});
it("labels PAUSED separately from rest and offers only coordinated RESUME",async()=>{const {send}=setup("PAUSED");const timer=screen.getByRole("region",{name:"집중 타이머"});await waitFor(()=>expect(within(timer).getByRole("button",{name:"집중 재개"})).toBeEnabled());fireEvent.click(within(timer).getByRole("button",{name:"집중 재개"}));await waitFor(()=>expect(send).toHaveBeenCalledWith("RESUME"));expect(within(timer).getByText("25분 · 일시정지")).toBeVisible();});
it("does not submit a resume from a different Chrome installation",async()=>{
 vi.stubEnv("VITE_EXTENSION_ID","a".repeat(32));
 const {send}=setup("PAUSED","",null,{executor:"10000000-0000-4000-8000-000000000003",read:async()=>null});
 expect(await screen.findByText(/다른 Chrome 설치에서 시작됐습니다/)).toBeVisible();
 const resume=screen.getByRole("button",{name:"집중 재개"});
 expect(resume).toBeDisabled();
 fireEvent.click(resume);
 expect(send).not.toHaveBeenCalled();
});
it("does not expose normal END for UNKNOWN or enable fallback controls after read failure",async()=>{setup("UNKNOWN","현재 연결을 확인하지 못했습니다.");await screen.findByText(/기존 세션 제어로 전환하지/);const timer=screen.getByRole("region",{name:"집중 타이머"});expect(within(timer).queryByRole("button",{name:"세션 종료"})).not.toBeInTheDocument();expect(within(timer).queryByRole("button",{name:"집중 재개"})).not.toBeInTheDocument();});
it("keeps the timer card and offers release for an expired Chrome command",async()=>{
 const {send}=setup("UNKNOWN","","FOCUS_COMMAND_EXPIRED");
 const timer=screen.getByRole("region",{name:"집중 타이머"});
 expect(await within(timer).findByRole("timer",{name:"남은 시간 --:--:--"})).toBeVisible();
 const end=within(timer).getByRole("button",{name:"종료 요청"});
 await waitFor(()=>expect(end).toBeEnabled());
 fireEvent.click(end);
 fireEvent.click(within(screen.getByRole("dialog")).getByRole("button",{name:"종료 요청"}));
 expect(send).toHaveBeenCalledWith("END");
});

const otherSession="10000000-0000-4000-8000-000000000003";
const otherExecutor="10000000-0000-4000-8000-000000000004";
const elapsedPlan={owner_user_id:"1",source:"MANUAL",origin:"MEMBER",planned_end_at:"2026-10-30T09:59:59.000Z"};
it("lets a linked member request END for the original Chrome after server-confirmed expiry",async()=>{
 vi.stubEnv("VITE_EXTENSION_ID","a".repeat(32));
 const {send,fetcher}=setup("RUNNING","",null,{executor:otherExecutor,read:async()=>localCadence(otherSession,"REST"),plan:elapsedPlan});
 const end=await screen.findByRole("button",{name:"종료 요청"});
 await waitFor(()=>expect(end).toBeEnabled());
 expect(screen.getByRole("heading",{name:"설정한 집중 시간이 지났어요"})).toBeInTheDocument();
 expect(screen.queryByText("종료 확인 대기")).toBeNull();
 expect(screen.queryByRole("region",{name:"반복 집중"})).toBeNull();
 expect(screen.getByRole("button",{name:"일시정지"})).toBeDisabled();
 expect(vi.mocked(useCadenceControl)).toHaveBeenLastCalledWith(id,executor,undefined);
 expect(send).not.toHaveBeenCalled();
 fireEvent.click(end);
 fireEvent.click(within(screen.getByRole("dialog")).getByRole("button",{name:"종료 요청"}));
 await waitFor(()=>expect(send).toHaveBeenCalledExactlyOnceWith("END"));
 expect(fetcher.mock.calls.some(([path])=>path.endsWith("/end"))).toBe(false);
 expect(screen.queryByText("종료 · 해제·복원 확인")).toBeNull();
});
it.each([
 ["another account",{owner_user_id:"2"}],
 ["a scheduled session",{source:"SCHEDULE"}],
 ["a future server deadline",{planned_end_at:"2026-10-30T10:00:01.000Z"}],
] as const)("keeps remote controls locked for %s",async(_label,changes)=>{
 vi.stubEnv("VITE_EXTENSION_ID","a".repeat(32));
 const {send}=setup("RUNNING","",null,{executor:otherExecutor,read:async()=>null,plan:{...elapsedPlan,...changes}});
 await screen.findByText(/다른 Chrome 설치에서 시작됐습니다/);
 expect(screen.getByRole("button",{name:"초기화"})).toBeDisabled();
 expect(screen.queryByRole("button",{name:"종료 요청"})).toBeNull();
 expect(send).not.toHaveBeenCalled();
});
const localCadence=(session_id=id,phase:FocusCadence["phase"]="ENDING"):FocusCadence=>
 ({phase,session_id,index:1,cycles:1,due_at:null,rest_minutes:1});

it("keeps an expired END unconfirmed across repeated Chrome reports and rechecks without another command",async()=>{
 const read=vi.fn().mockResolvedValue(localCadence());
 const {send,recheck,fetcher}=setup("UNKNOWN","","FOCUS_COMMAND_EXPIRED",{read});
 const timer=within(screen.getByRole("region",{name:"집중 타이머"}));
 await waitFor(()=>expect(browserFocusCadence).toHaveBeenCalledWith("1",executor));
 expect(await timer.findByRole("heading",{name:"종료 결과 미확인"})).toBeVisible();
 await waitFor(()=>expect(read.mock.calls.length).toBeGreaterThan(1),{timeout:2500});
 expect(timer.queryByText("종료 확인 중")).toBeNull();
 expect(timer.queryByRole("button",{name:/종료 요청|세션 종료|초기화/})).toBeNull();
 const previousReads=fetcher.mock.calls.filter(([path])=>path.endsWith("/sessions/current")).length;
 const previousBrowserReads=vi.mocked(browserFocusState).mock.calls.length;
 fireEvent.click(timer.getByRole("button",{name:"상태 다시 확인"}));
 await waitFor(()=>expect(fetcher.mock.calls.filter(([path])=>path.endsWith("/sessions/current")).length).toBeGreaterThan(previousReads));
 expect(recheck).toHaveBeenCalledTimes(1);
 await waitFor(()=>expect(vi.mocked(browserFocusState).mock.calls.length).toBeGreaterThan(previousBrowserReads));
 expect(send).not.toHaveBeenCalled();
});

it("shows a received Chrome release while the server still owns the session",async()=>{
 const {send,recheck}=setup("UNKNOWN","","FOCUS_COMMAND_EXPIRED",{read:async()=>null},"RECEIVED");
 const timer=within(await screen.findByRole("region",{name:"집중 타이머"}));
 expect(await timer.findByText(/세션 종료는 아직 확정되지 않았어요/)).toBeVisible();
 expect(timer.queryByRole("button",{name:"종료 요청"})).toBeNull();
 fireEvent.click(timer.getByRole("button",{name:"상태 다시 확인"}));
 await waitFor(()=>expect(recheck).toHaveBeenCalledTimes(1));
 expect(send).not.toHaveBeenCalled();
});

it("distinguishes an absent server observation from a completed release",async()=>{
 setup("UNKNOWN","","FOCUS_COMMAND_EXPIRED",{read:async()=>null},"AWAITING");
 const timer=within(await screen.findByRole("region",{name:"집중 타이머"}));
 expect(await timer.findByText(/제한 해제 기록을 받지 못했어요/)).toBeVisible();
 expect(timer.getByRole("button",{name:"종료 요청"})).toBeEnabled();
});

const unmatchedReads:[string,CadenceRead,string?][]=[
 ["다른 세션",localCadence(otherSession)],
 ["다른 단계",localCadence(id,"PAUSED")],
 ["Chrome에 진행 중인 회차 없음",null],
 ["Chrome 응답 미확인",undefined]
];
it.each(unmatchedReads)("keeps the explicit recovery request available for %s",async(_case,value,localExecutor)=>{
 const {send}=setup("UNKNOWN","","FOCUS_COMMAND_EXPIRED",{executor:localExecutor,read:async()=>value});
 const timer=within(screen.getByRole("region",{name:"집중 타이머"}));
 await waitFor(()=>expect(browserFocusCadence).toHaveBeenCalledWith("1",localExecutor??executor));
 await waitFor(()=>expect(timer.getByRole("button",{name:"종료 요청"})).toBeEnabled());
 expect(send).not.toHaveBeenCalled();
});

it("rechecks the original Chrome before enabling an expired END",async()=>{
 vi.stubEnv("VITE_EXTENSION_ID","a".repeat(32));
 const {send,recheck}=setup("UNKNOWN","","FOCUS_COMMAND_EXPIRED",{executor:otherExecutor,read:async()=>null});
 const refresh=await screen.findByRole("button",{name:"연결 다시 확인"});
 const end=screen.getByRole("button",{name:"종료 요청"});
 expect(end).toBeDisabled();
 fireEvent.click(end);
 expect(send).not.toHaveBeenCalled();
 vi.mocked(browserFocusState).mockResolvedValue({executor,session:id,start:false,end:true,coordinatedStart:true,basicRepeat:false});
 fireEvent.click(refresh);
 await waitFor(()=>expect(recheck).toHaveBeenCalledTimes(1));
 await waitFor(()=>expect(end).toBeEnabled());
 fireEvent.click(end);
 fireEvent.click(within(screen.getByRole("dialog")).getByRole("button",{name:"종료 요청"}));
 await waitFor(()=>expect(send).toHaveBeenCalledWith("END"));
});

it.each([["empty",null],["unavailable",undefined]] as const)(
 "does not keep a previous ENDING observation after a fresh %s cadence read",async(_case,next)=>{
  let value:CadenceRead=localCadence();
  const {send}=setup("UNKNOWN","","FOCUS_COMMAND_EXPIRED",{read:async()=>value});
  const timer=within(screen.getByRole("region",{name:"집중 타이머"}));
  expect(await timer.findByRole("heading",{name:"종료 결과 미확인"})).toBeVisible();
  value=next;
  await waitFor(()=>expect(timer.getByRole("button",{name:"종료 요청"})).toBeEnabled(),{timeout:2700});
  expect(send).not.toHaveBeenCalled();
 });

it("expires an old Chrome ENDING observation when the next read is still in flight",async()=>{
 const now=performance.now.bind(performance);
 let offset=0;
 const clock=vi.spyOn(performance,"now").mockImplementation(()=>now()+offset);
 try{
  const read=vi.fn<BrowserProbe["read"]>().mockResolvedValueOnce(localCadence())
   .mockImplementation(()=>new Promise<CadenceRead>(()=>{}));
  const {send}=setup("UNKNOWN","","FOCUS_COMMAND_EXPIRED",{read});
  const timer=within(screen.getByRole("region",{name:"집중 타이머"}));
  expect(await timer.findByRole("heading",{name:"종료 결과 미확인"})).toBeVisible();
  offset=5100;
  await waitFor(()=>expect(timer.getByRole("button",{name:"종료 요청"})).toBeEnabled());
  expect(send).not.toHaveBeenCalled();
 }finally{clock.mockRestore();}
});

it("dismisses an open recovery confirmation when Chrome reports the same END is underway",async()=>{
 let value:CadenceRead=null;
 const {send}=setup("UNKNOWN","","FOCUS_COMMAND_EXPIRED",{read:async()=>value});
 const timer=within(screen.getByRole("region",{name:"집중 타이머"}));
 await waitFor(()=>expect(browserFocusCadence).toHaveBeenCalledWith("1",executor));
 const button=await timer.findByRole("button",{name:"종료 요청"});
 await waitFor(()=>expect(button).toBeEnabled());
 fireEvent.click(button);
 expect(screen.getByRole("dialog")).toBeVisible();
 value=localCadence();
 await waitFor(()=>expect(screen.queryByRole("dialog")).toBeNull(),{timeout:2700});
 expect(await timer.findByRole("heading",{name:"종료 결과 미확인"})).toBeVisible();
 expect(send).not.toHaveBeenCalled();
});
