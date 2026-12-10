import {focusPresetRange,focusCalendarDays,focusChartRanges} from "./StatisticsFocusPanel";
import {todayKst} from "./DashboardDatePicker";
import {siteBarColor,SiteTimeBars} from "./StatisticsUsageCharts";
import {render,screen,fireEvent,waitFor,within,act} from "@testing-library/react";
import {beforeEach,it,expect,vi} from "vitest";
import StatisticsPage from "./StatisticsPage";
import PurposeChart,{PURPOSES,matchesPurposeTotals,validPurposeRows,togglePurpose,purposeMatches} from "./StatisticsPurposeCharts";
import {request,ApiError} from "./api";
vi.mock("./api",async()=>({...await vi.importActual<typeof import("./api")>("./api"),request:vi.fn()}));
const range={from:"2026-11-10",to:"2026-11-16"},m={total_access:3,blocked_access:1,repeat_access:1,repeat_ratio:1/3,active_duration_ms:120000,quality:"COMPLETE",as_of:"2026-11-16T00:00:00Z"};
const props={owner:"a",initialRange:range,records:vi.fn(),settings:vi.fn(),quotaSettings:vi.fn()};
beforeEach(()=>{vi.mocked(request).mockReset();vi.mocked(request).mockImplementation(async path=>{if(path.startsWith('/access-events?'))return {items:[],next_cursor:null};if(path.startsWith('/sites?'))return {items:[{site_id:"s",canonical_host:"example.com",include_subdomains:true,purpose:"FOCUS",access_policy:"ALLOW"}],next_cursor:null};if(path.startsWith('/sessions?'))return {items:[{session_id:"ended",execution_status:"ENDED",record_status:"COMPLETE",active_duration_ms:120000,duration_minutes:10,started_at:"2026-11-15T01:00:00Z"},{session_id:"unknown",execution_status:"UNKNOWN",record_status:"PARTIAL",active_duration_ms:0,duration_minutes:10}],next_cursor:null};if(path.startsWith('/daily-focus-goal/today'))return {version:1,goal_minutes:null,timezone:null,confirmed_ms:null,date:null,time_status:"UNKNOWN",goal_effective_date:null,updated_at:null,last_confirmed_at:null};if(path.startsWith('/statistics/summary?'))return m;if(path.startsWith('/statistics/foreground-site-usage?')){
 const params=new URLSearchParams(path.split("?")[1]),empty=Array<number>(24).fill(0),focus=[60000,...empty.slice(1)],general=[120000,...empty.slice(1)];
 return {from_date:params.get("from_date"),to_date:params.get("to_date"),collection_enabled:true,all_sites:true,recorded_day_count:1,
  purpose_hours_ms:{FOCUS:focus,DISTRACTION:empty,GENERAL:general},registered_purpose_hours_ms:{FOCUS:focus,DISTRACTION:empty,GENERAL:empty},
  site_hours_ms:{"sub.example.com":{FOCUS:focus},"other.org":{GENERAL:general}}};
}if(path.startsWith('/statistics/foreground-site-usage/intervals?'))return {items:[],has_more:false};if(path.startsWith('/statistics/hourly?'))return Array.from({length:24},()=>({...m,total_access:0}));if(path.startsWith('/statistics/targets?'))return {items:['sub.example.com','other.org'].map(host=>({...m,host})),has_more:false,next_cursor:null};if(path.startsWith('/amvp/statistics/browser-usage?')){const q=new URLSearchParams(path.split('?')[1]);return {scope:"ACCOUNT_TOTAL",from_date:q.get('from_date'),to_date:q.get('to_date'),quota_debit:false,aggregation:"SUM_OF_DEVICE_USAGE",browser_ms:600000,focus_ms:null,repeat_count:null,repeat_ratio:null,quality:"COMPLETE",as_of:m.as_of};}throw Error('unexpected '+path);});});
it("includes unregistered usage in the site list and limits the hourly purpose trend to classified usage",async()=>{
 render(<StatisticsPage {...props}/>);
 expect(await screen.findByRole("button",{name:/sub.example.com/})).toHaveTextContent("1분");
 expect(screen.getByRole("button",{name:/other.org/})).toHaveTextContent("2분");
 expect(screen.getByRole("tab",{name:"이용 통계"})).toHaveAttribute("aria-selected","true");
 const time=screen.getByRole("heading",{name:"시간대별 이용 추이"}).closest("section")!;
 expect(within(time).getByRole("button",{name:"일반 0초"})).toBeInTheDocument();
});
it("switches statistical views with the same range and only paints verified sessions",async()=>{
 render(<StatisticsPage {...props}/>);
 await screen.findByRole("button",{name:/sub.example.com/});
 const before=screen.getByRole("button",{name:"통계 기간 선택"}).textContent;
 fireEvent.click(screen.getByRole("tab",{name:"집중 통계"}));
 await screen.findByRole("heading",{name:"세션 시간표"});
 expect(screen.getByRole("button",{name:"통계 기간 선택"})).toHaveTextContent(before!);
 expect(screen.queryByRole("table",{name:"접근 목록"})).toBeNull();
 fireEvent.click(screen.getByRole("tab",{name:"이용 통계"}));
 expect(await screen.findByRole("button",{name:/sub.example.com/})).toBeVisible();
 expect(screen.getByRole("button",{name:"통계 기간 선택"})).toHaveTextContent(before!);
});
it('one x tooltip includes all three categories, supports keyboard escape and legend filtering',()=>{const rows=[{label:'10시',FOCUS:2,DISTRACTION:3,GENERAL:0},{label:'11시',FOCUS:1,DISTRACTION:null,GENERAL:0}],filter=vi.fn();render(<PurposeChart rows={rows} filter={["FOCUS","DISTRACTION","GENERAL"]} onFilter={filter} label="purpose"/>);fireEvent.focus(screen.getByRole('button',{name:'10시 · 집중 2분 · 방해 3분 · 일반 0분'}));const t=screen.getByRole('tooltip');expect(t).toHaveTextContent('집중 2분');expect(t).toHaveTextContent('방해 3분');expect(t).toHaveTextContent('일반 0분');fireEvent.keyDown(screen.getByRole('button',{name:/10시 · 집중/}),{key:'Escape'});expect(screen.queryByRole('tooltip')).toBeNull();fireEvent.click(screen.getByRole('button',{name:/집중 3분/}));expect(filter).toHaveBeenCalledWith(['DISTRACTION','GENERAL']);expect(document.querySelectorAll('path[data-series=DISTRACTION]')).toHaveLength(0);});
it('rejects invented purpose totals and preserves null versus zero',()=>{const r=[{label:'x',FOCUS:0,DISTRACTION:2,GENERAL:1}];expect(matchesPurposeTotals(r,[{label:'x',minutes:3}])).toBe(true);expect(matchesPurposeTotals(r,[{label:'x',minutes:2}])).toBe(false);expect(matchesPurposeTotals([{...r[0],FOCUS:null}],[{label:'x',minutes:3}])).toBe(false);expect(matchesPurposeTotals([{...r[0],FOCUS:null}],[{label:'x',minutes:null}])).toBe(true);expect(validPurposeRows([{...r[0],GENERAL:-1}])).toBe(false);});
it("expires protected focus state before late session data can populate it",async()=>{
 const original=vi.mocked(request).getMockImplementation()!;
 const pending:Array<(value:unknown)=>void>=[];
 vi.mocked(request).mockImplementation(async(...args)=>args[0].startsWith("/sessions?")
  ?new Promise(done=>pending.push(done)):original(...args));
 render(<StatisticsPage {...props}/>);
 fireEvent.click(screen.getByRole("tab",{name:"집중 통계"}));
 await waitFor(()=>expect(pending.length).toBeGreaterThan(0));
 await act(async()=>{
  window.dispatchEvent(new Event("focurve:authentication-expired"));
  pending.forEach(resolve=>resolve({items:[{session_id:"late",execution_status:"ENDED",record_status:"COMPLETE",
   active_duration_ms:60000,duration_minutes:1}],next_cursor:null}));
 });
 expect(screen.queryByRole("table",{name:"집중 세션 기록"})).toBeNull();
 expect(document.querySelector(".statistics-focus-kpis")).not.toHaveTextContent("2분");
});
it('zero stacked access has no painted floor markers',()=>{render(<PurposeChart rows={[{label:'00시',FOCUS:0,DISTRACTION:0,GENERAL:0}]} filter={["FOCUS","DISTRACTION","GENERAL"]} onFilter={()=>{}} label="zero" bars/>);expect(document.querySelectorAll('rect,circle,.statistics-purpose-marker')).toHaveLength(0);expect(screen.getByRole('button',{name:'00시 · 집중 0회 · 방해 0회 · 일반 0회'})).toBeInTheDocument();});

