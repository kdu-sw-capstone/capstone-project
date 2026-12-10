import {cleanup,fireEvent,render,screen,within} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import StatisticsPage from "./StatisticsPage";
import {todayKst,shiftDay} from "./DashboardDatePicker";
import {request} from "./api";
vi.mock("./api",async()=>({...await vi.importActual<typeof import("./api")>("./api"),request:vi.fn()}));
afterEach(()=>{cleanup();vi.mocked(request).mockReset();});
const day=todayKst(),week={from:shiftDay(day,-6),to:day};
function mount(quality:string,total:number|null,today=false){vi.mocked(request).mockImplementation(async path=>{if(path.startsWith('/amvp/statistics/browser-usage?')){const q=new URLSearchParams(path.split('?')[1]);return {scope:'ACCOUNT_TOTAL',from_date:q.get('from_date'),to_date:q.get('to_date'),quota_debit:false,aggregation:'SUM_OF_DEVICE_USAGE',browser_ms:total,focus_ms:null,repeat_count:null,repeat_ratio:null,quality,as_of:day+'T00:00:00.000Z'};}if(path.startsWith('/statistics/targets?')||path.startsWith('/access-events?'))return {items:[],next_cursor:null,has_more:false};const m={total_access:0,blocked_access:0,repeat_access:0,repeat_ratio:null,active_duration_ms:0,quality:'COMPLETE',as_of:day+'T00:00:00.000Z'};return path.startsWith('/statistics/hourly?')?Array.from({length:24},()=>m):m;});return render(<StatisticsPage owner="A" initialRange={today?{from:day,to:day}:week} records={()=>{}} settings={()=>{}} quotaSettings={()=>{}}/>);}
it('places a mean next to the complete period total using exactly the selected seven days',async()=>{const {container}=mount('COMPLETE',65*60000);const average=screen.getByRole('article',{name:'하루 평균 이용시간'});expect(await within(average).findByText('0시간 9분')).toBeInTheDocument();expect(within(average).getByText('7일 기준')).toBeInTheDocument();expect(container.querySelectorAll('.statistics-metrics>article')[1]).toBe(average);expect(screen.getByText('기간 이용시간')).toBeInTheDocument();});
it('does not divide a partial total by all dates or invent confirmed days',async()=>{mount('PARTIAL',65*60000);const average=screen.getByRole('article',{name:'하루 평균 이용시간'});expect(await within(average).findByText('계산 불가')).toBeInTheDocument();expect(within(average).getByText('평균 계산에 필요한 기록이 부족해요.')).toBeInTheDocument();expect(within(average).queryByText('0시간 9분')).toBeNull();});
it('keeps a complete measured zero distinct from missing data',async()=>{mount('COMPLETE',0);const average=screen.getByRole('article',{name:'하루 평균 이용시간'});expect(await within(average).findByText('0초')).toBeInTheDocument();});
it('labels today explicitly and uses one day only when its coverage is complete',async()=>{mount('COMPLETE',10*60000,true);const average=screen.getByRole('article',{name:'하루 평균 이용시간'});expect(await within(average).findByText('0시간 10분')).toBeInTheDocument();expect(within(average).getByText('1일 기준')).toBeInTheDocument();expect(screen.getByText('오늘 이용시간')).toBeInTheDocument();expect(screen.queryByText(/전체 기간 평균/)).toBeNull();});

it("compares recorded time with the same source and keeps the purpose filter in both periods",async()=>{
 const priorStart=shiftDay(week.from,-7);
 vi.mocked(request).mockImplementation(async path=>{
  const query=new URLSearchParams(path.split("?")[1]);
  if(path.startsWith("/statistics/foreground-site-usage?")){
   const previous=query.get("from_date")===priorStart;
   const bins=(minutes:number)=>[minutes*60000,...Array<number>(23).fill(0)];
   const purposes={FOCUS:bins(previous?20:40),DISTRACTION:bins(0),GENERAL:bins(previous?40:80)};
   const registered={...purposes,GENERAL:bins(0)};
   return {from_date:query.get("from_date"),to_date:query.get("to_date"),collection_enabled:true,
    recorded_day_count:previous?1:4,purpose_hours_ms:purposes,registered_purpose_hours_ms:registered,
    server_observed_usage_ms:previous?null:97000,
    site_hours_ms:{"registered.test":{FOCUS:purposes.FOCUS},"other.test":{GENERAL:purposes.GENERAL}}};
  }
  if(path.startsWith("/amvp/statistics/browser-usage?"))return {scope:"ACCOUNT_TOTAL",from_date:query.get("from_date"),to_date:query.get("to_date"),
   quota_debit:false,aggregation:"SUM_OF_DEVICE_USAGE",browser_ms:999,focus_ms:null,repeat_count:null,repeat_ratio:null,quality:"COMPLETE",as_of:day+"T00:00:00.000Z"};
  if(path.startsWith("/access-events?"))return {items:[],next_cursor:null,has_more:false};
  const summary={total_access:0,blocked_access:0,repeat_access:0,repeat_ratio:null,active_duration_ms:0,quality:"COMPLETE",as_of:day+"T00:00:00.000Z"};
  return path.startsWith("/statistics/hourly?")?Array.from({length:24},()=>summary):summary;
 });
 render(<StatisticsPage owner="A" initialRange={week} records={()=>{}} settings={()=>{}} quotaSettings={()=>{}}/>);
 const total=within(screen.getByRole("heading",{name:"기간 이용시간"}).closest("article")!);
 const mean=within(screen.getByRole("article",{name:"하루 평균 이용시간"}));
 const purpose=within(screen.getByRole("article",{name:"이용 목적 이용시간"}));
 expect(await total.findByText(/100.0%/)).toHaveAttribute("data-direction","up");
 expect(mean.getByText(/50.0%/)).toHaveAttribute("data-direction","down");
 expect(purpose.getByText(/100.0%/)).toHaveAttribute("data-direction","up");
 expect(screen.getByText("서버 확인 이용시간 1분 37초")).toBeInTheDocument();
 fireEvent.change(screen.getByRole("combobox",{name:"이용 통계 목적 분류"}),{target:{value:"GENERAL"}});
 expect(purpose.queryByText(/%/)).toBeNull();
});
