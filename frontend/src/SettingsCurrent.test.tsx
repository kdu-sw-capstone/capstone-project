import {act,cleanup,fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import Settings from "./Settings";import {ApiError,request} from "./api";
vi.mock("./api",async()=>({...await vi.importActual<typeof import("./api")>("./api"),request:vi.fn()}));
vi.mock("./GuestImports",()=>({default:()=> <p>기존 가져오기 원본</p>}));
vi.mock("./AdditionalSettings",async()=>{const React=await import("react");return {default:()=>{const [value,setValue]=React.useState("");return <input aria-label="추가 설정 편집값" value={value} onChange={e=>setValue(e.target.value)}/>;}};});
let rows:unknown[]=[],stored={goal_minutes:180,timezone:"Asia/Seoul",version:1,goal_effective_date:"2026-11-17",updated_at:null,confirmed_ms:1000,last_confirmed_at:null,date:"2026-11-17",time_status:"CONFIRMED_LOWER_BOUND"};
const get=vi.mocked(request),p={user:{user_id:"A",display_name:"시험 계정",email:null,providers:["EMAIL"]},social:<p>기존 소셜 연결</p>,refreshUser:async()=>{},sites:vi.fn(),sessions:vi.fn(),loggedOut:vi.fn()};
beforeEach(()=>{rows=[];get.mockReset();stored={...stored,version:1,goal_minutes:180};get.mockImplementation(async(path,method,body)=>{if(path==="/extension-installations")return rows;if(path==="/sessions/current")return null;if(path==="/daily-focus-goal/today")return stored;if(path==="/daily-focus-goal"&&method==="PUT")return stored={...stored,...body as object,version:stored.version+1};if(path==="/analysis-consent")return {accepted:false,notice_version:null,version:0,provider_configured:false};if(path==="/auth/me")return p.user;if(path==="/auth/logout")return {};throw Error(path);});});
afterEach(()=>{cleanup();get.mockReset();p.loggedOut.mockReset();});
const open=(name:string)=>fireEvent.click(screen.getByRole("button",{name}));
it("allows web logout when the current browser is unlinked and another installation is idle",async()=>{
 rows=[{executor_id:"other-install",client_version:"test",execution_status:"IDLE",last_seen_at:null}];
 render(<Settings {...p} browserAccount="unlinked"/>);
 await waitFor(()=>expect(screen.getByRole("button",{name:"로그아웃"})).toBeEnabled());
 open("로그아웃");
 open("로그아웃 진행");
 await waitFor(()=>expect(p.loggedOut).toHaveBeenCalledOnce());
 expect(get.mock.calls.filter(c=>c[0]==="/auth/logout")).toHaveLength(1);
 expect(get.mock.calls.some(c=>c[1]==="DELETE")).toBe(false);
});
it("keeps the four main original groups and does not invent current-browser or consent evidence",async()=>{render(<Settings {...p}/>);await screen.findByText("회원 연결 없음");for(const name of ["화면","하루 집중 목표","계정과 연결","기록과 개인정보"])expect(screen.getByRole("heading",{name})).toBeInTheDocument();expect(screen.queryByText("이 Chrome · 연결됨 · 최근 동기화 19:00")).not.toBeInTheDocument();expect(get.mock.calls.some(c=>c[1]==="PUT"||c[1]==="POST")).toBe(false);});
it("connection management is same-app navigation and returns focus without reads or writes on open",async()=>{render(<Settings {...p}/>);await screen.findByText("회원 연결 없음");const before=get.mock.calls.length;const trigger=screen.getByRole("button",{name:"연결 관리"});trigger.focus();open("연결 관리");expect(screen.getByRole("heading",{name:"확장 연결 관리"})).toBeInTheDocument();expect(screen.queryByRole("heading",{name:"설정"})).not.toBeInTheDocument();open("설정으로 돌아가기");await waitFor(()=>expect(trigger).toHaveFocus());expect(get).toHaveBeenCalledTimes(before);});
it("keeps AI privacy controls under retention without a separate settings row",async()=>{render(<Settings {...p}/>);await screen.findByText("회원 연결 없음");expect(screen.queryByRole("button",{name:"동의 관리"})).not.toBeInTheDocument();open("자료 선택");expect(screen.getByText("기존 가져오기 원본")).toBeVisible();open("설정으로 돌아가기");open("보관 안내");expect(screen.getByRole("heading",{name:"기록과 보관 안내"})).toBeInTheDocument();fireEvent.click(screen.getByText("AI 피드백 개인정보"));expect(screen.getByRole("region",{name:"AI 분석 동의"})).toBeInTheDocument();expect(get.mock.calls.some(c=>["POST","PUT","DELETE"].includes(c[1]??""))).toBe(false);});
it("additional editor remains mounted across navigation and keeps its draft",async()=>{render(<Settings {...p}/>);await screen.findByText("회원 연결 없음");fireEvent.click(screen.getByText("추가 집중 설정",{selector:"summary"}));open("추가 설정 관리");fireEvent.change(screen.getByLabelText("추가 설정 편집값"),{target:{value:"저장 전 편집"}});open("설정으로 돌아가기");open("추가 설정 관리");expect(screen.getByLabelText("추가 설정 편집값")).toHaveValue("저장 전 편집");});
it("goal entry opens the same inline editor and cancels without a write",async()=>{render(<Settings {...p}/>);await screen.findByText("회원 연결 없음");open("목표 수정");await screen.findByRole("button",{name:"목표 저장"});expect(screen.getByLabelText("목표 시간")).toHaveValue(3);open("취소");expect(screen.queryByRole("button",{name:"목표 저장"})).not.toBeInTheDocument();expect(get.mock.calls.some(c=>c[1]==="PUT")).toBe(false);});
it("late goal ACK while connection management is open cannot close or steal the detail",async()=>{let resolve!:(v:unknown)=>void;const original=get.getMockImplementation()!;get.mockImplementation((...args)=>args[0]==="/daily-focus-goal"&&args[1]==="PUT"?new Promise(done=>resolve=done):original(...args));render(<Settings {...p}/>);await screen.findByText("회원 연결 없음");open("목표 수정");await screen.findByRole("button",{name:"목표 저장"});open("목표 저장");open("연결 관리");await act(async()=>{stored={...stored,version:2};resolve(stored);});expect(screen.getByRole("heading",{name:"확장 연결 관리"})).toBeInTheDocument();});
it("logout needs separate confirmation, cancel sends nothing and explicit execution keeps existing handler",async()=>{render(<Settings {...p}/>);await waitFor(()=>expect(screen.getByRole("button",{name:"로그아웃"})).toBeEnabled());open("로그아웃");const d=screen.getByRole("dialog",{name:"로그아웃"});expect(get.mock.calls.some(c=>c[0]==="/auth/logout")).toBe(false);fireEvent(d,new Event("cancel",{bubbles:true,cancelable:true}));expect(screen.queryByRole("dialog")).not.toBeInTheDocument();open("로그아웃");open("로그아웃 진행");await waitFor(()=>expect(p.loggedOut).toHaveBeenCalledOnce());expect(get.mock.calls.filter(c=>c[0]==="/auth/logout")).toHaveLength(1);});
it("linked installation still blocks web logout; management never selects or disconnects it automatically",async()=>{rows=[{executor_id:"test-install",client_version:"test",execution_status:"IDLE",last_seen_at:null}];render(<Settings {...p}/>);await screen.findByText("회원 연결 1개 · 현재 브라우저 별도 확인");expect(screen.getByRole("button",{name:"로그아웃"})).toBeDisabled();open("연결 관리");expect(get.mock.calls.some(c=>c[1]==="DELETE")).toBe(false);});

it("uses verified Chrome identity instead of stored contact time to mark the current installation", async () => {
  rows = [
    {executor_id:"current",client_version:"0.1.51",execution_status:"IDLE",last_seen_at:"2026-11-17T00:00:00Z"},
    {executor_id:"other",client_version:"0.1.50",execution_status:"IDLE",last_seen_at:new Date().toISOString()},
  ];
  const view = render(<Settings {...p} browserAccount="linked" browserExecutorId="current"/>);
  open("연결 관리");
  await screen.findByText("이 Chrome의 확장 연결 확인 · 0.1.51");
  expect(screen.getByText("0.1.51 · 이 Chrome")).toBeVisible();
  expect(screen.getAllByText(/마지막 서버 기록 ·/)).toHaveLength(1);
  expect(screen.queryByText(/응답 지연/)).not.toBeInTheDocument();
  view.rerender(<Settings {...p} browserAccount="unknown"/>);
  expect(screen.getByText("이 Chrome의 확장 연결을 확인하지 못했습니다.")).toBeVisible();
  expect(screen.queryByText("0.1.51 · 이 Chrome")).not.toBeInTheDocument();
  expect(screen.getAllByText(/마지막 서버 기록 ·/)).toHaveLength(2);
});

it("existing social ticket opens account confirmation without authenticating or consuming it automatically",async()=>{const old=window.location.href;window.history.replaceState(null,"","#social-link?ticket=synthetic-ticket-only");try{render(<Settings {...p}/>);expect(screen.getByRole("heading",{name:"계정 관리"})).toBeInTheDocument();expect(screen.getByRole("button",{name:"새 소셜 계정 연결 확정"})).toBeInTheDocument();expect(get.mock.calls.some(c=>c[1]==="POST")).toBe(false);}finally{window.history.replaceState(null,"",old);}});

it("restores the entry focus on DOM return even when animation frames are deferred",async()=>{vi.stubGlobal("requestAnimationFrame",vi.fn(()=>1));try{render(<Settings {...p}/>);await screen.findByText("회원 연결 없음");const trigger=screen.getByRole("button",{name:"연결 관리"});trigger.focus();fireEvent.click(trigger);expect(screen.getByRole("heading",{name:"확장 연결 관리"})).toHaveFocus();open("설정으로 돌아가기");expect(trigger).toHaveFocus();}finally{vi.unstubAllGlobals();}});

it("links settings reservation and quota management to the dedicated reservation destination",async()=>{const reservations=vi.fn();render(<Settings {...p} reservations={reservations}/>);await screen.findByText("회원 연결 없음");fireEvent.click(screen.getByText("추가 집중 설정",{selector:"summary"}));fireEvent.click(screen.getByRole("button",{name:"예약·사이트 한도 관리"}));expect(reservations).toHaveBeenCalledOnce();expect(get.mock.calls.some(c=>c[1]==="POST"||c[1]==="PUT")).toBe(false);});
