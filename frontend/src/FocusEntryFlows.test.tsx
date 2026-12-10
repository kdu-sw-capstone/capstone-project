import {cleanup,fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import FocusSessions from "./FocusSessions";
import Records from "./BehaviorRecords";
import MemberApp from "./MemberApp";
import {clearCsrf} from "./api";
const json=(v:unknown,status=200)=>new Response(JSON.stringify(v),{status,headers:{"Content-Type":"application/json"}});
const goal={goal_minutes:180,timezone:"Asia/Seoul",version:1,goal_effective_date:"2026-11-17",updated_at:null,confirmed_ms:1000,last_confirmed_at:null,date:"2026-11-17",time_status:"CONFIRMED_LOWER_BOUND"};
function fixture(current:()=>unknown=()=>null){const fetch=vi.fn(async(url:string,init?:RequestInit)=>{if(url.endsWith("/auth/me"))return json({user_id:"A",display_name:"검증",providers:[]});if(url.endsWith("/dashboard"))return json({current_session:current(),recent_sessions:[],recent_access:[],summary:{quality:"NO_DATA"}});if(url.endsWith("/csrf"))return json({csrf_token:"test"});if(url.endsWith("/sessions/current"))return json(current());if(url.endsWith("/sessions/test-session/note"))return json({text:"저장된 집중 메모",version:1});if(url.endsWith("/extension-installations"))return json([]);if(url.endsWith("/daily-focus-goal/today"))return json(goal);if(url.endsWith("/daily-focus-goal")&&init?.method==="PUT"){const b=JSON.parse(String(init.body));return json({...goal,...b,version:2});}return json({items:[],next_cursor:null});});vi.stubGlobal("fetch",fetch);return fetch;}
afterEach(()=>{cleanup();clearCsrf();vi.unstubAllGlobals();window.history.replaceState(null,"","/");});
it("preserves the running timer and unsaved session note when returning from the dashboard",async()=>{
 window.history.replaceState(null,"","/?view=sessions");
 const requests=fixture(()=>({session_id:"test-session",executor_id:"test-executor",duration_minutes:30,
  started_at:new Date().toISOString(),active_duration_ms:0,execution_status:"RUNNING",record_status:"PARTIAL"}));
 render(<MemberApp/>);
 const note=await screen.findByRole("textbox",{name:"세션 메모 · 선택"}, {timeout:5000});
 await waitFor(()=>expect(note).toHaveValue("저장된 집중 메모"));
 fireEvent.change(note,{target:{value:"작성 중인 메모"}});
 const nav=within(screen.getByRole("navigation",{name:"회원 메뉴"}));
 fireEvent.click(nav.getByRole("button",{name:"대시보드"}));
 expect(screen.queryByRole("textbox",{name:"세션 메모 · 선택"})).toBeNull();
 fireEvent.click(nav.getByRole("button",{name:"집중 세션"}));
 expect(screen.getByRole("textbox",{name:"세션 메모 · 선택"})).toBe(note);
 expect(note).toHaveValue("작성 중인 메모");
 expect(requests.mock.calls.filter(([url])=>url.endsWith("/sessions/test-session/note"))).toHaveLength(1);
});
it("loads the inline daily goal without writing on entry",async()=>{
 const requests=fixture();
 render(<FocusSessions owner="A" settings={()=>{}} records={()=>{}}/>);
 const goal=within(await screen.findByRole("region",{name:"하루 집중 목표 설정"}));
 await waitFor(()=>expect(goal.getByLabelText("목표 시간")).toHaveValue(3));
 expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
 expect(requests.mock.calls.filter(([,init])=>init?.method==="PUT")).toHaveLength(0);
});
it("updates the confirmed daily goal automatically after changing the minute input",async()=>{
 const requests=fixture();
 render(<FocusSessions owner="A" settings={()=>{}} records={()=>{}}/>);
 const goal=within(await screen.findByRole("region",{name:"하루 집중 목표 설정"}));
 await waitFor(()=>expect(goal.getByLabelText("목표 시간")).toHaveValue(3));
 fireEvent.change(goal.getByLabelText("목표 분"),{target:{value:"15"}});
 await waitFor(()=>expect(requests.mock.calls.filter(([,init])=>init?.method==="PUT")).toHaveLength(1));
 const [url,init]=requests.mock.calls.find(([,init])=>init?.method==="PUT")!;
 expect(url).toMatch(/\/daily-focus-goal$/);
 expect(JSON.parse(String(init?.body))).toMatchObject({goal_minutes:195,timezone:"Asia/Seoul"});
 expect(goal.queryByRole("button",{name:"목표 저장"})).not.toBeInTheDocument();
});
it("shows the memo only once the timer runs and hides it again after confirmed end",async()=>{
 const started={session_id:"test-session",executor_id:"test-executor",duration_minutes:30,
  started_at:new Date().toISOString(),active_duration_ms:0,record_status:"PARTIAL"};
 let current:unknown=null;
 const requests=fixture(()=>current);
 render(<FocusSessions owner="A" settings={()=>{}} records={()=>{}}/>);
 await screen.findByRole("button",{name:"집중 시작"});
 expect(screen.queryByRole("textbox",{name:"세션 메모 · 선택"})).toBeNull();

 current={...started,execution_status:"STARTING"};
 fireEvent(window,new Event("focus"));
 await waitFor(()=>expect(requests.mock.calls.filter(([url])=>url.endsWith("/sessions/current"))).toHaveLength(2));
 expect(screen.queryByRole("textbox",{name:"세션 메모 · 선택"})).toBeNull();

 current={...started,execution_status:"RUNNING"};
 await waitFor(()=>{
  fireEvent(window,new Event("focus"));
  expect(screen.getByRole("textbox",{name:"세션 메모 · 선택"})).toBeInTheDocument();
 });
 await waitFor(()=>expect(screen.getByRole("textbox",{name:"세션 메모 · 선택"})).toHaveValue("저장된 집중 메모"));

 current={...started,execution_status:"ENDED"};
 fireEvent(window,new Event("focus"));
 await waitFor(()=>expect(screen.queryByRole("textbox",{name:"세션 메모 · 선택"})).toBeNull());
 expect(requests.mock.calls.some(([,init])=>init?.method==="PUT")).toBe(false);
});
it("dashboard preparation details open the existing timer without starting a session",async()=>{
 const requests=fixture();
 render(<MemberApp/>);
 fireEvent.click(await screen.findByRole("button",{name:"집중 세션 상세"}));
 expect(await screen.findByRole("heading",{name:"집중 세션"})).toBeVisible();
 expect(screen.getByRole("region",{name:"집중 타이머"})).toBeVisible();
 expect(requests.mock.calls.some(([,init])=>init?.method==="POST")).toBe(false);
});
it("focus statistics open ended session records without issuing session commands",async()=>{
 const requests=fixture();
 render(<MemberApp/>);
 fireEvent.click(await screen.findByRole("button",{name:"통계 분석"}));
 fireEvent.click(await screen.findByRole("tab",{name:"집중 통계"}));
 const records=within(await screen.findByRole("region",{name:"집중 세션 기록"}));
 expect(await records.findByText("조회된 종료 세션이 없습니다.")).toBeVisible();
 expect(requests.mock.calls.some(([,init])=>init?.method==="POST")).toBe(false);
});
it("existing records accepts sessions initial tab without access queries",async()=>{const fetch=fixture();render(<Records initialKind="sessions" initialHost="" initialRange={{from:"",to:""}} settings={()=>{}}/>);expect(screen.getByRole("button",{name:"집중 세션 기록"})).toHaveAttribute("aria-pressed","true");await waitFor(()=>expect(fetch).toHaveBeenCalled());expect(fetch.mock.calls.some(c=>c[0].includes("/access-events"))).toBe(false);});
