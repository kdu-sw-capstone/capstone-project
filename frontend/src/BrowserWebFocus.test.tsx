import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {afterEach,it,expect,vi} from "vitest";
import Sessions from "./FocusSessions";
import {clearCsrf} from "./api";
import {readSessionGoal,saveSessionGoal} from "./sessionGoalStorage";

const ex="11111111-1111-4111-8111-111111111111",sid="22222222-2222-4222-8222-222222222222";
const startOp="33333333-3333-4333-8333-333333333333",endOp="44444444-4444-4444-8444-444444444444";
const goalOrigin="55555555-5555-4555-8555-555555555555";
afterEach(()=>{cleanup();clearCsrf();sessionStorage.clear();localStorage.clear();vi.unstubAllGlobals();vi.unstubAllEnvs();});
function setup(lose=false,coordinated=false,phase?:"FOCUS"|"REST"|"STARTING_NEXT",failSave=false,currentBeforeCadence=false,holdEndReply=false,basicRepeat=false,holdCadence=false){
 vi.stubEnv("VITE_EXTENSION_ID","a".repeat(32));vi.stubEnv("VITE_MEMBER_TRANSITION_CONTRACTS","NR01_1,DP01_1,ND01_1");
 let status=phase==="FOCUS"||currentBeforeCadence?"RUNNING":"",accept=true;
 let cadencePhase:typeof phase|"REST_PAUSED"=phase;
 let startReady=true, focusStateReads=0;
 let holdNextFocusState=false, finishFocusState:(()=>void)|undefined;
 const cadenceActions:string[]=[];
 let cadenceReads=0;
 let detachedStartedAt:string|undefined;
 let plannedEndAt:string|undefined;
 const startOrder:string[]=[];
 let config:Record<string,unknown>|null=null;
 let storedNote={text:"",version:0};
 const posts:{url:string;body:Record<string,unknown>;headers:Record<string,string>}[]=[];
 const receipts:Record<string,unknown>[]=[];
 let finishEndReply:(()=>void)|undefined;
 const row=()=>({session_id:sid,executor_id:ex,execution_status:status,record_status:"PENDING",duration_minutes:30,
   ...(phase&&!basicRepeat?{execution_mode:"COORDINATED"}:{}),
   policy_released_at:status==="ENDED"?"2026-11-20T08:01:00Z":null,started_at:status==="RUNNING"?"2026-11-20T08:00:00Z":undefined,
   ...(detachedStartedAt?{origin:"MEMBER",source:"MANUAL",owner_user_id:"1",started_at:detachedStartedAt}:{}),
   ...(plannedEndAt?{planned_end_at:plannedEndAt,remaining_ms:0}:{})});
 const reply=(x:unknown)=>new Response(JSON.stringify(x));
 vi.stubGlobal("fetch",vi.fn(async(url:string,init?:RequestInit)=>{
  if(url.endsWith("/auth/csrf"))return reply({csrf_token:"test"});
  if(url.endsWith("/sessions/current"))return reply(status&&status!=="ENDED"?row():null);
  if(url.endsWith("/extension-installations"))return reply([{executor_id:ex}]);
  if(url.includes("/amvp/configs?"))return reply({items:config?[config]:[],has_more:false,next_cursor:null});
  if(url.includes("/amvp/configs/")){
   if(init?.method==="PUT"){
    if(failSave)return new Response(null,{status:503});
    const {value}=JSON.parse(String(init.body));
    config={config_id:url.split("/").at(-1),executor_id:ex,version:1,value,deleted_at:null,saved_state:"SAVED",
     runtime_apply_state:"PENDING",saved_runtime_revision:1,next_focus_revision:1,applied_runtime_revision:null,updated_at:"2026-11-20T08:00:00.000Z"};
    startOrder.push("SAVE");
   }else startOrder.push("READ");
   return reply(config);
  }
  if(url.endsWith("/sessions")||url.endsWith("/end")){
   const starting=url.endsWith("/sessions");posts.push({url,body:JSON.parse(String(init?.body)),headers:init?.headers as Record<string,string>});
   if(starting)startOrder.push("START");
   status=starting?"STARTING":"ENDING";return reply({...row(),operation_id:starting?startOp:endOp,
    ...(coordinated?{execution_mode:"COORDINATED"}:{})});
  }
  if(url.endsWith("/"+sid))return reply(row());
  if(url.endsWith("/policy"))return reply({sites:[]});
  if(url.endsWith("/"+sid+"/note")){
   if(init?.method==="PUT")storedNote={text:JSON.parse(String(init.body)).text,version:storedNote.version+1};
   return reply(storedNote);
  }
  return reply({items:[],next_cursor:null});
 }));
 vi.stubGlobal("chrome",{runtime:{sendMessage:(_id:string,m:{type:string;payload:Record<string,unknown>;request_id:string},done:(r:unknown)=>void)=>{
  let data:unknown;
  if(m.type==="FOCURVE_WEB_FOCUS_STATE"){
   focusStateReads++;
   data={executor_id:ex,session_id:status&&!detachedStartedAt?sid:null,focus_start_available:!status&&startReady,focus_end_available:status==="RUNNING"&&!detachedStartedAt,coordinated_start_available:coordinated,basic_repeat_available:basicRepeat};
   if(holdNextFocusState){
    holdNextFocusState=false;
    finishFocusState=()=>done({request_id:m.request_id,status:"OK",data});
    return;
   }
  }
  else if(m.type==="FOCURVE_WEB_FOCUS_CADENCE"){
   const action=String(m.payload.action);
   if(action==="STATE")cadenceReads++;
   if(holdCadence){done(undefined);return;}
   if(action!=="STATE")cadenceActions.push(action);
   if(action==="REST_PAUSE")cadencePhase="REST_PAUSED";
   if(action==="REST_RESUME")cadencePhase="REST";
   if(action==="CANCEL")cadencePhase=undefined;
   data={cadence:cadencePhase?{phase:cadencePhase,index:2,cycles:3,session_id:sid,goal_session_id:goalOrigin,focus_minutes:30,rest_minutes:4,due_at:Date.now()+60000,rest_remaining_ms:60000}:null};
  }
  else if(m.type==="FOCURVE_WEB_COORDINATED_FOCUS_WAKE"){
   receipts.push(m.payload);data={received:true};
  }
  else if(m.type==="FOCURVE_WEB_FOCUS_RECEIPT"){
   receipts.push(m.payload);
   if(holdEndReply&&m.payload.action==="END"){finishEndReply=()=>done({request_id:m.request_id,status:"OK",data:{received:true}});return;}
   if(lose&&accept){done({request_id:m.request_id,status:"ERROR"});return;}
   status=m.payload.action==="START"?"RUNNING":"ENDED";data={received:true};
  } else throw Error(m.type);
  done({request_id:m.request_id,status:"OK",data});
 }}});
 const view=(visible=true)=><Sessions owner="1" browserAccount="linked" visible={visible} settings={()=>{}} records={()=>{}}/>;
 const show=()=>render(view());
 function setSavedCadence(focus:number,rest:number,cycles:number){
  const version=Number(config?.version??0)+1;
  config={config_id:config?.config_id??crypto.randomUUID(),executor_id:ex,version,deleted_at:null,saved_state:"SAVED",
    runtime_apply_state:"PENDING",saved_runtime_revision:version,next_focus_revision:version,applied_runtime_revision:null,
    updated_at:"2026-11-20T08:00:00.000Z",value:{kind:"CADENCE",enabled:true,focus_minutes:focus,rest_minutes:rest,cycles,
      auto_start_next:cycles>1,rest_clock:"ELAPSED_WALL_CLOCK",missed_focus:"WAIT_USER",deadline_at:null}};
 }
 return {posts,receipts,cadenceActions,startOrder,saved:()=>config?.value,show,view,setSavedCadence,allow:()=>{accept=false;},
  setStartReady:(ready:boolean)=>{startReady=ready;},focusStateReads:()=>focusStateReads,
  holdFocusState:()=>{holdNextFocusState=true;},finishFocusState:()=>finishFocusState?.(),
  detach:(startedAt:string)=>{detachedStartedAt=startedAt;status="RUNNING";},
  setPlannedEnd:(value:string)=>{plannedEndAt=value;},
  clearCadence:()=>{cadencePhase=undefined;},cadenceReads:()=>cadenceReads,
  allowCadence:()=>{holdCadence=false;},storedNote:()=>storedNote,finishRound:()=>{status="ENDED";},finishEndReply:()=>finishEndReply?.(),enterRest:()=>{cadencePhase="REST";}};
}