it("keeps site color stable across rank changes and uses total share",()=>{
 expect(new Set(["youtube.com","github.com","instagram.com"].map(siteBarColor)).size).toBe(3);
 expect(siteBarColor("www.youtube.com")).toBe(siteBarColor("youtube.com"));
 const dom=render(<SiteTimeBars rows={[{host:"youtube.com",minutes:5},{host:"github.com",minutes:3}]}/>);
 const bar=()=>screen.getByText("youtube.com").closest(".statistics-site-time-row")!;
 const old=bar().querySelector("i")!.style.backgroundColor;
 expect(old).toBeTruthy();
 dom.rerender(<SiteTimeBars rows={[{host:"github.com",minutes:9},{host:"youtube.com",minutes:1}]}/>);
 expect(bar().querySelector("i")!.style.backgroundColor).toBe(old);
 expect(bar()).toHaveTextContent("10.0%");
});

it('does not attribute retained focus minutes to a newly selected period while the new summary is unresolved',async()=>{const original=vi.mocked(request).getMockImplementation()!;let hold=false;vi.mocked(request).mockImplementation(async(...args)=>hold&&args[0].startsWith('/statistics/summary?')?new Promise(()=>{}):original(...args));render(<StatisticsPage {...props}/>);fireEvent.click(screen.getByRole('tab',{name:'집중 통계'}));await waitFor(()=>expect(document.querySelector('.statistics-focus-kpis>article:first-child strong')).toHaveTextContent('2분'));hold=true;fireEvent.click(screen.getByRole('button',{name:'통계 이전 기간'}));await waitFor(()=>expect(screen.getByRole('button',{name:'통계 기간 선택'})).toHaveAttribute('title','2026-11-03 — 2026-11-09'));expect(document.querySelector('.statistics-focus-kpis>article:first-child strong')).not.toHaveTextContent('2분');expect(document.querySelector('.statistics-focus-kpis>article:first-child strong')).toHaveTextContent('미확인');});

