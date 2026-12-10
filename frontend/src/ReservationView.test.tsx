import {act,fireEvent,render,screen,waitFor,within} from "@testing-library/react";import {beforeEach,expect,it,vi} from "vitest";import AdditionalSettings from "./AdditionalSettings";import {request,ApiError} from "./api";import type {ConfigRecord} from "./additionalConfigApi";import {reservationWindowValid} from "./SiteReservationEditor";import type {TimeWindow} from "./TimeRuleEditor";
vi.mock("./api",async original=>({...await original<typeof import("./api")>(),request:vi.fn()}));const executor="00000000-0000-4000-8000-000000000001",other="00000000-0000-4000-8000-000000000003",id="00000000-0000-4000-8000-000000000009";const installations=[{executor_id:executor,client_version:"test"},{executor_id:other,client_version:"other"}];const block:TimeWindow={window_id:"00000000-0000-4000-8000-000000000012",kind:"BLOCK_WINDOW",enabled:true,when:{recurrence:"WEEKLY",weekdays:[1,2],start_local:"09:00",end_local:"10:00",end_day_offset:0,timezone:"Asia/Seoul",dst_gap:"SKIP",dst_overlap:"EARLIER_ONCE"}};const allow={...block,window_id:"00000000-0000-4000-8000-000000000013",kind:"ALLOW_WINDOW"};const base:ConfigRecord={config_id:id,executor_id:executor,version:4,value:{kind:"SITE_TIME",policy_id:id,version:4,site_id:"12",enabled:true,scope:{host:"example.org",include_subdomains:true},daily_limit_ms:1800000,tracking_scope:"BROWSER_ALWAYS",windows:[block,allow]},saved_state:"SAVED",runtime_apply_state:"PENDING",saved_runtime_revision:4,applied_runtime_revision:null,next_focus_revision:4,deleted_at:null,updated_at:"2026-11-17T00:00:00.000Z"};let stored:ConfigRecord[],acks:Map<string,ConfigRecord>;
beforeEach(()=>{stored=[structuredClone(base)];acks=new Map();vi.mocked(request).mockReset().mockImplementation(async(path,method,body,options)=>{if(path.startsWith("/amvp/configs?"))return {items:path.includes(other)?[]:stored,next_cursor:null,has_more:false};if(path.startsWith("/amvp/configs/")){const rid=path.split('/').at(-1)!;if(method==="DELETE"){stored=stored.filter(row=>row.config_id!==rid);return {operation_id:crypto.randomUUID(),state:"RELEASE_PENDING",actual_effect_confirmed:false};}if(method==="PUT"){if(options?.key&&acks.has(options.key))return acks.get(options.key);const prior=stored.find(r=>r.config_id===rid),version=(prior?.version??0)+1,value=structuredClone((body as {value:ConfigRecord['value']}).value);value.version=version;const row={...base,config_id:rid,value,version,saved_runtime_revision:version,next_focus_revision:version};stored=[...stored.filter(r=>r.config_id!==rid),row];if(options?.key)acks.set(options.key,row);return row;}return stored.find(r=>r.config_id===rid);}throw new ApiError("UNEXPECTED_TEST_ROUTE",503);});});
async function enter(){render(<AdditionalSettings installations={installations} scheduleView onSites={vi.fn()}/>);expect(request).not.toHaveBeenCalled();fireEvent.change(screen.getByLabelText("설치 선택"),{target:{value:executor}});await waitFor(()=>expect(screen.getByRole("button",{name:"예약 추가"})).toBeEnabled());}
async function edit(){await enter();fireEvent.click(within(screen.getByRole('table',{name:'등록한 예약'})).getByRole('button',{name:/\.org|\.com/}));}
const writes=()=>vi.mocked(request).mock.calls.filter(c=>c[1]==='PUT');
it('accepts exactly full-day next-day and rejects zero or more than24h',()=>{expect(reservationWindowValid({...block,when:{...block.when,recurrence:'WEEKLY',weekdays:[1],start_local:'09:00',end_local:'09:00',end_day_offset:1,timezone:'Asia/Seoul',dst_gap:'SKIP',dst_overlap:'EARLIER_ONCE'}})).toBe(true);for(const offset of [0,2])expect(reservationWindowValid({...block,when:{...block.when,recurrence:'WEEKLY',weekdays:[1],start_local:'09:00',end_local:'09:00',end_day_offset:offset,timezone:'Asia/Seoul',dst_gap:'SKIP',dst_overlap:'EARLIER_ONCE'}})).toBe(false);});
it('stores a domain BLOCK_WINDOW with CAS and preserves quota, scope and other windows',async()=>{await edit();const region=within(screen.getByRole('region',{name:'차단 시간 설정'}));fireEvent.change(region.getByLabelText('종료 시각'),{target:{value:'09:00'}});expect(screen.getByRole('button',{name:'예약 저장'})).toBeEnabled();expect(region.getByText(/같은 시각까지 24시간/)).toBeInTheDocument();fireEvent.click(screen.getByRole('button',{name:'예약 저장'}));await screen.findByText(/설정을 저장하고 다시 조회했습니다/);const call=writes()[0];expect(call[3]).toMatchObject({version:4});const value=(call[2] as {value:ConfigRecord['value']}).value;expect(value.kind).toBe('SITE_TIME');expect(value.scope).toEqual(base.value.scope);expect(value.daily_limit_ms).toBe(1800000);expect(value.site_id).toBe('12');expect((value.windows as TimeWindow[])[1]).toEqual(allow);expect((value.windows as TimeWindow[])[0].when).toMatchObject({start_local:'09:00',end_local:'09:00',end_day_offset:1});expect(value).not.toHaveProperty('duration_minutes');expect(screen.queryByRole('heading',{name:'집중할 요일과 시간'})).not.toBeInTheDocument();});
it('new reservation requests domain and never creates FOCUS_SCHEDULE',async()=>{await enter();fireEvent.click(screen.getByRole('button',{name:'예약 추가'}));expect(within(screen.getByRole('dialog',{name:'예약 추가'})).getByRole('button',{name:'예약 추가'})).toBeDisabled();fireEvent.change(screen.getByLabelText('묶음에 추가할 사이트'),{target:{value:'youtube.com'}});fireEvent.click(screen.getByRole('button',{name:'사이트 추가'}));fireEvent.click(within(screen.getByRole('dialog',{name:'예약 추가'})).getByRole('button',{name:'예약 추가'}));await screen.findByText(/설정을 저장하고 다시 조회했습니다/);const value=(writes()[0][2] as {value:ConfigRecord['value']}).value;expect(value).toMatchObject({kind:'SITE_TIME',daily_limit_ms:null,scope:{host:'youtube.com',include_subdomains:true}});expect(value.windows).toHaveLength(1);expect(writes()[0][3]).toMatchObject({create:true});});
it('saves a one-date time window using clocks and matching weekday',async()=>{
 await enter();
 fireEvent.click(screen.getByRole('button',{name:'예약 추가'}));
 const dialog=within(screen.getByRole('dialog',{name:'예약 추가'}));
 expect(dialog.queryByLabelText('반복 방식')).not.toBeInTheDocument();
 expect(dialog.queryByLabelText('반복 잠금')).not.toBeInTheDocument();
 expect(dialog.queryByLabelText(/예약 이름/)).not.toBeInTheDocument();
 fireEvent.change(dialog.getByLabelText('묶음에 추가할 사이트'),{target:{value:'youtube.com'}});
 fireEvent.click(dialog.getByRole('button',{name:'사이트 추가'}));
 const saturday=dialog.getByRole('button',{name:'토요일'});
 expect(saturday).toHaveAttribute('aria-pressed','false');
 const periodToggle=dialog.getByLabelText('기간 없음');
 if((periodToggle as HTMLInputElement).checked)fireEvent.click(periodToggle);
 fireEvent.change(dialog.getByLabelText('예약 시작일'),{target:{value:'2026-12-05'}});
 fireEvent.change(dialog.getByLabelText('예약 종료일'),{target:{value:'2026-12-06'}});
 fireEvent.change(dialog.getByLabelText('시작 시각'),{target:{value:'23:30'}});
 fireEvent.change(dialog.getByLabelText('종료 시각'),{target:{value:'00:30'}});
 const save=dialog.getByRole('button',{name:'예약 추가'});
 expect(dialog.getByRole('alert')).toHaveTextContent('선택한 날짜에 해당하는 요일을 포함해 주세요.');
 expect(save).toBeDisabled();
 expect(writes()).toHaveLength(0);
 fireEvent.change(dialog.getByLabelText('예약 종료일'),{target:{value:'2026-12-05'}});
 expect(save).toBeDisabled();
 fireEvent.click(saturday);
 expect(dialog.queryByRole('alert')).not.toBeInTheDocument();
 expect(save).toBeEnabled();
 fireEvent.click(save);
 await screen.findByText(/설정을 저장하고 다시 조회했습니다/);
 const value=(writes()[0][2] as {value:ConfigRecord['value']}).value;
 expect(value.reservation).toMatchObject({start_date:'2026-12-05',end_date:'2026-12-05'});
 expect((value.windows as TimeWindow[])[0].when).toMatchObject({
  recurrence:'WEEKLY',weekdays:expect.arrayContaining([6]),start_local:'23:30',end_local:'00:30',end_day_offset:1,
 });
});
it('existing domain must open its policy rather than overwrite quota with a duplicate',async()=>{await enter();fireEvent.click(screen.getByRole('button',{name:'예약 추가'}));fireEvent.change(screen.getByLabelText('묶음에 추가할 사이트'),{target:{value:'example.org'}});expect(within(screen.getByRole('dialog',{name:'예약 추가'})).getByRole('button',{name:'예약 추가'})).toBeDisabled();fireEvent.click(screen.getByRole('button',{name:/기존 사이트 정책 열기/}));expect(screen.getByRole('dialog')).toHaveTextContent('example.org');expect(screen.queryByText('기존 제한·적용 상세')).not.toBeInTheDocument();expect(stored[0].value.daily_limit_ms).toBe(1800000);expect(writes()).toHaveLength(0);});
it('keeps the reservation window, quota and allow windows without nested add or delete controls',async()=>{await edit();expect(screen.queryByRole('button',{name:/차단 시간대.*(추가|삭제)/})).not.toBeInTheDocument();expect(screen.queryByLabelText('이 시간대 사용')).not.toBeInTheDocument();fireEvent.click(screen.getByRole('button',{name:'예약 저장'}));await screen.findByText(/설정을 저장하고 다시 조회했습니다/);expect((writes()[0][2] as {value:ConfigRecord['value']}).value).toMatchObject({daily_limit_ms:1800000,windows:[block,allow]});expect(vi.mocked(request).mock.calls.some(c=>c[1]==='DELETE')).toBe(false);});
it('rejects empty weekdays and keeps automatic offsets within a day',async()=>{await edit();const group=within(screen.getByRole('group',{name:'차단 요일'}));fireEvent.click(group.getByRole('button',{name:'월요일'}));fireEvent.click(group.getByRole('button',{name:'화요일'}));expect(screen.getByRole('button',{name:'예약 저장'})).toBeDisabled();fireEvent.click(group.getByRole('button',{name:'수요일'}));expect(screen.queryByLabelText('종료 날짜')).not.toBeInTheDocument();expect(screen.getByRole('button',{name:'예약 저장'})).toBeEnabled();expect(screen.getByLabelText('종료 시각')).toHaveValue('10:00');expect(writes()).toHaveLength(0);});
it('cancels the draft without a write and reopens saved data',async()=>{await edit();fireEvent.change(screen.getByLabelText('종료 시각'),{target:{value:'11:00'}});fireEvent.click(screen.getByRole('button',{name:'취소'}));fireEvent.click(within(screen.getByRole('table',{name:'등록한 예약'})).getByRole('button',{name:/\.org|\.com/}));expect(screen.getByRole('dialog')).toHaveTextContent('example.org');expect(screen.getByLabelText('종료 시각')).toHaveValue('10:00');expect(writes()).toHaveLength(0);});
it('reuses the immutable key and payload after PUT ACK but lost requery',async()=>{await edit();const prior=vi.mocked(request).getMockImplementation()!;let lost=true;vi.mocked(request).mockImplementation(async(...args)=>{if(args[0]===`/amvp/configs/${id}`&&args[1]==='GET'&&lost)throw Error('readback lost');return prior(...args);});fireEvent.click(screen.getByRole('button',{name:'예약 저장'}));await screen.findByRole('alert');lost=false;fireEvent.click(screen.getByRole('button',{name:'같은 저장 요청 결과 다시 확인'}));await screen.findByText(/설정을 저장하고 다시 조회했습니다/);expect(writes()).toHaveLength(2);expect(writes()[0][3]?.key).toBe(writes()[1][3]?.key);expect(writes()[0][2]).toEqual(writes()[1][2]);});
it('does not list legacy FOCUS_SCHEDULE as a site reservation or call its actor',async()=>{stored.push({...base,config_id:'00000000-0000-4000-8000-000000000099',value:{kind:'FOCUS_SCHEDULE',name:'legacy',duration_minutes:180}});await enter();expect(screen.queryByText('legacy')).not.toBeInTheDocument();expect(screen.getByText(/이전 집중 세션 예약은 원문대로 보존/)).toBeInTheDocument();expect(vi.mocked(request).mock.calls.some(c=>c[0].includes('schedule')&&!c[0].includes('configs'))).toBe(false);});
it('retires old executor401 while current401 expires authentication',async()=>{let rejectOld!:(e:Error)=>void;vi.mocked(request).mockImplementation(p=>p.includes(other)?Promise.reject(new ApiError('UNAUTHENTICATED',401)):new Promise((_,r)=>{rejectOld=r;}));const expired=vi.fn();window.addEventListener('focurve:authentication-expired',expired);try{const v=render(<AdditionalSettings installations={installations} scheduleView/>);fireEvent.change(screen.getByLabelText('설치 선택'),{target:{value:executor}});v.unmount();await act(async()=>rejectOld(new ApiError('UNAUTHENTICATED',401)));expect(expired).not.toHaveBeenCalled();render(<AdditionalSettings installations={installations} scheduleView/>);fireEvent.change(screen.getByLabelText('설치 선택'),{target:{value:other}});await waitFor(()=>expect(expired).toHaveBeenCalledOnce());}finally{window.removeEventListener('focurve:authentication-expired',expired);}});