it("rechecks a linked Chrome until it can start a new focus while the server is idle",async()=>{
 const h=setup();
 h.setStartReady(false);
 h.show();
 const start=await screen.findByRole("button",{name:"집중 시작"});
 await waitFor(()=>expect(h.focusStateReads()).toBe(1));
 expect(start).toBeDisabled();
 h.setStartReady(true);
 await waitFor(()=>expect(start).toBeEnabled(),{timeout:6500});
},8000);

it("Chrome이 다음 집중을 준비 중이면 저장된 타이머가 보여도 새 입력을 받지 않는다",async()=>{
 const h=setup(false,true);
 h.setStartReady(false);
 h.setSavedCadence(7,2,3);
 h.show();
 const start=screen.getByRole("button",{name:"집중 시작"});
 const fields=()=>["집중 시간 (분)","세션 사이 휴식 (분)","총 집중 횟수 (회)"].map(label=>screen.getByLabelText(label));
 await waitFor(()=>expect(fields()[1]).toHaveValue(2));
 expect(fields()[2]).toHaveValue(3);
 expect(start).toBeDisabled();
 for(const field of fields())expect(field).toBeDisabled();
 h.setStartReady(true);
 fireEvent(window,new Event("focus"));
 await waitFor(()=>expect(start).toBeEnabled());
 for(const field of fields())expect(field).toBeEnabled();
 fireEvent.change(fields()[0],{target:{value:"8"}});
 fireEvent.change(fields()[1],{target:{value:"3"}});
 fireEvent.change(fields()[2],{target:{value:"2"}});
 fireEvent.click(start);
 await waitFor(()=>expect(h.posts).toHaveLength(1));
 expect(h.saved()).toMatchObject({focus_minutes:8,rest_minutes:3,cycles:2});
 expect(h.posts[0].body.duration_minutes).toBe(8);
});