it("renders the selected-period focus timeline, goal composition and today goal",async()=>{
 render(<StatisticsPage {...props}/>);
 fireEvent.click(screen.getByRole("tab",{name:"집중 통계"}));
 await screen.findByRole("heading",{name:"세션 시간표"});
 expect(document.querySelectorAll(".statistics-focus-kpis>article")).toHaveLength(3);
 expect(document.querySelectorAll(".statistics-focus-reference-row")).toHaveLength(2);
 expect(screen.getByRole("region",{name:"하루 집중 목표"})).toBeInTheDocument();
 fireEvent.click(screen.getByRole("tab",{name:"집중시간 구성"}));
 expect(screen.getByRole("heading",{name:"목표별 집중 시간"})).toBeVisible();
 expect(screen.queryByText("ENDED · COMPLETE")).toBeNull();
});

it("keeps independent usage and charts visible while recording genuine list errors",async()=>{
 const original=vi.mocked(request).getMockImplementation()!;
 vi.mocked(request).mockImplementation(async(...a)=>a[0].startsWith("/access-events?")
  ?Promise.reject(Error("기록 조회 오류")):original(...a));
 render(<StatisticsPage {...props}/>);
 expect(await screen.findByRole("button",{name:/other.org/})).toHaveTextContent("2분");
 expect(await screen.findAllByRole("alert")).not.toHaveLength(0);
 expect(screen.getByRole("heading",{name:"시간대별 이용 추이"})).toBeVisible();
 expect(screen.queryByText(/최대 7개 연속 구간 합계/)).toBeNull();
});

