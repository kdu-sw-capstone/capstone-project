import {useState} from 'react';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import StatisticsUsagePanel,{parseForegroundUsage,selectForegroundSites,purposeTimeTotals} from './StatisticsUsagePanel';
import PurposeChart,{PURPOSES,type PurposeFilter} from './StatisticsPurposeCharts';
import type {SyntheticUsagePreview} from './StatisticsUsageCharts';
const hours=[{label:'00시',minutes:4},{label:'01시',minutes:2}],purpose=[{label:'00시',FOCUS:2,DISTRACTION:1,GENERAL:1},{label:'01시',FOCUS:1,DISTRACTION:0,GENERAL:1}],preview:SyntheticUsagePreview={kind:'SYNTHETIC_PREVIEW',owner:'A',from:'2026-11-18',to:'2026-11-18',flow:hours,hours,sites:[{host:'example.invalid',minutes:6,purpose:'GENERAL'}],purposeHours:purpose};
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
function Harness({value=preview}:{value?:SyntheticUsagePreview}){const [filter,onFilter]=useState<PurposeFilter>([...PURPOSES]);return <StatisticsUsagePanel preview={value} filter={filter} onFilter={onFilter} periodControls={<span>선택 기간</span>} view="composition"/>;}
it('sums only explicit attributed minutes matching the same bucket totals',()=>{expect(purposeTimeTotals(purpose,hours)?.map(r=>r.ms)).toEqual([180000,60000,120000]);expect(purposeTimeTotals(purpose,[{...hours[0],minutes:99},hours[1]])).toBeNull();expect(purposeTimeTotals([{...purpose[0],FOCUS:null},purpose[1]],[{...hours[0],minutes:null},hours[1]])).toBeNull();expect(purposeTimeTotals([purpose[0],purpose[0]],[hours[0],hours[0]])).toBeNull();});
it('shows the focus-style donut, with direct labels and purpose cards underneath',()=>{
 const fetch=vi.fn();
 vi.stubGlobal('fetch',fetch);
 render(<Harness/>);
 const chart=screen.getByRole('img',{name:/6분.*선택 목적 이용시간/});
 expect(chart.querySelectorAll('[data-goal-leader]')).toHaveLength(3);
 expect(chart).toHaveAccessibleDescription('3분 집중 50.0% · 1분 방해 16.7% · 2분 일반 33.3%');
 const cards=screen.getByRole('list');
 expect(within(cards).getByRole('button',{name:'집중'})).toHaveAccessibleDescription('3분 50.0%');
 expect(within(cards).getByRole('button',{name:'방해'})).toHaveAccessibleDescription('1분 16.7%');
 expect(within(cards).getByRole('button',{name:'일반'})).toHaveAccessibleDescription('2분 33.3%');
 expect(chart.compareDocumentPosition(cards) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
 expect(fetch).not.toHaveBeenCalled();
});
it('follows the shared purpose filter and restores the donut after all purposes were deselected',()=>{
 render(<Harness/>);
 for(const name of ['집중','방해','일반'])fireEvent.click(screen.getByRole('button',{name}));
 expect(screen.getByRole('status')).toHaveTextContent('목적을 선택하세요');
 expect(screen.queryByRole('img',{name:/선택 목적 이용시간/})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'일반'}));
 const chart=screen.getByRole('img',{name:/2분.*선택 목적 이용시간/});
 expect(chart.querySelector('[data-goal-leader="일반"]')).toHaveTextContent('2분');
 expect(chart).toHaveAccessibleDescription('2분 일반 100.0%');
});
it('keeps missing purpose-time source unconnected instead of deriving it from sites or access',()=>{render(<StatisticsUsagePanel preview={undefined} filter={PURPOSES} onFilter={()=>{}} periodControls={null} view="composition"/>);expect(screen.getByRole('img',{name:'선택 목적 이용시간 미수집'})).toBeInTheDocument();});
it('shows known zero composition without tabs and retains shared period once',()=>{const zero={...preview,hours:hours.map(r=>({...r,minutes:0})),purposeHours:purpose.map(r=>({...r,FOCUS:0,DISTRACTION:0,GENERAL:0}))};render(<Harness value={zero}/>);expect(screen.queryByRole('tab')).toBeNull();expect(screen.getByRole('status')).toHaveTextContent('기록된 이용시간이 0분입니다.');expect(screen.getAllByText('선택 기간')).toHaveLength(1);expect(within(screen.getByRole('list')).getAllByText('0.0%')).toHaveLength(3);});
it('shows positive purpose markers but explicit known zero markers and no null markers; keeps exact tooltip values',()=>{const {container}=render(<PurposeChart rows={[{label:'00시',FOCUS:0,DISTRACTION:null,GENERAL:0},{label:'01시',FOCUS:2,DISTRACTION:1,GENERAL:null}]} filter={PURPOSES} onFilter={()=>{}} label="source points" unit="회"/>);expect(container.querySelectorAll('[data-point-purpose]')).toHaveLength(4);const first=screen.getByRole('button',{name:'00시 · 집중 0회 · 방해 미수집 · 일반 0회'});fireEvent.focus(first);expect(screen.getByRole('tooltip')).toHaveTextContent('방해 미수집');expect(container.querySelectorAll('[data-point-purpose]')).toHaveLength(4);first.focus();fireEvent.keyDown(first,{key:'End'});expect(screen.getByRole('button',{name:'01시 · 집중 2회 · 방해 1회 · 일반 미수집'})).toHaveFocus();expect(screen.getByRole('tooltip')).toHaveTextContent('01시');fireEvent.keyDown(document.activeElement!,{key:'Escape'});expect(screen.queryByRole('tooltip')).toBeNull();});

