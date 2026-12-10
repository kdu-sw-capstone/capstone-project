import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {DailyFocusBars,dailyFocusScale} from './DashboardCharts';
const reply=(n:number|null)=>new Response(JSON.stringify({total_access:n===null?null:0,repeat_access:n===null?null:0,blocked_access:n===null?null:0,repeat_ratio:null,active_duration_ms:n,quality:n===null?'NOT_COLLECTED':'PARTIAL',as_of:'2026-11-17T00:00:00Z'}),{headers:{'Content-Type':'application/json'}});
const ready=()=>screen.findByRole('img',{name:/최근 7일 확인된 집중 시간/});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it('긴 일별 눈금은 원문을 유지하며 막대·날짜·hit·label·tooltip 좌표를 함께 이동한다',async()=>{
 const n=Number.MAX_SAFE_INTEGER;vi.stubGlobal('fetch',vi.fn(async()=>reply(n)));const {container}=render(<DailyFocusBars owner="A" to="2026-11-17"/>);const svg=await ready();const left=Number(svg.querySelector('g>line')?.getAttribute('x1')),factor=(510-left)/474;expect(left).toBeGreaterThan(36);expect(svg).toHaveAttribute('viewBox','0 0 520 190');const {max,ticks}=dailyFocusScale([n/60000]);expect([...svg.querySelectorAll('g>text')].slice(0,5).map(t=>t.textContent)).toEqual(ticks.map(String));const bars=[...svg.querySelectorAll('rect')],hits=[...container.querySelectorAll<HTMLButtonElement>('.dashboard-daily-hit')];expect(bars).toHaveLength(7);bars.forEach((bar,i)=>{const center=Number(bar.getAttribute('x'))+Number(bar.getAttribute('width'))/2;expect(center).toBeCloseTo(left+(64+i*65-36)*factor);expect(parseFloat(hits[i].style.left)+parseFloat(hits[i].style.width)/2).toBeCloseTo(center/520*100);expect(Number(bar.getAttribute('y'))).toBeCloseTo(154-n/60000/max*130);expect(Number(svg.querySelectorAll('g>text')[i+ticks.length]?.getAttribute('x'))).toBeCloseTo(center);});fireEvent.focus(hits[6]);expect(screen.getByRole('tooltip')).toHaveAttribute('id',hits[6].getAttribute('aria-describedby'));expect(screen.getByRole('tooltip')).toHaveTextContent('150119987579분');expect(container.querySelector('.dashboard-daily-last-value')).not.toBeInTheDocument();
});
it('일반 수치는 기존 grid·막대·날짜 좌표와 너비를 유지한다',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>reply(7500000)));render(<DailyFocusBars owner="A" to="2026-11-17"/>);const svg=await ready();expect(svg.querySelector('g>line')).toHaveAttribute('x1','36');const bars=[...svg.querySelectorAll('rect')];bars.forEach((b,i)=>{expect(b).toHaveAttribute('x',String(56+i*65));expect(b).toHaveAttribute('width','16');});
});
it('미확인 날짜는 여백 변경 후에도 막대를 만들지 않고 선택 근거를 보존한다',async()=>{
 vi.stubGlobal('fetch',vi.fn(async(raw:string)=>reply(raw.includes('2026-11-11')?null:Number.MAX_SAFE_INTEGER)));render(<DailyFocusBars owner="A" to="2026-11-17"/>);const svg=await ready();expect(svg.querySelectorAll('rect')).toHaveLength(6);const hit=screen.getByRole('button',{name:'11월 11일 · 집중 시간 미확인'});fireEvent.click(hit);expect(screen.getByRole('tooltip')).toHaveTextContent('집중 시간 미확인');expect(screen.getByRole('tooltip')).not.toHaveTextContent('0분');
});

it('17분은 20분 상한의 5분 눈금을 사용하고 0·null을 실제 시간으로 채우지 않는다',()=>{expect(dailyFocusScale([4,8,0,6,3,17,7])).toEqual({max:20,ticks:[0,5,10,15,20]});expect(dailyFocusScale([null,0]).max).toBe(4);});