it('shows the existing primary site once and lets additions use the same picker',async()=>{
 await edit();
 const editor=within(screen.getByRole('dialog'));
 expect(editor.queryByRole('heading',{name:'대상 사이트'})).not.toBeInTheDocument();
 expect(editor.queryByLabelText('예약 사이트 도메인')).not.toBeInTheDocument();
 expect(editor.queryByRole('button',{name:'example.org 묶음에서 제외'})).not.toBeInTheDocument();
 expect(editor.getByText(/기존 설정:/)).toBeInTheDocument();
 expect(editor.getAllByRole('button',{name:'사이트 추가'})).toHaveLength(1);
});
it('does not convert a malformed window original into a guessed weekly draft',async()=>{stored=[{...base,value:{...base.value,windows:[{window_id:block.window_id,kind:'BLOCK_WINDOW',enabled:true,when:null}]}}];await enter();fireEvent.click(within(screen.getByRole('table',{name:'등록한 예약'})).getByRole('button',{name:/\.org|\.com/}));expect(screen.getByRole('button',{name:'예약 저장'})).toBeDisabled();expect(screen.getByText(/시간 설정을 확인할 수 없습니다/)).toBeInTheDocument();expect(writes()).toHaveLength(0);});

it('refuses duplicate window identifiers instead of deleting another window with the same id',async()=>{stored=[{...base,value:{...base.value,windows:[block,{...allow,window_id:block.window_id}]}}];await enter();fireEvent.click(within(screen.getByRole('table',{name:'등록한 예약'})).getByRole('button',{name:/\.org|\.com/}));expect(screen.getByText(/중복된 시간 설정/)).toBeInTheDocument();expect(screen.queryByRole('button',{name:'차단 시간대 1 삭제'})).not.toBeInTheDocument();expect(screen.getByRole('button',{name:'예약 저장'})).toBeDisabled();expect(writes()).toHaveLength(0);});