it("기본 집중 실행의 확정 회차를 진행 바에 표시한다",async()=>{
 const {container}=setup(false,false,"FOCUS",false,false,false,true).show();
 await waitFor(()=>expect(container.querySelectorAll(".focus-cycle-segments span")).toHaveLength(3));
 expect([...container.querySelectorAll(".focus-cycle-segments span")].map(x=>x.getAttribute("data-round")))
  .toEqual(["complete","current","pending"]);
});

it.each([true,false])("queues an end only for an elapsed detached manual session (elapsed=%s)",async elapsed=>{
 const h=setup();
 h.detach(new Date(Date.now()-(elapsed?31:1)*60000).toISOString());
 h.show();
 const button=await screen.findByRole("button",{name:"초기화"});
 await waitFor(()=>expect(button).toBeEnabled());
 fireEvent.click(button);
 fireEvent.click(screen.getByRole("dialog").querySelector("button:last-child")!);
 if(elapsed){
  await waitFor(()=>expect(h.posts.filter(p=>p.url.endsWith("/end"))).toHaveLength(1));
  expect(await screen.findByText("세션 종료 확인 중")).toBeVisible();
 }else{
  expect(await screen.findByText("현재 브라우저에서 종료할 집중 세션을 확인하지 못했습니다.")).toBeVisible();
  expect(h.posts).toHaveLength(0);
 }
 expect(h.receipts).toHaveLength(0);
});

it("기본 집중의 휴식과 반복 설정을 같은 설치에서 다시 열면 복원한다",async()=>{
 const first=setup(false,false,undefined,false,false,false,true).show();
 const rest=()=>screen.getByRole("spinbutton",{name:"세션 사이 휴식 (분)"});
 const cycles=()=>screen.getByRole("spinbutton",{name:"총 집중 횟수 (회)"});
 await waitFor(()=>expect(rest()).toBeEnabled());
 fireEvent.change(rest(),{target:{value:"6"}});
 fireEvent.change(cycles(),{target:{value:"5"}});
 first.unmount();
 setup(false,false,undefined,false,false,false,true).show();
 await waitFor(()=>expect(rest()).toBeEnabled());
 expect(rest()).toHaveValue(6);
 expect(cycles()).toHaveValue(5);
});

it("집중 화면을 다시 열면 같은 설치의 시작 전 시간과 반복 입력을 복원한다",async()=>{
 const h=setup(false,true);
 const first=h.show();
 const focus=()=>screen.getByRole("spinbutton",{name:"집중 시간 (분)"});
 const rest=()=>screen.getByRole("spinbutton",{name:"세션 사이 휴식 (분)"});
 const cycles=()=>screen.getByRole("spinbutton",{name:"총 집중 횟수 (회)"});
 await waitFor(()=>expect(rest()).toBeEnabled());
 fireEvent.change(focus(),{target:{value:"37"}});
 fireEvent.change(rest(),{target:{value:"6"}});
 fireEvent.change(cycles(),{target:{value:"5"}});
 fireEvent.change(cycles(),{target:{value:"13"}});
 first.unmount();
 h.show();
 await waitFor(()=>{
  expect(focus()).toHaveValue(37);
  expect(rest()).toHaveValue(6);
  expect(cycles()).toHaveValue(5);
 });
 expect(h.saved()).toBeUndefined();
 expect(h.posts).toHaveLength(0);
});