it('17분 눈금 0·5·10·15·20의 label은 같은 grid의 baseline에 정렬된다',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>reply(17*60000)));render(<DailyFocusBars owner="A" to="2026-11-17"/>);const svg=await ready();const groups=[...svg.querySelectorAll('g')].slice(0,5);expect(groups.map(g=>g.querySelector('text')?.textContent)).toEqual(['0','5','10','15','20']);groups.forEach(g=>{const line=g.querySelector('line')!,text=g.querySelector('text')!;const y=Number(line.getAttribute('y1'));expect(Number(text.getAttribute('y'))).toBe(y+4);expect(Number(text.getAttribute('y'))).toBeGreaterThanOrEqual(0);expect(line.getAttribute('y2')).toBe(String(y));});
});

it('compact bars preserve each original date center and confirmed height',async()=>{vi.stubGlobal('fetch',vi.fn(async()=>reply(17*60000)));render(<DailyFocusBars owner="A" to="2026-11-17" compactBars/>);const svg=await ready();[...svg.querySelectorAll('rect')].forEach((b,i)=>{expect(b).toHaveAttribute('width','14');expect(Number(b.getAttribute('x'))+7).toBe(64+i*65);expect(Number(b.getAttribute('height'))).toBeCloseTo(17/20*130);});});

it("focus statistics stack only goal durations that reconcile to the server total",async()=>{
 vi.stubGlobal("fetch",vi.fn(async()=>reply(600000)));
 const periods=["2026-11-16","2026-11-17"].map(day=>({from:day,to:day,label:day,axisLabel:day}));
 render(<DailyFocusBars owner="A" to="2026-11-17" compactBars periods={periods} loadBreakdown={async from=>[
  {key:"a",ms:240000,color:"red"},
  {key:"b",ms:from===periods[0].from?360000:300000,color:"blue"},
 ]}/>);
 const svg=await screen.findByRole("img",{name:"기간별 확인된 집중 시간"});
 const bars=[...svg.querySelectorAll("rect")];
 expect(bars.map(bar=>bar.getAttribute("fill"))).toEqual(["red","blue","var(--brand)"]);
 expect(Number(bars[0].getAttribute("height"))+Number(bars[1].getAttribute("height"))).toBeCloseTo(Number(bars[2].getAttribute("height")));
});
it("puts a short verified daily total on a four-hour axis and leaves missing days blank",async()=>{
 vi.stubGlobal("fetch",vi.fn(async(url:string)=>reply(url.includes("from_date=2026-11-23")?180000:null)));
 const periods=["2026-11-23","2026-11-24"].map(day=>({from:day,to:day,label:day,axisLabel:day}));
 render(<DailyFocusBars owner="A" to="2026-11-24" compactBars periods={periods}/>);
 const svg=await screen.findByRole("img",{name:"기간별 확인된 집중 시간"});
 const bars=[...svg.querySelectorAll("rect")];
 expect(bars).toHaveLength(1);
 expect([...svg.querySelectorAll("g>text")].slice(0,5).map(tick=>tick.textContent)).toEqual(["0","1","2","3","4"]);
 expect(svg).toHaveAccessibleDescription("세로축 단위 시간");
 expect(Number(bars[0].getAttribute("height"))).toBeCloseTo(3/60/4*130);
 expect(screen.getByRole("button",{name:"2026-11-23 · 확인된 집중 3분"})).toBeInTheDocument();
});

it("uses verified finalized time for a missing summary without adding it twice",async()=>{
 vi.stubGlobal("fetch",vi.fn(async(url:string)=>reply(url.includes("from_date=2026-11-23")?0:1860000)));
 const periods=["2026-11-23","2026-11-24"].map(day=>({from:day,to:day,label:day,axisLabel:day}));
 render(<DailyFocusBars owner="A" to="2026-11-24" periods={periods}
   loadBreakdown={async()=>({parts:[],finalizedMs:1800000})}/>);
 const svg=await screen.findByRole("img",{name:"기간별 확인된 집중 시간"});
 expect(svg.querySelectorAll("rect")).toHaveLength(2);
 expect(screen.getByRole("button",{name:"2026-11-23 · 확인된 집중 30분"})).toBeInTheDocument();
 expect(screen.getByRole("button",{name:"2026-11-24 · 확인된 집중 31분"})).toBeInTheDocument();
});