it('preserves an unsupported other window and refuses to rewrite its policy',async()=>{stored=[{...base,value:{...base.value,windows:[block,{window_id:allow.window_id,kind:'ALLOW_WINDOW',enabled:false,when:null}]}}];await enter();fireEvent.click(within(screen.getByRole('table',{name:'등록한 예약'})).getByRole('button',{name:/\.org|\.com/}));expect(screen.getByText(/기존 시간 설정을 확인할 수 없습니다/)).toBeInTheDocument();expect(screen.getByRole('button',{name:'예약 저장'})).toBeDisabled();expect(writes()).toHaveLength(0);});

it('does not borrow the machine timezone when a stored weekly window lacks its timezone',()=>{const w=structuredClone(block);delete (w.when as unknown as Record<string,unknown>).timezone;expect(reservationWindowValid(w)).toBe(false);});

it('saves a site quota directly while keeping its existing time windows',async()=>{
 await edit();
 fireEvent.click(screen.getByRole('tab',{name:'사용시간 제한'}));
 expect(screen.getByLabelText('사용 가능 시간 · 분')).toHaveValue("30");
 fireEvent.change(screen.getByLabelText('사용 가능 시간 · 분'),{target:{value:'45'}});
 fireEvent.click(screen.getByRole('button',{name:'예약 저장'}));
 await screen.findByText(/1개 사이트의 하루 한도를 저장/);
 expect(writes()).toHaveLength(1);
 expect(writes()[0][3]).toMatchObject({version:4});
 expect(stored[0].value).toMatchObject({daily_limit_ms:2700000,windows:[block,allow]});
});

