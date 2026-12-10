import {render,screen,fireEvent,waitFor,within} from "@testing-library/react";
import {beforeEach,expect,it,vi} from "vitest";
import AdditionalSettings from "./AdditionalSettings";
import {request} from "./api";
import {cadenceDraftResetKey} from "./cadenceDraftReset";
vi.mock("./api",()=>({request:vi.fn(),message:(e:Error)=>e.message,UiError:class extends Error{},ApiError:class extends Error{status=503}}));
const executor="00000000-0000-4000-8000-000000000001",installations=[{executor_id:executor,client_version:"test"}];
beforeEach(()=>{vi.mocked(request).mockReset();});
it("stores and clears the existing CADENCE deadline as UTC without issuing actor commands",async()=>{
 vi.mocked(request).mockResolvedValue({items:[],next_cursor:null,has_more:false});render(<AdditionalSettings installations={installations}/>);fireEvent.change(screen.getByLabelText("설치 선택"),{target:{value:executor}});fireEvent.click(await screen.findByText("반복 집중·휴식 추가"));
 let saved:unknown;vi.mocked(request).mockImplementation(async(path,method,body)=>{
  if(method==="PUT"){saved=(body as {value:unknown}).value;}
  return {config_id:path.split("/").at(-1),executor_id:executor,version:1,value:saved,saved_state:"SAVED",runtime_apply_state:"PENDING",saved_runtime_revision:1,applied_runtime_revision:null,next_focus_revision:1,deleted_at:null,updated_at:"2026-10-31T00:00:00.000Z"};
 });
 fireEvent.change(screen.getByLabelText("반복 종료 기한(UTC) · 비우면 없음"),{target:{value:"2026-11-11T09:00:00.123"}});fireEvent.click(screen.getByText("설정 저장"));await screen.findByText("설정을 저장하고 다시 조회했습니다. 브라우저 적용 상태는 별도 확인이 필요합니다.");
 expect(saved).toMatchObject({deadline_at:"2026-11-11T09:00:00.123Z"});fireEvent.change(screen.getByLabelText("반복 종료 기한(UTC) · 비우면 없음"),{target:{value:""}});fireEvent.click(screen.getByText("설정 저장"));await waitFor(()=>expect(saved).toMatchObject({deadline_at:null}));expect(vi.mocked(request).mock.calls.every(c=>!c[0].includes('/focus/'))).toBe(true);
});
it("keeps deletion visible as pending after removing the editable config",async()=>{
 const operationId=crypto.randomUUID(),id="00000000-0000-4000-8000-000000000009",record={config_id:id,executor_id:executor,version:1,value:{kind:"SITE_TIME",enabled:true},saved_state:"SAVED",runtime_apply_state:"PENDING",saved_runtime_revision:1,applied_runtime_revision:null,next_focus_revision:1,deleted_at:null,updated_at:"2026-10-30T00:00:00.000Z"};
 vi.mocked(request).mockImplementation(async(path,method)=>{if(path.startsWith('/amvp/web/site-time-deletions?'))return {read_model:'AMVP_SITE_TIME_DELETIONS_1',items:[],next_cursor:null,has_more:false};if(path===`/amvp/operations/${operationId}`)return {operation_id:operationId,state:"RELEASE_PENDING",actual_effect_confirmed:false,error_code:null};if(method==="DELETE")return {operation_id:operationId,state:"RELEASE_PENDING",actual_effect_confirmed:false,error_code:null};if(path===`/amvp/configs/${id}`)return {...record,version:2,deleted_at:"2026-10-30T00:00:01.000Z",saved_runtime_revision:2,next_focus_revision:2};return {items:[record],next_cursor:null,has_more:false};});
 render(<AdditionalSettings installations={installations}/>);fireEvent.change(screen.getByLabelText("설치 선택"),{target:{value:executor}});fireEvent.click(await screen.findByRole("button",{name:"삭제"}));fireEvent.click(within(screen.getByRole("group",{name:"설정 삭제 확인"})).getByRole("button",{name:"삭제 요청 확인"}));await screen.findByText(/삭제 버전 2 · 설정 삭제됨 · 실제 해제 확인 대기/);expect(screen.queryByRole("button",{name:"삭제"})).not.toBeInTheDocument();expect(vi.mocked(request).mock.calls.filter(c=>c[1]==="DELETE")).toHaveLength(1);
});
it("resets only the affected coordinated draft after retry confirms CADENCE deletion",async()=>{
 const owner=crypto.randomUUID(),operation=crypto.randomUUID(),id=crypto.randomUUID();
 const resetKey=cadenceDraftResetKey(owner,executor);
 const record={config_id:id,executor_id:executor,version:1,value:{kind:"CADENCE",enabled:true},
  saved_state:"SAVED",runtime_apply_state:"PENDING",saved_runtime_revision:1,
  applied_runtime_revision:null,next_focus_revision:1,deleted_at:null,updated_at:"2026-10-30T00:00:00.000Z"};
 let attempts=0;
 vi.mocked(request).mockImplementation(async(path,method)=>{
  if(method==="DELETE"){
   if(++attempts===1)throw Error("삭제 응답 미확인");
   return {operation_id:operation,state:"RELEASE_PENDING",actual_effect_confirmed:false};
  }
  if(path===`/amvp/operations/${operation}`)return {operation_id:operation,state:"RELEASE_PENDING",actual_effect_confirmed:false,error_code:null};
  if(path===`/amvp/configs/${id}`)return {...record,version:2,deleted_at:"2026-10-30T00:00:01.000Z",saved_runtime_revision:2,next_focus_revision:2};
  return {items:[record],next_cursor:null,has_more:false};
 });
 render(<AdditionalSettings installations={installations} cadenceOwner={owner}/>);
 fireEvent.change(screen.getByLabelText("설치 선택"),{target:{value:executor}});
 fireEvent.click(await screen.findByRole("button",{name:"삭제"}));
 const confirm=()=>within(screen.getByRole("group",{name:"설정 삭제 확인"})).getByRole("button",{name:"삭제 요청 확인"});
 fireEvent.click(confirm());
 await screen.findByText("삭제 응답 미확인");
 expect(localStorage.getItem(resetKey)).toBeNull();
 await waitFor(()=>expect(confirm()).toBeEnabled());
 fireEvent.click(confirm());
 await waitFor(()=>expect(localStorage.getItem(resetKey)).not.toBeNull());
 expect(localStorage.getItem(cadenceDraftResetKey("other-owner",executor))).toBeNull();
 expect(localStorage.getItem(cadenceDraftResetKey(owner,"other-executor"))).toBeNull();
 const deletes=vi.mocked(request).mock.calls.filter(call=>call[1]==="DELETE");
 expect(deletes).toHaveLength(2);
 expect(deletes[0][3]?.key).toBe(deletes[1][3]?.key);
 localStorage.removeItem(resetKey);
});
it("does not auto-select an installation or query guest data",()=>{
 render(<AdditionalSettings installations={installations}/>);expect(request).not.toHaveBeenCalled();expect(screen.getByLabelText("설치 선택")).toHaveValue("");
});
it("blocks editing after capability failure and allows explicit read retry",async()=>{
 vi.mocked(request).mockRejectedValueOnce(new Error("CAPABILITY_NOT_VERIFIED")).mockResolvedValueOnce({items:[],next_cursor:null,has_more:false});render(<AdditionalSettings installations={installations}/>);
 fireEvent.change(screen.getByLabelText("설치 선택"),{target:{value:executor}});expect(await screen.findByRole("alert")).toHaveTextContent("CAPABILITY_NOT_VERIFIED");expect(screen.queryByText("반복 집중·휴식 추가")).not.toBeInTheDocument();
 fireEvent.click(screen.getByText("현재 저장 설정 다시 조회"));expect(await screen.findByText("반복 집중·휴식 추가")).toBeEnabled();
});
it("shows all seventeen content options and saves via a version-bound API",async()=>{
 vi.mocked(request).mockResolvedValue({items:[],next_cursor:null,has_more:false});render(<AdditionalSettings installations={installations}/>);fireEvent.change(screen.getByLabelText("설치 선택"),{target:{value:executor}});fireEvent.click(await screen.findByText("콘텐츠 제한 추가"));
 expect(screen.getAllByRole("switch")).toHaveLength(20);expect(screen.getByRole("switch",{name:"Shorts 숨기기"})).toHaveAttribute("aria-checked","false");fireEvent.click(screen.getByRole("switch",{name:"Shorts 숨기기"}));
 vi.mocked(request).mockImplementation(async(path,method,body)=>{
  if(method==="PUT")return {config_id:path.split("/").at(-1),executor_id:executor,version:1,value:(body as {value:unknown}).value,saved_state:"SAVED",runtime_apply_state:"PENDING",saved_runtime_revision:1,applied_runtime_revision:null,next_focus_revision:1,deleted_at:null,updated_at:"2026-10-29T00:00:00.000Z"};
  const put=vi.mocked(request).mock.calls.find(c=>c[1]==="PUT")!;return {config_id:path.split("/").at(-1),executor_id:executor,version:1,value:(put[2] as {value:unknown}).value,saved_state:"SAVED",runtime_apply_state:"PENDING",saved_runtime_revision:1,applied_runtime_revision:null,next_focus_revision:1,deleted_at:null,updated_at:"2026-10-29T00:00:00.000Z"};
 });fireEvent.click(screen.getByText("설정 저장"));await waitFor(()=>expect(screen.getByRole("status")).toHaveTextContent("설정을 저장하고 다시 조회했습니다"));
 expect(screen.getAllByText(/저장됨 · 다음 집중 적용 대기/).length).toBeGreaterThan(0);
});

