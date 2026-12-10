import {act,render,screen,fireEvent,cleanup,waitFor,within} from "@testing-library/react";
import {afterEach,it,expect,vi} from "vitest";
import Settings from "./Settings";
import {clearCsrf} from "./api";
const json=(v:unknown,status=200)=>new Response(status===204?null:JSON.stringify(v),{status,headers:{"Content-Type":"application/json"}});
const user={display_name:"합성 테스트",email:"test@example.invalid",email_verified:true,providers:["EMAIL"]};
afterEach(()=>{cleanup();clearCsrf();vi.unstubAllGlobals();});
function setup(links:unknown[]=[],current:unknown=null,focus?:()=>Response,reauth?:()=>Response) {
 let rows=links; const logout=vi.fn(),sites=vi.fn(),sessions=vi.fn();
 const fetch=vi.fn(async(url:string,init?:RequestInit)=>{
  if(url.endsWith("/csrf"))return json({csrf_token:"test"});
  if(url.endsWith("/extension-installations"))return json(rows);
  if(url.endsWith("/sessions/current"))return json(current);
  if(focus&&url.startsWith("/api/v1/amvp/focus/")&&url.endsWith("/state"))return focus();
  if(url.endsWith("/connection")&&init?.method==="DELETE"){rows=[];return json(null,204);}
  if(url.endsWith("/reauthenticate"))return reauth?.()??json(null,204);
  if(url.endsWith("/auth/logout"))return json(null,204);
  throw Error(url);
 });vi.stubGlobal("fetch",fetch);
 render(<Settings user={user} social={<p>소셜 연결 테스트</p>} refreshUser={async()=>{}} sites={sites} sessions={sessions} loggedOut={logout}/>);
 return {fetch,logout,sites,sessions};
}
it("설정에서 실제 계정·미연결·삭제 범위와 가능한 이동을 구분한다",async()=>{
 const t=setup();await screen.findByText("미연결");expect(screen.getByText(user.email)).toBeInTheDocument();
 expect(screen.getByText(/회원 탈퇴·회원 기록 일괄 삭제는 현재 제공 범위에 없습니다/)).toBeInTheDocument();
 expect(screen.queryByRole("button",{name:/자료 삭제/})).not.toBeInTheDocument();
 fireEvent.click(screen.getByText("추가 집중 설정",{selector:"summary"}));fireEvent.click(screen.getByRole("button",{name:"사이트 관리 열기"}));expect(t.sites).toHaveBeenCalled();
 fireEvent.click(screen.getByRole("button",{name:"연결 관리"}));fireEvent.click(screen.getByRole("button",{name:"집중 세션 상태 확인"}));expect(t.sessions).toHaveBeenCalled();
 fireEvent.click(screen.getByRole("button",{name:"설정으로 돌아가기"}));fireEvent.click(screen.getByRole("button",{name:"로그아웃"}));fireEvent.click(screen.getByRole("button",{name:"로그아웃 진행"}));await waitFor(()=>expect(t.logout).toHaveBeenCalled());
});
it("해제 미확인 실행에서는 연결 종료·로그아웃을 잠그고 해제 경로를 안내한다",async()=>{
 const t=setup([{executor_id:"e",client_version:"synthetic",last_seen_at:null,execution_status:"UNKNOWN"}],{execution_status:"UNKNOWN"});
 await screen.findByText("회원 연결 1개");fireEvent.click(screen.getByRole("button",{name:"연결 관리"}));expect(screen.getByRole("button",{name:"이 설치의 회원 연결 종료"})).toBeDisabled();
 fireEvent.click(screen.getByRole("button",{name:"설정으로 돌아가기"}));expect(screen.getByRole("button",{name:"로그아웃"})).toBeDisabled();expect(screen.getByText(/집중 세션 종료와 차단 해제가 확인되면/)).toBeVisible();
 fireEvent.click(screen.getByRole("button",{name:"집중 세션 열기"}));expect(t.sessions).toHaveBeenCalledOnce();expect(t.logout).not.toHaveBeenCalled();
});
it("shows confirmed pause only on the matching installation and keeps release safeguards",async()=>{
 const uuid=(suffix:string)=>"10000000-0000-4000-8000-00000000000"+suffix;
 const session=uuid("1"),executor=uuid("2");
 const links=[
  {executor_id:executor,client_version:"active-beta",last_seen_at:null,execution_status:"RUNNING"},
  {executor_id:uuid("3"),client_version:"idle-beta",last_seen_at:null,execution_status:"IDLE"},
 ];
 setup(links,{session_id:session,executor_id:executor,execution_mode:"COORDINATED",execution_status:"RUNNING"},()=>new Response(JSON.stringify({
  operation_id:uuid("4"),
  focus_ref:{session_id:session,snapshot_id:uuid("5"),snapshot_format:"1.1",snapshot_sha256:"a".repeat(64),desired_revision:1},
  state:"PAUSED",confirmed_ms:4000,remaining_ms:56000,runtime_policy_unchanged:true,last_error_code:null,
 }),{headers:{"Content-Type":"application/json","ETag":'"2"',"X-Focurve-Control-Context":JSON.stringify({
  owner_binding_id:uuid("6"),executor_id:executor,owner_epoch:1,capability_receipt_id:uuid("7"),
  attachment_id:null,version:2,start_allowed:false,execute_before:"2026-12-02T00:00:00.000Z",
 })}}));
 expect(await screen.findByText("현재 집중 상태 · 일시정지")).toBeVisible();
 expect(screen.getByRole("button",{name:"로그아웃"})).toBeDisabled();
 fireEvent.click(screen.getByRole("button",{name:"연결 관리"}));
 const active=within(screen.getByText("active-beta").closest("li")!);
 const idle=within(screen.getByText("idle-beta").closest("li")!);
 expect(active.getByText("일시정지")).toBeVisible();
 expect(active.getByRole("button",{name:"이 설치의 회원 연결 종료"})).toBeDisabled();
 expect(idle.getByText("활성 세션 없음")).toBeVisible();
 expect(idle.getByRole("button",{name:"이 설치의 회원 연결 종료"})).toBeEnabled();
});
it("대상 설치 확인 후 연결 종료하며 다른 설치를 자동 삭제하지 않는다",async()=>{
 const t=setup([{executor_id:"e",client_version:"synthetic",last_seen_at:null,execution_status:"IDLE"}]);
 await screen.findByText("회원 연결 1개");fireEvent.click(screen.getByRole("button",{name:"연결 관리"}));fireEvent.click(screen.getByRole("button",{name:"이 설치의 회원 연결 종료"}));
 expect(t.fetch.mock.calls.some(c=>c[1]?.method==="DELETE")).toBe(false);
 fireEvent.click(screen.getByRole("button",{name:"연결 종료 확인"}));
 await screen.findByText("미연결");fireEvent.click(screen.getByRole("button",{name:"설정으로 돌아가기"}));await waitFor(()=>expect(screen.getByRole("button",{name:"로그아웃"})).toBeEnabled());
 expect(t.fetch.mock.calls.filter(c=>c[1]?.method==="DELETE").map(c=>c[0])).toEqual(["/api/v1/extension-installations/e/connection"]);
});
it("재인증 성공 후 비밀번호 입력을 지우며 로그아웃과 별도로 안내한다",async()=>{
 setup();await screen.findByText("미연결");accountView();fireEvent.click(screen.getByText("계정 재인증 · 소셜 연결 전 본인 확인"));
 fireEvent.change(screen.getByLabelText("현재 계정 비밀번호"),{target:{value:"synthetic-test-only"}});
 fireEvent.click(screen.getByRole("button",{name:"비밀번호로 재인증"}));await screen.findByText(/현재 계정을 재인증했습니다/);
 expect(screen.getByLabelText("현재 계정 비밀번호")).toHaveValue("");
});