it('keeps supported window and site drafts on list-close without changing cancel semantics',async()=>{await edit();fireEvent.change(screen.getByLabelText('종료 시각'),{target:{value:'11:30'}});fireEvent.click(screen.getByRole('button',{name:'예약 닫기'}));fireEvent.click(within(screen.getByRole('table',{name:'등록한 예약'})).getByRole('button',{name:/\.org|\.com/}));expect(screen.getByLabelText('종료 시각')).toHaveValue('11:30');fireEvent.click(screen.getByRole('button',{name:'취소'}));fireEvent.click(within(screen.getByRole('table',{name:'등록한 예약'})).getByRole('button',{name:/\.org|\.com/}));expect(screen.getByLabelText('종료 시각')).toHaveValue('10:00');expect(writes()).toHaveLength(0);});
it('returns to the reservation list with one confirmation and does not request deletion history',async()=>{
 await edit();
 fireEvent.click(screen.getByRole('button',{name:'삭제'}));
 fireEvent.click(screen.getByRole('button',{name:'삭제 요청 확인'}));
 await screen.findByText('예약을 목록에서 삭제했습니다.');
 expect(screen.getByText('저장된 예약이 없습니다.')).toBeInTheDocument();
 expect(screen.queryByText('삭제 요청·해제 확인')).not.toBeInTheDocument();
 expect(vi.mocked(request).mock.calls.some(([path])=>path.startsWith('/amvp/web/site-time-deletions'))).toBe(false);
});
it("opens the saved legacy group directly in the add layout and discards a cancelled edit",async()=>{
 const hosts=["youtube.com","naver.com","google.com"];
 stored=hosts.map((host,index)=>{
  const policyId="00000000-0000-4000-8000-00000000002"+index;
  return {...base,config_id:policyId,value:{...base.value,policy_id:policyId,scope:{host,include_subdomains:true},
   windows:[],daily_limit_ms:60000,quota_lock:{duration_ms:60000,repeat:true}}};
 });
 await enter();
 const trigger=screen.getByRole("button",{name:"youtube.com 외 2곳"});
 const group=within(trigger.closest('[role="row"]') as HTMLElement);
 expect(group.getAllByRole("button")).toHaveLength(1);
 fireEvent.click(group.getByRole("cell",{name:/저장 켜짐/}));
 const dialog=within(screen.getByRole("dialog",{name:"예약 수정"}));
 for(const host of hosts)expect(dialog.getByRole("button",{name:host+" 묶음에서 제외"})).toBeVisible();
 expect(dialog.getByRole("tab",{name:"사용시간 제한"})).toHaveAttribute("aria-selected","true");
 expect(dialog.getByLabelText("잠금 시간 · 분")).toHaveValue("1");
 expect(dialog.getByRole("checkbox",{name:"반복 잠금"})).toBeChecked();
 fireEvent.change(dialog.getByLabelText("사용 가능 시간 · 분"),{target:{value:"8"}});
 fireEvent.click(dialog.getByRole("button",{name:"취소"}));
 expect(trigger).toHaveFocus();
 fireEvent.click(trigger);
 expect(within(screen.getByRole("dialog",{name:"예약 수정"})).getByLabelText("사용 가능 시간 · 분")).toHaveValue("1");
 expect(writes()).toHaveLength(0);
});

