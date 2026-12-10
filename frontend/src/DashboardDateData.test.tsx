import {render,screen,cleanup,waitFor} from "@testing-library/react";
import {afterEach,it,expect,vi} from "vitest";
import {useDashboardSummary,DashboardActivity} from "./DashboardCharts";
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json"}});
const metrics={total_access:8,repeat_access:2,blocked_access:3,repeat_ratio:.25,active_duration_ms:60000,quality:"PARTIAL",as_of:"2026-11-16T00:00:00.000Z"};
function Probe({date,revision}:{date:string;revision?:number}){const {view}=useDashboardSummary("owner",date,revision);return <output>{view?.data?.total_access??(view?.error||"pending")}</output>;}
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it("new selected date rejects the retired date's late 401 and uses exact query dates",async()=>{let finish!:(r:Response)=>void;const old=new Promise<Response>(r=>finish=r),calls:string[]=[],expired=vi.fn();window.addEventListener("focurve:authentication-expired",expired);vi.stubGlobal("fetch",vi.fn(async(raw:string)=>{calls.push(raw);return raw.includes("2026-11-15")?old:reply(metrics);}));const v=render(<Probe date="2026-11-15"/>);v.rerender(<Probe date="2026-11-16"/>);await screen.findByText("8");finish(reply({error:{code:"UNAUTHENTICATED"}},401));await waitFor(()=>expect(screen.getByText("8")).toBeInTheDocument());expect(expired).not.toHaveBeenCalled();expect(calls.some(p=>p.includes("from_date=2026-11-16&to_date=2026-11-16"))).toBe(true);window.removeEventListener("focurve:authentication-expired",expired);});
it("selected date activity is read from access-events, never relabelled dashboard recent data",async()=>{const calls:string[]=[];vi.stubGlobal("fetch",vi.fn(async(raw:string)=>{calls.push(raw);return reply({items:[{event_id:"A",occurred_at:"2026-11-15T00:00:00Z",target_host:"only-selected.invalid",event_type:"RECORDED_ACCESS"}],next_cursor:null});}));render(<DashboardActivity owner="A" date="2026-11-15" records={()=>{}}/>);await screen.findByText("only-selected.invalid");expect(calls).toHaveLength(1);expect(calls[0]).toContain("/access-events?from_date=2026-11-15&to_date=2026-11-15&limit=5");expect(screen.getByText("기록")).toBeInTheDocument();});

it("retains the current day's card during a refresh and clears it on date change",async()=>{
 let finish!:(value:Response)=>void;
 const earlier=reply(metrics);
 vi.stubGlobal("fetch",vi.fn().mockResolvedValueOnce(earlier).mockImplementation(()=>new Promise<Response>(resolve=>{finish=resolve;})));
 const surface=render(<Probe date="2026-11-16" revision={0}/>);
 await screen.findByText("8");
 surface.rerender(<Probe date="2026-11-16" revision={1}/>);
 expect(screen.getByText("8")).toBeInTheDocument();
 finish(reply({...metrics,total_access:10,repeat_ratio:.2}));
 await screen.findByText("10");
 surface.rerender(<Probe date="2026-11-15" revision={1}/>);
 expect(screen.getByText("pending")).toBeInTheDocument();
});
