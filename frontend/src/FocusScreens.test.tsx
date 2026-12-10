import {render,screen,fireEvent,cleanup,waitFor,within} from "@testing-library/react";
import {afterEach,describe,it,expect,vi} from "vitest";
import Sessions from "./FocusSessions";
import Records from "./BehaviorRecords";
import Note from "./SessionNote";
import {clearCsrf} from "./api";
const json=(v:unknown,status=200)=>new Response(JSON.stringify(v),{status,headers:{"Content-Type":"application/json"}});
const sid="11111111-1111-4111-8111-111111111111";
afterEach(()=>{cleanup();clearCsrf();vi.unstubAllGlobals();vi.unstubAllEnvs();});
function sessionFixture(status:string|null,connected=true){const data={session_id:sid,execution_status:status,record_status:"PARTIAL",duration_minutes:30,active_duration_ms:120000,started_at:"2026-10-08T00:00:00Z",planned_end_at:new Date(Date.now()+1800000).toISOString(),ended_at:status==="ENDED"?"2026-10-08T00:02:00Z":undefined};const fetch=vi.fn(async(url:string,init?:RequestInit)=>{if(url.endsWith("/csrf"))return json({csrf_token:"test"});if(url.endsWith("/sessions/current"))return json(status?data:null);if(url.endsWith("/extension-installations"))return json(connected?[{executor_id:sid}]:[]);if(url.includes("/sites")||url.includes("/sessions?")||url.includes("/access-events?"))return json({items:[],next_cursor:null});if(url.endsWith("/policy"))return json({sites:[]});if(url.endsWith("/note"))return json({text:"",version:0});if(url.endsWith("/end"))return json({...data,execution_status:"ENDING"},202);if(url.endsWith("/sessions")&&init?.method==="POST")return json({...data,execution_status:"STARTING"},202);throw Error(url);});vi.stubGlobal("fetch",fetch);return fetch;}
describe("Figma 집중 화면 상태 (HTTP 모의; 실제 Extension 검증 아님)",()=>{
  it.each([null,"STARTING","RUNNING","ENDING","ENDED","UNKNOWN"])("%s 상태에서 타이머와 현재 허용된 조작을 표시한다",async(status)=>{
    sessionFixture(status);render(<Sessions settings={()=>{}} records={()=>{}}/>);
    await waitFor(()=>expect(screen.queryByText("세션과 연결 상태를 확인하고 있습니다.")).not.toBeInTheDocument());
    expect(screen.getByRole("region",{name:"집중 타이머"})).toBeInTheDocument();
    if(status==="RUNNING"||status==="ENDING")expect(screen.getByLabelText("세션 메모 · 선택")).toBeVisible();
    else expect(screen.queryByLabelText("세션 메모 · 선택")).not.toBeInTheDocument();
    if(status==="STARTING"||status==="ENDING")expect(screen.getByRole("button",{name:"초기화"})).toBeDisabled();
    if(status==="STARTING")expect(screen.queryByText("집중 세션 진행")).not.toBeInTheDocument();
    if(status===null||status==="ENDED")expect(screen.getByRole("spinbutton",{name:"집중 시간 (분)"})).toBeVisible();
  });
  it("미연결은 구조를 유지하며 시작을 막고 다음 행동을 안내한다",async()=>{sessionFixture(null,false);render(<Sessions settings={()=>{}} records={()=>{}}/>);await screen.findByText(/이 브라우저의 집중 실행 준비를 확인하고 있습니다/);expect(screen.getByRole("button",{name:"집중 시작"})).toBeDisabled();fireEvent.change(screen.getByLabelText("집중 시간 (분)"),{target:{value:"50"}});expect(screen.getByLabelText("집중 시간 (분)")).toHaveValue(50);});
  it("초기화 확인 이후 한 번만 종료를 요청하고 해제 확인까지 기다린다",async()=>{
    const fetch=sessionFixture("RUNNING");render(<Sessions settings={()=>{}} records={()=>{}}/>);
    const button=await screen.findByRole("button",{name:"초기화"});await waitFor(()=>expect(button).toBeEnabled());fireEvent.click(button);
    expect(fetch.mock.calls.filter(c=>c[0].endsWith("/end"))).toHaveLength(0);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button",{name:"초기화"}));
    await screen.findByText(/정책 해제 결과를 기다리고 있습니다/);
    expect(fetch.mock.calls.filter(c=>c[0].endsWith("/end"))).toHaveLength(1);
    expect(screen.queryByRole("spinbutton",{name:"집중 시간 (분)"})).not.toBeInTheDocument();
  });
});
it("메모 412는 최신값과 편집값을 보존하고 재시도에 최신 If-Match를 사용한다",async()=>{let reads=0;const fetch=vi.fn(async(url:string,init?:RequestInit)=>{if(url.endsWith("/csrf"))return json({csrf_token:"test"});if(init?.method==="PUT")return (init.headers as Record<string,string>)["If-Match"]==='"2"'?json({text:"편집값",version:3}):json({error:{code:"VERSION_CONFLICT"}},412);return json({text:++reads===1?"이전값":"다른 탭 최신값",version:reads});});vi.stubGlobal("fetch",fetch);render(<Note sessionId={sid}/>);await waitFor(()=>expect(screen.getByLabelText("세션 메모 · 선택")).toHaveValue("이전값"));fireEvent.change(screen.getByLabelText("세션 메모 · 선택"),{target:{value:"편집값"}});fireEvent.click(screen.getByRole("button",{name:"메모 저장"}));await screen.findByText(/최신 메모: 다른 탭 최신값/);expect(screen.getByLabelText("세션 메모 · 선택")).toHaveValue("편집값");fireEvent.click(screen.getByRole("button",{name:"최신 버전 기준으로 내 편집 계속"}));fireEvent.click(screen.getByRole("button",{name:"메모 저장"}));await screen.findByText("메모를 저장했습니다.");});
it("사이트 접근 목록에서 반복·처리 결과를 구분하고 상세 왕복 후 필터와 목록을 유지한다",async()=>{const items=[{event_id:"e1",session_id:sid,occurred_at:"2026-10-08T00:00:00Z",target_host:"audit.invalid",target_key:"SITE:audit.invalid",event_type:"BLOCKED_SITE_ACCESS",target_access_index:2,is_repeat:true,quality:"CONFIRMED"},{event_id:"e2",session_id:sid,occurred_at:"2026-10-08T00:00:01Z",target_host:"youtube.com",target_key:"FEATURE:youtube.com:YOUTUBE_SHORTS",feature_code:"YOUTUBE_SHORTS",event_type:"BLOCKED_FEATURE_ACCESS",target_access_index:1,is_repeat:false,quality:"CONFIRMED"}];vi.stubGlobal("fetch",vi.fn(async(url:string)=>{if(url.includes("/sessions?"))return json({items:[],next_cursor:null});if(url.includes("/statistics"))return json({quality:"PARTIAL"});if(url.includes("/access-events?"))return json({items,next_cursor:null});if(url.endsWith("/e1"))return json({...items[0],policy:{sites:[{canonical_host:"audit.invalid",purpose:"DISTRACTION",access_policy:"BLOCK"}]}});if(url.endsWith(sid))return json({session_id:sid,started_at:"2026-10-08T00:00:00Z",ended_at:"2026-10-08T00:02:00Z"});throw Error(url);}));render(<Records initialHost="" initialRange={{from:"",to:""}} settings={()=>{}}/>);await screen.findByText("반복 · 2번째");expect(screen.getAllByRole("columnheader").map(header=>header.textContent)).toEqual(["사이트 · 대상","접근 결과","접근 시각","집중 세션","반복 접근","상세"]);fireEvent.click(screen.getByRole("button",{name:"상세 검색"}));fireEvent.click(screen.getByRole("checkbox",{name:"반복 접근만"}));fireEvent.click(screen.getByRole("button",{name:"필터 적용"}));await waitFor(()=>expect(screen.getByRole("button",{name:"조회"})).toBeEnabled());expect(screen.queryByRole("button",{name:/YouTube Shorts.*상세/})).not.toBeInTheDocument();fireEvent.click(screen.getByRole("button",{name:/audit.invalid.*상세/}));fireEvent.click(await screen.findByRole("button",{name:"추가 정보"}));await screen.findByText("발생 당시 적용 정책");expect(screen.queryByRole("table",{name:"접근 목록"})).not.toBeInTheDocument();await screen.findByText("2번째 접근");fireEvent.click(screen.getByRole("button",{name:"기록 목록으로"}));fireEvent.click(screen.getByRole("button",{name:"상세 검색"}));expect(screen.getByRole("checkbox",{name:"반복 접근만"})).toBeChecked();});

