import {act,renderHook,waitFor} from "@testing-library/react";
import {beforeEach,afterEach,it,expect,vi} from "vitest";
import {readFocusControl,focusControlWrite,type FocusView} from "./cadenceControlApi";
import {useCadenceControl} from "./useCadenceControl";
vi.mock("./cadenceControlApi",async original=>({...await original<typeof import("./cadenceControlApi")>(),readFocusControl:vi.fn(),focusControlWrite:vi.fn()}));
const sid="10000000-0000-4000-8000-000000000001",executor="10000000-0000-4000-8000-000000000002";
function fixture():FocusView{return {state:{operation_id:crypto.randomUUID(),focus_ref:{session_id:sid,snapshot_id:crypto.randomUUID(),snapshot_format:"1.1",snapshot_sha256:"a".repeat(64),desired_revision:1},state:"RUNNING",confirmed_ms:1000,remaining_ms:1499000,runtime_policy_unchanged:true,last_error_code:null},context:{owner_binding_id:crypto.randomUUID(),executor_id:executor,owner_epoch:1,capability_receipt_id:crypto.randomUUID(),attachment_id:null,version:3,start_allowed:false,execute_before:"2026-10-30T10:00:05.000Z"}};}
beforeEach(()=>{vi.mocked(readFocusControl).mockReset();vi.mocked(focusControlWrite).mockReset();});afterEach(()=>vi.useRealTimers());
it("keeps existing ordinary controls when no coordinated provider exists",async()=>{vi.mocked(readFocusControl).mockResolvedValue(null);const {result}=renderHook(()=>useCadenceControl(sid,executor));await waitFor(()=>expect(readFocusControl).toHaveBeenCalled());expect(result.current.managed).toBe(false);expect(focusControlWrite).not.toHaveBeenCalled();});
it("waits for a correlated read instead of projecting a command ACK as actual pause",async()=>{const f=fixture(),operation=crypto.randomUUID();vi.mocked(readFocusControl).mockResolvedValue(f);const send=vi.fn().mockResolvedValue({...f.state,operation_id:operation,state:"PAUSING"});vi.mocked(focusControlWrite).mockReturnValue({send});const {result}=renderHook(()=>useCadenceControl(sid,executor));await waitFor(()=>expect(result.current.managed).toBe(true));await act(()=>result.current.send("PAUSE"));expect(result.current.frame?.state.state).toBe("RUNNING");expect(result.current.busy).toBe(true);
 const pending=structuredClone(f);pending.state.state="PAUSING";pending.state.operation_id=operation;pending.context.version=4;
 vi.mocked(readFocusControl).mockResolvedValue(pending);
 await waitFor(()=>expect(result.current.frame?.state.state).toBe("PAUSING"),{timeout:1800});
 expect(result.current.busy).toBe(true);
 const next=structuredClone(pending);next.state.state="PAUSED";next.context.version=5;vi.mocked(readFocusControl).mockResolvedValue(next);await waitFor(()=>expect(result.current.frame?.state.state).toBe("PAUSED"),{timeout:1800});expect(result.current.busy).toBe(false);expect(send).toHaveBeenCalledTimes(1);
});
it("never falls back to legacy controls after coordinated ownership was confirmed",async()=>{const f=fixture();vi.mocked(readFocusControl).mockResolvedValueOnce(f).mockResolvedValue(null);const {result}=renderHook(()=>useCadenceControl(sid,executor));await waitFor(()=>expect(result.current.managed).toBe(true));await waitFor(()=>expect(result.current.error).toMatch(/기존 제어로 전환하지/),{timeout:1800});expect(result.current.managed).toBe(true);await expect(result.current.send("END")).rejects.toThrow();expect(focusControlWrite).not.toHaveBeenCalled();});
it("does not apply a late previous-session read to a new session",async()=>{let resolve!:(v:FocusView)=>void;vi.mocked(readFocusControl).mockImplementationOnce(()=>new Promise(r=>{resolve=r;})).mockResolvedValue(null);const {result,rerender}=renderHook(({session})=>useCadenceControl(session,executor),{initialProps:{session:sid}});rerender({session:crypto.randomUUID()});await act(async()=>resolve(fixture()));expect(result.current.managed).toBe(false);});

