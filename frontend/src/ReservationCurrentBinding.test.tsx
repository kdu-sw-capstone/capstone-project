import {render,screen,fireEvent,waitFor,act} from "@testing-library/react";
import {beforeEach,it,expect,vi} from "vitest";
import ReservationPage from "./ReservationPage";
import {ApiError,request} from "./api";
import {browserAccountStatus,connectExecution,wakeContentSettings} from "./executionWake";
vi.mock("./executionWake",()=>({browserAccountStatus:vi.fn(),connectExecution:vi.fn(),wakeContentSettings:vi.fn(),browserSiteTimeReadback:vi.fn().mockResolvedValue(null)}));
vi.mock("./api",async()=>({...await vi.importActual<typeof import("./api")>("./api"),request:vi.fn()}));
const executor="00000000-0000-4000-8000-000000000001";
beforeEach(()=>{vi.mocked(connectExecution).mockReset().mockResolvedValue(null);vi.mocked(request).mockReset().mockImplementation(async path=>path==="/extension-installations"?[{executor_id:executor,client_version:"test"}]:{items:[],next_cursor:null,has_more:false});});
it("uses the linked account installation even when the legacy execution lookup is unavailable",async()=>{
 vi.mocked(browserAccountStatus).mockResolvedValueOnce({linked:true,executor_id:executor});
 render(<ReservationPage owner="1" browserLinked sites={()=>{}}/>);
 await waitFor(()=>expect(vi.mocked(request).mock.calls.some(([path])=>path.startsWith("/amvp/configs?")&&path.includes("executor_id="+executor))).toBe(true));
 expect(browserAccountStatus).toHaveBeenCalledWith("1");
 expect(connectExecution).not.toHaveBeenCalled();
});
it("opens an editable local reservation immediately without choosing the first listed installation or sending writes",async()=>{render(<ReservationPage sites={()=>{}}/>);expect(screen.queryByLabelText("설치 선택")).toBeNull();fireEvent.click(screen.getByRole("button",{name:"예약 추가"}));fireEvent.change(screen.getByLabelText("묶음에 추가할 사이트"),{target:{value:"example.com"}});fireEvent.click(screen.getByRole("button",{name:"사이트 추가"}));expect(screen.getByLabelText("묶음에 추가할 사이트")).toBeEnabled();expect(screen.getByRole("dialog",{name:"예약 추가"}).querySelector("button.reservation-primary")).toBeEnabled();expect(screen.getByText(/연결되면 예약을 저장할 수 있습니다/)).toBeInTheDocument();expect(screen.getByRole("button",{name:"초안 저장"})).toBeEnabled();await waitFor(()=>expect(request).toHaveBeenCalled());expect(vi.mocked(request).mock.calls.some(c=>c[0].startsWith("/amvp/configs"))).toBe(false);expect(vi.mocked(request).mock.calls.every(c=>!c[1]||c[1]==="GET")).toBe(true);});
it("wakes the linked Chrome and retries a rejected reservation save with the same request",async()=>{
 vi.mocked(connectExecution).mockResolvedValue(executor);
 vi.mocked(wakeContentSettings).mockReset().mockResolvedValue(true);
 let attempts=0,saved:unknown;
 vi.mocked(request).mockImplementation(async(path,method,body)=>{
  if(path==="/extension-installations")return [{executor_id:executor,client_version:"test"}];
  if(path.startsWith("/amvp/configs?"))return {items:[],next_cursor:null,has_more:false};
  if(method==="PUT"){
   if(++attempts===1)throw new ApiError("CAPABILITY_NOT_VERIFIED",503);
   saved={config_id:path.split("/").at(-1),executor_id:executor,version:1,
    value:(body as {value:unknown}).value,deleted_at:null,saved_state:"SAVED",runtime_apply_state:"PENDING",
    saved_runtime_revision:1,applied_runtime_revision:null,next_focus_revision:1,updated_at:"2026-11-26T00:00:00.000Z"};
  }
  return saved;
 });
 render(<ReservationPage sites={()=>{}}/>);
 await waitFor(()=>expect(vi.mocked(request).mock.calls.some(([path])=>path.startsWith("/amvp/configs?"))).toBe(true));
 fireEvent.click(screen.getByRole("button",{name:"예약 추가"}));
 fireEvent.change(screen.getByLabelText("묶음에 추가할 사이트"),{target:{value:"reservation-test.example"}});
 fireEvent.click(screen.getByRole("dialog",{name:"예약 추가"}).querySelector("button.reservation-primary")!);
 expect(await screen.findByRole("button",{name:"reservation-test.example"})).toBeVisible();
 const saves=vi.mocked(request).mock.calls.filter(([,method])=>method==="PUT");
 expect(saves).toHaveLength(2);
 expect(saves[0][3]?.key).toBe(saves[1][3]?.key);
 expect(wakeContentSettings).toHaveBeenCalledWith(executor);
});

