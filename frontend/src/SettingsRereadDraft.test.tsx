import {act,fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import {beforeEach,expect,it,vi} from "vitest";
import AdditionalSettings from "./AdditionalSettings";
import {request,ApiError} from "./api";
import type {ConfigRecord} from "./additionalConfigApi";
vi.mock("./api",async original=>({...await original<typeof import("./api")>(),request:vi.fn()}));
const executor="00000000-0000-4000-8000-000000000001",id="00000000-0000-4000-8000-000000000002",other="00000000-0000-4000-8000-000000000003";
const record:ConfigRecord={config_id:id,executor_id:executor,version:1,value:{kind:"SITE_TIME",policy_id:id,site_id:null,version:1,enabled:true,scope:{host:"example.org",include_subdomains:false},required:true,daily_limit_ms:60000,tracking_scope:"BROWSER_ALWAYS",windows:[]},deleted_at:null,saved_state:"SAVED",runtime_apply_state:"PENDING",saved_runtime_revision:1,applied_runtime_revision:null,next_focus_revision:1,updated_at:"2026-11-01T00:00:00.000Z"};
let current:ConfigRecord,listingError:Error|null,readError:Error|null;
beforeEach(()=>{
 current=structuredClone(record);listingError=null;readError=null;vi.mocked(request).mockReset().mockImplementation(async(path,method)=>{
  if(path.startsWith('/amvp/configs?')){if(listingError)throw listingError;return {items:[current],next_cursor:null,has_more:false};}
  if(path===`/amvp/configs/${id}`){if(method==="PUT")throw new ApiError("VERSION_CONFLICT",412);if(readError)throw readError;return current;}
  if(path.includes('/site-time-deletions?'))return {read_model:"AMVP_SITE_TIME_DELETIONS_1",items:[],next_cursor:null,has_more:false};
  throw new ApiError("RESOURCE_NOT_FOUND",404);
 });
});
async function edit(){render(<AdditionalSettings installations={[{executor_id:executor,client_version:"test"}]}/>);fireEvent.change(screen.getByLabelText("설치 선택"),{target:{value:executor}});fireEvent.click(await screen.findByRole("button",{name:"수정"}));fireEvent.change(screen.getByLabelText("하루 한도(분) · 비우면 무제한"),{target:{value:"3"}});}
const save=()=>fireEvent.click(screen.getByRole("button",{name:"설정 저장"}));
it("keeps the daily-limit draft through list loading, failure and successful reread without a PUT",async()=>{
 await edit();listingError=new Error("offline");fireEvent.click(screen.getByText("현재 저장 설정 다시 조회"));await waitFor(()=>expect(screen.getByLabelText("하루 한도(분) · 비우면 무제한")).toHaveValue(3));await waitFor(()=>expect(screen.getByRole("button",{name:"설정 저장"})).toBeDisabled());
 listingError=null;fireEvent.click(screen.getByText("현재 저장 설정 다시 조회"));await waitFor(()=>expect(screen.getByRole("button",{name:"설정 저장"})).toBeEnabled());expect(screen.getByLabelText("하루 한도(분) · 비우면 무제한")).toHaveValue(3);expect(vi.mocked(request).mock.calls.filter(c=>c[1]==="PUT")).toHaveLength(0);
});
it.each([new Error("confirmation response lost"),new ApiError("UNAUTHENTICATED",401),new ApiError("RESOURCE_NOT_FOUND",404),new ApiError("VERSION_CONFLICT",412)])("preserves the same immutable save request across a lost GET response and same-installation reread (%s)",async readFailure=>{
 await edit();const old=vi.mocked(request).getMockImplementation()!;let accepted=false,loseRead=true;
 vi.mocked(request).mockImplementation(async(path,method,body,options)=>{
  if(path===`/amvp/configs/${id}`&&method==="PUT"){accepted=true;current={...record,version:2,value:{...record.value,version:2,daily_limit_ms:180000}};return current;}
  if(path===`/amvp/configs/${id}`&&accepted&&loseRead)throw readFailure;return old(path,method,body,options);
 });save();await screen.findByRole("button",{name:"같은 저장 요청 결과 다시 확인"});loseRead=false;fireEvent.click(screen.getByText("현재 저장 설정 다시 조회"));await waitFor(()=>expect(screen.getByRole("button",{name:"같은 저장 요청 결과 다시 확인"})).toBeEnabled());fireEvent.click(screen.getByRole("button",{name:"같은 저장 요청 결과 다시 확인"}));await screen.findByText(/설정을 저장하고 다시 조회했습니다/);
 const puts=vi.mocked(request).mock.calls.filter(c=>c[1]==="PUT");expect(puts).toHaveLength(2);expect(puts[1][2]).toEqual(puts[0][2]);expect(puts[1][3]).toEqual(puts[0][3]);
});

it("clears the old draft and pending intent when the connected installation changes",async()=>{
 const fallback=vi.mocked(request).getMockImplementation()!;let accepted=false;
 vi.mocked(request).mockImplementation(async(path,method,body,options)=>{
  if(path.startsWith("/amvp/configs?")&&path.includes("executor_id="+other))return {items:[],next_cursor:null,has_more:false};
  if(path===`/amvp/configs/${id}`&&method==="PUT"){accepted=true;current={...record,version:2,value:{...record.value,version:2,daily_limit_ms:180000}};return current;}
  if(path===`/amvp/configs/${id}`&&accepted)throw Error("readback lost");return fallback(path,method,body,options);
 });
 const view=render(<AdditionalSettings installations={[{executor_id:executor,client_version:"test"}]}/>);fireEvent.change(screen.getByLabelText("설치 선택"),{target:{value:executor}});fireEvent.click(await screen.findByRole("button",{name:"수정"}));fireEvent.change(screen.getByLabelText("하루 한도(분) · 비우면 무제한"),{target:{value:"3"}});save();await screen.findByRole("button",{name:"같은 저장 요청 결과 다시 확인"});
 view.rerender(<AdditionalSettings installations={[{executor_id:other,client_version:"other"}]}/>);await waitFor(()=>expect(screen.getByLabelText("설치 선택")).toHaveValue(""));expect(screen.queryByLabelText("하루 한도(분) · 비우면 무제한")).not.toBeInTheDocument();fireEvent.change(screen.getByLabelText("설치 선택"),{target:{value:other}});fireEvent.click(await screen.findByText("집중 세션 예약 · 별도 추가"));expect(screen.getByLabelText("예약 이름")).toHaveValue("");expect(screen.getByRole("button",{name:"설정 저장"})).toBeEnabled();expect(screen.queryByRole("button",{name:"같은 저장 요청 결과 다시 확인"})).not.toBeInTheDocument();expect(vi.mocked(request).mock.calls.filter(c=>c[1]==="PUT")).toHaveLength(1);
});

it("blocks preserved deletion intent while reread is unconfirmed and replays it only explicitly after success",async()=>{
 const fallback=vi.mocked(request).getMockImplementation()!;let attempts=0;
 vi.mocked(request).mockImplementation(async(path,method,body,options)=>{if(method==="DELETE"){if(++attempts===1)throw Error("delete response lost");return {operation_id:other,state:"RELEASE_PENDING",actual_effect_confirmed:false};}return fallback(path,method,body,options);});
 render(<AdditionalSettings installations={[{executor_id:executor,client_version:"test"}]}/>);fireEvent.change(screen.getByLabelText("설치 선택"),{target:{value:executor}});fireEvent.click(await screen.findByRole("button",{name:"삭제"}));fireEvent.click(within(screen.getByRole("group",{name:"설정 삭제 확인"})).getByText("삭제 요청 확인"));await waitFor(()=>expect(attempts).toBe(1));await waitFor(()=>expect(screen.getByText("삭제 요청 확인")).toBeEnabled());
 listingError=Error("offline");fireEvent.click(screen.getByText("현재 저장 설정 다시 조회"));await waitFor(()=>expect(screen.getByText("현재 저장 설정 다시 조회")).toBeEnabled());const confirm=screen.getByText("삭제 요청 확인");expect(confirm).toBeDisabled();fireEvent.click(confirm);expect(attempts).toBe(1);
 listingError=null;fireEvent.click(screen.getByText("현재 저장 설정 다시 조회"));await waitFor(()=>expect(screen.getByText("삭제 요청 확인")).toBeEnabled());fireEvent.click(screen.getByText("삭제 요청 확인"));await screen.findByText("삭제 요청을 저장했습니다. 실제 제한 해제는 확인 대기 중입니다.");const calls=vi.mocked(request).mock.calls.filter(c=>c[1]==="DELETE");expect(calls).toHaveLength(2);expect(calls[1][3]).toEqual(calls[0][3]);
});
