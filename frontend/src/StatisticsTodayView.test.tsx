import {act,fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import {beforeEach,expect,it,vi} from "vitest";
import StatisticsPage from "./StatisticsPage";
import {todayKst,shiftDay} from "./DashboardDatePicker";
import {request,ApiError} from "./api";

vi.mock("./api",async()=>({...await vi.importActual<typeof import("./api")>("./api"),request:vi.fn()}));

const day=todayKst(),range={from:day,to:day};
const week={from:shiftDay(day,-6),to:day};
const props={owner:"owner-a",initialRange:range,records:vi.fn(),settings:vi.fn(),quotaSettings:vi.fn()};
const metrics={total_access:1,blocked_access:0,repeat_access:1,repeat_ratio:1,active_duration_ms:7200000,quality:"COMPLETE",as_of:day+"T00:00:00.000Z"};
const event={event_id:"today-event",session_id:"running",occurred_at:day+"T00:00:00Z",target_host:"example.com",target_key:"example.com",
 event_type:"RECORDED_ACCESS",is_repeat:true,target_access_index:2,quality:"CONFIRMED"};

function response(path:string){
 const params=new URLSearchParams(path.split("?")[1]),from=params.get("from_date"),to=params.get("to_date");
 if(path.startsWith("/statistics/summary?"))return metrics;
 if(path.startsWith("/access-events?"))return {items:[event],next_cursor:null};
 if(path.startsWith("/sessions?"))return {items:[],next_cursor:null};
 if(path.startsWith("/amvp/statistics/browser-usage?"))return {
  scope:"ACCOUNT_TOTAL",from_date:from,to_date:to,quota_debit:false,aggregation:"SUM_OF_DEVICE_USAGE",
  browser_ms:null,focus_ms:null,repeat_count:null,repeat_ratio:null,quality:"NOT_COLLECTED",as_of:metrics.as_of};
 if(path.startsWith("/statistics/foreground-site-usage?")){
  const zero=Array<number>(24).fill(0),focus=zero.slice();
  if(from===week.from)focus[9]=120000;
  return {from_date:from,to_date:to,collection_enabled:true,all_sites:true,recorded_day_count:from===week.from?1:0,
   registered_purpose_hours_ms:{FOCUS:focus,DISTRACTION:zero,GENERAL:zero},purpose_hours_ms:{FOCUS:focus,DISTRACTION:zero,GENERAL:zero},
   site_hours_ms:from===week.from?{"earlier.example":{FOCUS:focus}}:{}};
 }
 throw Error("Unexpected query "+path);
}

const get=vi.mocked(request);
beforeEach(()=>{get.mockReset();get.mockImplementation(async path=>response(path));});

function selectPeriod(name:string){
 fireEvent.click(screen.getByRole("button",{name:"통계 기간 선택"}));
 fireEvent.click(screen.getByRole("button",{name}));
 fireEvent.click(screen.getByRole("button",{name:"적용"}));
}

it("keeps today's four statistics cards and does not turn a recorded visit into use",async()=>{
 const {container}=render(<StatisticsPage {...props}/>);
 const region=await screen.findByRole("region",{name:"오늘 통계"});
 await within(region).findByRole("row",{name:/example.com/});
 expect(within(region).getByRole("article",{name:"이용 목적 이용시간"})).toHaveTextContent("미수집");
 for(const name of ["시간대별 이용 추이","시간대별 접근 추이","이용시간 구성","사이트별 이용시간"])
  expect(within(region).getByRole("heading",{name})).toBeInTheDocument();
 expect(container.querySelectorAll(".statistics-site-time-row")).toHaveLength(0);
 expect(container.querySelector(".statistics-site-time-total")).toHaveTextContent("미수집");
 expect(get.mock.calls.every(c=>!c[1]||c[1]==="GET")).toBe(true);
});

it("shows failed usage reads without filling the site-time total from focus sessions",async()=>{
 get.mockImplementation(async path=>path.startsWith("/amvp/")||path.startsWith("/statistics/foreground-site-usage?")
  ?Promise.reject(new ApiError("CAPABILITY_NOT_VERIFIED",503)):response(path));
 const {container}=render(<StatisticsPage {...props}/>);
 await screen.findByText("사이트 이용시간을 불러오지 못했습니다.");
 expect(container.querySelector(".statistics-metrics article")).toHaveTextContent("조회 실패");
 expect(screen.getByRole("article",{name:"이용 목적 이용시간"})).toHaveTextContent("미수집");
 expect(container.querySelectorAll(".statistics-site-time-row")).toHaveLength(0);
});

it("opens repeat records on today's authenticated dates",async()=>{
 render(<StatisticsPage {...props}/>);
 await screen.findByRole("row",{name:/example.com/});
 fireEvent.click(screen.getByRole("button",{name:"반복 접근 관련 기록 보기"}));
 expect(await screen.findByRole("row",{name:/example.com/})).toHaveTextContent("반복 · 2번째");
 expect(screen.queryByRole("button",{name:"반복 접근만"})).not.toBeInTheDocument();
 expect(get.mock.calls.some(([path])=>path.startsWith("/access-events?")&&path.includes("from_date="+day)&&path.includes("to_date="+day))).toBe(true);
 expect(props.quotaSettings).not.toHaveBeenCalled();
});

it("switches between measured week and today without keeping the old sites",async()=>{
 render(<StatisticsPage {...props}/>);
 selectPeriod("최근 7일");
 expect(await screen.findByRole("button",{name:/earlier.example/})).toHaveTextContent("2분");
 selectPeriod("오늘");
 await screen.findByRole("region",{name:"오늘 통계"});
 expect(screen.queryByRole("button",{name:/earlier.example/})).toBeNull();
});

it("does not display prior-week figures while today is unresolved",async()=>{
 let resolve!:(value:unknown)=>void;
 get.mockImplementation(async path=>path.startsWith("/statistics/foreground-site-usage?")&&path.includes("from_date="+day)
  ?new Promise(done=>{resolve=done;}):response(path));
 render(<StatisticsPage {...props} initialRange={week}/>);
 const siteTotal=()=>screen.getByRole("article",{name:"이용 목적 이용시간"}).querySelector("strong");
 await waitFor(()=>expect(siteTotal()).toHaveTextContent(/^2분$/));
 selectPeriod("오늘");
 await waitFor(()=>expect(resolve).toBeTypeOf("function"));
 expect(siteTotal()).toHaveTextContent("미수집");
 const empty=response("/statistics/foreground-site-usage?from_date="+day+"&to_date="+day);
 const zero=Array<number>(24).fill(0),general=zero.slice();
 general[0]=30000;
 await act(async()=>resolve({...empty,recorded_day_count:1,purpose_hours_ms:{FOCUS:zero,DISTRACTION:zero,GENERAL:general},
  registered_purpose_hours_ms:{FOCUS:zero,DISTRACTION:zero,GENERAL:general},
  site_hours_ms:{"today.example":{GENERAL:general}}}));
 await waitFor(()=>expect(siteTotal()).toHaveTextContent(/^30초$/));
});