it("selects only CONNECT identity that is present in the authenticated member registry",async()=>{vi.mocked(connectExecution).mockResolvedValue(executor);render(<ReservationPage sites={()=>{}}/>);await waitFor(()=>expect(vi.mocked(request).mock.calls.some(c=>c[0].includes("executor_id="+executor))).toBe(true));expect(screen.queryByLabelText("설치 선택")).toBeNull();expect(connectExecution).toHaveBeenCalledOnce();});
it("does not trust a CONNECT executor absent from the authenticated registry",async()=>{vi.mocked(connectExecution).mockResolvedValue("00000000-0000-4000-8000-000000000099");render(<ReservationPage sites={()=>{}}/>);await waitFor(()=>expect(connectExecution).toHaveBeenCalledOnce());fireEvent.click(screen.getByRole("button",{name:"예약 추가"}));expect(screen.getByRole("dialog",{name:"예약 추가"}).querySelector("button.reservation-primary")).toBeDisabled();expect(vi.mocked(request).mock.calls.some(c=>c[0].startsWith("/amvp/configs"))).toBe(false);});

it("preserves an unbound site and usage draft when the authenticated current connection arrives",async()=>{let resolve!:(id:string)=>void;vi.mocked(connectExecution).mockImplementation(()=>new Promise(done=>{resolve=done;}));render(<ReservationPage sites={()=>{}}/>);fireEvent.click(screen.getByRole("button",{name:"예약 추가"}));fireEvent.change(screen.getByLabelText("묶음에 추가할 사이트"),{target:{value:"example.com"}});fireEvent.click(screen.getByRole("button",{name:"사이트 추가"}));fireEvent.click(screen.getByRole("tab",{name:"사용시간 제한"}));fireEvent.change(screen.getByLabelText("사용 가능 시간 · 분"),{target:{value:"42"}});await act(async()=>resolve(executor));const dialog=screen.getByRole("dialog",{name:"예약 추가"});await waitFor(()=>expect(dialog.querySelector("button.reservation-primary")).toBeEnabled());expect(screen.getByRole("button",{name:"example.com 묶음에서 제외"})).toBeVisible();expect(screen.getByLabelText("사용 가능 시간 · 분")).toHaveValue("42");expect(vi.mocked(request).mock.calls.every(c=>!c[1]||c[1]==="GET")).toBe(true);});

it("retains the timed lock and its repeat option when Chrome connects after the draft opens",async()=>{
 let resolve!:(id:string)=>void;
 vi.mocked(connectExecution).mockImplementation(()=>new Promise(done=>{resolve=done;}));
 render(<ReservationPage sites={()=>{}}/>);
 fireEvent.click(screen.getByRole("button",{name:"예약 추가"}));
 fireEvent.change(screen.getByLabelText("묶음에 추가할 사이트"),{target:{value:"example.com"}});
 fireEvent.click(screen.getByRole("button",{name:"사이트 추가"}));
 fireEvent.click(screen.getByRole("tab",{name:"사용시간 제한"}));
 fireEvent.click(screen.getByRole("radio",{name:"일정 시간 잠금"}));
 fireEvent.change(screen.getByLabelText("잠금 시간 · 분"),{target:{value:"1"}});
 fireEvent.click(screen.getByRole("checkbox",{name:"반복 잠금"}));
 const minutes=screen.getByLabelText("잠금 시간 · 분");
 minutes.focus();
 fireEvent.keyDown(minutes,{key:"ArrowDown"});
 await act(async()=>resolve(executor));
 const dialog=screen.getByRole("dialog",{name:"예약 추가"});
 await waitFor(()=>expect(dialog.querySelector("button.reservation-primary")).toHaveTextContent("예약 추가"));
 expect(dialog.querySelector("button.reservation-primary")).toBeEnabled();
 expect(screen.getByRole("radio",{name:"일정 시간 잠금"})).toBeChecked();
 expect(screen.getByLabelText("잠금 시간 · 분")).toBe(minutes);
 expect(minutes).toHaveFocus();
 expect(minutes).toHaveValue("1");
 expect(screen.getByRole("listbox",{name:"잠금 시간 · 분 선택"})).toBeVisible();
 expect(screen.getByRole("checkbox",{name:"반복 잠금"})).toBeChecked();
 expect(vi.mocked(request).mock.calls.every(c=>!c[1]||c[1]==="GET")).toBe(true);
});

