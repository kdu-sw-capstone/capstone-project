import {todayKst,shiftDay} from "./DashboardDatePicker";
import {readFileSync} from "node:fs";
const workspaceCSS = readFileSync("src/workspace-layout.css", "utf8");
import {afterEach,it,expect,vi} from "vitest";
import {cleanup,render,screen,fireEvent,waitFor} from "@testing-library/react";
import MemberApp from "./MemberApp";
import {clearCsrf} from "./api";
const asOf="2026-11-16T00:00:00.000Z";
const unknown={total_access:null,repeat_access:null,blocked_access:null,repeat_ratio:null,active_duration_ms:null,quality:"NOT_COLLECTED",as_of:asOf};
const json=(value:unknown)=>new Response(JSON.stringify(value),{headers:{"Content-Type":"application/json"}});
afterEach(()=>{cleanup();clearCsrf();vi.unstubAllGlobals();window.history.replaceState(null,"","/");});
it("Dashboard keeps selected-date queries without decorative timestamps (HTTP mock)",async()=>{
 const calls:string[]=[];
 vi.stubGlobal("fetch",vi.fn(async(raw:string,init?:RequestInit)=>{
  expect(init?.method??"GET").toBe("GET");const url=new URL(raw,"https://fixture.invalid");calls.push(url.pathname+url.search);
  if(url.pathname.endsWith("/auth/me"))return json({user_id:"42",display_name:"화면 예시",email:null,providers:[]});
  if(url.pathname.endsWith("/extension-installations"))return json([]);
  if(url.pathname.endsWith("/sessions/current"))return json(null);
  if(url.pathname.endsWith("/dashboard"))return json({current_session:null,recent_sessions:[],recent_access:[],summary:{quality:"NO_DATA",as_of:asOf}});
  if(url.pathname.endsWith("/daily-focus-goal/today"))return json({goal_minutes:null,timezone:null,version:0,confirmed_ms:null,goal_effective_date:null,updated_at:null,last_confirmed_at:null,date:null,time_status:"TIMEZONE_NOT_SET"});
  if(url.pathname.endsWith("/analysis-consent"))return json({accepted:false,notice_version:null,version:0,provider_configured:false});
  if(url.pathname.endsWith("/statistics/hourly"))return json(Array.from({length:24},()=>unknown));
  if(url.pathname.endsWith("/statistics/summary"))return json(unknown);
  if(url.pathname.endsWith("/sites")||url.pathname.endsWith("/sessions")||url.pathname.endsWith("/access-events")||url.pathname.endsWith("/statistics/targets"))return json({items:[],next_cursor:null,has_more:false});
  throw Error("unexpected fixture route "+url.pathname);
 }));
 render(<MemberApp/>);await screen.findByRole("heading",{name:"대시보드"});
 await waitFor(()=>expect(calls.some(p=>p.includes("/statistics/summary?"))).toBe(true));expect(screen.getByRole("heading",{name:"대시보드"}).closest(".dashboard-heading")).not.toHaveTextContent(/오늘의 흐름|집계 기준/);
 fireEvent.click(screen.getByRole("button",{name:"이전 날짜"}));
 expect(screen.getByRole("heading",{name:"대시보드"}).closest(".dashboard-heading")).not.toHaveTextContent(/흐름.*집계 기준/);
 expect(screen.queryByRole("button",{name:"오늘 집계(한국 시간)"})).not.toBeInTheDocument();
 expect(screen.getByRole("button",{name:"다음 날짜"})).toBeEnabled();
 await waitFor(()=>expect(calls.some(p=>p.includes("from_date="+shiftDay(todayKst(),-1)))).toBe(true));
 expect(calls.filter(p=>p.endsWith("/dashboard"))).toHaveLength(1);
 const date=shiftDay(todayKst(),-1);
 const dateSummary=()=>calls.filter(p=>p.includes("/statistics/summary?")&&p.includes("from_date="+date)).length;
 const before=dateSummary();
 fireEvent(window,new MessageEvent("message",{data:"FOCURVE_ACCESS_RECORDS_CHANGED",source:window,origin:location.origin}));
 await waitFor(()=>{
  expect(calls.filter(p=>p.endsWith("/dashboard"))).toHaveLength(2);
  expect(dateSummary()).toBeGreaterThan(before);
 });
});

it.each([null,"invalid-date"])("missing/invalid as_of does not produce a decorative timestamp (%s)",async(badAsOf)=>{
 const calls:string[]=[];
 vi.stubGlobal("fetch",vi.fn(async(raw:string,init?:RequestInit)=>{
  expect(init?.method??"GET").toBe("GET");const url=new URL(raw,"https://fixture.invalid");calls.push(url.pathname+url.search);
  if(url.pathname.endsWith("/auth/me"))return json({user_id:"42",display_name:"화면 예시",email:null,providers:[]});
  if(url.pathname.endsWith("/extension-installations"))return json([]);
  if(url.pathname.endsWith("/sessions/current"))return json(null);
  if(url.pathname.endsWith("/dashboard"))return json({current_session:null,recent_sessions:[],recent_access:[],summary:{quality:"NO_DATA",as_of:badAsOf}});
  if(url.pathname.endsWith("/daily-focus-goal/today"))return json({goal_minutes:null,timezone:null,version:0,confirmed_ms:null,goal_effective_date:null,updated_at:null,last_confirmed_at:null,date:null,time_status:"TIMEZONE_NOT_SET"});
  if(url.pathname.endsWith("/analysis-consent"))return json({accepted:false,notice_version:null,version:0,provider_configured:false});
  if(url.pathname.endsWith("/statistics/hourly"))return json(Array.from({length:24},()=>unknown));
  if(url.pathname.endsWith("/statistics/summary"))return json({...unknown,as_of:badAsOf});
  if(url.pathname.endsWith("/sites")||url.pathname.endsWith("/sessions")||url.pathname.endsWith("/access-events")||url.pathname.endsWith("/statistics/targets"))return json({items:[],next_cursor:null,has_more:false});
  throw Error("unexpected fixture route "+url.pathname);
 }));
 render(<MemberApp/>);await screen.findByRole("heading",{name:"대시보드"});await waitFor(()=>expect(calls.some(p=>p.endsWith("/dashboard"))).toBe(true));expect(screen.getByRole("heading",{name:"대시보드"}).closest(".dashboard-heading")).not.toHaveTextContent(/오늘의 흐름|집계 기준|invalid-date/);
});

it("Dashboard subtitle keeps the Figma 2px gap after all workspace rules",()=>{
 const style=document.createElement("style");style.textContent=workspaceCSS;document.head.append(style);
 try {const {container}=render(<div className="page dashboard"><div className="dashboard-heading focus-heading"><p>Subtitle</p></div></div>);expect(getComputedStyle(container.querySelector("p")!).marginTop).toBe("2px");}finally{style.remove();}
});