it("recovers a lost pause reply from the next server state without issuing a second command",async()=>{
 const initial=fixture(),accepted=structuredClone(initial);
 accepted.state.state="PAUSED";accepted.state.operation_id=crypto.randomUUID();accepted.context.version+=2;
 vi.mocked(readFocusControl).mockResolvedValue(initial);
 const send=vi.fn().mockRejectedValue(new TypeError("응답 연결 종료"));vi.mocked(focusControlWrite).mockReturnValue({send});
 const {result}=renderHook(()=>useCadenceControl(sid,executor));
 await waitFor(()=>expect(result.current.managed).toBe(true));
 await act(async()=>{await expect(result.current.send("PAUSE")).rejects.toThrow();});
 expect(result.current.frame?.state.state).toBe("RUNNING");expect(result.current.busy).toBe(true);
 vi.mocked(readFocusControl).mockResolvedValue(accepted);
 await waitFor(()=>expect(result.current.frame?.state.state).toBe("PAUSED"),{timeout:1800});
 expect(result.current.busy).toBe(false);expect(result.current.error).toBe("");expect(send).toHaveBeenCalledTimes(1);
});

it("rechecks an expired END with a shared read and accepts a later server confirmation",async()=>{
 const stale=fixture();
 stale.state.state="UNKNOWN";
 stale.state.last_error_code="FOCUS_COMMAND_EXPIRED";
 const confirmed=structuredClone(stale);
 confirmed.state.state="ENDED";
 confirmed.state.last_error_code=null;
 confirmed.context.version++;
 let reply!:(v:FocusView)=>void;
 vi.mocked(readFocusControl).mockResolvedValueOnce(stale).mockImplementationOnce(()=>new Promise(resolve=>{reply=resolve;}));
 const {result}=renderHook(()=>useCadenceControl(sid,executor));
 await waitFor(()=>expect(result.current.frame?.state.state).toBe("UNKNOWN"));
 await act(async()=>{
  const first=result.current.recheck(),second=result.current.recheck();
  expect(readFocusControl).toHaveBeenCalledTimes(2);
  reply(confirmed);
  await Promise.all([first,second]);
 });
 expect(result.current.frame?.state.state).toBe("ENDED");
 expect(focusControlWrite).not.toHaveBeenCalled();
});

it("submits END once with the deadline read immediately before sending",async()=>{
 const old=fixture(),fresh=structuredClone(old);
 fresh.context.execute_before="2026-10-30T10:00:10.000Z";
 vi.mocked(readFocusControl).mockResolvedValueOnce(old).mockResolvedValue(fresh);
 const send=vi.fn().mockResolvedValue({...fresh.state,state:"ENDING",operation_id:crypto.randomUUID()});
 vi.mocked(focusControlWrite).mockReturnValue({send});
 const {result}=renderHook(()=>useCadenceControl(sid,executor));
 await waitFor(()=>expect(result.current.frame).toEqual(old));
 await act(()=>result.current.send("END"));
 expect(focusControlWrite).toHaveBeenCalledWith(fresh,"END",null);
 expect(send).toHaveBeenCalledTimes(1);
});

it("never submits END against a different operation discovered at confirmation",async()=>{
 const old=fixture(),advanced=structuredClone(old);
 advanced.context.version++;
 advanced.state.operation_id=crypto.randomUUID();
 advanced.state.state="ENDED";
 vi.mocked(readFocusControl).mockResolvedValueOnce(old).mockResolvedValue(advanced);
 const {result}=renderHook(()=>useCadenceControl(sid,executor));
 await waitFor(()=>expect(result.current.frame).toEqual(old));
 await act(async()=>{await expect(result.current.send("END")).rejects.toThrow(/상태가 바뀌었어요/);});
 expect(focusControlWrite).not.toHaveBeenCalled();
});
