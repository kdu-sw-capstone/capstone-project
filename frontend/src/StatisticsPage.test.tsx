import {render,screen,fireEvent,waitFor,within,act} from "@testing-library/react";
import {beforeEach,it,expect,vi} from "vitest";
import StatisticsPage,{usageBuckets} from "./StatisticsPage";
import {todayKst} from "./DashboardDatePicker";
import StatisticsRangePicker from "./StatisticsRangePicker";
import {request,ApiError} from "./api";
vi.mock("./api",async()=>({...await vi.importActual<typeof import("./api")>("./api"),request:vi.fn()}));
const range={from:"2026-11-10",to:"2026-11-16"},metrics={total_access:8,blocked_access:2,repeat_access:2,repeat_ratio:.25,active_duration_ms:7200000,quality:"PARTIAL",as_of:"2026-11-16T00:00:00.000Z"};
function usage(path:string){const q=new URLSearchParams(path.split('?')[1]);return {scope:"ACCOUNT_TOTAL",from_date:q.get('from_date'),to_date:q.get('to_date'),quota_debit:false,aggregation:"SUM_OF_DEVICE_USAGE",browser_ms:600000,focus_ms:null,repeat_count:null,repeat_ratio:null,quality:"PARTIAL",as_of:"2026-11-16T00:00:00.000Z"};}
function measured(path:string,total=0){
 const q=new URLSearchParams(path.split("?")[1]),empty=Array<number>(24).fill(0),focus=[total,...empty.slice(1)];
 return {from_date:q.get("from_date"),to_date:q.get("to_date"),collection_enabled:true,all_sites:true,
  recorded_day_count:total?1:0,purpose_hours_ms:{FOCUS:focus,DISTRACTION:empty,GENERAL:empty},
  registered_purpose_hours_ms:{FOCUS:focus,DISTRACTION:empty,GENERAL:empty},site_hours_ms:total?{"example.com":{FOCUS:focus}}:{}};
}
function props(owner="owner-a"){return {owner,initialRange:range,records:vi.fn(),settings:vi.fn(),quotaSettings:vi.fn()};}
beforeEach(()=>{vi.mocked(request).mockReset();vi.mocked(request).mockImplementation(async path=>{
 if(path.startsWith('/access-events?')||path.startsWith('/sessions?'))return {items:[],next_cursor:null};
 if(path.startsWith('/statistics/summary?'))return metrics;
 if(path.startsWith('/statistics/foreground-site-usage?'))return measured(path);
 if(path.startsWith('/statistics/hourly?'))return Array.from({length:24},()=>({...metrics,total_access:0,repeat_access:0,blocked_access:0,repeat_ratio:null,active_duration_ms:null}));
 if(path.startsWith('/statistics/targets?'))return {items:[{...metrics,host:'example.com',active_duration_ms:null}],has_more:false,next_cursor:null};
 if(path.startsWith('/amvp/statistics/browser-usage?'))return usage(path);
 throw Error('Unexpected query '+path);
});});
it('keeps measured browser and site time and the site detail on the selected dates',async()=>{
 const original=vi.mocked(request).getMockImplementation()!;
 vi.mocked(request).mockImplementation(async p=>p.startsWith('/statistics/foreground-site-usage?')&&!p.includes('/intervals')
  ?measured(p,240000):p.includes('/intervals?')?{items:[],has_more:false}:original(p));
 render(<StatisticsPage {...props()}/>);
 const list=await screen.findByRole('button',{name:/example.com/});
 expect(list).toHaveTextContent('4분');
 expect(screen.getByRole('article',{name:'이용 목적 이용시간'})).toHaveTextContent('4분');
 fireEvent.click(list);
 await screen.findByText('이 기간에 측정한 이용 구간이 없습니다.');
 expect(vi.mocked(request).mock.calls.some(([p])=>p.includes('/intervals?')&&p.includes('host=example.com')&&p.includes('from_date='+range.from)&&p.includes('to_date='+range.to))).toBe(true);
 expect(screen.queryByText('1대')).toBeNull();
 expect(vi.mocked(request).mock.calls.every(c=>!c[1]||c[1]==='GET')).toBe(true);
});
it('keeps access metrics and both chart frames when usage endpoints fail',async()=>{
 const original=vi.mocked(request).getMockImplementation()!;
 vi.mocked(request).mockImplementation(async(...args)=>{
  if(args[0].startsWith('/amvp/')||args[0].startsWith('/statistics/foreground-site-usage?'))throw new ApiError('CAPABILITY_NOT_VERIFIED',503);
  return original(...args);
 });
 render(<StatisticsPage {...props()}/>);
 await screen.findByText('사이트 이용시간을 불러오지 못했습니다.');
 expect(screen.getByText('8회',{selector:'.statistics-metrics strong'})).toBeInTheDocument();
 expect(screen.getByRole('heading',{name:'시간대별 이용 추이'})).toBeInTheDocument();
 expect(screen.getByRole('heading',{name:'시간대별 접근 추이'})).toBeInTheDocument();
});
it('retains same-day values on a failed refresh and retries the selected day',async()=>{
 const today=todayKst(),original=vi.mocked(request).getMockImplementation()!;
 render(<StatisticsPage {...props()} initialRange={{from:today,to:today}}/>);
 await screen.findByText('8회',{selector:'.statistics-metrics strong'});
 vi.mocked(request).mockImplementation(async(...a)=>a[0].startsWith('/statistics/summary?')?Promise.reject(Error('summary unavailable')):original(...a));
 fireEvent(window,new Event('focus'));
 const alert=await screen.findByText('접근·집중 집계를 불러오지 못했습니다.');
 expect(screen.getByText('8회',{selector:'.statistics-metrics strong'})).toBeInTheDocument();
 vi.mocked(request).mockImplementation(original);
 fireEvent.click(within(alert).getByRole('button',{name:'다시 조회'}));
 await waitFor(()=>expect(alert).not.toBeInTheDocument());
});
it('signals a current 401 while retiring late responses belonging to an earlier owner',async()=>{
 let reject!:(e:unknown)=>void;
 const original=vi.mocked(request).getMockImplementation()!;
 let held=true;
 vi.mocked(request).mockImplementation(async(...args)=>{
  if(args[0].startsWith('/statistics/summary?')&&held){held=false;return new Promise((_resolve,fail)=>{reject=fail;});}
  return original(...args);
 });
 const expired=vi.fn();
 window.addEventListener('focurve:authentication-expired',expired);
 try{
  const dom=render(<StatisticsPage {...props()}/>);
  await waitFor(()=>expect(reject).toBeTypeOf('function'));
  dom.rerender(<StatisticsPage {...props('owner-b')}/>);
  await screen.findByText('8회',{selector:'.statistics-metrics strong'});
  await act(async()=>reject(new ApiError('UNAUTHENTICATED',401)));
  expect(expired).not.toHaveBeenCalled();
  vi.mocked(request).mockImplementation(async(...args)=>args[0].startsWith('/statistics/summary?')
   ?Promise.reject(new ApiError('UNAUTHENTICATED',401)):original(...args));
  dom.rerender(<StatisticsPage {...props('owner-c')}/>);
  await waitFor(()=>expect(expired).toHaveBeenCalledTimes(1));
  expect(screen.queryByText('8회',{selector:'.statistics-metrics strong'})).toBeNull();
  expect(screen.queryByRole('table',{name:'접근 목록'})).toBeNull();
 }finally{window.removeEventListener('focurve:authentication-expired',expired);}
});
it('does not create site times or additional daily reads for an uncollected period',async()=>{
 const original=vi.mocked(request).getMockImplementation()!;
 vi.mocked(request).mockImplementation(async(...args)=>args[0].startsWith('/amvp/')?{...usage(args[0]),browser_ms:null,quality:'NO_DATA'}:original(...args));
 const {container}=render(<StatisticsPage {...props()}/>);
 await waitFor(()=>expect(container.querySelector('.statistics-site-time-total')).toHaveTextContent('미수집'));
 expect(container.querySelectorAll('.statistics-site-time-row')).toHaveLength(0);
 expect(vi.mocked(request).mock.calls.filter(([path])=>path.startsWith('/amvp/'))).toHaveLength(2);
});
it('rejects mismatched site, category and hourly totals instead of rendering conflicting values',async()=>{
 const original=vi.mocked(request).getMockImplementation()!;
 vi.mocked(request).mockImplementation(async(...args)=>args[0].startsWith('/statistics/foreground-site-usage?')
  ?{...measured(args[0],240000),site_hours_ms:{}}:original(...args));
 const {container}=render(<StatisticsPage {...props()}/>);
 await screen.findByText('사이트 이용시간을 불러오지 못했습니다.');
 expect(container.querySelectorAll('.statistics-site-time-row')).toHaveLength(0);
 expect(container.querySelector('.statistics-site-time-total')).toHaveTextContent('미수집');
});
it('covers every selected day once in at most seven complete query buckets',()=>{
 for(const end of ['2026-01-01','2026-01-07','2026-12-31']){const buckets=usageBuckets({from:'2026-01-01',to:end});expect(buckets.length).toBeLessThanOrEqual(7);expect(buckets[0].from).toBe('2026-01-01');expect(buckets.at(-1)?.to).toBe(end);for(let i=1;i<buckets.length;i++)expect(Date.parse(buckets[i].from)-Date.parse(buckets[i-1].to)).toBe(86400000);}
});
it('keeps calendar edits private until Apply and cancels without changing the loaded statistics',()=>{
 const onChange=vi.fn();render(<StatisticsRangePicker value={range} onChange={onChange} today='2026-11-16'/>);fireEvent.click(screen.getByRole('button',{name:'통계 기간 선택'}));const dialog=screen.getByRole('dialog',{name:'통계 기간 선택'});fireEvent.click(within(dialog).getByRole('button',{name:'2026-11-11'}));expect(onChange).not.toHaveBeenCalled();fireEvent.click(within(dialog).getByRole('button',{name:'취소'}));expect(onChange).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'통계 기간 선택'}));fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'2026-11-11'}));fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'적용'}));expect(onChange).toHaveBeenCalledWith({from:'2026-11-11',to:'2026-11-16'});
});