it("집중 화면으로 돌아오면 새로 저장한 설정 세 항목을 적용하고 오래된 초안을 복원하지 않는다",async()=>{
 const h=setup(false,true);
 h.setSavedCadence(28,4,2);
 const first=h.show();
 const focus=()=>screen.getByRole("spinbutton",{name:"집중 시간 (분)"});
 const rest=()=>screen.getByRole("spinbutton",{name:"세션 사이 휴식 (분)"});
 const cycles=()=>screen.getByRole("spinbutton",{name:"총 집중 횟수 (회)"});
 await waitFor(()=>expect(focus()).toHaveValue(28));
 fireEvent.change(focus(),{target:{value:"37"}});
 fireEvent.change(rest(),{target:{value:"6"}});
 fireEvent.change(cycles(),{target:{value:"5"}});
 first.rerender(h.view(false));
 h.setSavedCadence(41,8,7);
 first.rerender(h.view());
 await waitFor(()=>{
  expect(focus()).toHaveValue(41);
  expect(rest()).toHaveValue(8);
  expect(cycles()).toHaveValue(7);
 });
 first.unmount();
 h.show();
 await waitFor(()=>{
  expect(focus()).toHaveValue(41);
  expect(rest()).toHaveValue(8);
  expect(cycles()).toHaveValue(7);
 });
 expect(h.posts).toHaveLength(0);
});

it("기본 집중 반복 설정을 실제 브라우저 시작 요청에 전달한다",async()=>{
 const h=setup(false,false,undefined,false,false,false,true);h.show();
 const rest=()=>screen.getByRole("spinbutton",{name:"세션 사이 휴식 (분)"});
 const cycles=()=>screen.getByRole("spinbutton",{name:"총 집중 횟수 (회)"});
 await waitFor(()=>expect(rest()).toBeEnabled());
 fireEvent.change(rest(),{target:{value:"1"}});
 fireEvent.change(cycles(),{target:{value:"3"}});
 fireEvent.click(screen.getByRole("button",{name:"집중 시작"}));
 await screen.findByText("집중 세션 진행");
 expect(h.startOrder).toEqual(["START"]);
 expect(h.posts[0].headers["X-Focurve-Focus-Mode"]).toBe("WEB_ONCE");
 expect(h.receipts[0]).toMatchObject({action:"START",session_id:sid,cycles:3,rest_minutes:1});
});

it("기본 집중의 두 번째 회차에 첫 회차 목표를 저장한다",async()=>{
 saveSessionGoal("1",goalOrigin,"첫 집중에서 선택한 목표");
 const h=setup(false,false,"FOCUS",false,false,false,true);
 h.show();
 await screen.findByText("첫 집중에서 선택한 목표");
 await waitFor(()=>expect(readSessionGoal("1",sid)).toBe("첫 집중에서 선택한 목표"));
});

it("같은 Chrome의 웹 시작과 종료는 실제 접수한 서버 작업만 확장에 전달한다",async()=>{
 const h=setup();h.show();
 const start=screen.getByRole("button",{name:"집중 시작"});
 await waitFor(()=>expect(start).toBeEnabled());fireEvent.click(start);
 await screen.findByText("집중 세션 진행");
 expect(h.posts[0].headers["X-Focurve-Focus-Mode"]).toBe("WEB_ONCE");
 expect(h.posts[0].body).toEqual({executor_id:ex,duration_minutes:30});
 expect(h.receipts[0]).toMatchObject({owner_user_id:"1",executor_id:ex,session_id:sid,operation_id:startOp,action:"START",
   minutes:30,request_key:h.posts[0].headers["Idempotency-Key"]});
 fireEvent.click(screen.getByRole("button",{name:"초기화"}));
 const dialog=screen.getByRole("dialog",{name:"계속 진행할까요?"});
 expect(h.posts).toHaveLength(1);
 fireEvent.click(screen.getByRole("button",{name:"세션으로 돌아가기"}));
 expect(dialog).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole("button",{name:"초기화"}));
 fireEvent.click(screen.getByRole("dialog",{name:"계속 진행할까요?"}).querySelector("button:last-child")!);
 await waitFor(()=>expect(h.receipts).toHaveLength(2));
 expect(h.posts[1].url).toBe("/api/v1/sessions/"+sid+"/end");
 expect(h.receipts[1]).toMatchObject({owner_user_id:"1",executor_id:ex,session_id:sid,operation_id:endOp,action:"END",
   request_key:h.posts[1].headers["Idempotency-Key"]});
 expect(await screen.findByRole("button",{name:"집중 시작"},{timeout:3500})).toBeVisible();
});

it("시작 응답을 다시 확인할 때 동일 작업을 재전달하고 두 번째 세션을 만들지 않는다",async()=>{
 const h=setup(true),view=h.show();const start=screen.getByRole("button",{name:"집중 시작"});
 await waitFor(()=>expect(start).toBeEnabled());fireEvent.click(start);
 await screen.findByText(/시작 요청을 접수했습니다/);view.unmount();
 h.allow();h.show();await waitFor(()=>expect(h.receipts.length).toBeGreaterThan(1));
 expect(h.receipts[1]).toEqual(h.receipts[0]);expect(h.posts).toHaveLength(1);
});