it("shows only savable recurrence choices for focus schedules", async () => {
 vi.mocked(request).mockResolvedValue({items:[],next_cursor:null,has_more:false});
 render(<AdditionalSettings installations={installations}/>);
 fireEvent.change(screen.getByLabelText("설치 선택"),{target:{value:executor}});
 fireEvent.click(await screen.findByRole("button",{name:"집중 세션 예약 · 별도 추가"}));
 const recurrence=screen.getByLabelText("반복 방식");
 expect(recurrence).toHaveValue("WEEKLY");
 expect(within(recurrence).getByRole("option",{name:"한 번"})).toBeDisabled();
 fireEvent.change(recurrence,{target:{value:"ONCE"}});
 expect(recurrence).toHaveValue("WEEKLY");
 const duration=screen.getByLabelText("집중 시간(분)");
 expect(duration).toHaveAttribute("min","2");
 fireEvent.change(duration,{target:{value:"1"}});
 const submit=screen.getByRole("button",{name:"설정 저장"});
 expect(submit).toBeDisabled();
 fireEvent.submit(submit.closest("form")!);
 expect(vi.mocked(request).mock.calls.some(([,method])=>method==="PUT")).toBe(false);
 fireEvent.change(duration,{target:{value:"2"}});
 expect(submit).toBeEnabled();
});

