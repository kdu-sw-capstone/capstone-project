import {act,cleanup,fireEvent,render,screen,waitFor,within} from "@testing-library/react";import {afterEach,beforeEach,expect,it,vi} from "vitest";import StatisticsPage from "./StatisticsPage";import MemberApp from "./MemberApp";import {request} from "./api";
import HourlyAccessTrend from "./HourlyAccessTrend";
vi.mock("./api",async()=>({...await vi.importActual<typeof import("./api")>("./api"),request:vi.fn()}));const get=vi.mocked(request),m={total_access:8,blocked_access:2,repeat_access:2,repeat_ratio:.25,active_duration_ms:60000,quality:"PARTIAL",as_of:"2026-11-17T15:30:00Z"};const props={owner:"A",records:vi.fn(),settings:vi.fn(),quotaSettings:vi.fn()};
function fixture(path:string){if(path==="/auth/me")return {user_id:"A",display_name:"UI",providers:[]};if(path==="/extension-installations")return [];if(path==="/sessions/current")return null;if(path.startsWith('/statistics/summary?'))return m;if(path.startsWith('/statistics/hourly?'))return Array.from({length:24},()=>m);if(path==='/sites'||path.startsWith('/sites?')||path.startsWith('/statistics/targets?')||path.startsWith('/access-events?')||path.startsWith('/sessions?'))return {items:[],next_cursor:null,has_more:false};if(path.startsWith('/amvp/statistics/browser-usage?')){const q=new URLSearchParams(path.split('?')[1]);return {scope:"ACCOUNT_TOTAL",from_date:q.get('from_date'),to_date:q.get('to_date'),quota_debit:false,aggregation:"SUM_OF_DEVICE_USAGE",browser_ms:600000,focus_ms:null,repeat_count:null,repeat_ratio:null,quality:"PARTIAL",as_of:m.as_of};}return {};}
beforeEach(()=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-11-17T15:30:00Z'));get.mockImplementation(async p=>fixture(p));});afterEach(()=>{cleanup();get.mockReset();vi.useRealTimers();window.history.replaceState(null,'','/');});
it('defaults to the KST today UI and the identical API dates',async()=>{render(<StatisticsPage {...props}/>);expect(screen.getByRole('button',{name:'통계 기간 선택'})).toHaveTextContent('오늘');expect(screen.getByRole('region',{name:'오늘 통계'})).toBeInTheDocument();await waitFor(()=>expect(get.mock.calls.some(c=>c[0].includes('from_date=2026-11-18&to_date=2026-11-18'))).toBe(true));expect(get.mock.calls.filter(c=>c[0].startsWith('/amvp/statistics/browser-usage?')).some(c=>c[0].includes('from_date=2026-11-18&to_date=2026-11-18'))).toBe(true);});
it('preserves explicit historical range and permits today-week-today',async()=>{render(<StatisticsPage {...props} initialRange={{from:'2026-11-01',to:'2026-11-03'}}/>);expect(screen.queryByRole('region',{name:'오늘 통계'})).not.toBeInTheDocument();selectPeriod('오늘');expect(screen.getByRole('region',{name:'오늘 통계'})).toBeInTheDocument();selectPeriod('최근 7일');expect(screen.getByRole('button',{name:'통계 기간 선택'})).toHaveTextContent('최근 7일');selectPeriod('오늘');expect(screen.getByRole('region',{name:'오늘 통계'})).toBeInTheDocument();});
it('late previous-period success cannot replace the selected today',async()=>{let finish!:(v:unknown)=>void;get.mockImplementation(async p=>p.startsWith('/statistics/summary?')&&p.includes('from_date=2026-11-12')?await new Promise(r=>{finish=r;}):fixture(p));render(<StatisticsPage {...props}/>);await waitFor(()=>expect(get.mock.calls.some(([path])=>path.startsWith('/statistics/summary?'))).toBe(true));selectPeriod('최근 7일');await waitFor(()=>expect(finish).toBeTypeOf('function'));selectPeriod('오늘');await act(async()=>finish({...m,total_access:999}));expect(screen.getByRole('button',{name:'통계 기간 선택'})).toHaveTextContent('오늘');expect(screen.getByRole('region',{name:'오늘 통계'})).not.toHaveTextContent('999');});
it('ordinary menu reentry resets the previous week to today',async()=>{window.history.replaceState(null,'','/?view=statistics');render(<MemberApp/>);fireEvent.click(await screen.findByRole('button',{name:'통계 기간 선택'}));const picker=within(await screen.findByRole('dialog',{name:'통계 기간 선택'}));fireEvent.click(picker.getByRole('button',{name:'최근 7일'}));fireEvent.click(picker.getByRole('button',{name:'적용'}));const menu=within(screen.getByRole('navigation',{name:'회원 메뉴'}));fireEvent.click(menu.getByRole('button',{name:'사이트 관리'}));await screen.findByRole('heading',{name:'사이트 관리'});fireEvent.click(menu.getByRole('button',{name:'통계 분석'}));expect(await screen.findByRole('region',{name:'오늘 통계'})).toBeInTheDocument();expect(screen.getByRole('button',{name:'통계 기간 선택'})).toHaveTextContent('오늘');});



function selectPeriod(name:string){fireEvent.click(screen.getByRole("button",{name:"통계 기간 선택"}));fireEvent.click(screen.getByRole("button",{name}));fireEvent.click(screen.getByRole("button",{name:"적용"}));}
it("lets a slow access read finish and coalesces refreshes without crossing account and date scopes",async()=>{
 const accessReads:Array<{signal:AbortSignal;finish:(value:unknown)=>void}>=[];
 get.mockImplementation((_path,_method,_body,options)=>new Promise(resolve=>{
  accessReads.push({signal:options!.signal!,finish:resolve});
 }));
 const range={owner:"A",from:"2026-11-18",to:"2026-11-18"};
 const {rerender}=render(<HourlyAccessTrend {...range}/>);
 expect(accessReads).toHaveLength(1);
 rerender(<HourlyAccessTrend {...range} refresh={1}/>);
 rerender(<HourlyAccessTrend {...range} refresh={2}/>);
 expect(accessReads[0].signal.aborted).toBe(false);
 expect(accessReads).toHaveLength(1);
 await act(async()=>accessReads[0].finish({items:[{
  event_id:"slow-access",occurred_at:"2026-11-17T15:30:00Z",purpose:"GENERAL",
 }],next_cursor:null}));
 expect(screen.getByRole("button",{name:"00시 · 1회"})).toBeInTheDocument();
 expect(accessReads).toHaveLength(2);
 expect(accessReads[1].signal.aborted).toBe(false);

 rerender(<HourlyAccessTrend {...range} owner="B" from="2026-11-19" to="2026-11-19" refresh={3}/>);
 expect(accessReads[1].signal.aborted).toBe(true);
 expect(accessReads).toHaveLength(3);
 expect(screen.queryByRole("button",{name:"00시 · 1회"})).toBeNull();
 await act(async()=>accessReads[2].finish({items:[],next_cursor:null}));
 fireEvent.focus(screen.getByRole("button",{name:"00시 · 기록된 접근 없음"}));
 expect(screen.getByRole("tooltip")).toHaveTextContent("기록된 접근 없음");
 expect(screen.getByRole("tooltip")).not.toHaveTextContent("0회");
});
it('refreshes today’s access list and the matching KST hour on window return',async()=>{
 let accepted=false;
 const unavailable={...m,total_access:null,blocked_access:null,repeat_access:null,repeat_ratio:null,active_duration_ms:null,quality:"NOT_COLLECTED"};
 const visit={event_id:"new-access",event_type:"BLOCKED_SITE_ACCESS",occurred_at:"2026-11-17T15:30:00Z",target_kind:"SITE",target_host:"example.com",target_key:"example.com",session_id:null,quality:"PARTIAL"};
 get.mockImplementation(async path=>{
  if(path.startsWith("/statistics/hourly?"))return Array.from({length:24},(_,hour)=>accepted&&hour===0?{...unavailable,total_access:1,blocked_access:1,quality:"PARTIAL"}:unavailable);
  if(path.startsWith("/access-events?"))return {items:accepted?[visit]:[],has_more:false,next_cursor:null};
  if(path.startsWith("/sessions?"))return {items:[],has_more:false,next_cursor:null};
  return fixture(path);
 });
 render(<StatisticsPage {...props}/>);
 await waitFor(()=>expect(get.mock.calls.filter(([path])=>path.startsWith("/access-events?"))).toHaveLength(1));
 expect(screen.queryByRole("row",{name:/example.com/})).toBeNull();
 accepted=true;
 fireEvent(window,new Event("focus"));
 await screen.findByRole("row",{name:/example.com/});
 fireEvent.focus(await screen.findByRole("button",{name:"00시 · 1회"}));
 expect(screen.getByRole("tooltip")).toHaveTextContent("00시 · 접근 1회");
 expect(screen.getByRole("tooltip")).not.toHaveTextContent(/접속|30분/);
 const access=screen.getByRole("heading",{name:"시간대별 접근 추이"}).closest("section")!;
 expect(access.querySelector(".statistics-day-continuation")).toBeNull();
 fireEvent.focus(within(access).getByRole("button",{name:"23시 · 아직 지나지 않은 시간"}));
 expect(within(access).getByRole("tooltip")).toHaveTextContent("아직 지나지 않은 시간");
 expect(within(access).getByRole("tooltip")).not.toHaveTextContent("0회");
});

it("sums hourly measurements before formatting and follows the chart purpose filters",async()=>{
 const zeros=Array(24).fill(0);
 const focus=[20800,...zeros.slice(1)],distraction=[6200,...zeros.slice(1)];
 const general=[4300,...zeros.slice(1)],allGeneral=[35000,...zeros.slice(1)];
 const unregistered=[30700,...zeros.slice(1)];
 get.mockImplementation(async path=>{
  if(path.startsWith("/amvp/statistics/browser-usage?"))throw Error("browser total unavailable");
  if(path.startsWith("/statistics/foreground-site-usage?"))return {
   from_date:"2026-11-18",to_date:"2026-11-18",collection_enabled:true,all_sites:true,
   purpose_hours_ms:{FOCUS:focus,DISTRACTION:distraction,GENERAL:allGeneral},
   registered_purpose_hours_ms:{FOCUS:focus,DISTRACTION:distraction,GENERAL:general},
   site_hours_ms:{"focus.test":{FOCUS:focus},"distraction.test":{DISTRACTION:distraction},"general.test":{GENERAL:general},"localhost":{GENERAL:unregistered}},
  };
  return fixture(path);
 });
 const {container}=render(<StatisticsPage {...props}/>);
 await waitFor(()=>expect(container.querySelector(".statistics-metrics article")).toHaveTextContent("1분 2초"));
 const hourlyTotal=screen.getByRole("article",{name:"이용 목적 이용시간"});
 expect(container.querySelectorAll(".statistics-metrics>article")[2]).toBe(hourlyTotal);
 expect(hourlyTotal.querySelector("strong")).toHaveTextContent(/^31초$/);
 expect(hourlyTotal).not.toHaveTextContent(/집중|방해|일반/);
 expect(container.querySelector(".statistics-site-time-total strong")).toHaveTextContent(/^1분 2초$/);
 expect(screen.queryByRole("heading",{name:"집중 시간"})).not.toBeInTheDocument();
 const average=screen.getByRole("article",{name:"하루 평균 이용시간"});
 expect(average).toHaveTextContent("1분 2초");
 expect(average).toHaveTextContent("이용시간이 기록된 1일 기준");
 const chart=within(screen.getByRole("heading",{name:"시간대별 이용 추이"}).closest("section")!);
 const picker=screen.getByRole("combobox",{name:"이용 통계 목적 분류"});
 expect(picker).toHaveValue("all");
 fireEvent.change(picker,{target:{value:"FOCUS"}});
 expect(hourlyTotal.querySelector("strong")).toHaveTextContent(/^20초$/);
 expect(chart.getByRole("button",{name:"일반 4초"})).toHaveAttribute("aria-pressed","false");
 fireEvent.change(picker,{target:{value:"all"}});
 expect(hourlyTotal.querySelector("strong")).toHaveTextContent(/^31초$/);
 fireEvent.click(chart.getByRole("button",{name:"집중 20초"}));
 expect(hourlyTotal.querySelector("strong")).toHaveTextContent(/^10초$/);
 expect(picker).toHaveDisplayValue("방해 · 일반");
 expect(container.querySelector(".statistics-site-time-total strong")).toHaveTextContent(/^1분 2초$/);
 fireEvent.click(chart.getByRole("button",{name:"일반 4초"}));
 expect(hourlyTotal.querySelector("strong")).toHaveTextContent(/^6초$/);
});

it("averages over the days with saved usage when a longer period has gaps",async()=>{
 const zeros=Array(24).fill(0),measured=[600000,...zeros.slice(1)];
 get.mockImplementation(async path=>path.startsWith("/statistics/foreground-site-usage?")?{
  from_date:"2026-11-12",to_date:"2026-11-18",collection_enabled:true,all_sites:true,recorded_day_count:2,
  purpose_hours_ms:{FOCUS:zeros,DISTRACTION:zeros,GENERAL:measured},
  registered_purpose_hours_ms:{FOCUS:zeros,DISTRACTION:zeros,GENERAL:zeros},
  site_hours_ms:{"example.org":{GENERAL:measured}},
 }:fixture(path));
 render(<StatisticsPage {...props} initialRange={{from:"2026-11-12",to:"2026-11-18"}}/>);
 const average=screen.getByRole("article",{name:"하루 평균 이용시간"});
 await waitFor(()=>expect(average).toHaveTextContent("5분"));
 expect(average).toHaveTextContent("이용시간이 기록된 2일 기준");
});

it("opens only repeated visits when the repeat summary card is selected",async()=>{
 const record={event_type:"RECORDED_ACCESS",occurred_at:"2026-11-17T15:30:00Z",target_kind:"SITE",
  session_id:"focus-session",quality:"PARTIAL"};
 const items=[
  {...record,event_id:"first",target_host:"first.example",target_key:"first.example",is_repeat:false,target_access_index:1},
  {...record,event_id:"repeat",target_host:"repeat.example",target_key:"repeat.example",is_repeat:true,target_access_index:2},
 ];
 get.mockImplementation(async path=>path.startsWith("/access-events?")
  ?{items,has_more:false,next_cursor:null}:fixture(path));
 render(<StatisticsPage {...props}/>);
 await screen.findByRole("row",{name:/first.example/});
 fireEvent.click(screen.getByRole("button",{name:"반복 접근 관련 기록 보기"}));
 expect(await screen.findByRole("row",{name:/repeat.example/})).toHaveTextContent("반복 · 2번째");
 expect(screen.queryByRole("row",{name:/first.example/})).toBeNull();
 expect(screen.queryByRole("button",{name:"반복 접근만"})).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole("button",{name:"전체 기록 보기"}));
 expect(await screen.findByRole("row",{name:/first.example/})).toBeInTheDocument();
 expect(screen.queryByRole("button",{name:"전체 기록 보기"})).not.toBeInTheDocument();
});