async function openUsageFor(hosts:string[],minutes:string){
 await enter();
 fireEvent.click(screen.getByRole("button",{name:"예약 추가"}));
 const dialog=within(screen.getByRole("dialog",{name:"예약 추가"}));
 for(const host of hosts){
  fireEvent.change(dialog.getByLabelText("묶음에 추가할 사이트"),{target:{value:host}});
  fireEvent.click(dialog.getByRole("button",{name:"사이트 추가"}));
 }
 fireEvent.click(dialog.getByRole("tab",{name:"사용시간 제한"}));
 fireEvent.change(dialog.getByLabelText("사용 가능 시간 · 분"),{target:{value:minutes}});
 return dialog;
}

it("saves the same quota for distinct sites and preserves an existing window policy",async()=>{
 const dialog=await openUsageFor(["example.org","youtube.com","https://youtube.com"],"18");
 expect(dialog.getAllByRole("button",{name:"youtube.com 묶음에서 제외"})).toHaveLength(1);
 fireEvent.click(dialog.getByRole("button",{name:"예약 추가"}));
 await screen.findByText(/2개 사이트의 하루 한도를 저장/);
 expect(writes()).toHaveLength(2);
 expect(stored.find(row=>row.config_id===id)?.value).toMatchObject({scope:base.value.scope,windows:[block,allow],daily_limit_ms:1080000});
 expect(stored.find(row=>row.config_id!==id)?.value).toMatchObject({scope:{host:"youtube.com",include_subdomains:true},windows:[],daily_limit_ms:1080000});
 expect(writes()[0][3]).toMatchObject({version:4});
 expect(writes()[1][3]).toMatchObject({create:true});
 expect(stored.every(row=>!("quota_schedule" in row.value))).toBe(true);
 expect(stored.every(row=>!("quota_lock" in row.value))).toBe(true);
});