it("uses the same zero-to-one-hour axis for missing, attributed and aggregate hourly minutes",()=>{
 const panel=(value?:SyntheticUsagePreview)=><StatisticsUsagePanel preview={value} filter={PURPOSES} onFilter={()=>{}} periodControls={null}/>;
 const {container,rerender}=render(panel());
 const labels=()=>Array.from(container.querySelectorAll(".statistics-y-axis > span"), el=>el.textContent);
 expect(labels()).toEqual(["0분","1시간"]);
 expect(container.querySelector("[data-point-purpose]")).toBeNull();

 const minutes=[0,30,60];
 const sample={...preview,hours:minutes.map((value,i)=>({label:i+"시",minutes:value})),
  purposeHours:minutes.map((value,i)=>({label:i+"시",FOCUS:value,DISTRACTION:0,GENERAL:0}))};
 rerender(panel(sample));
 expect(labels()).toEqual(["0분","1시간"]);
 expect(Array.from(container.querySelectorAll<HTMLElement>('[data-point-purpose="FOCUS"]'),el=>el.style.top)).toEqual(["97%","50%","3%"]);
 rerender(panel({...sample,purposeHours:undefined}));
 expect(labels()).toEqual(["0분","1시간"]);
 expect(Array.from(container.querySelectorAll<HTMLElement>(".statistics-chart-point"),el=>el.style.top)).toEqual(["94%","50%","6%"]);
 rerender(panel({...sample,to:"2026-11-19",purposeHours:undefined,hours:[{label:"00시",minutes:90}]}));
 expect(labels()).toEqual(["0분","2시간"]);
});
it('uses observed site milliseconds on the hourly chart, composition and filtered site totals',()=>{
 const focus=Array(24).fill(0),other=Array(24).fill(0);
 focus[8]=90000;
 const observed=parseForegroundUsage({from_date:'2026-11-24',to_date:'2026-11-24',collection_enabled:true,
  purpose_hours_ms:{FOCUS:focus,DISTRACTION:other,GENERAL:other},
  registered_purpose_hours_ms:{FOCUS:focus,DISTRACTION:other,GENERAL:other},
  site_hours_ms:{'www.example.com':{FOCUS:focus}}},{from:'2026-11-24',to:'2026-11-24'});
 const props={preview:undefined,observed,filter:PURPOSES,onFilter:()=>{},periodControls:null};
 const {rerender}=render(<StatisticsUsagePanel {...props}/>);
 expect(screen.getByRole('button',{name:/08시.*집중/})).toHaveAccessibleName(/1분 30초/);
 rerender(<StatisticsUsagePanel {...props} view="composition"/>);
 expect(screen.getByRole('img',{name:/1분 30초.*선택 목적 이용시간/})).toHaveAccessibleDescription('1분 30초 집중 100.0%');
 expect(selectForegroundSites(observed,['FOCUS']).rows).toEqual([{host:'www.example.com',minutes:1.5}]);
 expect(selectForegroundSites(observed,['GENERAL']).rows).toEqual([]);
});