it("refreshes mounted focus reads when a current statistics window returns",async()=>{
 const day=todayKst();
 render(<StatisticsPage {...props} initialRange={{from:day,to:day}}/>);
 fireEvent.click(screen.getByRole("tab",{name:"집중 통계"}));
 await screen.findByRole("heading",{name:"세션 시간표"});
 const queries=()=>vi.mocked(request).mock.calls.filter(([path])=>path.startsWith("/sessions?")).length;
 await waitFor(()=>expect(queries()).toBeGreaterThan(0));
 const before=queries();
 fireEvent(window,new Event("focus"));
 await waitFor(()=>expect(queries()).toBeGreaterThan(before));
});

it("uses only selected-period focus KPIs and excludes incomplete ended records",async()=>{
 render(<StatisticsPage {...props}/>);
 fireEvent.click(screen.getByRole("tab",{name:"집중 통계"}));
 const kpi=()=>document.querySelector(".statistics-focus-kpis");
 await waitFor(()=>{
  expect(kpi()).toHaveTextContent("집중시간2분");
  expect(kpi()).toHaveTextContent("하루 평균0.3분");
  expect(kpi()).toHaveTextContent("완료 세션 수1회");
 });
 expect(vi.mocked(request).mock.calls.filter(([path])=>path.startsWith("/sessions?"))
  .every(([path])=>path.includes("from_date=")&&path.includes("to_date="))).toBe(true);
});
it("uses confirmed focus time even when access coverage is partial",async()=>{
 const original=vi.mocked(request).getMockImplementation()!;
 vi.mocked(request).mockImplementation(async(...a)=>a[0].startsWith("/statistics/summary?")
  ?{...m,quality:"PARTIAL"}:original(...a));
 render(<StatisticsPage {...props}/>);
 fireEvent.click(screen.getByRole("tab",{name:"집중 통계"}));
 await waitFor(()=>expect(document.querySelector(".statistics-focus-kpis")).toHaveTextContent("하루 평균0.3분"));
 expect(document.querySelector(".statistics-focus-kpis")).not.toHaveTextContent("부분 수집");
});
it.each([
 ['2027-02',28,'2027-02-01','2027-02-28'],
 ['2026-10',35,'2026-09-28','2026-11-01'],
 ['2026-11',42,'2026-10-26','2026-12-06'],
 ['2024-02',35,'2024-01-29','2024-03-03'],
])('the goal calendar includes all whole weeks of %s',(month,count,first,last)=>{
 const days=focusCalendarDays(String(month));
 expect(days).toHaveLength(Number(count));
 expect(days[0]).toBe(first);
 expect(days.at(-1)).toBe(last);
});
it('calendar is Gregorian dates only and week range begins Monday',()=>{expect(focusPresetRange('week','2026-11-18')).toEqual({from:'2026-11-16',to:'2026-11-18'});expect(focusCalendarDays('2026-11')).toHaveLength(42);expect(focusCalendarDays('2026-11')[0]).toBe('2026-10-26');});