it("재인증 비밀번호 오류는 계정 화면에서 다시 시도하며 로그인 만료로 전달하지 않는다",async()=>{
 const expired=vi.fn(),reauth=vi.fn()
   .mockReturnValueOnce(json({error:{code:"INVALID_CREDENTIALS"}},401))
   .mockReturnValueOnce(json(null,204));
 window.addEventListener("focurve:authentication-expired",expired);
 try {
  setup([],null,undefined,reauth);
  accountView();
  fireEvent.click(screen.getByText("계정 재인증 · 소셜 연결 전 본인 확인"));
  const password=screen.getByLabelText("현재 계정 비밀번호");
  const submit=screen.getByRole("button",{name:"비밀번호로 재인증"});
  fireEvent.change(password,{target:{value:"synthetic-incorrect"}});
  fireEvent.click(submit);
  expect(await screen.findByRole("alert")).toHaveTextContent("비밀번호가 맞지 않습니다");
  expect(screen.getByRole("heading",{name:"계정 관리"})).toBeVisible();
  expect(expired).not.toHaveBeenCalled();
  fireEvent.change(password,{target:{value:"synthetic-correct"}});
  fireEvent.click(submit);
  expect(await screen.findByText(/현재 계정을 재인증했습니다/)).toBeVisible();
  expect(password).toHaveValue("");
 } finally {
  window.removeEventListener("focurve:authentication-expired",expired);
 }
});