it("shows registered durations for the full selected period while retaining other host totals",()=>{
 const focus=Array(24).fill(0),general=Array(24).fill(0),other=Array(24).fill(0);
 focus[8]=90000;general[11]=600000;
 const observed=parseForegroundUsage({from_date:"2026-11-24",to_date:"2026-11-24",collection_enabled:true,
  purpose_hours_ms:{FOCUS:focus,GENERAL:general,DISTRACTION:other},
  registered_purpose_hours_ms:{FOCUS:focus,GENERAL:other,DISTRACTION:other},
  site_hours_ms:{"registered.test":{FOCUS:focus},"other.test":{GENERAL:general}}},{from:"2026-11-24",to:"2026-11-24"});
 render(<StatisticsUsagePanel preview={undefined} observed={observed} filter={PURPOSES} onFilter={()=>{}} periodControls={null} view="composition"/>);
 expect(screen.getByRole("img",{name:/1분 30초.*선택 목적 이용시간/})).toBeInTheDocument();
 expect(screen.queryByRole("combobox",{name:"이용시간 구성 시간대"})).not.toBeInTheDocument();
 expect(selectForegroundSites(observed,PURPOSES).rows.map(row=>row.host)).toEqual(["registered.test","other.test"]);
});

it("does not draw a distraction series on hours when only general use was recorded",()=>{
 const zeros=Array<number>(24).fill(0),general=[...zeros];
 general[3]=60000;
 general[4]=120000;
 const range={from:"2026-11-24",to:"2026-11-24"};
 const usage={FOCUS:zeros,DISTRACTION:zeros,GENERAL:general};
 const observed=parseForegroundUsage({from_date:range.from,to_date:range.to,collection_enabled:true,
  purpose_hours_ms:usage,registered_purpose_hours_ms:usage,site_hours_ms:{"example.org":{GENERAL:general}}},range);
 const {container}=render(<StatisticsUsagePanel preview={undefined} observed={observed} filter={PURPOSES}
  onFilter={()=>{}} periodControls={null}/>);
 expect(container.querySelectorAll('[data-point-purpose="GENERAL"]')).toHaveLength(2);
 expect([...container.querySelectorAll(".statistics-y-axis span")].map(node=>node.textContent)).toEqual(["0분","5분"]);
 const ticks=[...container.querySelectorAll<HTMLElement>(".statistics-x-axis > span")];
 expect(ticks.map(node=>node.textContent)).toEqual(Array.from({length:25},(_,hour)=>String(hour).padStart(2,"0")+"시"));
 expect(ticks.map(node=>node.style.left)).toEqual(Array.from({length:25},(_,hour)=>(2+4*hour)+"%"));
 expect(container.querySelector('path[data-series="GENERAL"]')).toBeInTheDocument();
 expect(container.querySelector('[data-point-purpose="DISTRACTION"],path[data-series="DISTRACTION"]')).toBeNull();
 expect(screen.getByRole("button",{name:"방해 0초"})).toBeInTheDocument();
 fireEvent.focus(screen.getByRole("button",{name:"03시 · 집중 0초 · 방해 0초 · 일반 1분"}));
 expect(screen.getByRole("tooltip")).toHaveTextContent("방해 0초");
 fireEvent.focus(screen.getByRole("button",{name:/23시 · 집중 0초/}));
 expect(screen.getByRole("tooltip")).toHaveTextContent("방해 0초");
 expect(container.querySelector(".statistics-day-continuation")).toBeNull();
});

it("joins isolated usage through the baseline and makes small slices visible while keeping measured values",()=>{
 const zeros=Array<number>(24).fill(0),general=[...zeros],distraction=[...zeros],focus=[...zeros];
 general[4]=600000;
 general[7]=7800000;
 distraction[9]=3000;
 focus[9]=13000;
 const range={from:"2026-11-24",to:"2026-11-24"};
 const usage={FOCUS:focus,DISTRACTION:distraction,GENERAL:general};
 const observed=parseForegroundUsage({from_date:range.from,to_date:range.to,collection_enabled:true,
  purpose_hours_ms:usage,registered_purpose_hours_ms:usage,
  site_hours_ms:{"example.org":{GENERAL:general},"blocked.test":{DISTRACTION:distraction},"focus.test":{FOCUS:focus}}},range);
 const props={preview:undefined,observed,filter:PURPOSES,onFilter:()=>{},periodControls:null};
 const {container,rerender}=render(<StatisticsUsagePanel {...props}/>);
 for(const purpose of ["GENERAL","DISTRACTION"]){
  const line=container.querySelector(`[data-series="${purpose}"]`)?.getAttribute("d")??"";
  expect(line.match(/M /g)).toHaveLength(1);
  expect(line).toContain(" 34,97");
 }
 expect(container.querySelectorAll('[data-point-purpose="DISTRACTION"]')).toHaveLength(1);
 rerender(<StatisticsUsagePanel {...props} view="composition"/>);
 expect(container.querySelector('[data-goal-leader="집중"] text')).toHaveTextContent("13초");
 expect(container.querySelector('[data-goal-leader="방해"] text')).toHaveTextContent("3초");
 expect(container.querySelector('[data-goal-leader="일반"] text')).toHaveTextContent("2시간 20분");
 const thinArc=container.querySelector('path[fill="var(--purpose-DISTRACTION)"]')?.getAttribute("d")?.split(" ");
 expect(thinArc).toBeDefined();
 const [startX,startY]=thinArc![1].split(",").map(Number);
 const [endX,endY]=thinArc![8].split(",").map(Number);
 expect(Math.hypot(endX-startX,endY-startY)).toBeGreaterThan(10);
});