it("종료 접수 뒤 첫 브라우저 응답이 실패해도 진행 상태로 표시하고 같은 요청을 재전달한다",async()=>{
 const h=setup(true,false,undefined,false,true);h.show();
 const reset=await screen.findByRole("button",{name:"초기화"});
 await waitFor(()=>expect(reset).toBeEnabled());
 fireEvent.click(reset);
 fireEvent.click(screen.getByRole("dialog",{name:"계속 진행할까요?"}).querySelector("button:last-child")!);
 const waiting=await screen.findByText(/정책 해제 결과를 기다리고 있습니다/);
 expect(waiting).toHaveAttribute("role","status");
 expect(screen.queryByText(/종료 요청을 접수했습니다/)).not.toBeInTheDocument();
 expect(screen.queryByRole("button",{name:"집중 시작"})).not.toBeInTheDocument();
 h.allow();
 expect(await screen.findByRole("button",{name:"집중 시작"},{timeout:3500})).toBeVisible();
 expect(h.posts).toHaveLength(1);
 expect(h.receipts.length).toBeGreaterThan(1);
 expect(h.receipts.every(receipt=>JSON.stringify(receipt)===JSON.stringify(h.receipts[0]))).toBe(true);
});

it("브라우저 응답이 지연돼도 서버의 제한 해제 확인을 계속 조회한다",async()=>{
 const h=setup(false,false,undefined,false,true,true);h.show();
 const reset=await screen.findByRole("button",{name:"초기화"});
 await waitFor(()=>expect(reset).toBeEnabled());
 fireEvent.click(reset);
 fireEvent.click(screen.getByRole("dialog",{name:"계속 진행할까요?"}).querySelector("button:last-child")!);
 await waitFor(()=>expect(h.receipts).toHaveLength(1));
 try {
  h.finishRound();
  expect(await screen.findByRole("button",{name:"집중 시작"},{timeout:3500})).toBeVisible();
  expect(h.posts).toHaveLength(1);
 } finally {h.finishEndReply();}
});

it("준비된 확장에 최초 세션과 명령 ID만 전달하고 서버 확인을 기다린다",async()=>{
 const h=setup(false,true);h.show();
 const start=screen.getByRole("button",{name:"집중 시작"});
 await waitFor(()=>expect(screen.getByLabelText("세션 사이 휴식 (분)")).toBeEnabled());
 expect(start).toBeEnabled();fireEvent.click(start);
 await waitFor(()=>expect(h.receipts).toHaveLength(1));
 expect(h.posts).toHaveLength(1);
 expect(h.posts[0].headers["X-Focurve-Focus-Mode"]).toBe("WEB_COORDINATED");
 expect(h.receipts[0]).toEqual({owner_user_id:"1",executor_id:ex,session_id:sid,operation_id:startOp,action:"START"});
 expect(screen.queryByText("집중 세션 진행")).not.toBeInTheDocument();
});

it("집중 시작 한 번으로 입력한 타이머 설정을 확인한 뒤 실행을 요청한다",async()=>{
 const h=setup(false,true);h.show();
 await waitFor(()=>expect(screen.getByLabelText("세션 사이 휴식 (분)")).toBeEnabled());
 fireEvent.change(screen.getByLabelText("세션 사이 휴식 (분)"),{target:{value:"3"}});
 fireEvent.change(screen.getByLabelText("총 집중 횟수 (회)"),{target:{value:"4"}});
 fireEvent.change(screen.getByLabelText("집중 시간 (분)"),{target:{value:"15"}});
 expect(h.startOrder).toEqual([]);
 fireEvent.click(screen.getByRole("button",{name:"집중 시작"}));
 await waitFor(()=>expect(h.startOrder).toEqual(["SAVE","READ","START"]));
 expect(h.saved()).toMatchObject({focus_minutes:15,rest_minutes:3,cycles:4});
 expect(h.posts[0].body.duration_minutes).toBe(15);
});

it("현재 양식의 입력값이 이전 렌더와 다르면 제출된 집중·휴식·반복 값을 사용한다",async()=>{
 const h=setup(false,true);
 h.setSavedCadence(7,2,3);
 h.show();
 const start=screen.getByRole("button",{name:"집중 시작"});
 await waitFor(()=>expect(start).toBeEnabled());
 const fields=["집중 시간 (분)","세션 사이 휴식 (분)","총 집중 횟수 (회)"].map(label=>screen.getByLabelText(label) as HTMLInputElement);
 expect(fields.map(field=>field.value)).toEqual(["7","2","3"]);
 // Submit the browser's current inputs before a pending React render commits them.
 fields[0].value="1";
 fields[1].value="1";
 fields[2].value="2";
 fireEvent.submit(fields[0].form!);
 await waitFor(()=>expect(h.posts).toHaveLength(1));
 expect(h.startOrder).toEqual(["SAVE","READ","START"]);
 expect(h.saved()).toMatchObject({focus_minutes:1,rest_minutes:1,cycles:2});
 expect(h.posts[0].body.duration_minutes).toBe(1);
});