it('each purpose toggles independently without mutating order or classifying unknown as general',()=>{expect(togglePurpose(['FOCUS','DISTRACTION','GENERAL'],'FOCUS')).toEqual(['DISTRACTION','GENERAL']);expect(togglePurpose(['DISTRACTION'],'GENERAL')).toEqual(['DISTRACTION','GENERAL']);expect(togglePurpose(['GENERAL'],'GENERAL')).toEqual([]);expect(togglePurpose([],'FOCUS')).toEqual(['FOCUS']);expect(purposeMatches(['GENERAL'],null)).toBe(false);expect(purposeMatches(['FOCUS','DISTRACTION','GENERAL'],null)).toBe(true);expect(purposeMatches([],null)).toBe(false);});
it("synchronizes the purpose legends while site totals continue to include all usage",async()=>{
 render(<StatisticsPage {...props}/>);
 const site=await screen.findByRole("button",{name:/other.org/});
 const time=screen.getByRole("heading",{name:"시간대별 이용 추이"}).closest("section")!;
 const access=screen.getByRole("heading",{name:"시간대별 접근 추이"}).closest("section")!;
 fireEvent.click(within(time).getByRole("button",{name:/^집중/}));
 expect(within(time).getByRole("button",{name:/^집중/})).toHaveAttribute("aria-pressed","false");
 expect(within(access).getByRole("button",{name:/^집중/})).toHaveAttribute("aria-pressed","false");
 expect(site).toHaveTextContent("2분");
 expect(screen.getByRole("button",{name:/sub.example.com/})).toHaveTextContent("1분");
});


it("switches each hourly chart independently using the same data and legends",async()=>{
 const original=vi.mocked(request).getMockImplementation()!;
 vi.mocked(request).mockImplementation(async(...args)=>args[0].startsWith("/access-events?")
  ?{items:["FOCUS","DISTRACTION",undefined].map((purpose,index)=>({
    event_id:String(index),event_type:"ALLOWED_SITE_ACCESS",occurred_at:"2026-11-15T01:30:00Z",
    target_host:"example.com",target_kind:"SITE",target_key:"example.com",purpose,quality:"COMPLETE"
   })),next_cursor:null}
  :original(...args));
 render(<StatisticsPage {...props}/>);
 const time=screen.getByRole("heading",{name:"시간대별 이용 추이"}).closest("section")!;
 const access=screen.getByRole("heading",{name:"시간대별 접근 추이"}).closest("section")!;
 await within(time).findByRole("button",{name:"집중 1분"});
 await within(access).findByRole("button",{name:"10시 · 3회"});
 const pick=(card:HTMLElement,label:string)=>{
  const details=card.querySelector("details")!;
  details.open=true;
  fireEvent.click(within(card).getByRole("button",{name:label}));
 };
 pick(time,"막대");
 expect(time.querySelector('rect[data-purpose="FOCUS"]')).toBeInTheDocument();
 expect(access.querySelector('[data-access-series="FOCUS"]')).toBeInTheDocument();
 pick(access,"막대");
 expect(access.querySelectorAll("rect[data-purpose]")).toHaveLength(3);
 for(const card of [time,access]){
  const ticks=[...card.querySelectorAll<HTMLElement>(".statistics-x-axis > span")];
  expect(ticks.map(tick=>tick.textContent)).toEqual(Array.from({length:25},(_,hour)=>String(hour).padStart(2,"0")+"시"));
  expect(ticks.map(tick=>tick.style.left)).toEqual(Array.from({length:25},(_,hour)=>(2+4*hour)+"%"));
 }
 const totalFor10=access.querySelector('rect[data-purpose="UNKNOWN"]')!;
 expect(Number(totalFor10.getAttribute("x"))+Number(totalFor10.getAttribute("width"))/2).toBeCloseTo(44);
 fireEvent.focus(within(access).getByRole("button",{name:"10시 · 3회"}));
 expect(within(access).getByRole("tooltip")).toHaveTextContent("분류 미확인 1회");
 pick(time,"선 그래프");
 expect(time.querySelector('[data-series="FOCUS"]')).toBeInTheDocument();
 expect(access.querySelector('rect[data-purpose="FOCUS"]')).toBeInTheDocument();
 pick(access,"선 그래프");
 expect(access.querySelector('[data-access-series="UNKNOWN"]')).toHaveAttribute("d",expect.stringMatching(/94,97$/));
 expect(access.querySelector(".statistics-day-continuation")).toBeNull();
});