it("saves per-site timed locks and preserves the original schedule and name of an existing quota",async()=>{
 const schedule={weekdays:[2,4],start_local:"22:00",end_local:"02:00",end_day_offset:1,timezone:"Asia/Seoul",start_date:"2026-12-07",end_date:"2026-12-20"};
 const reservation={name:"기존 야간 제한",additional_scopes:[],start_date:null,end_date:null};
 stored=[{...base,value:{...base.value,quota_schedule:schedule,reservation}}];
 const dialog=await openUsageFor(["example.org","youtube.com"],"1");
 expect(dialog.getByRole("group",{name:"한도 적용 요일"})).toBeVisible();
 expect(dialog.queryByLabelText(/예약 이름/)).not.toBeInTheDocument();
 expect(dialog.queryByLabelText(/한도 적용 (시작|종료) 시각/)).not.toBeInTheDocument();
 fireEvent.click(dialog.getByRole("radio",{name:"일정 시간 잠금"}));
 expect(dialog.getByLabelText("한도 적용 시작일")).toBeDisabled();
 expect(dialog.getByRole("checkbox",{name:"기간 없음"})).toBeChecked();
 fireEvent.change(dialog.getByLabelText("잠금 시간 · 분"),{target:{value:"1"}});
 fireEvent.click(dialog.getByRole("checkbox",{name:"반복 잠금"}));
 fireEvent.click(dialog.getByRole("button",{name:"예약 추가"}));
 await screen.findByText(/2개 사이트의 하루 한도를 저장/);
 expect(writes()).toHaveLength(2);
 const existing=stored.find(row=>row.config_id===id)?.value;
 const created=stored.find(row=>row.config_id!==id)?.value;
 expect(existing).toMatchObject({quota_schedule:schedule,reservation,windows:[block,allow]});
 expect(created).not.toHaveProperty("quota_schedule");
 expect(created).not.toHaveProperty("reservation");
 expect(stored.every(row=>row.value.daily_limit_ms===60000)).toBe(true);
 expect(stored.map(row=>row.value.quota_lock)).toEqual([{duration_ms:60000,repeat:true},{duration_ms:60000,repeat:true}]);
});