it("keeps unregistered-only time in the site totals and out of the purpose trend",()=>{
 const zero=Array<number>(24).fill(0),general=[...zero];
 general[10]=8000;
 const range={from:"2026-11-24",to:"2026-11-24"};
 const observed=parseForegroundUsage({from_date:range.from,to_date:range.to,collection_enabled:true,
  purpose_hours_ms:{FOCUS:zero,DISTRACTION:zero,GENERAL:general},
  registered_purpose_hours_ms:{FOCUS:zero,DISTRACTION:zero,GENERAL:zero},
  site_hours_ms:{localhost:{GENERAL:general}}},range);
 const {container}=render(<StatisticsUsagePanel preview={undefined} observed={observed} filter={PURPOSES}
  onFilter={()=>{}} periodControls={null} lastElapsedHour={10}/>);
 expect(screen.getByRole("button",{name:"일반 미확인"})).toBeInTheDocument();
 expect(selectForegroundSites(observed,PURPOSES).rows).toEqual([{host:"localhost",minutes:8000/60000}]);
 const labels=()=>[...container.querySelectorAll(".statistics-x-axis > span")].map(node=>node.textContent);
 expect(labels()).toEqual(Array.from({length:25},(_,hour)=>String(hour).padStart(2,"0")+"시"));
 expect(screen.queryByRole("button",{name:/^(기록 구간|하루 전체)$/})).toBeNull();
 const hour=screen.getByRole("button",{name:"10시 · 집중 미수집 · 방해 미수집 · 일반 미수집"});
 fireEvent.focus(hour);
 expect(screen.getByRole("tooltip")).toHaveTextContent("일반 미수집");
 const future=screen.getByRole("button",{name:"11시 · 아직 지나지 않은 시간"});
 fireEvent.focus(future);
 expect(screen.getByRole("tooltip")).toHaveTextContent("아직 지나지 않은 시간");
 expect(container.querySelector(".statistics-day-continuation")).toBeNull();
 expect(container.querySelector('path[data-series="GENERAL"]')).toBeNull();
 expect([...container.querySelectorAll(".statistics-y-axis span")].map(node=>node.textContent)).toEqual(["0분","1시간"]);
 expect(container.querySelectorAll('[data-point-purpose="GENERAL"]')).toHaveLength(0);
});

it("uses one duration unit in the observed hourly legend but keeps precise tooltip values",()=>{
 const bins=(ms:number)=>[ms,...Array<number>(23).fill(0)];
 const focus=bins(59999),distraction=bins(61000),general=bins(3600000);
 const range={from:"2026-11-24",to:"2026-11-24"};
 const purposes={FOCUS:focus,DISTRACTION:distraction,GENERAL:general};
 const observed=parseForegroundUsage({from_date:range.from,to_date:range.to,collection_enabled:true,
  purpose_hours_ms:purposes,registered_purpose_hours_ms:purposes,site_hours_ms:{localhost:purposes}},range);
 render(<StatisticsUsagePanel observed={observed} preview={undefined} filter={PURPOSES} onFilter={()=>{}} periodControls={null}/>);
 expect(screen.getByRole("button",{name:"집중 59초"})).toBeInTheDocument();
 expect(screen.getByRole("button",{name:"방해 1분"})).toBeInTheDocument();
 expect(screen.getByRole("button",{name:"일반 1시간"})).toBeInTheDocument();
 fireEvent.focus(screen.getByRole("button",{name:/^00시 · 집중/}));
 expect(screen.getByRole("tooltip")).toHaveTextContent("방해 1분 1초");
});