it("keeps a new draft editable while the linked reservation list is unavailable",async()=>{
 vi.mocked(connectExecution).mockResolvedValue(executor);
 vi.mocked(wakeContentSettings).mockReset().mockResolvedValue(false);
 let available=false;
 vi.mocked(request).mockImplementation(async path=>{
  if(path==="/extension-installations")return [{executor_id:executor,client_version:"test"}];
  if(!available)throw new ApiError("CAPABILITY_NOT_VERIFIED",503);
  return {items:[],next_cursor:null,has_more:false};
 });
 render(<ReservationPage sites={()=>{}}/>);
 const reload=await screen.findByRole("button",{name:"예약 다시 조회"});
 expect(reload).toBeEnabled();
 const add=screen.getByRole("button",{name:"예약 추가"});
 expect(add).toBeEnabled();
 fireEvent.click(add);
 const site=screen.getByLabelText("묶음에 추가할 사이트");
 fireEvent.change(site,{target:{value:"reservation-draft.example"}});
 fireEvent.click(screen.getByRole("button",{name:"사이트 추가"}));
 const dialog=screen.getByRole("dialog",{name:"예약 추가"});
 expect(screen.getByRole("button",{name:"초안 저장"})).toBeEnabled();
 fireEvent.submit(dialog.querySelector("form")!);
 expect(vi.mocked(request).mock.calls.every(([,method])=>!method||method==="GET")).toBe(true);
 available=true;
 fireEvent.click(screen.getByRole("button",{name:"예약 다시 조회"}));
 await waitFor(()=>expect(dialog.querySelector("button.reservation-primary")).toHaveTextContent("예약 추가"));
 expect(screen.getByRole("button",{name:"reservation-draft.example 묶음에서 제외"})).toBeVisible();
 expect(dialog.querySelector("button.reservation-primary")).toBeEnabled();
 expect(vi.mocked(request).mock.calls.every(([,method])=>!method||method==="GET")).toBe(true);
});

it("refreshes the registry after a new Chrome links while the reservation draft is open",async()=>{
 const installations=vi.mocked(request);
 installations.mockImplementation(async path=>{
  if(path==="/extension-installations")return linked?[{executor_id:executor,client_version:"test"}]:[];
  return {items:[],next_cursor:null,has_more:false};
 });
 let linked=false;
 vi.mocked(browserAccountStatus).mockReset().mockResolvedValue({linked:false});
 const sites=()=>{};
 const view=render(<ReservationPage owner="1" browserLinked={false} sites={sites}/>);
 await waitFor(()=>expect(installations).toHaveBeenCalledWith("/extension-installations","GET",undefined,expect.anything()));
 fireEvent.click(screen.getByRole("button",{name:"예약 추가"}));
 fireEvent.change(screen.getByLabelText("묶음에 추가할 사이트"),{target:{value:"new-install.example"}});
 fireEvent.click(screen.getByRole("button",{name:"사이트 추가"}));

 linked=true;
 vi.mocked(browserAccountStatus).mockResolvedValue({linked:true,executor_id:executor});
 view.rerender(<ReservationPage owner="1" browserLinked sites={sites}/>);

 await waitFor(()=>expect(installations.mock.calls.some(([path])=>path.startsWith("/amvp/configs?")&&path.includes("executor_id="+executor))).toBe(true));
 expect(await screen.findByRole("button",{name:"new-install.example 묶음에서 제외"})).toBeVisible();
 expect(installations.mock.calls.every(([,method])=>!method||method==="GET")).toBe(true);
});