it("시작 실패 해제 확인 후 화면 구조를 유지하고 다음 시작을 준비할 수 있다",async()=>{
 let active=true;const failed={session_id:sid,execution_status:"START_FAILED",record_status:"PARTIAL",duration_minutes:30,active_duration_ms:0};
 vi.stubGlobal("fetch",vi.fn(async(url:string)=>{
  if(url.endsWith("/sessions/current"))return json(active?{...failed,execution_status:"STARTING"}:null);
  if(url.endsWith("/extension-installations"))return json([{executor_id:sid}]);
  if(url.endsWith("/policy"))return json({sites:[]});
  if(url.endsWith("/note"))return json({text:"",version:0});
  if(url.endsWith(sid))return json(failed);
  return json({items:[],next_cursor:null});
 }));render(<Sessions settings={()=>{}} records={()=>{}}/>);
 await screen.findByText(/실제 적용 결과를 기다리고/);active=false;
 fireEvent.focus(window);
 await screen.findByText("집중을 시작하지 못했어요");expect(screen.getByRole("region",{name:"집중 타이머"})).toBeInTheDocument();
 expect(screen.queryByRole("button",{name:"세션 종료"})).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole("button",{name:"다시 집중 준비"}));
 await waitFor(()=>expect(screen.getByRole("button",{name:"집중 시작"})).toBeEnabled());
});
it("상태 조회 실패 뒤에는 마지막 화면을 유지해도 시작 요청을 허용하지 않는다",async()=>{
 let fail=false;const fetch=vi.fn(async(url:string,_init?:RequestInit)=>{
  if(url.endsWith("/sessions/current"))return fail?json({error:{code:"VALIDATION_FAILED"}},422):json(null);
  if(url.endsWith("/extension-installations"))return json([{executor_id:sid}]);
  return json({items:[],next_cursor:null});
 });vi.stubGlobal("fetch",fetch);render(<Sessions settings={()=>{}} records={()=>{}}/>);
 await waitFor(()=>expect(screen.getByRole("button",{name:"집중 시작"})).toBeEnabled());fail=true;
 fireEvent.focus(window);
 expect(await screen.findByText("입력 값을 확인하세요.")).toHaveAttribute("role","alert");const start=screen.getByRole("button",{name:"집중 시작"});expect(start).toBeDisabled();fireEvent.click(start);expect(fetch.mock.calls.some(([url,init])=>url.endsWith("/sessions")&&init?.method==="POST")).toBe(false);
 expect(screen.getByRole("region",{name:"집중 타이머"})).toBeInTheDocument();
});

