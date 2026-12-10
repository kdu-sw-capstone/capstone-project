import {useEffect,useRef,useState} from "react";
import {ApiError,message,UiError} from "./api";
import {readFocusControl,focusControlWrite,sameFocusRef,type FocusView,type FocusAction} from "./cadenceControlApi";
import {drainBrowserFocusAccess,focusWakeNotice,wakeBrowserFocus} from "./executionWake";

const pendingActions:Partial<Record<FocusView["state"]["state"],FocusAction>>={
 STARTING:"START",PAUSING:"PAUSE",RESUMING:"RESUME",ENDING:"END"
};

function sameControlScope(a:FocusView,b:FocusView){
 return sameFocusRef(a.state.focus_ref,b.state.focus_ref)&&
   a.context.attachment_id===b.context.attachment_id&&a.context.owner_epoch===b.context.owner_epoch&&
   a.context.owner_binding_id===b.context.owner_binding_id;
}

/** One writer UI; a verified coordinated session never falls back to legacy controls after a read failure. */
export function useCadenceControl(session:string|undefined,executor:string|undefined,browserOwner?:string){
 const identity=`${session??""}:${executor??""}${browserOwner?":"+browserOwner:""}`;
 const [view,setView]=useState<{identity:string;frame:FocusView|null;managed:boolean;error:string;busy:boolean;wakeNotice?:string}>({identity,frame:null,managed:false,error:"",busy:false});
 // Local request lifetime only; never a Core execution authority.
 const holder=useRef<{identity:string;last:FocusView|null;locked:boolean;active:boolean;pending?:string;sentVersion?:number;failedDeadline?:number;waking?:string;recheck?:()=>Promise<void>}>({identity,last:null,locked:false,active:false});
 function wake(handle:typeof holder.current,action:FocusAction,operation:string) {
  if(!browserOwner||!executor||!session||!handle.active||handle.waking===operation)return;
  handle.waking=operation;
  void wakeBrowserFocus(browserOwner,executor,session,operation,action).then(code=>{
   if(holder.current!==handle||!handle.active||handle.last?.state.operation_id!==operation)return;
   const state=handle.last.state;
   if(pendingActions[state.state]||code&&state.last_error_code==="FOCUS_COMMAND_EXPIRED")
    setView(old=>old.identity===identity?{...old,wakeNotice:focusWakeNotice(code)}:old);
  }).finally(()=>{
   if(handle.waking===operation)handle.waking=undefined;
  });
 }
 useEffect(()=>{
  let disposed=false;let inFlight:Promise<void>|undefined;const abort=new AbortController();holder.current={identity,last:null,locked:false,active:true};const handle=holder.current;setView({identity,frame:null,managed:false,error:"",busy:false});
  if(!session||!executor)return()=>{disposed=true;handle.active=false;abort.abort();};
  async function read(){if(disposed||!handle.active)return;
   try{const next=await readFocusControl(session!,executor!,abort.signal);if(disposed||!handle.active)return;const last=holder.current.last;
    if(!next){if(last)throw new UiError("Core 연결을 확인하지 못했습니다. 기존 제어로 전환하지 않습니다.");return;}
    if(last&&!sameControlScope(last,next))throw new UiError("고정 정책 또는 소유권 결속이 변경됐습니다. 조작을 중단합니다.");
    if(last&&next.context.version<last.context.version)return;holder.current.last=next;
    const action=pendingActions[next.state.state];
    if(action&&!next.context.start_allowed)wake(handle,action,next.state.operation_id);
    // Each GET supplies a fresh five-second server deadline. A lost reply
    // can be reconciled when this version advances or the original request
    // can no longer execute, even if the browser clock differs from the server.
    const advanced=handle.sentVersion!==undefined&&next.context.version>handle.sentVersion;
    const expired=handle.failedDeadline!==undefined&&Date.parse(next.context.execute_before)-5000>=handle.failedDeadline;
    if((handle.failedDeadline!==undefined&&(advanced||expired))||
       (handle.pending&&!action&&(next.state.operation_id===handle.pending||advanced))){
     handle.pending=undefined;handle.sentVersion=undefined;handle.failedDeadline=undefined;handle.locked=false;
    }
    const awaitingEffect=Boolean(action&&!next.context.start_allowed);
    setView(old=>old.identity===identity?{...old,frame:next,managed:true,busy:awaitingEffect||handle.locked,error:handle.locked?old.error:"",wakeNotice:(awaitingEffect||next.state.last_error_code==="FOCUS_COMMAND_EXPIRED")&&
     last?.state.operation_id===next.state.operation_id?old.wakeNotice:undefined}:old);
   }catch(error){if(!disposed&&handle.active){
    const expired=error instanceof ApiError&&error.status===401;
    if(expired){handle.active=false;abort.abort();}
    setView(old=>old.identity===identity?{...old,busy:expired?false:old.busy,error:message(error)}:old);
    if(expired)window.dispatchEvent(new Event("focurve:authentication-expired"));
   }}
  }
  function recheck(){
   if(!inFlight)inFlight=read().finally(()=>{inFlight=undefined;});
   return inFlight;
  }
  handle.recheck=recheck;
  void recheck();const timer=setInterval(()=>{void recheck();},1000);return()=>{disposed=true;handle.active=false;abort.abort();clearInterval(timer);};
 },[identity,session,executor,browserOwner]);
 const current=view.identity===identity?view:{identity,frame:null,managed:false,error:"",busy:false};
 async function send(action:FocusAction,duration:number|null=null,onAccepted?:(sessionId:string)=>void){
  const handle=holder.current,frame=handle.last;if(handle.identity!==identity||!handle.active||!frame||current.busy||current.error||handle.locked)throw new UiError("최신 실행 상태를 확인한 뒤 조작하세요.");
  handle.locked=true;setView(old=>({...old,busy:true}));
  let submitted:FocusView|undefined;
  try{
   let authorized=frame;
   if(action==="END"&&session&&executor&&browserOwner){
    await drainBrowserFocusAccess(browserOwner,executor,session);
    if(holder.current!==handle||!handle.active)return;
   }
   // The server's five-second deadline starts at the read, before the click
   // reaches the worker. Acquire it immediately before submitting an END.
   if(action==="END"&&session&&executor){
    const fresh=await readFocusControl(session,executor);
    if(holder.current!==handle||!handle.active)return;
    if(!fresh||!sameControlScope(frame,fresh)||fresh.context.version!==frame.context.version||
       fresh.state.operation_id!==frame.state.operation_id||fresh.state.state!==frame.state.state||
       handle.last?.context.version!==frame.context.version)
     throw new UiError("집중 세션 상태가 바뀌었어요. 상태를 다시 확인한 뒤 종료해 주세요.");
    authorized=fresh;
   }
   const command=focusControlWrite(authorized,action,duration);
   submitted=authorized;handle.sentVersion=authorized.context.version;
   const accepted=await command.send(); // only a subsequent correlated GET updates actual state
   if(holder.current===handle&&handle.active){
    handle.pending=accepted.operation_id;onAccepted?.(accepted.focus_ref.session_id);
    wake(handle,action,accepted.operation_id);
   }
  }catch(error){
   // A retired request cannot escape to a current parent's global authentication handler.
   // Its remote command is not cancelled/retried; Server/Core obligations remain unchanged.
   if(holder.current===handle&&handle.active){
    if(error instanceof ApiError&&error.status===401)handle.active=false;
    else if(submitted)handle.failedDeadline=Date.parse(submitted.context.execute_before);
    else handle.locked=false;
    setView(old=>({...old,busy:handle.active&&handle.locked,error:message(error)}));throw error;
   }
  }
 }
 function recheck(){
  const handle=holder.current;
  return handle.active&&handle.identity===identity&&handle.recheck?handle.recheck():Promise.resolve();
 }
 return {...current,send,recheck};
}