it('drops access and repeat totals while a different date range loads',async()=>{
 let resolveSummary!:(value:unknown)=>void;
 get.mockImplementation(async path=>path.startsWith("/statistics/summary?")&&path.includes("from_date=2026-11-12&to_date=2026-11-18")
  ?new Promise(resolve=>{resolveSummary=resolve;}):fixture(path));
 const {container}=render(<StatisticsPage {...props}/>);
 const metrics=()=>container.querySelector(".statistics-metrics");
 await waitFor(()=>expect(metrics()).toHaveTextContent("8회"));
 selectPeriod("최근 7일");
 await waitFor(()=>expect(resolveSummary).toBeTypeOf("function"));
 expect(metrics()).not.toHaveTextContent("8회");
 expect(metrics()).not.toHaveTextContent("25.0%");
 await act(async()=>resolveSummary({...m,total_access:18,repeat_access:3,repeat_ratio:1/6}));
 expect(metrics()).toHaveTextContent("18회");
});

it('moves the Today selection across Seoul midnight and leaves historical selections fixed',async()=>{
 render(<StatisticsPage {...props}/>);
 vi.setSystemTime(new Date("2026-11-18T15:00:01Z"));
 fireEvent(window,new Event("focus"));
 expect(screen.getByRole("button",{name:"통계 기간 선택"})).toHaveAttribute("title","2026-11-19 — 2026-11-19");
 selectPeriod("어제");
 vi.setSystemTime(new Date("2026-11-19T15:00:01Z"));
 fireEvent(window,new Event("focus"));
 expect(screen.getByRole("button",{name:"통계 기간 선택"})).toHaveAttribute("title","2026-11-18 — 2026-11-18");
});