it("기본 집중 전환 응답을 기다리는 동안 서버가 확정한 상태를 유지한다",async()=>{
  const fetch=sessionFixture("RUNNING"), base=fetch.getMockImplementation()!;
  const session={session_id:sid,execution_status:"RUNNING",record_status:"PENDING",
    duration_minutes:30,active_duration_ms:4000,planned_end_at:new Date(Date.now()+1796000).toISOString()};
  let transition={command_id:sid,action:"PAUSE",status:"PENDING"};
  fetch.mockImplementation((url,init)=>url.endsWith("/sessions/current")
    ?Promise.resolve(json({...session,basic_focus_transition:transition})):base(url,init));
  render(<Sessions settings={()=>{}} records={()=>{}}/>);
  expect(await screen.findByText("일시정지 적용 확인 중…")).toBeVisible();
  transition={...transition,status:"UNCONFIRMED"};
  fireEvent.focus(window);
  expect(await screen.findByText("일시정지 적용 결과 미확인")).toBeVisible();
  session.execution_status="PAUSED";
  transition={...transition,action:"RESUME",status:"PENDING"};
  fireEvent.focus(window);
  expect(await screen.findByText("재개 적용 확인 중…")).toBeVisible();
});

it("복구 결과가 미확인이면 새 시작을 숨기고 종료로 복구를 요청할 수 있다",async()=>{
 sessionFixture("UNKNOWN");render(<Sessions settings={()=>{}} records={()=>{}}/>);
 expect(await screen.findByText(/실행 결과가 미확인입니다/)).toBeVisible();
 expect(screen.queryByRole("button",{name:"집중 시작"})).not.toBeInTheDocument();
 expect(screen.getByRole("button",{name:"초기화"})).toBeEnabled();
});