it("applies an explicit quota calendar to each site and retains legacy clock ranges",async()=>{
 const schedule={weekdays:[2,4],start_local:"22:00",end_local:"02:00",end_day_offset:1,timezone:"Asia/Seoul",start_date:"2026-12-07",end_date:"2026-12-20"};
 stored=[{...base,value:{...base.value,quota_schedule:schedule}}];
 const dialog=await openUsageFor(["example.org","youtube.com"],"13");
 fireEvent.click(dialog.getByRole("radio",{name:"일정 시간 잠금"}));
 const days=within(dialog.getByRole("group",{name:"한도 적용 요일"}));
 for(const day of ["월","화","수","목","금","토","일"]){
  const button=days.getByRole("button",{name:new RegExp(`^${day}(요일)?$`)});
  if((button.getAttribute("aria-pressed")==="true")!==(day==="금"))fireEvent.click(button);
 }
 const noPeriod=dialog.getByRole("checkbox",{name:"기간 없음"});
 if((noPeriod as HTMLInputElement).checked)fireEvent.click(noPeriod);
 fireEvent.change(dialog.getByLabelText("한도 적용 시작일"),{target:{value:"2026-12-11"}});
 fireEvent.change(dialog.getByLabelText("한도 적용 종료일"),{target:{value:"2026-12-18"}});
 fireEvent.click(dialog.getByRole("button",{name:"예약 추가"}));
 await screen.findByText(/2개 사이트의 하루 한도를 저장/);
 expect(writes()).toHaveLength(2);
 const calendar={weekdays:[5],start_date:"2026-12-11",end_date:"2026-12-18"};
 expect(stored.find(row=>row.config_id===id)?.value.quota_schedule).toEqual({...schedule,...calendar});
 expect(stored.find(row=>row.config_id!==id)?.value.quota_schedule).toEqual({
  ...calendar,start_local:"00:00",end_local:"00:00",end_day_offset:1,timezone:"Asia/Seoul",
 });
});

