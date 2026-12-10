import {fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import {beforeEach,expect,it,vi} from "vitest";
import AdditionalSettings from "./AdditionalSettings";
import {request,ApiError} from "./api";
import type {ConfigRecord} from "./additionalConfigApi";
vi.mock("./api",async original=>({...await original<typeof import("./api")>(),request:vi.fn()}));
const executor="00000000-0000-4000-8000-000000000001",id="00000000-0000-4000-8000-000000000009",policy="00000000-0000-4000-8000-000000000010";
const base:ConfigRecord={config_id:id,executor_id:executor,version:4,value:{kind:"FOCUS_SCHEDULE",schedule_id:id,name:"원문 예약",enabled:true,when:{recurrence:"WEEKLY",weekdays:[1,2],start_local:"09:00",timezone:"Asia/Seoul",dst_gap:"SKIP",dst_overlap:"EARLIER_ONCE"},duration_minutes:60,conflict:"WAIT_FIXED_END",minimum_remaining_ms:60000},saved_state:"SAVED",runtime_apply_state:"PENDING",saved_runtime_revision:4,applied_runtime_revision:null,next_focus_revision:4,deleted_at:null,updated_at:"2026-11-17T00:00:00.000Z"};
const quota:ConfigRecord={...base,config_id:policy,value:{kind:"SITE_TIME",policy_id:policy,site_id:null,version:4,enabled:true,scope:{host:"example.org",include_subdomains:true},required:true,daily_limit_ms:1800000,tracking_scope:"BROWSER_ALWAYS",windows:[{window_id:"00000000-0000-4000-8000-000000000099",kind:"ALLOW_WINDOW",enabled:false,when:{recurrence:"ONCE",start_at:"2026-12-07T00:00:00.000Z",end_at:"2026-12-07T01:00:00.000Z"}}]}};
const occurrence={occurrence_id:id,schedule_id:id,schedule_version:4,scheduled_start_at:"2026-11-17T00:00:00.000Z",scheduled_end_at:"2026-11-17T01:00:00.000Z",status:"RUNNING",reason:"EXECUTION_UNKNOWN",session_id:id};
let stored:ConfigRecord[];
beforeEach(()=>{stored=[structuredClone(base),structuredClone(quota)];vi.mocked(request).mockReset().mockImplementation(async(path,method,body)=>{
 if(path.startsWith("/amvp/configs?"))return {items:stored,next_cursor:null,has_more:false};
 if(path.startsWith("/schedules?"))return {items:[{schedule_id:id,executor_id:executor}],next_cursor:null,has_more:false};
 if(path===`/schedules/${id}/occurrences`)return {items:[occurrence],next_cursor:null,has_more:false};
 if(path.includes("/usage?"))throw new ApiError("TEMPORARILY_UNAVAILABLE",503);
 if(path.startsWith("/amvp/configs/")){const target=path.split("/").at(-1);if(method==="PUT"){const old=stored.find(r=>r.config_id===target)??{...base,config_id:target!,version:0};const row={...old,version:old.version+1,value:(body as {value:ConfigRecord["value"]}).value,saved_runtime_revision:old.version+1,next_focus_revision:old.version+1};stored=[...stored.filter(r=>r.config_id!==target),row];return row;}return stored.find(r=>r.config_id===target);}
 throw new ApiError("UNEXPECTED_ROUTE",503);
});});
async function enter(){render(<AdditionalSettings installations={[{executor_id:executor,client_version:"test"}]} scheduleView onSites={vi.fn()}/>);fireEvent.change(screen.getByLabelText("설치 선택"),{target:{value:executor}});await waitFor(()=>expect(screen.getByRole("button",{name:"예약 추가"})).toBeEnabled());}
it("keeps legacy session results separate from site reservation management",async()=>{await enter();expect(screen.queryByRole("button",{name:"실행 결과"})).not.toBeInTheDocument();expect(screen.getByText(/이전 집중 세션 예약은 원문대로 보존/)).toBeInTheDocument();expect(vi.mocked(request).mock.calls.every(c=>!c[0].startsWith("/schedules"))).toBe(true);});
const writes=()=>vi.mocked(request).mock.calls.filter(call=>call[1]==="PUT");
const savedQuota=()=>stored.find(row=>row.config_id===policy)!;
const saveEdit=()=>fireEvent.click(screen.getByRole("button",{name:"예약 저장"}));
const savedNotice=()=>screen.findByText(/사이트의 예약을 저장했습니다/);
const schedule={weekdays:[1,2,3,4,5],start_local:"18:00",end_local:"22:00",end_day_offset:0,timezone:"Asia/Seoul",
 start_date:"2026-12-03",end_date:"2026-12-10"};
async function openQuota(host="example.org"){
 fireEvent.click(screen.getByRole("button",{name:host}));
 return within(await screen.findByRole("dialog",{name:"예약 수정"}));
}

it("returns from delete confirmation to the edit dialog, then restores keyboard focus to the list row",async()=>{
 await enter();
 const entry=screen.getByRole("button",{name:"example.org"});
 entry.focus();
 const editor=await openQuota();
 fireEvent.click(editor.getByRole("button",{name:"삭제"}));
 const deletion=within(await screen.findByRole("dialog",{name:"예약 삭제"}));
 expect(deletion.getByText(/example.org/)).toBeVisible();
 fireEvent.click(deletion.getByRole("button",{name:"취소"}));
 const restored=within(await screen.findByRole("dialog",{name:"예약 수정"}));
 expect(restored.getByLabelText("사용 가능 시간 · 분")).toHaveValue("30");
 fireEvent.click(restored.getByRole("button",{name:"취소"}));
 await waitFor(()=>expect(screen.getByRole("button",{name:"example.org"})).toHaveFocus());
 expect(writes()).toHaveLength(0);
});

it("opens directly into the prefilled usage tab from the registered reservation table",async()=>{
 await enter();
 const row=within(screen.getByRole("table",{name:"등록한 예약"})).getByRole("row",{name:/example.org/});
 expect(within(row).getByText("하루 30분")).toBeVisible();
 const editor=await openQuota();
 expect(editor.getByRole("tab",{name:"사용시간 제한"})).toHaveAttribute("aria-selected","true");
 expect(editor.getByRole("tab",{name:"시간대 제한"})).toBeDisabled();
 expect(editor.getByLabelText("example.org 묶음에서 제외")).toBeEnabled();
 expect(editor.getByLabelText("사용 가능 시간 · 분")).toHaveValue("30");
 expect(editor.getByRole("button",{name:"예약 저장"})).toBeDisabled();
 expect(vi.mocked(request).mock.calls.every(c=>!c[0].includes("/usage?")&&!c[0].startsWith("/schedules")&&c[1]==="GET")).toBe(true);
});

it("preserves the original clock, weekdays, dates, scope, tracking and separate windows on a duration edit",async()=>{
 const flag=structuredClone(quota.value);
 stored[1].value.quota_schedule=schedule;
 await enter();
 const editor=await openQuota();
 expect(editor.queryByRole("radio",{name:"시간 지정"})).not.toBeInTheDocument();
 expect(editor.queryByLabelText("한도 적용 시작 시각")).not.toBeInTheDocument();
 expect(editor.getByRole("checkbox",{name:"기간 없음"})).not.toBeChecked();
 expect(editor.getByLabelText("한도 적용 시작일")).toHaveValue("2026-12-03");
 expect(editor.getByLabelText("한도 적용 종료일")).toHaveValue("2026-12-10");
 expect(editor.getByRole("button",{name:"월"})).toHaveAttribute("aria-pressed","true");
 expect(editor.getByRole("button",{name:"토"})).toHaveAttribute("aria-pressed","false");
 fireEvent.change(editor.getByLabelText("사용 가능 시간 · 분"),{target:{value:"45"}});
 saveEdit();
 await savedNotice();
 expect(writes()).toHaveLength(1);
 const [path,,body,options]=writes()[0];
 expect(path).toBe(`/amvp/configs/${policy}`);
 expect(body).toMatchObject({executor_id:executor,value:{...flag,quota_schedule:schedule,daily_limit_ms:2700000}});
 expect(options).toMatchObject({version:4});
 expect(vi.mocked(request).mock.calls.some(c=>c[0]===`/amvp/configs/${policy}`&&c[1]==="GET")).toBe(true);
 expect(vi.mocked(request).mock.calls.every(c=>!c[0].includes("/focus/")&&!c[0].includes("/commands"))).toBe(true);
});

it("prefills repeat and lock duration and changes only the lock across both edit sessions",async()=>{
 savedQuota().value.quota_schedule=schedule;
 savedQuota().value.quota_lock={duration_ms:3900000,repeat:true};
 await enter();
 const editor=await openQuota();
 expect(editor.getByRole("radio",{name:"일정 시간 잠금"})).toBeChecked();
 expect(editor.getByLabelText("잠금 시간 · 시간")).toHaveValue("1");
 expect(editor.getByLabelText("잠금 시간 · 분")).toHaveValue("5");
 expect(editor.getByRole("checkbox",{name:"반복 잠금"})).toBeChecked();
 fireEvent.click(editor.getByRole("checkbox",{name:"반복 잠금"}));
 saveEdit();
 await savedNotice();
 expect(savedQuota().value).toMatchObject({...quota.value,quota_schedule:schedule,quota_lock:{duration_ms:3900000,repeat:false}});
 const reopened=await openQuota();
 fireEvent.click(reopened.getByRole("radio",{name:"종일 잠금"}));
 expect(reopened.queryByRole("checkbox",{name:"반복 잠금"})).not.toBeInTheDocument();
 saveEdit();
 await savedNotice();
 expect(savedQuota().value).toMatchObject({...quota.value,quota_schedule:schedule});
 expect(savedQuota().value).not.toHaveProperty("quota_lock");
});

it("disables an empty use duration and clears only the quota after explicit deletion",async()=>{
 savedQuota().value.quota_schedule=schedule;
 savedQuota().value.quota_lock={duration_ms:60000,repeat:true};
 await enter();
 const editor=await openQuota();
 fireEvent.change(editor.getByLabelText("사용 가능 시간 · 시간"),{target:{value:""}});
 fireEvent.change(editor.getByLabelText("사용 가능 시간 · 분"),{target:{value:""}});
 expect(editor.getByRole("button",{name:"예약 저장"})).toBeDisabled();
 fireEvent.click(editor.getByRole("button",{name:"삭제"}));
 const deletion=within(await screen.findByRole("dialog",{name:"예약 삭제"}));
 expect(writes()).toHaveLength(0);
 fireEvent.click(deletion.getByRole("button",{name:"삭제"}));
 await screen.findByText("예약을 삭제했습니다.");
 expect(savedQuota().value).toMatchObject({...quota.value,daily_limit_ms:null});
 expect(savedQuota().value).not.toHaveProperty("quota_lock");
 expect(savedQuota().value).not.toHaveProperty("quota_schedule");
});

it("rejects a concurrent update, then reopens the latest lock and saves only the requested date",async()=>{
 savedQuota().value.quota_schedule=schedule;
 savedQuota().value.quota_lock={duration_ms:120000,repeat:false};
 await enter();
 let editor=await openQuota();
 fireEvent.change(editor.getByLabelText("한도 적용 종료일"),{target:{value:"2026-12-02"}});
 expect(editor.getByRole("button",{name:"예약 저장"})).toBeDisabled();
 fireEvent.change(editor.getByLabelText("한도 적용 종료일"),{target:{value:"2026-12-24"}});
 const originalRequest=vi.mocked(request).getMockImplementation()!;
 const latestSchedule={...schedule,weekdays:[2,4],start_local:"19:00"};
 const latestLock={duration_ms:300000,repeat:true};
 const latest={...savedQuota(),version:5,value:{...savedQuota().value,version:5,quota_schedule:latestSchedule,quota_lock:latestLock}};
 stored=stored.map(row=>row.config_id===policy?latest:row);
 vi.mocked(request).mockImplementation(async(...args)=>{
  if(args[1]==="PUT"&&(args[3] as {version?:number}|undefined)?.version===4)throw new ApiError("STALE_VERSION",412);
  return originalRequest(...args);
 });
 saveEdit();
 await screen.findByRole("alert");
 expect(savedQuota()).toEqual(latest);
 fireEvent.click(editor.getByRole("button",{name:"취소"}));
 editor=await openQuota();
 expect(editor.getByLabelText("잠금 시간 · 분")).toHaveValue("5");
 expect(editor.getByRole("checkbox",{name:"반복 잠금"})).toBeChecked();
 expect(editor.getByLabelText("한도 적용 종료일")).toHaveValue("2026-12-10");
 expect(editor.getByRole("button",{name:"월"})).toHaveAttribute("aria-pressed","false");
 fireEvent.change(editor.getByLabelText("한도 적용 종료일"),{target:{value:"2026-12-24"}});
 saveEdit();
 await savedNotice();
 expect(savedQuota().value).toMatchObject({quota_lock:latestLock,quota_schedule:{...latestSchedule,end_date:"2026-12-24"},windows:quota.value.windows});
 expect(writes().at(-1)?.[3]).toMatchObject({version:5});
});

it("discards an unsaved draft when opening another site and writes only the selected site",async()=>{
 const second="00000000-0000-4000-8000-000000000011";
 stored.push({...quota,config_id:second,value:{...quota.value,policy_id:second,scope:{host:"second.example",include_subdomains:false},daily_limit_ms:60000}});
 await enter();
 const first=await openQuota();
 fireEvent.change(first.getByLabelText("사용 가능 시간 · 분"),{target:{value:"15"}});
 fireEvent.click(first.getByRole("button",{name:"취소"}));
 const other=await openQuota("second.example");
 expect(other.getByLabelText("사용 가능 시간 · 분")).toHaveValue("1");
 expect(other.getByRole("button",{name:"예약 저장"})).toBeDisabled();
 fireEvent.change(other.getByLabelText("사용 가능 시간 · 분"),{target:{value:"7"}});
 saveEdit();
 await savedNotice();
 expect(writes()).toHaveLength(1);
 expect(writes()[0][0]).toBe(`/amvp/configs/${second}`);
 expect(savedQuota().value.daily_limit_ms).toBe(1800000);
 expect(stored.find(row=>row.config_id===second)?.value).toMatchObject({daily_limit_ms:420000,scope:{host:"second.example",include_subdomains:false}});
});

it("remembers each mixed-group member's draft while switching and clears all drafts on the next list open",async()=>{
 const group="00000000-0000-4000-8000-000000000020";
 const second="00000000-0000-4000-8000-000000000011";
 savedQuota().value.quota_group_id=group;
 stored.push({...quota,config_id:second,value:{...quota.value,policy_id:second,quota_group_id:group,
  scope:{host:"second.example",include_subdomains:true},daily_limit_ms:60000}});
 await enter();
 let editor=await openQuota("example.org 외 1곳");
 const select=()=>editor.getByRole("combobox",{name:"설정을 수정할 사이트"});
 const minutes=()=>editor.getByLabelText("사용 가능 시간 · 분");
 fireEvent.change(minutes(),{target:{value:"15"}});
 fireEvent.change(select(),{target:{value:second}});
 expect(minutes()).toHaveValue("1");
 fireEvent.change(minutes(),{target:{value:"7"}});
 fireEvent.change(select(),{target:{value:policy}});
 expect(minutes()).toHaveValue("15");
 fireEvent.change(select(),{target:{value:second}});
 expect(minutes()).toHaveValue("7");
 fireEvent.click(editor.getByRole("button",{name:"취소"}));
 editor=await openQuota("example.org 외 1곳");
 expect(minutes()).toHaveValue("30");
 fireEvent.change(select(),{target:{value:second}});
 expect(minutes()).toHaveValue("1");
 expect(writes()).toHaveLength(0);
});

it("keeps the edited duration after a transient failure and retries the same write",async()=>{
 await enter();
 const editor=await openQuota();
 fireEvent.change(editor.getByLabelText("사용 가능 시간 · 분"),{target:{value:"15"}});
 const prior=vi.mocked(request).getMockImplementation()!;
 let failOnce=true;
 vi.mocked(request).mockImplementation((path,method,body,options)=>{
  if(method==="PUT"&&failOnce){failOnce=false;return Promise.reject(new ApiError("TEMPORARILY_UNAVAILABLE",503));}
  return prior(path,method,body,options);
 });
 saveEdit();
 const retry=await editor.findByRole("button",{name:"같은 저장 요청 결과 다시 확인"});
 expect(editor.getByLabelText("사용 가능 시간 · 분")).toHaveValue("15");
 expect(editor.queryByText("일일 기록 다시 조회")).not.toBeInTheDocument();
 fireEvent.click(retry);
 await savedNotice();
 expect(writes()).toHaveLength(2);
 expect(writes()[1]).toEqual(writes()[0]);
 expect(savedQuota().value.daily_limit_ms).toBe(900000);
});
it("adds a site and saves its daily budget through the existing create/readback route",async()=>{
 stored=[structuredClone(base)];await enter();
 fireEvent.click(screen.getByRole("button",{name:"예약 추가"}));
 const dialog=within(screen.getByRole("dialog",{name:"예약 추가"}));
 fireEvent.click(dialog.getByRole("tab",{name:"사용시간 제한"}));
 expect(dialog.getByRole("button",{name:"예약 추가"})).toBeDisabled();
 const host=dialog.getByLabelText("묶음에 추가할 사이트");
 fireEvent.change(host,{target:{value:"https://YouTube.com/"}});
 fireEvent.keyDown(host,{key:"Enter"});
 expect(host).toHaveValue("");
 expect(dialog.getByRole("button",{name:"youtube.com 묶음에서 제외"})).toBeVisible();
 fireEvent.change(dialog.getByLabelText("사용 가능 시간 · 시간"),{target:{value:"1"}});
 fireEvent.change(dialog.getByLabelText("사용 가능 시간 · 분"),{target:{value:"0"}});
 fireEvent.click(dialog.getByRole("button",{name:"예약 추가"}));
 await screen.findByText(/1개 사이트의 하루 한도를 저장/);
 const write=vi.mocked(request).mock.calls.find(c=>c[1]==="PUT")!;
 expect(write[2]).toMatchObject({executor_id:executor,value:{kind:"SITE_TIME",scope:{host:"youtube.com",include_subdomains:true},daily_limit_ms:3600000,enabled:true,windows:[]}});
 expect(write[3]).toMatchObject({create:true});
 expect(screen.getByRole("button",{name:"youtube.com"})).toBeVisible();
 expect(vi.mocked(request).mock.calls.every(c=>!c[0].includes("/commands"))).toBe(true);
});
it("retains a new site draft after a failed save and sends no write for an invalid host",async()=>{
 stored=[structuredClone(base)];await enter();
 fireEvent.click(screen.getByRole("button",{name:"예약 추가"}));
 const dialog=within(screen.getByRole("dialog",{name:"예약 추가"}));
 fireEvent.click(dialog.getByRole("tab",{name:"사용시간 제한"}));
 const host=dialog.getByLabelText("묶음에 추가할 사이트");
 fireEvent.change(host,{target:{value:"not a host"}});
 fireEvent.click(dialog.getByRole("button",{name:"사이트 추가"}));
 expect(dialog.getByRole("alert")).toHaveTextContent("사이트 도메인을 확인하세요");
 expect(dialog.getByRole("button",{name:"예약 추가"})).toBeDisabled();
 expect(vi.mocked(request).mock.calls.every(c=>c[1]!=="PUT")).toBe(true);
 fireEvent.change(host,{target:{value:"example.org"}});
 fireEvent.click(dialog.getByRole("button",{name:"사이트 추가"}));
 fireEvent.change(dialog.getByLabelText("사용 가능 시간 · 분"),{target:{value:"45"}});
 const prior=vi.mocked(request).getMockImplementation()!;
 vi.mocked(request).mockImplementation((path,method,body,options)=>method==="PUT"?Promise.reject(new ApiError("TEMPORARILY_UNAVAILABLE",503)):prior(path,method,body,options));
 fireEvent.click(dialog.getByRole("button",{name:"예약 추가"}));
 await dialog.findByRole("button",{name:"같은 저장 요청 결과 다시 확인"});
 expect(dialog.getByRole("button",{name:"example.org 묶음에서 제외"})).toBeVisible();
 expect(dialog.getByLabelText("사용 가능 시간 · 분")).toHaveValue("45");
});