it('start wake follows accepted Server request and never promotes STARTING to RUNNING',async()=>{
  vi.stubEnv('VITE_EXTENSION_ID','a'.repeat(32));
  const fetch=sessionFixture(null), base=fetch.getMockImplementation()!, events:string[]=[];
  let accepted=false;
  fetch.mockImplementation(async(url:string,init?:RequestInit)=>{
    if(url.endsWith('/sessions')&&init?.method==='POST'){events.push('accepted');accepted=true;}
    if(url.endsWith('/sessions/current')&&accepted)return json({session_id:sid,executor_id:sid,execution_status:'STARTING',record_status:'PARTIAL',duration_minutes:1,active_duration_ms:0});
    return base(url,init);
  });
  const sendMessage=vi.fn((_id,message,callback)=>{events.push(message.type==='FOCURVE_EXECUTION_CONNECT'?'connect':'wake');callback({request_id:message.request_id,status:'OK',data:message.type==='FOCURVE_EXECUTION_CONNECT'?{executor_id:sid}:{received:true}});});
  vi.stubGlobal('chrome',{runtime:{sendMessage}});
  render(<Sessions settings={()=>{}} records={()=>{}}/>);
  const button=screen.getByRole('button',{name:'집중 시작'});await waitFor(()=>expect(button).toBeEnabled());fireEvent.click(button);
  await screen.findByText(/확장 프로그램의 실제 적용 결과를 기다리고 있습니다/);
  expect(events).toEqual(['connect','connect','accepted','wake']);expect(screen.queryByText('집중 세션 진행')).not.toBeInTheDocument();
  vi.unstubAllEnvs();
});

it('automatically selects the current installation instead of the first stale linked installation',async()=>{
  vi.stubEnv('VITE_EXTENSION_ID','a'.repeat(32));
  const old='22222222-2222-4222-8222-222222222222';
  const fetch=sessionFixture(null),base=fetch.getMockImplementation()!;
  fetch.mockImplementation((url:string,init?:RequestInit)=>url.endsWith('/extension-installations')?Promise.resolve(json([{executor_id:old},{executor_id:sid}])):base(url,init));
  vi.stubGlobal('chrome',{runtime:{sendMessage:(_id:string,message:{request_id:string},callback:(r:unknown)=>void)=>callback({request_id:message.request_id,status:'OK',data:{executor_id:sid,received:true}})}});
  render(<Sessions settings={()=>{}} records={()=>{}}/>);
  await waitFor(()=>expect(screen.queryByLabelText("실행 설치")).not.toBeInTheDocument());
  const button=screen.getByRole('button',{name:'집중 시작'});await waitFor(()=>expect(button).toBeEnabled());fireEvent.click(button);
  await waitFor(()=>expect(fetch.mock.calls.some(c=>c[0].endsWith('/sessions')&&c[1]?.method==='POST')).toBe(true));
  const call=fetch.mock.calls.find(c=>c[0].endsWith('/sessions')&&c[1]?.method==='POST')!;
  expect(JSON.parse(call[1]!.body as string).executor_id).toBe(sid);
});