it("preserves an existing one-time focus schedule until the user explicitly changes the recurrence", async () => {
 const config_id="00000000-0000-4000-8000-000000000009";
 const original={kind:"FOCUS_SCHEDULE",schedule_id:config_id,name:"이전 예약",enabled:false,
  duration_minutes:25,when:{recurrence:"ONCE",start_at:"2026-11-30T00:00:00.000Z"}};
 const record={config_id,executor_id:executor,version:1,value:original,saved_state:"SAVED",
  runtime_apply_state:"PENDING",saved_runtime_revision:1,applied_runtime_revision:null,
  next_focus_revision:1,deleted_at:null,updated_at:"2026-11-30T00:00:00.000Z"};
 let persisted:unknown=record;
 vi.mocked(request).mockImplementation(async(path,method,body)=>{
  if(method==="PUT")persisted={...record,version:2,value:(body as {value:unknown}).value,
   saved_runtime_revision:2,next_focus_revision:2};
  if(path==="/amvp/configs/"+config_id)return persisted;
  return {items:[record],next_cursor:null,has_more:false};
 });
 render(<AdditionalSettings installations={installations}/>);
 fireEvent.change(screen.getByLabelText("설치 선택"),{target:{value:executor}});
 fireEvent.click(await screen.findByRole("button",{name:"수정"}));
 const recurrence=screen.getByLabelText("반복 방식");
 expect(recurrence).toHaveValue("ONCE");
 expect(screen.getByLabelText("시작 날짜·시각(UTC)")).toHaveValue("2026-11-30T00:00");
 const submit=screen.getByRole("button",{name:"설정 저장"});
 expect(submit).toBeDisabled();
 fireEvent.submit(submit.closest("form")!);
 expect(vi.mocked(request).mock.calls.some(([,method])=>method==="PUT")).toBe(false);

 fireEvent.change(recurrence,{target:{value:"WEEKLY"}});
 expect(submit).toBeEnabled();
 fireEvent.click(submit);
 await screen.findByText("예약 설정을 저장했습니다. 자동 시작은 확인되지 않았습니다.");
 const saved=vi.mocked(request).mock.calls.filter(([,method])=>method==="PUT");
 expect(saved).toHaveLength(1);
 expect(saved[0][2]).toMatchObject({value:{name:"이전 예약",when:{recurrence:"WEEKLY"}}});
 expect(original.when.recurrence).toBe("ONCE");
});

