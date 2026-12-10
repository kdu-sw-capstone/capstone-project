import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {act,cleanup,render,screen,fireEvent,waitFor} from "@testing-library/react";
import Records from "./BehaviorRecords";import {request,ApiError} from "./api";
vi.mock("./api",async original=>({...await original<typeof import("./api")>(),request:vi.fn()}));
const get=vi.mocked(request),item={event_id:"event",session_id:"session",occurred_at:"2026-11-01T01:00:00Z",target_host:"entry.example.invalid",target_key:"SITE:entry.example.invalid",event_type:"RECORDED_ACCESS",target_access_index:1,is_repeat:false,quality:"PARTIAL"};
function deferred(){let resolve!:(value:unknown)=>void,reject!:(error:unknown)=>void;const promise=new Promise((r,j)=>{resolve=r;reject=j;});return {promise,resolve,reject};}
beforeEach(()=>{get.mockReset();vi.spyOn(window,"scrollTo").mockImplementation(()=>{});});afterEach(()=>{cleanup();vi.restoreAllMocks();});
async function open(pending:ReturnType<typeof deferred>){
 get.mockImplementation(async path=>path==="/access-events/event"?pending.promise:path==="/sessions/session"?{session_id:"session",started_at:item.occurred_at,ended_at:item.occurred_at}:path.startsWith("/statistics")?{quality:"PARTIAL"}:{items:path.startsWith("/access-events?")?[item]:[],next_cursor:null});
 const view=render(<Records initialHost="" initialRange={{from:"",to:""}} settings={()=>{}}/>);
 await screen.findByRole("button",{name:/entry.example.invalid.*상세/});await waitFor(()=>expect(screen.getByRole("button",{name:"조회"})).toBeEnabled());
 fireEvent.click(screen.getByRole("button",{name:/entry.example.invalid.*상세/}));await waitFor(()=>expect(get.mock.calls.some(c=>c[0]==="/access-events/event")).toBe(true));return view;
}
it("retired entry401 cannot expire authentication in a new screen",async()=>{const p=deferred(),expired=vi.fn();window.addEventListener("focurve:authentication-expired",expired);try{const view=await open(p);view.unmount();render(<p>새 화면</p>);await act(async()=>p.reject(new ApiError("UNAUTHENTICATED",401)));expect(expired).not.toHaveBeenCalled();expect(screen.getByText("새 화면")).toBeInTheDocument();}finally{window.removeEventListener("focurve:authentication-expired",expired);}});
it("retired entry success is aborted and starts no detail followup",async()=>{const p=deferred(),view=await open(p),call=get.mock.calls.find(c=>c[0]==="/access-events/event");view.unmount();await act(async()=>p.resolve(item));expect(call?.[3]?.signal?.aborted).toBe(true);expect(get.mock.calls.some(c=>c[0]==="/sessions/session")).toBe(false);});
it("current entry401 retains authentication expiry",async()=>{const p=deferred(),expired=vi.fn();window.addEventListener("focurve:authentication-expired",expired);try{await open(p);await act(async()=>p.reject(new ApiError("UNAUTHENTICATED",401)));await screen.findByRole("alert");expect(expired).toHaveBeenCalledTimes(1);}finally{window.removeEventListener("focurve:authentication-expired",expired);}});
it("current entry success opens the existing detail and read path",async()=>{const p=deferred();await open(p);await act(async()=>p.resolve(item));await screen.findByRole("heading",{name:"행동 기록 상세"});await waitFor(()=>expect(get.mock.calls.some(c=>c[0]==="/sessions/session")).toBe(true));});