it("타이머 설정이 거절되면 이전 값으로 집중을 시작하지 않는다",async()=>{
 const h=setup(false,true,undefined,true);h.show();
 await waitFor(()=>expect(screen.getByLabelText("세션 사이 휴식 (분)")).toBeEnabled());
 fireEvent.change(screen.getByLabelText("세션 사이 휴식 (분)"),{target:{value:"3"}});
 fireEvent.click(screen.getByRole("button",{name:"집중 시작"}));
 await screen.findByRole("alert");
 expect(h.posts).toEqual([]);
 expect(h.receipts).toEqual([]);
});

it("반복 설정 재조회가 끝날 때까지 시작 버튼을 잠그고 제출을 처리하지 않는다",async()=>{
 const h=setup(false,true);
 const view=h.show();
 const start=screen.getByRole("button",{name:"집중 시작"});
 await waitFor(()=>expect(start).toBeEnabled());
 const transport=vi.mocked(fetch).getMockImplementation()!;
 let release:(()=>void)|undefined;
 vi.mocked(fetch).mockImplementation(async(input,options)=>{
  if(String(input).includes("/amvp/configs?"))await new Promise<void>(resolve=>{release=resolve;});
  return transport(input,options);
 });
 view.rerender(h.view(false));
 view.rerender(h.view(true));
 await waitFor(()=>expect(release).toBeDefined());
 expect(start).toBeDisabled();
 fireEvent.submit(start.closest("main")?.querySelector("#focus-timer-settings")??document.getElementById("focus-timer-settings")!);
 expect(h.posts).toHaveLength(0);
 release?.();
 await waitFor(()=>expect(start).toBeEnabled());
 fireEvent.click(start);
 await waitFor(()=>expect(h.posts).toHaveLength(1));
});

it("시작 중 타이머 설정이 다시 조회돼도 제출한 집중·휴식·반복 값을 보낸다",async()=>{
 const h=setup(false,true),screenView=h.show();
 await waitFor(()=>expect(screen.getByLabelText("세션 사이 휴식 (분)")).toBeEnabled());
 fireEvent.change(screen.getByLabelText("집중 시간 (분)"),{target:{value:"1"}});
 fireEvent.change(screen.getByLabelText("세션 사이 휴식 (분)"),{target:{value:"1"}});
 fireEvent.change(screen.getByLabelText("총 집중 횟수 (회)"),{target:{value:"2"}});
 h.holdFocusState();
 fireEvent.click(screen.getByRole("button",{name:"집중 시작"}));
 try{
  h.setSavedCadence(7,2,3);
  screenView.rerender(h.view(false));
  screenView.rerender(h.view(true));
  await waitFor(()=>expect(screen.getByLabelText("총 집중 횟수 (회)")).toHaveValue(3));
  expect(h.posts).toHaveLength(0);
 } finally {
  h.finishFocusState();
 }
 await waitFor(()=>expect(h.startOrder).toEqual(["SAVE","READ","START"]));
 expect(h.saved()).toMatchObject({focus_minutes:1,rest_minutes:1,cycles:2});
 expect(h.posts[0].body.duration_minutes).toBe(1);
});

