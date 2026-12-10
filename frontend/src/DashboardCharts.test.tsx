import {render,screen,cleanup,waitFor} from "@testing-library/react";
import {afterEach,it,expect,vi} from "vitest";
import {AccessLineChart,DashboardActivity,DailyFocusBars,RepeatTargets} from "./DashboardCharts";
const metric=(n:number|null)=>({total_access:n,repeat_access:n===null?null:0,blocked_access:n===null?null:0,repeat_ratio:n===null||n===0?null:0,active_duration_ms:n===null?null:60000,quality:n===null?"NOT_COLLECTED":"PARTIAL",as_of:"2026-11-16T00:00:00.000Z"});
const reply=(v:unknown,status=200)=>new Response(JSON.stringify(v),{status,headers:{"Content-Type":"application/json"}});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it("hourly unknown values create line gaps rather than invented zeros",()=>{const rows=Array.from({length:24},()=>metric(null));rows[0]=metric(0);rows[2]=metric(3);const {container}=render(<AccessLineChart rows={rows as any}/>);expect(container.querySelectorAll("polyline")).toHaveLength(0);expect(container.querySelectorAll("circle")).toHaveLength(1);expect(screen.getByText(/미수집 22시간/)).toBeInTheDocument();});
it("daily chart reads seven exact existing summary ranges and preserves unknown days",async()=>{const calls:string[]=[];vi.stubGlobal("fetch",vi.fn(async(raw:string)=>{calls.push(raw);return reply(metric(raw.includes("2026-11-10")?null:0));}));render(<DailyFocusBars owner="A" to="2026-11-16"/>);await screen.findByRole("img",{name:/최근 7일 확인된 집중 시간/});expect(calls).toHaveLength(7);expect(calls.every(p=>p.includes("/statistics/summary?")&&!p.includes("/daily"))).toBe(true);expect(screen.getByText(/미확인 1일/)).toBeInTheDocument();});
it("old owner delayed response cannot populate a new owner target list",async()=>{let resolve!:(v:Response)=>void;const pending=new Promise<Response>(r=>resolve=r);let n=0;vi.stubGlobal("fetch",vi.fn(()=>++n===1?pending:Promise.resolve(reply({items:[{host:"b.invalid",repeat_access:2}],next_cursor:null}))));const view=render(<RepeatTargets owner="A" from="2026-11-16" to="2026-11-16" records={()=>{}}/>);view.rerender(<RepeatTargets owner="B" from="2026-11-16" to="2026-11-16" records={()=>{}}/>);await screen.findByText("b.invalid");resolve(reply({items:[{host:"a.invalid",repeat_access:8}],next_cursor:null}));await waitFor(()=>expect(screen.queryByText("a.invalid")).not.toBeInTheDocument());});
it("unknown repeat values and empty results stay distinct",async()=>{vi.stubGlobal("fetch",vi.fn(async()=>reply({items:[{host:"unknown.invalid",repeat_access:null}],next_cursor:null})));render(<RepeatTargets owner="A" from="2026-11-16" to="2026-11-16" records={()=>{}}/>);await screen.findByRole("list");expect(screen.queryByText("반복 수치 미확인 대상이 있습니다.")).not.toBeInTheDocument();expect(screen.queryByText("0회")).not.toBeInTheDocument();expect(screen.queryByText("조회된 대상 기록이 없습니다.")).not.toBeInTheDocument();});

it("current daily 401 rejects immediately even if other days never answer",async()=>{const expired=vi.fn();window.addEventListener("focurve:authentication-expired",expired);let count=0;vi.stubGlobal("fetch",vi.fn(()=>++count===1?Promise.resolve(reply({error:{code:"UNAUTHENTICATED"}},401)):new Promise<Response>(()=>{})));render(<DailyFocusBars owner="A" to="2026-11-16"/>);await screen.findByRole("alert");expect(expired).toHaveBeenCalledTimes(1);expect(screen.queryByRole("img")).not.toBeInTheDocument();window.removeEventListener("focurve:authentication-expired",expired);});
it("duplicated target across pages is rejected instead of double counting",async()=>{let n=0;vi.stubGlobal("fetch",vi.fn(async()=>reply({items:[{host:"a.invalid",repeat_access:2}],next_cursor:++n===1?"next":null})));render(<RepeatTargets owner="A" from="2026-11-16" to="2026-11-16" records={()=>{}}/>);await screen.findByText("중복 대상 기록 미확인");expect(screen.queryByText("2회")).not.toBeInTheDocument();});

it("renders only the real row when one repeat target is available",async()=>{
 vi.stubGlobal("fetch",vi.fn(async()=>reply({items:[{host:"naver.com",repeat_access:0}],next_cursor:null})));
 const {container}=render(<RepeatTargets owner="A" from="2026-11-16" to="2026-11-16" records={()=>{}}/>);
 await screen.findByText("naver.com");
 expect(container.querySelectorAll(".dashboard-repeat-targets li")).toHaveLength(1);
 expect(screen.getAllByRole("listitem")).toHaveLength(1);
});

it("refreshes recent activity on the dashboard revision and holds the previous rows during the read",async()=>{
 const date="2026-11-27";
 const entry=(host:string)=>({event_id:host,target_host:host,occurred_at:date+"T00:34:00+09:00",event_type:"RECORDED_ACCESS"});
 let resolve!:(response:Response)=>void;
 const fetch=vi.fn().mockResolvedValueOnce(reply({items:[entry("example.org")],next_cursor:null}))
  .mockImplementationOnce(()=>new Promise<Response>(r=>{resolve=r;}));
 vi.stubGlobal("fetch",fetch);
 const open=()=>{};
 const dashboard=render(<DashboardActivity owner="A" date={date} records={open} revision={0}/>);
 await screen.findByText("example.org");
 dashboard.rerender(<DashboardActivity owner="A" date={date} records={open} revision={1}/>);
 await waitFor(()=>expect(fetch).toHaveBeenCalledTimes(2));
 expect(screen.getByText("example.org")).toBeVisible();
 resolve(reply({items:[entry("example.net"),entry("example.org")],next_cursor:null}));
 expect(await screen.findByText("example.net")).toBeVisible();
});
