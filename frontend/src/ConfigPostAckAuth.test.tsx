import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {cleanup,render,screen,fireEvent,waitFor} from "@testing-library/react";
import Settings from "./AdditionalSettings";import {request,ApiError} from "./api";
vi.mock("./api",async original=>({...await original<typeof import("./api")>(),request:vi.fn()}));
vi.mock("./RuntimeDeliveryPanel",()=>({default:()=>null}));vi.mock("./DailyUsagePanel",()=>({default:()=>null}));vi.mock("./ScheduleExecutionPanel",()=>({default:()=>null}));vi.mock("./DeletedConfigReleasePanel",()=>({default:()=>null}));
const get=vi.mocked(request),executor="00000000-0000-4000-8000-000000000001";
beforeEach(()=>{get.mockReset();});afterEach(cleanup);
it.each([401,412])("acknowledged save readback%s preserves request identity and routes only authentication expiry",async status=>{
 let saved:any,fail=true;const expired=vi.fn();window.addEventListener("focurve:authentication-expired",expired);
 try{get.mockImplementation(async(path,method,body)=>{if(path.startsWith("/amvp/configs?"))return {items:[],next_cursor:null,has_more:false};if(method==="PUT"){saved={config_id:path.split("/").at(-1),executor_id:executor,version:1,value:(body as any).value,saved_state:"SAVED",runtime_apply_state:"PENDING",saved_runtime_revision:1,applied_runtime_revision:null,next_focus_revision:1,deleted_at:null,updated_at:"2026-11-10T00:00:00.000Z"};return saved;}if(fail)throw new ApiError(status===401?"UNAUTHENTICATED":"VERSION_CONFLICT",status);return saved;});
 render(<Settings installations={[{executor_id:executor,client_version:"test"}]}/>);fireEvent.change(screen.getByLabelText("설치 선택"),{target:{value:executor}});fireEvent.click(await screen.findByText("집중 세션 예약 · 별도 추가"));fireEvent.change(screen.getByLabelText("예약 이름"),{target:{value:"saved schedule"}});fireEvent.click(screen.getByText("설정 저장"));await screen.findByRole("alert");expect(expired).toHaveBeenCalledTimes(status===401?1:0);expect(screen.getByLabelText("예약 이름")).toHaveValue("saved schedule");expect(get.mock.calls.filter(c=>c[1]==="PUT")).toHaveLength(1);
 fail=false;fireEvent.click(screen.getByText("같은 저장 요청 결과 다시 확인"));await screen.findByText("예약 설정을 저장했습니다. 자동 시작은 확인되지 않았습니다.");const puts=get.mock.calls.filter(c=>c[1]==="PUT");expect(puts).toHaveLength(2);expect(puts[1][2]).toEqual(puts[0][2]);expect(puts[1][3]).toEqual(puts[0][3]);expect(get.mock.calls.some(c=>c[0].includes("/focus/"))).toBe(false);
 }finally{window.removeEventListener("focurve:authentication-expired",expired);}
});