it("does not write invalid timed locks and preserves the draft for Chrome update",async()=>{
 const dialog=await openUsageFor(["example.org"],"30");
 fireEvent.click(dialog.getByRole("radio",{name:"일정 시간 잠금"}));
 fireEvent.change(dialog.getByLabelText("잠금 시간 · 분"),{target:{value:"0"}});
 expect(dialog.getByRole("button",{name:"예약 추가"})).toBeDisabled();
 expect(writes()).toHaveLength(0);
 fireEvent.change(dialog.getByLabelText("잠금 시간 · 분"),{target:{value:"1"}});
 const prior=vi.mocked(request).getMockImplementation()!;
 vi.mocked(request).mockImplementation(async(...args)=>args[1]==="PUT"?Promise.reject(new ApiError("EXTENSION_UPDATE_REQUIRED",409)):prior(...args));
 fireEvent.click(dialog.getByRole("button",{name:"예약 추가"}));
 expect(await dialog.findByRole("alert")).toHaveTextContent("FoCurve Chrome 확장을 0.1.41 이상으로 업데이트하세요");
 expect(dialog.getByLabelText("잠금 시간 · 분")).toHaveValue("1");
 expect(writes()[0][2]).toMatchObject({value:{quota_lock:{duration_ms:60000,repeat:false}}});
 expect(stored[0].value).toEqual(base.value);
});

it("explains an incompatible quota contract and preserves the draft",async()=>{
 const dialog=await openUsageFor(["example.org"],"31");
 const prior=vi.mocked(request).getMockImplementation()!;
 vi.mocked(request).mockImplementation(async(...args)=>args[1]==="PUT"?Promise.reject(new ApiError("UNSUPPORTED_CONTRACT",422)):prior(...args));
 fireEvent.click(dialog.getByRole("button",{name:"예약 추가"}));
 expect(await dialog.findByRole("alert")).toHaveTextContent("확장을 최신 버전으로 업데이트한 뒤 저장하세요");
 expect(dialog.getByLabelText("사용 가능 시간 · 분")).toHaveValue("31");
 expect(stored[0].value).toEqual(base.value);
});

it("keeps a grouped time reservation and gives its sites separate quotas",async()=>{
 stored=[{...base,value:{...base.value,daily_limit_ms:null,reservation:{
  name:"공부 모음",additional_scopes:[{host:"youtube.com",include_subdomains:true}],start_date:null,end_date:null,
 }}}];
 const dialog=await openUsageFor(["example.org","youtube.com"],"20");
 fireEvent.click(dialog.getByRole("button",{name:"예약 추가"}));
 await screen.findByText(/2개 사이트의 하루 한도를 저장/);
 expect(stored).toHaveLength(3);
 expect(stored.find(row=>row.config_id===id)?.value).toMatchObject({daily_limit_ms:null,windows:[block,allow]});
 for(const host of ["example.org","youtube.com"]){
  expect(stored.filter(row=>row.value.daily_limit_ms===1200000&&(row.value.scope as {host:string}).host===host)).toHaveLength(1);
 }
});

it("reuses an unconfirmed quota write without replaying the sites already confirmed",async()=>{
 const dialog=await openUsageFor(["example.org","youtube.com"],"25");
 const prior=vi.mocked(request).getMockImplementation()!;
 let hold=true;
 vi.mocked(request).mockImplementation(async(...args)=>{
  const result=await prior(...args);
  if(args[1]==="PUT"&&(args[2] as {value:{scope:{host:string}}}).value.scope.host==="youtube.com"&&hold){
   hold=false;
   throw Error("quota response lost");
  }
  return result;
 });
 fireEvent.click(dialog.getByRole("button",{name:"예약 추가"}));
 await dialog.findByText(/하루 한도 1개를 저장했습니다/);
 fireEvent.click(dialog.getByRole("button",{name:"같은 저장 요청 결과 다시 확인"}));
 await screen.findByText(/2개 사이트의 하루 한도를 저장/);
 expect(writes()).toHaveLength(3);
 expect(writes()[2][0]).toBe(writes()[1][0]);
 expect(writes()[2][3]?.key).toBe(writes()[1][3]?.key);
 expect(stored).toHaveLength(2);
});
