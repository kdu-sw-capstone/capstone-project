import {act,cleanup,fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import Settings from "./AdditionalSettings";import {request,ApiError} from "./api";
vi.mock("./api",async original=>({...await original<typeof import("./api")>(),request:vi.fn()}));
vi.mock("./RuntimeDeliveryPanel",()=>({default:()=>null}));vi.mock("./DailyUsagePanel",()=>({default:()=>null}));vi.mock("./ScheduleExecutionPanel",()=>({default:()=>null}));vi.mock("./DeletedConfigReleasePanel",()=>({default:()=>null}));
const executor="00000000-0000-4000-8000-000000000001",id="00000000-0000-4000-8000-000000000002",get=vi.mocked(request);
const row={config_id:id,executor_id:executor,version:1,value:{kind:"CADENCE",enabled:false},saved_state:"SAVED",runtime_apply_state:"PENDING",saved_runtime_revision:1,applied_runtime_revision:null,next_focus_revision:1,deleted_at:null,updated_at:"2026-11-12T00:00:00.000Z"};
beforeEach(()=>{get.mockReset();});afterEach(cleanup);
it.each([[401,false],[401,true],[403,false],[403,true]])("delete failure status=%s retired=%s preserves auth scope and never claims release",async(status,retired)=>{
 let reject!:(e:unknown)=>void;get.mockImplementation(async(path,method)=>method==="DELETE"?new Promise((_,j)=>{reject=j;}):{items:[row],next_cursor:null,has_more:false});const expired=vi.fn();window.addEventListener("focurve:authentication-expired",expired);try{
 const view=render(<Settings installations={[{executor_id:executor,client_version:"test"}]}/>);fireEvent.change(screen.getByLabelText("설치 선택"),{target:{value:executor}});fireEvent.click(await screen.findByRole("button",{name:"삭제"}));fireEvent.click(within(screen.getByRole("group",{name:"설정 삭제 확인"})).getByText("삭제 요청 확인"));await waitFor(()=>expect(reject).toBeTypeOf("function"));if(retired){view.unmount();render(<p>다른 화면</p>);}await act(async()=>reject(new ApiError(status===401?"UNAUTHENTICATED":"FORBIDDEN",status as number)));
 expect(expired).toHaveBeenCalledTimes(status===401&&!retired?1:0);expect(get.mock.calls.filter(c=>c[1]==="DELETE")).toHaveLength(1);expect(screen.queryByText("삭제 요청을 저장했습니다. 실제 제한 해제는 확인 대기 중입니다.")).not.toBeInTheDocument();if(retired)expect(screen.getByText("다른 화면")).toBeInTheDocument();else expect(screen.getByRole("group",{name:"설정 삭제 확인"})).toBeInTheDocument();
 }finally{window.removeEventListener("focurve:authentication-expired",expired);}
});
