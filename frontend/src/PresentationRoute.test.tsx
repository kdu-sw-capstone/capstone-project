import {afterEach,it,expect,vi} from "vitest";
import {cleanup,render,screen,fireEvent,waitFor} from "@testing-library/react";
import MemberApp from "./MemberApp";
import {clearCsrf} from "./api";
const asOf="2026-11-16T00:00:00.000Z";
const unknown={total_access:null,repeat_access:null,blocked_access:null,repeat_ratio:null,active_duration_ms:null,quality:"NOT_COLLECTED",as_of:asOf};
const json=(value:unknown)=>new Response(JSON.stringify(value),{headers:{"Content-Type":"application/json"}});
afterEach(()=>{cleanup();clearCsrf();vi.unstubAllGlobals();window.history.replaceState(null,"","/");});
it.each([false,true])("popup dashboard entry uses the server session (signed in: %s)",async signedIn=>{
 window.history.replaceState(null,"","/?view=dashboard");
 const calls:string[]=[];
 vi.stubGlobal("fetch",vi.fn(async(raw:string)=>{
  const path=new URL(raw,"https://fixture.invalid").pathname;
  calls.push(path);
  if(path.endsWith("/auth/me"))return signedIn
   ?json({user_id:"42",display_name:"시연 테스트",email:"demo@example.test",email_verified:true,providers:["EMAIL"]})
   :new Response(JSON.stringify({error:{code:"UNAUTHENTICATED"}}),{status:401,headers:{"Content-Type":"application/json"}});
  if(path.endsWith("/extension-installations"))return json([]);
  if(path.endsWith("/sessions/current"))return json(null);
  if(path.endsWith("/dashboard"))return json({current_session:null,recent_sessions:[],recent_access:[],summary:{quality:"NO_DATA"}});
  if(path.endsWith("/statistics/hourly"))return json(Array.from({length:24},()=>unknown));
  if(path.endsWith("/statistics/summary"))return json(unknown);
  if(path.endsWith("/sites")||path.endsWith("/sessions"))return json({items:[],next_cursor:null,has_more:false});
  return json(null);
 }));
 render(<MemberApp/>);
 if(signedIn){
  await screen.findByRole("heading",{name:"대시보드"});
  await waitFor(()=>expect(calls).toContain("/api/v1/dashboard"));
 }else{
  await screen.findByRole("heading",{name:"FOCURVE 로그인"});
  expect(calls).not.toContain("/api/v1/dashboard");
 }
});
it("repeat-settings navigation opens existing account settings rather than the Dashboard (HTTP mock)",async()=>{
 const calls:string[]=[];
 vi.stubGlobal("fetch",vi.fn(async(raw:string,init?:RequestInit)=>{
  expect(init?.method??"GET").toBe("GET");const url=new URL(raw,"https://fixture.invalid");calls.push(url.pathname);
  if(url.pathname.endsWith("/auth/me"))return json({user_id:"42",display_name:"화면 예시",email:null,providers:[]});
  if(url.pathname.endsWith("/extension-installations"))return json([]);
  if(url.pathname.endsWith("/sessions/current"))return json(null);
  if(url.pathname.endsWith("/dashboard"))return json({current_session:null,recent_sessions:[],recent_access:[],summary:{quality:"NO_DATA"}});
  if(url.pathname.endsWith("/daily-focus-goal/today"))return json({goal_minutes:null,timezone:null,version:0,confirmed_ms:null,goal_effective_date:null,updated_at:null,last_confirmed_at:null,date:null,time_status:"TIMEZONE_NOT_SET"});
  if(url.pathname.endsWith("/analysis-consent"))return json({accepted:false,notice_version:null,version:0,provider_configured:false});
  if(url.pathname.endsWith("/statistics/hourly"))return json(Array.from({length:24},()=>unknown));
  if(url.pathname.endsWith("/statistics/summary"))return json(unknown);
  if(url.pathname.endsWith("/sites")||url.pathname.endsWith("/sessions"))return json({items:[],next_cursor:null,has_more:false});
  throw Error("unexpected fixture route "+url.pathname);
 }));
 render(<MemberApp/>);fireEvent.click(await screen.findByRole("button",{name:"집중 세션"}));
 await screen.findByRole("spinbutton",{name:"총 집중 횟수 (회)"});
 fireEvent.click(screen.getByRole("button",{name:"설정"}));
 fireEvent.click(await screen.findByText("추가 집중 설정",{selector:"summary"}));
 fireEvent.click(screen.getByRole("button",{name:"추가 설정 관리"}));
 expect(screen.getByRole("button",{name:"설정"})).toHaveAttribute("aria-pressed","true");
 await screen.findByRole("heading",{name:"추가 집중 설정",level:3});
 expect(screen.queryByRole("heading",{name:"대시보드"})).not.toBeInTheDocument();
 await waitFor(()=>expect(calls.some(p=>p.endsWith("/sessions/current"))).toBe(true));
});