it('detects a newly linked popup when the user returns to the open focus page',async()=>{
  vi.stubEnv('VITE_EXTENSION_ID','a'.repeat(32));
  const fetch=sessionFixture(null,false),base=fetch.getMockImplementation()!;
  let linked=false;
  fetch.mockImplementation((url:string,init?:RequestInit)=>url.endsWith('/extension-installations')
    ?Promise.resolve(json(linked?[{executor_id:sid}]:[])):base(url,init));
  vi.stubGlobal('chrome',{runtime:{sendMessage:(_id:string,m:{request_id:string},reply:(r:unknown)=>void)=>
    reply({request_id:m.request_id,status:'OK',data:{executor_id:sid}})}});
  render(<Sessions settings={()=>{}} records={()=>{}}/>);
  await screen.findByText(/이 브라우저의 집중 실행 준비를 확인하고 있습니다/);
  const start=screen.getByRole('button',{name:'집중 시작'});
  expect(start).toBeDisabled();
  linked=true;
  fireEvent.focus(window);
  await waitFor(()=>expect(screen.queryByLabelText("실행 설치")).not.toBeInTheDocument());
  await waitFor(()=>expect(start).toBeEnabled());
  expect(fetch.mock.calls.some(([url,init])=>url.endsWith('/sessions')&&init?.method==='POST')).toBe(false);
});
it('another account installation or a missing bridge never starts the stale selected executor',async()=>{
  vi.stubEnv('VITE_EXTENSION_ID','a'.repeat(32));
  const fetch=sessionFixture(null);
  vi.stubGlobal('chrome',{runtime:{sendMessage:(_id:string,message:{request_id:string},callback:(r:unknown)=>void)=>callback({request_id:message.request_id,status:'OK',data:{executor_id:'22222222-2222-4222-8222-222222222222'}})}});
  render(<Sessions settings={()=>{}} records={()=>{}}/>);
  const button=screen.getByRole('button',{name:'집중 시작'});await waitFor(()=>expect(button).toBeEnabled());fireEvent.click(button);
  await screen.findByText(/이 Web 계정에 연결되어 있지 않습니다/);
  expect(fetch.mock.calls.some(c=>c[0].endsWith('/sessions')&&c[1]?.method==='POST')).toBe(false);
  vi.stubGlobal('chrome',undefined);fireEvent.click(button);
  await screen.findByText(/이 브라우저의 집중 실행 준비를 확인하지 못했습니다/);
  expect(fetch.mock.calls.some(c=>c[0].endsWith('/sessions')&&c[1]?.method==='POST')).toBe(false);
});
it('immediately shows connection progress and locks duplicate starts until preflight completes',async()=>{
  vi.stubEnv('VITE_EXTENSION_ID','a'.repeat(32));
  const fetch=sessionFixture(null);let connects=0,complete:((r:unknown)=>void)|undefined,requestId='';
  vi.stubGlobal('chrome',{runtime:{sendMessage:(_id:string,message:{request_id:string;type:string},callback:(r:unknown)=>void)=>{
    if(message.type==='FOCURVE_EXECUTION_CONNECT'&&++connects>1){complete=callback;requestId=message.request_id;return;}
    callback({request_id:message.request_id,status:'OK',data:{executor_id:sid,received:true}});
  }}});
  render(<Sessions settings={()=>{}} records={()=>{}}/>);
  const button=screen.getByRole('button',{name:'집중 시작'});await waitFor(()=>expect(button).toBeEnabled());fireEvent.click(button);
  expect(screen.getByRole('button',{name:'현재 브라우저 연결 확인 중…'})).toBeDisabled();
  expect(fetch.mock.calls.some(c=>c[0].endsWith('/sessions')&&c[1]?.method==='POST')).toBe(false);
  complete!({request_id:requestId,status:'OK',data:{executor_id:sid}});
  await waitFor(()=>expect(fetch.mock.calls.filter(c=>c[0].endsWith('/sessions')&&c[1]?.method==='POST')).toHaveLength(1));
});
it('transition polling observes actual application and release in one-second intervals',async()=>{
  let active=true,state='STARTING';const fetch=sessionFixture('STARTING'),base=fetch.getMockImplementation()!;
  fetch.mockImplementation((url:string,init?:RequestInit)=>{
    if(url.endsWith('/sessions/current'))return Promise.resolve(json(active?{session_id:sid,executor_id:sid,execution_status:state,record_status:'PARTIAL',duration_minutes:1,active_duration_ms:0}:null));
    if(url.endsWith('/end')){state='ENDING';return Promise.resolve(json({session_id:sid,executor_id:sid,execution_status:state,record_status:'PARTIAL',duration_minutes:1,active_duration_ms:0}));}
    if(url.endsWith('/sessions/'+sid))return Promise.resolve(json({session_id:sid,execution_status:'ENDED',record_status:'PARTIAL',duration_minutes:1,active_duration_ms:1000}));
    return base(url,init);
  });
  render(<Sessions settings={()=>{}} records={()=>{}}/>);
  await screen.findByText(/확장 프로그램의 실제 적용 결과를 기다리고 있습니다/);state='RUNNING';
  await screen.findByText('집중 세션 진행',{}, {timeout:2500});
  const button=screen.getByRole('button',{name:'초기화'});await waitFor(()=>expect(button).toBeEnabled());fireEvent.click(button);
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'초기화'}));
  await screen.findByText(/정책 해제 결과를 기다리고 있습니다/);active=false;
  await screen.findByRole('spinbutton',{name:'집중 시간 (분)'}, {timeout:2500});
});

