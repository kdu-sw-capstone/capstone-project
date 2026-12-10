import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {act,cleanup,render,screen,fireEvent,waitFor} from "@testing-library/react";
import Settings from "./AdditionalSettings";import {request,ApiError} from "./api";
vi.mock("./api",async original=>({...await original<typeof import("./api")>(),request:vi.fn()}));
vi.mock("./RuntimeDeliveryPanel",()=>({default:()=>null}));vi.mock("./DailyUsagePanel",()=>({default:()=>null}));vi.mock("./ScheduleExecutionPanel",()=>({default:()=>null}));vi.mock("./DeletedConfigReleasePanel",()=>({default:()=>null}));
const get=vi.mocked(request),executor="00000000-0000-4000-8000-000000000001";
function deferred(){let resolve!:(value:any)=>void,reject!:(error:unknown)=>void;const promise=new Promise<any>((r,j)=>{resolve=r;reject=j;});return {promise,resolve,reject};}
beforeEach(()=>{get.mockReset();});afterEach(cleanup);
async function editing(){const view=render(<Settings installations={[{executor_id:executor,client_version:"test"}]}/>);fireEvent.change(screen.getByLabelText("설치 선택"),{target:{value:executor}});fireEvent.click(await screen.findByText("집중 세션 예약 · 별도 추가"));fireEvent.change(screen.getByLabelText("예약 이름"),{target:{value:"local draft"}});return view;}
it("current rejected PUT401 expires authentication without inventing an ACK or readback",async()=>{
 const expired=vi.fn();window.addEventListener("focurve:authentication-expired",expired);try{
 get.mockImplementation(async(path,method)=>{if(path.startsWith("/amvp/configs?"))return {items:[],next_cursor:null,has_more:false};if(method==="PUT")throw new ApiError("UNAUTHENTICATED",401);throw Error("unexpected readback");});await editing();fireEvent.click(screen.getByText("설정 저장"));await screen.findByRole("alert");expect(expired).toHaveBeenCalledTimes(1);expect(get.mock.calls.filter(c=>c[1]==="PUT")).toHaveLength(1);expect(get.mock.calls.filter(c=>c[0].startsWith("/amvp/configs/")&&c[1]==="GET")).toHaveLength(0);expect(screen.getByLabelText("예약 이름")).toHaveValue("local draft");
 }finally{window.removeEventListener("focurve:authentication-expired",expired);}
});
it.each(["401","abort","success"])("retired acknowledged-save readback %s cannot affect the new view or trigger a write",async mode=>{
 const pending=deferred(),expired=vi.fn();let saved:any;window.addEventListener("focurve:authentication-expired",expired);try{
 get.mockImplementation(async(path,method,body)=>{if(path.startsWith("/amvp/configs?"))return {items:[],next_cursor:null,has_more:false};if(method==="PUT"){saved={config_id:path.split("/").at(-1),executor_id:executor,version:1,value:(body as any).value,saved_state:"SAVED",runtime_apply_state:"PENDING",saved_runtime_revision:1,applied_runtime_revision:null,next_focus_revision:1,deleted_at:null,updated_at:"2026-11-12T00:00:00.000Z"};return saved;}return pending.promise;});
 const view=await editing();fireEvent.click(screen.getByText("설정 저장"));await waitFor(()=>expect(get.mock.calls.some(c=>c[0].startsWith("/amvp/configs/")&&c[1]==="GET")).toBe(true));view.unmount();render(<p>다른 화면</p>);
 await act(async()=>{if(mode==="success")pending.resolve(saved);else pending.reject(mode==="401"?new ApiError("UNAUTHENTICATED",401):new DOMException("cancelled","AbortError"));});
 expect(expired).not.toHaveBeenCalled();expect(screen.getByText("다른 화면")).toBeInTheDocument();expect(screen.queryByRole("alert")).not.toBeInTheDocument();expect(get.mock.calls.filter(c=>c[1]==="PUT")).toHaveLength(1);expect(get.mock.calls.filter(c=>c[0].startsWith("/amvp/configs/")&&c[1]==="GET")).toHaveLength(1);
 }finally{window.removeEventListener("focurve:authentication-expired",expired);}
});