it("opens measured site detail with exact dates and shows the reported browser count",async()=>{
 const original=vi.mocked(request).getMockImplementation()!;
 vi.mocked(request).mockImplementation(async(...args)=>args[0].includes("/intervals?")
  ?{items:[],has_more:false,browser_count:1}:original(...args));
 render(<StatisticsPage {...props}/>);
 fireEvent.click(await screen.findByRole("button",{name:/sub.example.com/}));
 await screen.findByText("이 기간에 측정한 이용 구간이 없습니다.");
 expect(screen.getByText("하루 평균 사용시간 · 기록일 기준").nextElementSibling).toHaveTextContent("1분");
 expect(screen.getByText("기기").nextElementSibling).toHaveTextContent("1대");
 expect(vi.mocked(request).mock.calls.some(([path])=>path.includes("/intervals?")&&path.includes("host=sub.example.com")&&path.includes("from_date="+range.from))).toBe(true);
 expect(screen.queryByRole("button",{name:"사이트별 이용시간으로 돌아가기"})).toBeNull();
});

it("count curves keep count units and integer ticks independently of bar presentation",()=>{const {container}=render(<PurposeChart rows={[{label:"00시",FOCUS:0,DISTRACTION:0,GENERAL:0},{label:"01시",FOCUS:1,DISTRACTION:2,GENERAL:0}]} filter={[...PURPOSES]} onFilter={()=>{}} label="count curve" unit="회"/>);expect(container.querySelectorAll("rect,circle")).toHaveLength(0);expect(container.querySelectorAll("[data-point-purpose]")).toHaveLength(6);expect([...container.querySelectorAll(".statistics-y-axis>span")].map(e=>e.textContent)).toEqual(["0","5"]);fireEvent.focus(screen.getByRole("button",{name:"01시 · 집중 1회 · 방해 2회 · 일반 0회"}));expect(screen.getByRole("tooltip")).toHaveTextContent("방해 2회");expect(screen.getByRole("button",{name:"집중 1회"})).toBeInTheDocument();expect(screen.queryByText(/2분/)).toBeNull();});

it("shows three calendar buckets and clips the current bucket to the selected day",()=>{
 const anchor="2026-11-22";
 const days=focusChartRanges("day",anchor,0);
 expect(days).toHaveLength(15);
 expect(days.filter(row=>row.axisLabel).map(row=>row.from)).toEqual(["2026-11-08","2026-11-15",anchor]);
 expect(focusChartRanges("week",anchor,0)).toHaveLength(15);
 expect(focusChartRanges("week",anchor,0).filter(row=>row.axisLabel)).toHaveLength(2);
 expect(focusChartRanges("week",anchor,0).slice(-3).map(row=>[row.from,row.to])).toEqual([["2026-11-02","2026-11-08"],["2026-11-09","2026-11-15"],["2026-11-16",anchor]]);
 const months=focusChartRanges("month",anchor,0);
 expect(months).toHaveLength(15);
 expect(months.map(row=>row.axisLabel).filter(Boolean)).toEqual(["2025년 9월","2026년 4월","2026년 11월"]);
 expect(months.slice(-3).map(row=>row.to)).toEqual(["2026-09-30","2026-10-31",anchor]);
 const years=focusChartRanges("year",anchor,0);
 expect(years).toHaveLength(15);
 expect(years.map(row=>row.axisLabel).filter(Boolean)).toEqual(["2012","2019","2026"]);
 expect(years.slice(-3).map(row=>row.to)).toEqual(["2024-12-31","2025-12-31",anchor]);
 expect(focusChartRanges("day",anchor,-1).at(-1)?.to).toBe("2026-11-07");
});