it("종료 확인을 취소해도 입력 중인 집중 메모를 유지한다",async()=>{
 const fetch=sessionFixture("RUNNING");render(<Sessions settings={()=>{}} records={()=>{}}/>);
 await screen.findByText("집중 세션 진행");
 const memo=screen.getByLabelText("세션 메모 · 선택");
 fireEvent.change(memo,{target:{value:"저장 전 초안"}});
 const reset=screen.getByRole("button",{name:"초기화"});
 reset.focus();fireEvent.click(reset);
 fireEvent.click(within(screen.getByRole("dialog")).getByRole("button",{name:"세션으로 돌아가기"}));
 expect(memo).toHaveValue("저장 전 초안");
 expect(reset).toHaveFocus();
 expect(fetch.mock.calls.some(([url])=>url.endsWith("/end"))).toBe(false);
});
it("타이머 시간을 수정하는 동안 시작 명령을 보내지 않는다",async()=>{
 const fetch=sessionFixture(null);render(<Sessions settings={()=>{}} records={()=>{}}/>);
 await waitFor(()=>expect(screen.getByRole("button",{name:"집중 시작"})).toBeEnabled());
 const input=screen.getByLabelText("집중 시간 (분)");
 fireEvent.change(input,{target:{value:"37"}});
 expect(input).toHaveValue(37);
 expect(fetch.mock.calls.filter(c=>c[1]?.method==="POST")).toHaveLength(0);
});
it("진행 중 정책 적용 상태를 표시하면서 설치가 지원하지 않는 일시정지를 차단한다",async()=>{
 const fetch=sessionFixture("RUNNING");render(<Sessions settings={()=>{}} records={()=>{}}/>);
 expect(await screen.findByText("집중 정책 적용 중")).toBeVisible();
 const pause=screen.getByRole("button",{name:"일시정지"});
 expect(pause).toBeDisabled();
 fireEvent.click(pause);
 expect(fetch.mock.calls.some(([,init])=>init?.method==="POST")).toBe(false);
});

it("keeps an unverified release out of the active timer after recovery",async()=>{
  let retired=false;
  const session={session_id:sid,execution_status:"ENDING",record_status:"PENDING",
    duration_minutes:30,active_duration_ms:5000};
  const fetch=vi.fn(async(url:string)=>{
    if(url.endsWith("/sessions/current"))return json(retired?null:session);
    if(url.endsWith("/"+sid))return json({...session,execution_status:"RELEASE_UNVERIFIED",record_status:"PARTIAL"});
    if(url.endsWith("/extension-installations"))return json([{executor_id:sid}]);
    if(url.endsWith("/policy"))return json({sites:[]});
    if(url.endsWith("/note"))return json({text:"",version:0});
    return json({items:[],next_cursor:null});
  });
  vi.stubGlobal("fetch",fetch);
  render(<Sessions settings={()=>{}} records={()=>{}}/>);
  expect(await screen.findByText(/정책 해제 결과를 기다리고 있습니다/)).toBeVisible();
  retired=true;
  fireEvent.focus(window);
  await waitFor(()=>expect(screen.getByRole("button",{name:"집중 시작"})).toBeEnabled());
  expect(screen.queryByText(/정책 해제 결과를 기다리고 있습니다/)).not.toBeInTheDocument();
  expect(screen.queryByText("종료 완료")).not.toBeInTheDocument();
});