it("requires a two-minute weekly window before enabling a saved one-minute schedule",async()=>{
 const id="00000000-0000-4000-8000-000000000009";
 const record={config_id:id,executor_id:executor,version:1,value:{kind:"FOCUS_SCHEDULE",schedule_id:id,
  name:"기존 1분 예약",enabled:true,duration_minutes:1,when:{recurrence:"WEEKLY",weekdays:[1],
  start_local:"09:00",timezone:"Asia/Seoul",dst_gap:"SKIP",dst_overlap:"EARLIER_ONCE"},
  conflict:"WAIT_FIXED_END",minimum_remaining_ms:60000},saved_state:"SAVED",
  runtime_apply_state:"PENDING",saved_runtime_revision:1,applied_runtime_revision:null,
  next_focus_revision:1,deleted_at:null,updated_at:"2026-11-30T00:00:00.000Z"};
 vi.mocked(request).mockResolvedValue({items:[record],next_cursor:null,has_more:false});
 render(<AdditionalSettings installations={installations}/>);
 fireEvent.change(screen.getByLabelText("설치 선택"),{target:{value:executor}});
 fireEvent.click(await screen.findByRole("button",{name:"수정"}));
 const duration=screen.getByLabelText("집중 시간(분)");
 const toggle=screen.getByRole("switch",{name:"이 설정 사용"});
 const submit=screen.getByRole("button",{name:"설정 저장"});
 expect(duration).toHaveValue(1);
 expect(submit).toBeDisabled();
 fireEvent.click(toggle);
 expect(duration).toHaveAttribute("min","1");
 expect(submit).toBeEnabled();
 fireEvent.click(toggle);
 expect(submit).toBeDisabled();
 fireEvent.change(duration,{target:{value:"2"}});
 expect(submit).toBeEnabled();
});

it("labels each focus reservation with its saved name and start time",async()=>{
 const records=[["오전 집중","09:10"],["오후 집중","15:20"]].map(([name,start_local])=>{
  const id=crypto.randomUUID();
  return {config_id:id,executor_id:executor,version:1,
   value:{kind:"FOCUS_SCHEDULE",schedule_id:id,name,when:{recurrence:"WEEKLY",weekdays:[1,4],start_local,timezone:"Asia/Seoul"}},
   saved_state:"SAVED",runtime_apply_state:"PENDING",saved_runtime_revision:1,applied_runtime_revision:null,
   next_focus_revision:1,deleted_at:null,updated_at:"2026-12-03T00:00:00.000Z"};
 });
 vi.mocked(request).mockImplementation(async path=>path.startsWith("/amvp/configs?")?
  {items:records,next_cursor:null,has_more:false}:{items:[]});
 render(<AdditionalSettings installations={installations}/>);
 fireEvent.change(screen.getByLabelText("설치 선택"),{target:{value:executor}});
 expect((await screen.findByText("오전 집중")).closest("li")).toHaveTextContent("매주 월·목 09:10");
 expect(screen.getByText("오후 집중").closest("li")).toHaveTextContent("매주 월·목 15:20");
});