function accountView(){fireEvent.click(screen.getByText("계정 인증·소셜 연결",{selector:"summary"}));fireEvent.click(screen.getByRole("button",{name:"계정 관리"}));}
function additionalView(){fireEvent.click(screen.getByText("추가 집중 설정",{selector:"summary"}));fireEvent.click(screen.getByRole("button",{name:"추가 설정 관리"}));}
const executor="00000000-0000-4000-8000-000000000001",links=[{executor_id:executor,client_version:"test",last_seen_at:null,execution_status:"IDLE"}];
const show=()=>render(<Settings user={user} social={null} refreshUser={async()=>{}} sites={()=>{}} sessions={()=>{}} loggedOut={()=>{}}/>);
it("initial pending connection discovery is not an empty linked-installation result",async()=>{
 clearCsrf();let finish!:(r:Response)=>void;vi.stubGlobal("fetch",vi.fn((url:string)=>url.endsWith("/extension-installations")?new Promise<Response>(resolve=>{finish=resolve;}):Promise.resolve(json(null))));
 show();additionalView();expect(screen.queryByText(/연결된 회원 설치가 없습니다/)).not.toBeInTheDocument();expect(screen.getByText("연결된 설치를 확인하고 있습니다.")).toBeVisible();await act(async()=>finish(json([])));expect(await screen.findByText(/연결된 회원 설치가 없습니다/)).toBeVisible();
});
it("a failed initial connection query is not rendered as no linked installations",async()=>{
 clearCsrf();vi.stubGlobal("fetch",vi.fn((url:string)=>url.endsWith("/extension-installations")?Promise.resolve(json({error:{code:"CAPABILITY_NOT_VERIFIED",retryable:false}},503)):Promise.resolve(json(null))));show();additionalView();await screen.findAllByRole("alert");expect(screen.queryByText(/연결된 회원 설치가 없습니다/)).not.toBeInTheDocument();expect(screen.queryByLabelText("설치 선택")).not.toBeInTheDocument();
});
it("failed refresh hides stale additional settings but preserves the unsaved editor until a successful recheck",async()=>{
 clearCsrf();let mode="ready",finish!:(r:Response)=>void;
 const fetch=vi.fn((url:string)=>{
  if(url.endsWith("/extension-installations")){if(mode==="offline")return Promise.resolve(json({error:{code:"CAPABILITY_NOT_VERIFIED",retryable:false}},503));if(mode==="pending")return new Promise<Response>(resolve=>{finish=resolve;});return Promise.resolve(json(links));}
  if(url.endsWith("/sessions/current"))return Promise.resolve(json(null));
  if(url.includes("/amvp/web/site-time-deletions"))return Promise.resolve(json({read_model:"AMVP_SITE_TIME_DELETIONS_1",items:[],has_more:false,next_cursor:null}));
  if(url.includes("/amvp/configs?"))return Promise.resolve(json({items:[],has_more:false,next_cursor:null}));
  return Promise.reject(new Error("unexpected route"));
 });vi.stubGlobal("fetch",fetch);show();await screen.findByText("회원 연결 1개");additionalView();fireEvent.change(screen.getByLabelText("설치 선택"),{target:{value:executor}});fireEvent.click(await screen.findByText("반복 집중·휴식 추가"));const input=screen.getByLabelText("집중 시간(분)");fireEvent.change(input,{target:{value:"33"}});
 mode="offline";fireEvent.click(screen.getByRole("button",{name:"설정으로 돌아가기"}));fireEvent.click(screen.getByRole("button",{name:"연결 관리"}));fireEvent.click(screen.getByText("연결 상태 새로고침"));await screen.findAllByRole("alert");expect(input).not.toBeVisible();expect(input).toHaveValue(33);
 mode="pending";fireEvent.click(screen.getByText("연결 상태 새로고침"));expect(input).not.toBeVisible();await act(async()=>finish(json(links)));fireEvent.click(screen.getByRole("button",{name:"설정으로 돌아가기"}));additionalView();await waitFor(()=>expect(input).toBeVisible());expect(input).toHaveValue(33);expect(fetch.mock.calls.every(c=>!c[0].includes("/focus/"))).toBe(true);
});
