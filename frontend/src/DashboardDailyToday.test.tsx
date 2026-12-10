import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,render,screen} from '@testing-library/react';
import {DailyFocusBars} from './DashboardCharts';
import {todayKst,shiftDay} from './DashboardDatePicker';
const reply=(n:number|null)=>new Response(JSON.stringify({total_access:n===null?null:0,repeat_access:n===null?null:0,blocked_access:n===null?null:0,repeat_ratio:null,active_duration_ms:n,quality:n===null?'NOT_COLLECTED':'PARTIAL',as_of:'2026-11-17T00:00:00Z'}),{headers:{'Content-Type':'application/json'}});
const ready=()=>screen.findByRole('img',{name:/최근 7일 확인된 집중 시간/});
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.useRealTimers();});
it('기존 KST 오늘과 같은 행에만 두 줄 날짜와 aria-current date를 표시한다',async()=>{
 const fetch=vi.fn(async()=>reply(60000));vi.stubGlobal('fetch',fetch);const day=todayKst();const {container}=render(<DailyFocusBars owner="A" to={day}/>);await ready();const label=container.querySelector('.dashboard-daily-date-today');expect(label).toHaveTextContent(day.slice(5).replace('-','/'));expect(label).toHaveTextContent('오늘');expect(label?.querySelectorAll('tspan')).toHaveLength(2);expect(container.querySelectorAll('[aria-current="date"]')).toHaveLength(1);expect(container.querySelector('[aria-current="date"]')).toHaveAccessibleName(new RegExp(`${Number(day.slice(5,7))}월 ${Number(day.slice(8))}일`));expect(fetch).toHaveBeenCalledTimes(7);
});
it('과거 선택 기간의 마지막 행은 오늘로 표시하지 않는다',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>reply(60000)));const {container}=render(<DailyFocusBars owner="A" to={shiftDay(todayKst(),-1)}/>);await ready();expect(container.querySelector('.dashboard-daily-date-today')).not.toBeInTheDocument();expect(container.querySelector('[aria-current]')).not.toBeInTheDocument();expect(container.querySelector('.dashboard-daily-inspector')).not.toHaveClass('has-today');
});
it('오늘이 미확인이어도 날짜 표식과 미확인 근거를 유지하고 막대/0을 만들지 않는다',async()=>{
 const day=todayKst();vi.stubGlobal('fetch',vi.fn(async(raw:string)=>reply(raw.includes(day)?null:60000)));const {container}=render(<DailyFocusBars owner="A" to={day}/>);const svg=await ready();expect(container.querySelector('.dashboard-daily-date-today')).toHaveTextContent('오늘');expect(svg.querySelectorAll('rect')).toHaveLength(6);expect(container.querySelector('.dashboard-daily-last-value')).not.toBeInTheDocument();expect(container.querySelector('[aria-current="date"]')).toHaveAccessibleName(/집중 시간 미확인/);
});
it('KST 자정 전후 재렌더에서 UTC 날짜가 아니라 기존 KST helper의 현재 날짜를 사용한다',async()=>{
 vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-11-17T14:59:59.999Z'));vi.stubGlobal('fetch',vi.fn(async()=>reply(60000)));const v=render(<DailyFocusBars owner="A" to="2026-11-17"/>);await ready();expect(v.container.querySelector('[aria-current="date"]')).toHaveAccessibleName(/11월 17일/);vi.setSystemTime(new Date('2026-11-17T15:00:00.000Z'));v.rerender(<DailyFocusBars owner="A" to="2026-11-17"/>);expect(v.container.querySelector('[aria-current]')).not.toBeInTheDocument();v.rerender(<DailyFocusBars owner="A" to="2026-11-18"/>);await ready();expect(v.container.querySelector('[aria-current="date"]')).toHaveAccessibleName(/11월 18일/);
});

it("uses verified completed time for today and aligns the label to the actual bar",async()=>{
 const today=todayKst();
 const days=[-3,-2,-1,0].map(offset=>shiftDay(today,offset));
 const periods=days.map(day=>({from:day,to:day,label:day,axisLabel:day===today?"오늘":day}));
 const end=today+"T02:00:00Z";
 vi.stubGlobal("fetch",vi.fn(async(raw:string)=>raw.includes("/sessions?")?Response.json({items:[{
  session_id:"today",execution_status:"ENDED",record_status:"COMPLETE",time_accounting_mode:"MEMBER_A1_CONFIRMED_1",
  started_at:today+"T01:59:00Z",ended_at:end,policy_released_at:end,duration_minutes:1,active_duration_ms:60000,
 }],next_cursor:null}):reply(null)));
 const {container}=render(<DailyFocusBars owner="A" to={today} periods={periods} dashboardPlot/>);
 const chart=await screen.findByRole("img",{name:"기간별 확인된 집중 시간"});
 expect(chart.querySelector("g > line")).toHaveAttribute("x1","24");
 expect(chart.querySelector("g > text")).toHaveAttribute("x","16");
 const text=container.querySelector(".dashboard-daily-date-today")!;
 const bar=text.parentElement!.querySelector("rect")!;
 expect(Number(text.getAttribute("x"))).toBeCloseTo(Number(bar.getAttribute("x"))+Number(bar.getAttribute("width"))/2);
 expect(text).toHaveAttribute("text-anchor","middle");
 expect(container.querySelector('[aria-current="date"]')).toHaveAccessibleName(/확인된 집중 1분/);
});
