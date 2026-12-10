import {beforeEach,afterEach,describe,it,expect,vi} from "vitest";
import {request} from "./api";
import {readFocusControl,focusControlWrite,parseFocusState,type FocusView} from "./cadenceControlApi";
vi.mock("./api",async original=>({...await original<typeof import("./api")>(),request:vi.fn()}));
const sid="10000000-0000-4000-8000-000000000001",executor="10000000-0000-4000-8000-000000000002";
function fixture():FocusView{return {state:{operation_id:crypto.randomUUID(),focus_ref:{session_id:sid,snapshot_id:crypto.randomUUID(),snapshot_format:"1.1",snapshot_sha256:"a".repeat(64),desired_revision:1},state:"RUNNING",confirmed_ms:1000,remaining_ms:1499000,runtime_policy_unchanged:true,last_error_code:null},context:{owner_binding_id:crypto.randomUUID(),executor_id:executor,owner_epoch:1,capability_receipt_id:crypto.randomUUID(),attachment_id:null,version:3,start_allowed:false,execute_before:"2026-10-30T10:00:05.000Z"}};}
function response(f:FocusView,etag=`"${f.context.version}"`){return new Response(JSON.stringify(f.state),{headers:{ETag:etag,"X-Focurve-Control-Context":JSON.stringify(f.context)}});}
beforeEach(()=>{vi.mocked(request).mockReset();});afterEach(()=>vi.unstubAllGlobals());
describe("RC2 coordinated focus client",()=>{
 it.each(["AWAITING","RECEIVED","FUTURE_STATUS"])("understands only known optional release observations (%s)",async marker=>{
  const f=fixture();Object.assign(f.context,{release_observation:marker});
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue(response(f)));
  const result=await readFocusControl(sid,executor);
  expect(result?.context.release_observation).toBe(marker==="FUTURE_STATUS"?undefined:marker);
  expect(result?.state).toEqual(f.state);
 });
 it("reads existing FocusState with bound transport metadata without worker or auth mutations",async()=>{const f=fixture(),fetcher=vi.fn().mockResolvedValue(response(f));vi.stubGlobal("fetch",fetcher);expect(await readFocusControl(sid,executor)).toEqual(f);expect(fetcher).toHaveBeenCalledWith(`/api/v1/amvp/focus/${sid}/state`,expect.objectContaining({credentials:"same-origin",cache:"no-store"}));expect(request).not.toHaveBeenCalled();});
 it.each([404,503])("does not create or fake a focus reference when the provider is unavailable (%s)",async status=>{vi.stubGlobal("fetch",vi.fn().mockResolvedValue(new Response("",{status})));expect(await readFocusControl(sid,executor)).toBeNull();expect(request).not.toHaveBeenCalled();});
 it("rejects a different executor or version instead of mixing owners",async()=>{const f=fixture();vi.stubGlobal("fetch",vi.fn().mockResolvedValueOnce(response(f,'"4"')).mockResolvedValueOnce(response(f)));await expect(readFocusControl(sid,executor)).rejects.toThrow();await expect(readFocusControl(sid,crypto.randomUUID())).rejects.toThrow();});
 it("keeps Snapshot and null Attachment, operation, request and idempotency key unchanged on transport retry",async()=>{const f=fixture();const sender=focusControlWrite(f,"PAUSE");vi.mocked(request).mockImplementation(async(_path,_method,body)=>{const command=(body as {command:{operation_id:string;focus_ref:FocusView['state']['focus_ref']}}).command;return {...f.state,focus_ref:command.focus_ref,operation_id:command.operation_id,state:"PAUSING"};});await sender.send();f.state.focus_ref.snapshot_id=crypto.randomUUID();await sender.send();const first=vi.mocked(request).mock.calls[0],second=vi.mocked(request).mock.calls[1];expect(second).toEqual(first);expect(first[3]).toEqual(expect.objectContaining({version:3,key:expect.any(String)}));expect((first[2] as {command:{attachment_id:unknown}}).command.attachment_id).toBeNull();});
 it("rejects foreign-operation responses and does not accept PAUSED as REST",async()=>{const f=fixture();vi.mocked(request).mockResolvedValue({...f.state,operation_id:crypto.randomUUID(),state:"PAUSED"});await expect(focusControlWrite(f,"PAUSE").send()).rejects.toThrow();expect(()=>parseFocusState({...f.state,state:"REST"},sid)).toThrow();expect(()=>parseFocusState({...f.state,cycle:1},sid)).toThrow();});
 it("never offers ordinary END or RESUME for UNKNOWN",()=>{const f=fixture();f.state.state="UNKNOWN";expect(()=>focusControlWrite(f,"END")).toThrow();expect(()=>focusControlWrite(f,"RESUME")).toThrow();});
});