it('refreshes the open ended-session list after focus returns',async()=>{
 let sessionEnded=false;
 get.mockImplementation(async path=>path.startsWith("/sessions?")
  ?{items:sessionEnded?[{session_id:"closed",execution_status:"ENDED",record_status:"COMPLETE",end_reason:"TIME_LIMIT",
   active_duration_ms:60000,started_at:"2026-11-17T15:29:00Z",ended_at:"2026-11-17T15:30:00Z"}]:[],next_cursor:null}
  :fixture(path));
 render(<StatisticsPage {...props}/>);
 fireEvent.click(screen.getByRole("tab",{name:"집중 통계"}));
 await screen.findByText("조회된 종료 세션이 없습니다.");
 sessionEnded=true;
 fireEvent(window,new Event("focus"));
 expect(await screen.findByRole("row",{name:/자동 종료/})).toHaveTextContent("1분");
 expect(screen.queryByText("조회된 종료 세션이 없습니다.")).toBeNull();
});

it('distinguishes failed usage reads from an empty collection',async()=>{
 get.mockImplementation(async path=>{
  if(path.startsWith("/statistics/foreground-site-usage?")||path.startsWith("/amvp/statistics/browser-usage?"))throw Error("Unavailable");
  return fixture(path);
 });
 const {container}=render(<StatisticsPage {...props}/>);
 await waitFor(()=>expect(container.querySelector(".statistics-metrics article")).toHaveTextContent("조회 실패"));
 expect(screen.getByText("사이트 이용시간을 불러오지 못했습니다.")).toBeInTheDocument();
});