it.each([["FOCUS","30분 동안 집중"],["REST","4분 동안 휴식"]] as const)(
 "웹 %s 타이머에서 회차 숫자 없이 반복 횟수에 맞는 진행 바를 표시한다",async(phase,caption)=>{
  saveSessionGoal("1",goalOrigin,"이전 회차에서 선택한 목표");
  const {container}=setup(false,true,phase).show();
  expect(await screen.findByText(caption)).toBeVisible();
  await waitFor(()=>expect(container.querySelectorAll(".focus-cycle-segments span")).toHaveLength(3));
  expect([...container.querySelectorAll(".focus-cycle-segments span")].map(segment=>segment.getAttribute("data-round")))
    .toEqual(["complete","current","pending"]);
  const fill=container.querySelector<HTMLElement>(".focus-cycle-segments i");
  const scale=Number(fill?.style.transform.match(/^scaleX\((.+)\)$/)?.[1]);
  expect(scale).toBeGreaterThanOrEqual(0);
  expect(scale).toBeLessThan(1);
  if(phase==="REST")expect(scale).toBeCloseTo(33/34,3);
  expect(container.querySelector(".focus-cycle")).not.toHaveTextContent(/2\s*\/\s*3회차/);
  expect(screen.getByText("이전 회차에서 선택한 목표")).toBeVisible();
  expect(screen.getByText("하루 집중 목표")).toBeVisible();
  const timer=screen.getByRole("timer");
  const sessionGoal=screen.getByText("이번 집중 목표").closest(".focus-session-active-goal")!;
  const dailyGoal=screen.getByText("하루 집중 목표").closest(".focus-timer-daily-goal")!;
  expect(sessionGoal.compareDocumentPosition(timer)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(timer.compareDocumentPosition(dailyGoal)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(container.querySelector(".focus-session")).toHaveClass("has-session");
  expect(container.querySelector(".focus-session")).not.toHaveClass("is-ready");
 },
);

it("웹 휴식에서 확인 후 일시정지와 초기화 요청을 보내고 재개한다",async()=>{
 const h=setup(false,true,"REST");
 h.show();
 fireEvent.click(await screen.findByRole("button",{name:"일시정지"}));
 expect(h.cadenceActions).toEqual([]);
 fireEvent.click(screen.getByRole("dialog",{name:"휴식을 일시정지할까요?"}).querySelector("button:last-child")!);
 fireEvent.click(await screen.findByRole("button",{name:"재개"}));
 await screen.findByText("4분 동안 휴식");
 fireEvent.click(screen.getByRole("button",{name:"초기화"}));
 expect(h.cadenceActions).toEqual(["REST_PAUSE","REST_RESUME"]);
 fireEvent.click(screen.getByRole("dialog").querySelector("button:last-child")!);
 await screen.findByRole("button",{name:"집중 시작"});
 expect(h.cadenceActions).toEqual(["REST_PAUSE","REST_RESUME","CANCEL"]);
});

it("다음 회차 확인 중에도 같은 목표와 타이머 및 버튼 자리를 유지한다",async()=>{
 saveSessionGoal("1",goalOrigin,"첫 집중에서 선택한 목표");
 setup(false,true,"STARTING_NEXT",false,true).show();
 expect(await screen.findByText("첫 집중에서 선택한 목표")).toBeVisible();
  expect(screen.getByText("하루 집중 목표")).toBeVisible();
 expect(screen.getByRole("timer",{name:"남은 시간 00:00:00"})).toBeVisible();
 expect(screen.getByRole("button",{name:"초기화"})).toBeDisabled();
 expect(screen.getByRole("button",{name:"일시정지"})).toBeDisabled();
 expect(screen.queryByRole("button",{name:"집중 시작"})).not.toBeInTheDocument();
});

it("창으로 돌아올 때 연결 재확인이 지연되어도 진행 중인 휴식 타이머를 유지한다",async()=>{
 const {rerender}=setup(false,true,"REST").show();
 await screen.findByText("4분 동안 휴식");
 const ring=screen.getByRole("timer");
 fireEvent(window,new Event("focus"));
 rerender(<Sessions owner="1" browserAccount="checking" settings={()=>{}} records={()=>{}}/>);
 expect(screen.getByRole("timer")).toBe(ring);
 expect(screen.queryByRole("button",{name:"집중 시작"})).not.toBeInTheDocument();
 expect(screen.getByRole("button",{name:"일시정지"})).toBeDisabled();
 rerender(<Sessions owner="1" browserAccount="unknown" settings={()=>{}} records={()=>{}}/>);
 expect(screen.getByRole("timer")).toBe(ring);
 rerender(<Sessions owner="1" browserAccount="unlinked" settings={()=>{}} records={()=>{}}/>);
 expect(screen.queryByRole("timer")).not.toBeInTheDocument();
});

it("창 복귀 중 확장 회차 조회가 비어도 실행 중인 같은 세션의 진행 바를 유지한다",async()=>{
 const h=setup(false,true,"FOCUS");
 const {container}=h.show();
 await screen.findByText("30분 동안 집중");
 await waitFor(()=>expect(container.querySelectorAll(".focus-cycle-segments span")).toHaveLength(3));
 const rail=container.querySelector(".focus-cycle-segments");
 const ring=container.querySelector(".focus-progress-ring");
 const before=h.cadenceReads();
 h.clearCadence();
 fireEvent(window,new Event("focus"));
 fireEvent(document,new Event("visibilitychange"));
 await waitFor(()=>expect(h.cadenceReads()).toBeGreaterThan(before),{timeout:1800});
 expect(container.querySelector(".focus-cycle-segments")).toBe(rail);
 expect(container.querySelectorAll(".focus-cycle-segments span")).toHaveLength(3);
 expect(container.querySelector(".focus-progress-ring")).toBe(ring);
});

it("종료 조회가 휴식보다 먼저 도착해도 진행 바와 링을 같은 요소에서 전환한다",async()=>{
 const h=setup(false,true,"FOCUS");
 const {container}=h.show();
 await screen.findByText("30분 동안 집중");
 await waitFor(()=>expect(container.querySelectorAll(".focus-cycle-segments span")).toHaveLength(3));
 const rail=container.querySelector(".focus-cycle-segments");
 const ring=container.querySelector(".focus-progress-ring");
 h.finishRound();
 fireEvent(window,new Event("focus"));
 await screen.findByText("휴식으로 전환 중");
 expect(screen.getByRole("timer",{name:"남은 시간 00:00:00"})).toBeVisible();
 expect(container.querySelector(".focus-progress-ring")).toBe(ring);
 h.enterRest();
 await screen.findByText("4분 동안 휴식",{}, {timeout:1800});
 expect(container.querySelector(".focus-progress-ring")).toBe(ring);
 expect(container.querySelector(".focus-cycle-segments")).toBe(rail);
});


it("집중 중 저장한 메모를 같은 회차의 휴식 화면에서 유지한다",async()=>{
 const h=setup(false,true,"FOCUS");
 h.show();
 await screen.findByText("30분 동안 집중");
 const save=screen.getByRole("button",{name:"메모 저장"});
 await waitFor(()=>expect(save).toBeEnabled());
 fireEvent.change(screen.getByRole("textbox",{name:"세션 메모 · 선택"}),{target:{value:"이번 회차 메모"}});
 fireEvent.click(save);
 await screen.findByText("메모를 저장했습니다.");
 expect(h.storedNote()).toEqual({text:"이번 회차 메모",version:1});
 h.finishRound();
 h.enterRest();
 fireEvent(window,new Event("focus"));
 await screen.findByText("4분 동안 휴식",{}, {timeout:2400});
 await waitFor(()=>expect(screen.getByRole("textbox",{name:"세션 메모 · 선택"})).toHaveValue("이번 회차 메모"));
});

it("does not display a single round while the running browser session's cadence is unconfirmed", async () => {
 const fixture = setup(false,false,"FOCUS",false,false,false,true,true);
 const {container} = fixture.show();
 await screen.findByText("30분 동안 집중");
 await waitFor(()=>expect(fixture.cadenceReads()).toBeGreaterThan(0));
 expect(container.querySelectorAll(".focus-cycle-segments span")).toHaveLength(0);
 fixture.allowCadence();
 await waitFor(()=>expect(container.querySelectorAll(".focus-cycle-segments span")).toHaveLength(3),{timeout:3000});
});

it("shows the original Chrome requirement when the account has a running session and the current browser is unlinked",async()=>{
 const h=setup(false,false,undefined,false,true);
 const openConnection=vi.fn();
 render(<Sessions owner="1" browserAccount="unlinked" settings={()=>{}} openConnection={openConnection} records={()=>{}}/>);
 expect(await screen.findByText(/세션을 시작한 Chrome 확장의 연결을 확인할 수 없습니다/)).toBeVisible();
 expect(screen.getByText(ex.slice(-8),{exact:true})).toBeVisible();
 fireEvent.click(screen.getByRole("button",{name:"확장 연결 관리"}));
 expect(openConnection).toHaveBeenCalledOnce();
 expect(screen.getByRole("button",{name:"일시정지"})).toBeDisabled();
 expect(screen.getByRole("button",{name:"초기화"})).toBeDisabled();
 expect(h.posts).toEqual([]);
});

it("describes an elapsed timer on a disconnected owner as awaiting release and rechecks without ending it",async()=>{
 const h=setup(false,false,"FOCUS");
 h.setPlannedEnd(new Date(Date.now()-60_000).toISOString());
 render(<Sessions owner="1" browserAccount="unlinked" settings={()=>{}} records={()=>{}}/>);
 expect(await screen.findByText(/시작한 Chrome의 제한 해제를 확인해야/)).toBeVisible();
 expect(screen.getByRole("timer",{name:"남은 시간 00:00:00"})).toBeVisible();
 expect(screen.queryByText("집중 정책 적용 중")).not.toBeInTheDocument();
 expect(screen.getByRole("button",{name:"일시정지"})).toBeDisabled();
 const fetchMock=vi.mocked(fetch);
 const reads=()=>fetchMock.mock.calls.filter(([url])=>String(url).endsWith("/sessions/current")).length;
 const before=reads();
 fireEvent.click(screen.getByRole("button",{name:"연결 다시 확인"}));
 await waitFor(()=>expect(reads()).toBeGreaterThan(before));
 expect(h.posts).toEqual([]);
 expect(h.receipts).toEqual([]);
});