it("keeps summary and completed-session nodes visible during an in-flight refresh",async()=>{
 vi.useRealTimers();
 vi.useFakeTimers({toFake:["Date","setTimeout","clearTimeout","setInterval","clearInterval"]});
 vi.setSystemTime(new Date("2026-11-17T15:30:00Z"));
 const refreshOnFocus=async()=>{
  fireEvent(window,new Event("focus"));
  await act(async()=>{await vi.advanceTimersByTimeAsync(350);});
 };
 let active:"summary"|"sessions"|null=null;
 const pending:Array<()=>void>=[];
 const ended={session_id:"closed",execution_status:"ENDED",record_status:"COMPLETE",end_reason:"TIME_LIMIT",
  active_duration_ms:60000,started_at:"2026-11-17T15:29:00Z",ended_at:"2026-11-17T15:30:00Z"};
 get.mockImplementation(async path=>{
  const sessionRead=path.startsWith("/sessions?");
  const currentSummary=path.startsWith("/statistics/summary?")&&path.includes("from_date=2026-11-18&to_date=2026-11-18");
  const payload=sessionRead?{items:[ended],next_cursor:null}:active==="summary"&&currentSummary
   ?{...m,total_access:12,repeat_ratio:1/6}:fixture(path);
  if(active==="summary"&&currentSummary||active==="sessions"&&sessionRead)
   return new Promise(resolve=>pending.push(()=>resolve(payload)));
  return payload;
 });
 await act(async()=>{render(<StatisticsPage {...props}/>);});
 expect(screen.getByText("8회")).toBeVisible();
 active="summary";
 await refreshOnFocus();
 expect(pending.length).toBeGreaterThan(0);
 expect(screen.getByText("8회")).toBeVisible();
 expect(screen.queryByText("접근·집중 집계 확인 중")).toBeNull();
 await act(async()=>{pending.splice(0).forEach(resolve=>resolve());});
 expect(screen.getByText("12회")).toBeVisible();
 active=null;
 await act(async()=>{fireEvent.click(screen.getByRole("tab",{name:"집중 통계"}));});
 const row=screen.getByRole("row",{name:/자동 종료/});
 active="sessions";
 await refreshOnFocus();
 expect(pending.length).toBeGreaterThan(0);
 expect(screen.getByRole("row",{name:/자동 종료/})).toBe(row);
 expect(screen.queryByText("세션 기록을 확인하고 있습니다.")).toBeNull();
 await act(async()=>{pending.splice(0).forEach(resolve=>resolve());});
});

it("refreshes the access trend before slow list and stale graph responses settle",async()=>{
 const visits=Array.from({length:5},(_,i)=>({
  event_id:"return-"+i,event_type:"RECORDED_ACCESS",occurred_at:"2026-11-17T15:30:00Z",
  target_kind:"SITE",target_host:"www.youtube.com",target_key:"www.youtube.com",session_id:null,quality:"PARTIAL",purpose:"DISTRACTION",
 }));
 const baseline={...visits[0],event_id:"existing-access",target_host:"existing.test",target_key:"existing.test",purpose:"GENERAL"};
 const staleReads:Array<{signal:AbortSignal;release:(value:unknown)=>void}>=[];
 let stall=false;
 let persisted=false;
 get.mockImplementation(async (path,_method,_body,options)=>{
  if(!path.startsWith("/access-events?"))return fixture(path);
  if(stall&&!persisted)return new Promise(resolve=>staleReads.push({signal:options!.signal!,release:resolve}));
  return {items:persisted?[baseline,...visits]:[baseline],next_cursor:null,has_more:false};
 });
 render(<StatisticsPage {...props}/>);
 await screen.findByRole("button",{name:"00시 · 1회"});
 await screen.findByRole("row",{name:/existing.test/});
 stall=true;
 fireEvent(window,new Event("focus"));
 await waitFor(()=>expect(staleReads).toHaveLength(2));
 persisted=true;
 const schedule=globalThis.setTimeout;
 let backgroundRefresh:(()=>void)|undefined;
 let heldTimer:ReturnType<typeof setTimeout>|undefined;
 const holdBackground=vi.spyOn(globalThis,"setTimeout").mockImplementation(((callback:()=>void,delay?:number)=>{
  if(delay===50&&!backgroundRefresh){
   backgroundRefresh=callback;
   heldTimer=schedule(()=>{},10000);
   return heldTimer;
  }
  return schedule(callback,delay);
 }) as typeof setTimeout);
 try{
  await act(async()=>{
   for(const _ of visits)window.dispatchEvent(new MessageEvent("message",{
    data:"FOCURVE_ACCESS_RECORDS_CHANGED",source:window,origin:location.origin,
   }));
  });
  expect(screen.getByRole("button",{name:"00시 · 6회"})).toBeInTheDocument();
 }finally{
  holdBackground.mockRestore();
  clearTimeout(heldTimer);
 }
 expect(staleReads.some(read=>read.signal.aborted)).toBe(true);
 await act(async()=>backgroundRefresh?.());
 await act(async()=>staleReads.forEach(read=>read.release({items:[baseline],next_cursor:null,has_more:false})));
 await waitFor(()=>expect(screen.getAllByRole("row",{name:/www.youtube.com/})).toHaveLength(5));
 expect(screen.getAllByText("방해",{selector:".record-result-purpose"})).toHaveLength(5);
 expect(screen.getByRole("button",{name:"00시 · 6회"})).toBeInTheDocument();
});
