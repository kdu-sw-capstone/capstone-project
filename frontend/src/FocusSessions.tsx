import {readSessionGoal,readSessionGoalDraft,saveSessionGoal,saveSessionGoalDraft,storeFocusItem,SESSION_GOAL_LENGTH} from "./sessionGoalStorage";
import FocusList from "./FocusList";
import type {BrowserAccountState} from "./useBrowserAccount";
import {memberTransitionContracts} from "./memberTransitionContracts";
import {receiveCountdown,remainingAt,MAX_ESTIMATE_MS,type CountdownAnchor} from "./sessionCountdown";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {ApiError, message, request, UiError } from "./api";
import {readExtensionInstallations} from "./extensionInstallationRead";
import { acceptWebFocus, browserAccountStatus, browserFocusCadence, browserFocusState, connectExecution, executionBridgeConfigured, wakeExecution, wakeBrowserFocus, type FocusCadence, type WebFocusReceipt } from "./executionWake";
import SessionNote from "./SessionNote";
import DailyFocusGoal from "./DailyFocusGoal";
import "./focus-entry-flows.css";
import {useCadenceControl} from "./useCadenceControl";
import {canEndFocus, focusControlLabel} from "./cadenceControlApi";
import CadenceSettingsSummary,{type CadenceStartSettings} from "./CadenceSettingsSummary";
import { allPages, clockTime, dateTime, DateFields, formatFinishedTime, Kpi, label, seoulDay, SiteMark, useWork, type Access, type Page, type Session } from "./FocusShared";

const timerMinutesKey = (owner?:string) => "focurve.timer.minutes:" + (owner ?? "guest");
function readTimerMinutes(owner?:string) {
  try {
    const saved = localStorage.getItem(timerMinutesKey(owner));
    if (saved && /^\d+$/.test(saved) && Number(saved) >= 1 && Number(saved) <= 180) return saved;
  } catch { /* The current session can still use an in-memory value. */ }
  return "30";
}

const noteDraftKey=(owner:string)=>"focurve.note.draft:"+owner;
function readNoteDraft(owner?:string){
  try {return owner?localStorage.getItem(noteDraftKey(owner))??"":"";}
  catch {return "";}
}

export default function FocusSessions({owner,browserAccount,history: _history,settings,cadenceSettings=settings,openConnection,visible=true}: {browserAccount?:BrowserAccountState;navigation?:number;owner?:string;history?:()=>void;settings:()=>void;cadenceSettings?:()=>void;openConnection?:()=>void;records:(id:string,from:string,to:string)=>void;visible?:boolean}) {
  const work=useWork(); const [minutes,setMinutes]=useState(()=>readTimerMinutes(owner)),[executor,setExecutor]=useState("");
  const cadenceStartSettings=useRef<CadenceStartSettings|null>(null);
  const [cadenceReady,setCadenceReady]=useState(false);
  const refreshGeneration=useRef(0),refreshing=useRef(false),editing=useRef(false);
  const [refreshError,setRefreshError]=useState("");
  const [installationError,setInstallationError]=useState("");
  const [installationsReady,setInstallationsReady]=useState(false);
  const installationRead=useRef<AbortController|null>(null);
  const installationsChecked=useRef(false);
  editing.current=work.busy;
  useEffect(()=>setMinutes(readTimerMinutes(owner)),[owner]);
  const [current,setCurrent]=useState<Session|null>(null),[selected,setSelected]=useState<Session|null>(null);
  const [finished,setFinished]=useState<Session|null>(null);
  const [installations,setInstallations]=useState<{executor_id:string}[]>([]),[loaded,setLoaded]=useState(false),[fresh,setFresh]=useState(false),[now,setNow]=useState(performance.now());
  const countdown=useRef<CountdownAnchor|null>(null);
  const [resetSession,setResetSession]=useState<string|null>(null);
  useEffect(()=>{if(!visible)setResetSession(null);},[visible]);
  const [pauseSession,setPauseSession]=useState<string|null>(null);
  const [restDialog,setRestDialog]=useState<"CANCEL"|"REST_PAUSE"|null>(null);
  const resetRequested=useRef<string|null>(null);
  const [action,setAction]=useState("");
  const draftSession=useRef<{owner?:string;id:string;saved:string}|null>(null);
  const [goalDraft,setGoalDraft]=useState(()=>readSessionGoalDraft(owner));
  const [goalSaved,setGoalSaved]=useState(false),[goalError,setGoalError]=useState(false);
  useEffect(()=>{setGoalDraft(readSessionGoalDraft(owner));setGoalSaved(false);setGoalError(false);},[owner]);
  const key=useRef(crypto.randomUUID()),previous=useRef<string|null>(null),local=useRef<string|null>(null);
  const syncFocusMinutes=useCallback((saved:string|null)=>setMinutes(saved??readTimerMinutes(owner)),[owner]);
  const checkedLinks=useRef<string|null>(null);
  const [localExecutor,setLocalExecutor]=useState<string|null>(null);
  const browserOwner=browserAccount==="linked"?owner:undefined;
  const requiresLocalChrome=Boolean(owner&&browserAccount!==undefined&&executionBridgeConfigured());
  const browserNeedsConnection=requiresLocalChrome&&!browserOwner;
  const [sequenceSnapshot,setSequenceSnapshot]=useState<{owner:string;executor:string;observedSession?:string;value:FocusCadence|null}|null>(null);
  const sequenceMatches=sequenceSnapshot!==null&&sequenceSnapshot.owner===owner&&
    browserAccount!=="unlinked"&&(!browserOwner||!localExecutor||sequenceSnapshot.executor===localExecutor)&&
    (!current?.executor_id||sequenceSnapshot.executor===current.executor_id);
  const sequence=sequenceMatches?sequenceSnapshot.value:null;
  const canControlSequence=!!browserOwner&&!!localExecutor&&sequenceMatches;
  const lastSequenceRead=useRef<FocusCadence|null>(null),currentSessionId=useRef<string|undefined>(undefined);
  const [endingReport,setEndingReport]=useState<{owner:string;executor:string;session:string;until:number}|null>(null);
  const lastFocusSession=useRef<{owner?:string;id:string}|null>(null);
  currentSessionId.current=current?.session_id;
  useLayoutEffect(()=>{
    if(current)lastFocusSession.current={owner,id:current.session_id};
  },[owner,current?.session_id]);
  const timerRingHistory=useRef<TimerRingFrame|null>(null);
  useEffect(()=>{
    let live=true,reading=false;
    lastSequenceRead.current=null;
    if(!browserOwner||!localExecutor)return;
    async function read(){
      if(reading)return;
      reading=true;
      const observedSession=currentSessionId.current;
      try{
        const value=await browserFocusCadence(browserOwner!,localExecutor!);
        if(!live)return;
        // A retained cadence snapshot can outlive the worker. Only a fresh reply may suppress a manual END.
        setEndingReport(value?.phase==="ENDING"&&value.session_id
          ? {owner:browserOwner!,executor:localExecutor!,session:value.session_id,until:performance.now()+5000}
          : null);
        if(value===undefined)return;
        const last=lastSequenceRead.current;
        lastSequenceRead.current=value;
        setSequenceSnapshot(snapshot=>{
          if(value===null&&snapshot&&snapshot.owner===browserOwner&&snapshot.executor===localExecutor&&
            snapshot.value?.session_id&&snapshot.value.session_id===currentSessionId.current&&
            ["FOCUS","PAUSED","ENDING"].includes(snapshot.value.phase))return snapshot;
          return {owner:browserOwner!,executor:localExecutor!,observedSession,value};
        });
        if(last?.phase!==value?.phase||last?.session_id!==value?.session_id||
          (value?.phase==="FOCUS"&&value.session_id&&value.session_id!==currentSessionId.current))void refresh();
      }
      finally{reading=false;}
    }
    void read();
    const interval=setInterval(()=>{void read();},1000);
    return()=>{live=false;clearInterval(interval);};
  },[browserOwner,localExecutor]);
  useEffect(()=>{
    if(browserAccount==="unlinked")setSequenceSnapshot(null);
  },[browserAccount]);
  const [canStartInBrowser,setCanStartInBrowser]=useState(false);
  const [repeatCapability,setRepeatCapability]=useState<{owner:string;executor:string;mode:"basic"|"coordinated"}>();
  const repeatMode=repeatCapability?.owner===browserOwner&&repeatCapability?.executor===localExecutor?repeatCapability?.mode:undefined;
  const cadenceLoading=repeatMode==="coordinated"&&!cadenceReady;
  const browserTimerPending=browserNeedsConnection||Boolean(browserOwner&&(!localExecutor||!canStartInBrowser));
  const webReceipt=useRef<WebFocusReceipt|null>(null);
  const receiptInFlight=useRef(false);
  function remember(receipt:WebFocusReceipt) {
    webReceipt.current=receipt;
    try{sessionStorage.setItem("focurve.focus.receipt."+receipt.owner_user_id, JSON.stringify(receipt));}catch{/* In-memory delivery still works. */}
  }
  async function deliver(receipt:WebFocusReceipt) {
    if(receiptInFlight.current)return false;
    receiptInFlight.current=true;
    try {
      if(!await acceptWebFocus(receipt))return false;
      if(webReceipt.current===receipt) webReceipt.current=null;
      try{
        const key="focurve.focus.receipt."+receipt.owner_user_id;
        if(sessionStorage.getItem(key)===JSON.stringify(receipt))sessionStorage.removeItem(key);
      }catch{/* The server request remains idempotent. */}
      return true;
    } finally {receiptInFlight.current=false;}
  }
  function resumeReceipt(s:Session|null) {
    if(!browserOwner||!s||s.execution_mode==="COORDINATED")return;
    const pending=s.basic_focus_transition;
    const expected=s.execution_status==="STARTING"?"START":s.execution_status==="ENDING"?"END":pending?.status==="PENDING"?pending.action:null;
    if(!expected)return;
    let saved=webReceipt.current;
    if(!saved)try{saved=JSON.parse(sessionStorage.getItem("focurve.focus.receipt."+browserOwner)??"null");}catch{return;}
    if(saved?.owner_user_id!==browserOwner||saved.executor_id!==s.executor_id||saved.session_id!==s.session_id||
       saved.action!==expected||pending?.action===expected&&pending.command_id!==saved.operation_id)return;
    webReceipt.current=saved;
    void deliver(saved);
  }
  async function transitionBasicFocus(){
    if(!browserOwner||!current?.executor_id||!current.basic_focus_transition_supported||!canTransitionBasic)return;
    const browser=await browserFocusState(browserOwner);
    if(browser?.executor!==current.executor_id||browser.session!==current.session_id||
       currentSessionId.current!==current.session_id){
      void refresh();
      throw new UiError("현재 Chrome에서 이 집중 세션을 확인할 수 없습니다. 확장 연결을 확인해 주세요.");
    }
    const action=current.execution_status==="PAUSED"?"RESUME":"PAUSE";
    refreshGeneration.current++;
    const requestKey=crypto.randomUUID();
    const command=await request<{command_id:string}>(`/sessions/${current.session_id}/${action.toLowerCase()}`,"POST",{},{key:requestKey});
    const receipt:WebFocusReceipt={action,executor_id:current.executor_id,owner_user_id:browserOwner,
      session_id:current.session_id,operation_id:command.command_id,request_key:requestKey};
    remember(receipt);
    setCurrent(value=>value?.session_id===receipt.session_id?{...value,basic_focus_transition:{command_id:command.command_id,action,status:"PENDING"}}:value);
    await deliver(receipt);
    await load();
  }
  const managedSession=current?.execution_mode==="COORDINATED"?current:null;
  const cadence=useCadenceControl(managedSession?.session_id,managedSession?.executor_id,
    managedSession&&localExecutor===managedSession.executor_id?browserOwner:undefined);
  async function refreshInstallations(s:Session|null){
    if(installationRead.current)return;
    const controller=installationRead.current=new AbortController();
    try {
      const links=await readExtensionInstallations(owner,installationsChecked.current?30_000:0,controller.signal);
      if(controller.signal.aborted)return;
      installationsChecked.current=true;
      const linkedIds=JSON.stringify([browserOwner,browserOwner?s?.execution_status:null,links.map(link=>link.executor_id).sort()]);
      if (checkedLinks.current!==linkedIds) {
        let canCache = true;
        if(browserOwner) {
          const info=links.length?await browserFocusState(browserOwner):null;
          const account=links.length&&!info?.executor?await browserAccountStatus(browserOwner):null;
          if(controller.signal.aborted)return;
          local.current=info?.executor??(account?.linked?account.executor_id:null);
          setCanStartInBrowser(info?.start===true);
          // The server may have closed the prior round while the worker is still
          // clearing that round. An idle negative result must be checked again.
          canCache = Boolean(s && s.execution_status !== "ENDED") || info?.start === true;
          const mode=info?.coordinatedStart?"coordinated":info?.basicRepeat?"basic":undefined;
          setRepeatCapability(mode&&local.current?{owner:browserOwner,executor:local.current,mode}:undefined);
        }else {
          const detected=links.length?await connectExecution():null;
          if(controller.signal.aborted)return;
          local.current=detected;
        }
        if(!links.length||local.current&&canCache)checkedLinks.current=linkedIds;
      }
      const detected=links.some(link=>link.executor_id===local.current)?local.current:null;
      setLocalExecutor(detected);
      setInstallations(links);
      setExecutor(old=>detected??(links.some(link=>link.executor_id===old)?old:links[0]?.executor_id??""));
      setInstallationsReady(true);
      setInstallationError("");
    } catch(error) {
      if(controller.signal.aborted)return;
      setInstallationsReady(false);
      setInstallationError(error instanceof ApiError&&error.status===429
        ?"확장 연결 확인 요청이 많아 잠시 후 다시 확인합니다." : message(error));
      if(error instanceof ApiError&&error.status===401)window.dispatchEvent(new Event("focurve:authentication-expired"));
    } finally {
      if(installationRead.current===controller)installationRead.current=null;
    }
  }
  async function load(){
    const generation=++refreshGeneration.current;
    const s=await request<Session|null>("/sessions/current");
    if(generation!==refreshGeneration.current)return;
    resumeReceipt(s);
    if(!s&&previous.current){
      const endedId=previous.current;
      const last=await request<Session>(`/sessions/${endedId}`);
      if(generation!==refreshGeneration.current)return;
      if(previous.current===endedId&&last.session_id===endedId){
        if(last.execution_status==="ENDED"){
          observeFinished(last);
        }else if(last.execution_status==="RELEASE_UNVERIFIED"){
          prepareNext();
        }else {
          setSelected(last);
          if(last.execution_status==="START_FAILED")previous.current=null;
        }
      }
    }
    if(s?.execution_status==="ENDED"){
      observeFinished(s);
    }else if(s){
      previous.current=s.session_id;
      setFinished(null);
    }
    setCurrent(s?.execution_status==="ENDED"?null:s);setLoaded(true);setFresh(true);
    void refreshInstallations(s);
  }
  async function refresh(){
    if(refreshing.current||editing.current)return;
    refreshing.current=true;
    try{await load();setRefreshError("");}
    catch(error){
      if(!editing.current){setFresh(false);setRefreshError(message(error));}
      if(error instanceof ApiError&&error.status===401)window.dispatchEvent(new Event("focurve:authentication-expired"));
    }
    finally{refreshing.current=false;}
  }
  function observeFinished(session:Session){
    resetRequested.current=null;
    setFinished(session);
    if(session.record_status==="PENDING"){
      previous.current=session.session_id;
      setSelected(null);
    }else prepareNext();
  }
  function prepareNext(){
    previous.current=null;
    setSelected(null);
    draftSession.current=null;
  }
  useEffect(()=>{
    setInstallationsReady(false);
    void refresh();
    const id=setInterval(()=>{void refresh();},5000);
    return()=>{
      refreshGeneration.current++;
      refreshing.current=false;
      installationRead.current?.abort();
      installationRead.current=null;
      installationsChecked.current=false;
      clearInterval(id);
    };
  },[owner,browserOwner]);
  useEffect(()=>{
    if(!visible)return;
    const update=()=>setNow(performance.now());
    update();
    const tick=setInterval(update,250);
    return()=>clearInterval(tick);
  },[visible]);
  useEffect(()=>{
    const recheck=()=>{
      setNow(performance.now());
      checkedLinks.current=null;
      installationsChecked.current=false;
      void refresh();
    };
    window.addEventListener("focus",recheck);
    window.addEventListener("focurve:connection-changed",recheck);
    return ()=>{window.removeEventListener("focus",recheck);window.removeEventListener("focurve:connection-changed",recheck);};
  },[owner,browserOwner]);
  function chooseGoal(name:string) {
    if(!owner)return false;
    const text=name.trim();
    const saved=(!text||storeFocusItem(owner,seoulDay(),text))&&saveSessionGoalDraft(owner,text);
    setGoalError(!saved);
    if(saved)setGoalDraft(text);
    return saved;
  }
  function saveGoal(sessionId:string) {
    if(!owner)return;
    const saved=saveSessionGoal(owner,sessionId,goalDraft);
    setGoalError(!saved);
    if(saved){
      setGoalSaved(false);
      setGoalDraft(readSessionGoalDraft(owner));
    }
  }
  async function start(form:FormData) {
    if(browserNeedsConnection)throw new UiError("이 Chrome의 FoCurve 확장이 연결되면 집중을 시작할 수 있습니다.");
    // Refreshing the browser connection can remount the timer editor. Keep the
    // settings from the submitted render together with its request key.
    const saveCadence = cadenceStartSettings.current?.saveForStart;
    const duration=Number(form.get("minutes")),requestKey=key.current;
    if(!Number.isInteger(duration)||duration<1||duration>180)throw new UiError("집중 시간은 1~180분으로 입력해 주세요.");
    refreshGeneration.current++;
    setAction("현재 브라우저 연결 확인 중…");
    try {
      const browser=browserOwner?await browserFocusState(browserOwner):null;
      if(browserOwner&&!browser?.start) throw new UiError("이 브라우저의 집중 실행 준비를 확인하지 못했습니다.");
      const detected=browserOwner?browser?.executor:await connectExecution();
      if (executionBridgeConfigured() && !detected) throw new UiError("이 브라우저의 집중 실행 준비를 확인하지 못했습니다.");
      const target=detected??executor;
      const links=await readExtensionInstallations(owner).catch((error:unknown)=>{
        if(error instanceof ApiError&&error.status===429)setInstallationsReady(false);
        throw error;
      });
      if(!links.some(link=>link.executor_id===target))
        throw new UiError("현재 실행 설치가 이 Web 계정에 연결되어 있지 않습니다. 연결 상태를 확인해 주세요.");
      if(detected){local.current=detected;setLocalExecutor(detected);setExecutor(detected);}
      if(browser?.coordinatedStart&&!saveCadence)throw new UiError("타이머 설정을 먼저 불러와야 합니다.");
      const basicCadence=await saveCadence?.(target,browser?.coordinatedStart===true,browser?.basicRepeat===true,form);
      setAction("집중 시작 요청 중…");
      const result=await request<Session>("/sessions","POST",{executor_id:target,duration_minutes:duration,
        ...(browserOwner?{}:memberTransitionContracts())},{key:requestKey,webFocusMode:browserOwner?(browser?.coordinatedStart?"WEB_COORDINATED":"WEB_ONCE"):undefined});
      saveGoal(result.session_id);
      draftSession.current={owner,id:result.session_id,saved:readNoteDraft(owner)};
      setCurrent(result);previous.current=result.session_id;setSelected(null);setFinished(null);
      if(browserOwner){
        if(result.executor_id!==target||!result.operation_id)throw new UiError("시작 요청의 실행 정보를 확인하지 못했습니다.");
        if(browser?.coordinatedStart||result.execution_mode==="COORDINATED"){
          if(!browser?.coordinatedStart||result.execution_mode!=="COORDINATED")throw new UiError("집중 시작 방식이 달라 실행 상태를 확인하고 있습니다.");
          key.current=crypto.randomUUID();
          await wakeBrowserFocus(browserOwner,target,result.session_id,result.operation_id,"START");
          await load();return;
        }
        const receipt:WebFocusReceipt={action:"START",owner_user_id:browserOwner,executor_id:target,session_id:result.session_id,
          operation_id:result.operation_id,request_key:requestKey,minutes:duration,...(basicCadence??{})};
        remember(receipt);key.current=crypto.randomUUID();
        if(!await deliver(receipt))throw new UiError("시작 요청을 접수했습니다. 브라우저 적용을 확인하고 있습니다.");
      }else {void wakeExecution(target);key.current=crypto.randomUUID();}
      await load();
    } finally { setAction(""); }
  }
  async function end() {
    if (!current) return;
    refreshGeneration.current++;
    setAction("집중 종료 요청 중…");
    try {
      let sendReceipt=Boolean(browserOwner);
      if(browserOwner){
        const browser=await browserFocusState(browserOwner);
        sendReceipt=Boolean(browser?.end&&browser.executor===current.executor_id&&browser.session===current.session_id);
        if(!sendReceipt&&!canRequestOriginalRelease)
          throw new UiError("현재 브라우저에서 종료할 집중 세션을 확인하지 못했습니다.");
      }
      const requestKey=key.current;
      const result=await request<Session>(`/sessions/${current.session_id}/end`,"POST",{},{key:requestKey});
      setCurrent(result);
      if(browserOwner){
        if(!result.operation_id||!result.executor_id||result.session_id!==current.session_id||result.executor_id!==current.executor_id)
          throw new UiError("종료 요청의 실행 정보를 확인하지 못했습니다.");
        if(!sendReceipt){
          // The member API queues release for the original installation. Only it can confirm the effect.
          key.current=crypto.randomUUID();
          return;
        }
        const receipt:WebFocusReceipt={action:"END",owner_user_id:browserOwner,executor_id:result.executor_id,session_id:result.session_id,
          operation_id:result.operation_id,request_key:requestKey};
        remember(receipt);key.current=crypto.randomUUID();
        // Keep polling the authoritative session while the browser reply is pending.
        void deliver(receipt);
      }else {void wakeExecution(result.executor_id??current.executor_id??executor);key.current=crypto.randomUUID();}
    } finally { setAction(""); }
  }
  // Only transition states poll rapidly; stable sessions retain the five-second backup.
  useEffect(()=>{
    if (!current || !(["STARTING","ENDING"].includes(current.execution_status)||current.basic_focus_transition?.status==="PENDING")) return;
    const id=setInterval(()=>{void refresh();},1000);
    return ()=>clearInterval(id);
  },[current?.execution_status,current?.basic_focus_transition?.status]);
  const coordinated=cadence.managed?cadence.frame:null;
  const session=current??selected, status=coordinated?.state.state??session?.execution_status??"READY", ended=status==="ENDED", failed=status==="START_FAILED", ready=!session;
  useLayoutEffect(()=>{
    const mono=performance.now();
    const state=coordinated?.state;
    const sample=session&&state?{...session,execution_status:state.state,remaining_ms:state.remaining_ms,
      planned_end_at:state.operation_id===session.operation_id?session.planned_end_at:null}:session;
    countdown.current=sample?receiveCountdown(countdown.current,sample,mono,Date.now()):null;
    setNow(mono);
  },[session,coordinated]);
  const title=coordinated?focusControlLabel(coordinated.state.state):failed?"집중을 시작하지 못했어요":ready?"집중 세션 준비":ended?(session?.end_reason==="TIME_EXPIRED"?"목표 시간을 채웠어요":session?.end_reason==="MANUAL"?"이번 집중을 직접 종료했어요":"이번 집중을 마쳤어요"):status==="RUNNING"?"집중 세션 진행":"집중 세션 확인";
  // A countdown is a display estimate, never evidence of application or release.
  const anchor=countdown.current;
  const remaining=anchor&&anchor.id===session?.session_id&&anchor.status===status?remainingAt(anchor,now):Math.max(0,(session?.duration_minutes??(Number(minutes)||0))*60000-(session?.active_duration_ms??0));
  const timerStale=status==='RUNNING'&&anchor&&now-anchor.received>=MAX_ESTIMATE_MS;
  const shown=coordinated&&status!=="RUNNING"?coordinated.state.remaining_ms:remaining;
  const seconds=Math.ceil(shown/1000);
  const timer=[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(value=>String(value).padStart(2,"0"));
  useEffect(()=>{
    if(ended)void refresh();
  },[ended]);
  const stableCoordinated=Boolean(coordinated&&["RUNNING","PAUSED","ENDED"].includes(status));
  const displayTimer=timer.join(":");
  const showRing=Boolean(session)&&["STARTING","RUNNING","PAUSING","PAUSED","RESUMING","ENDING","UNKNOWN"].includes(status);
  const expiredFocus=coordinated?.state.state==="UNKNOWN"&&coordinated.state.last_error_code==="FOCUS_COMMAND_EXPIRED";
  const releaseObservation=expiredFocus?coordinated?.context.release_observation:undefined;
  const endNotice=releaseObservation==="RECEIVED"?"서버가 Chrome의 제한 해제 기록을 받았어요. 세션 종료는 아직 확정되지 않았어요."
    :releaseObservation==="AWAITING"?"서버가 아직 Chrome의 복구용 제한 해제 기록을 받지 못했어요.":null;
  const waitingForEnd=releaseObservation==="RECEIVED"||Boolean(expiredFocus&&endingReport&&browserOwner===endingReport.owner&&
    localExecutor===endingReport.executor&&current?.executor_id===endingReport.executor&&
    current.session_id===endingReport.session&&now<endingReport.until);
  useEffect(()=>{
    if(waitingForEnd)setResetSession(null);
  },[waitingForEnd]);
  const basicPending=current?.basic_focus_transition;
  const waitingForSessionChrome=Boolean(requiresLocalChrome&&current?.executor_id&&
    (browserNeedsConnection||current.executor_id!==localExecutor));
  const timedOutOnDisconnectedChrome=waitingForSessionChrome&&status==="RUNNING"&&
    shown===0&&!!current?.planned_end_at&&Date.parse(current.planned_end_at)<=Date.now();
  const canTransitionBasic=Boolean(browserOwner&&current?.basic_focus_transition_supported&&current.executor_id===localExecutor&&
    fresh&&installationsReady&&!work.busy&&!basicPending&&["RUNNING","PAUSED"].includes(status));
  const canPause=Boolean(current&&!waitingForSessionChrome&&status==="RUNNING"&&(cadence.managed
    ? !cadence.busy&&!cadence.error&&!work.busy
    : canTransitionBasic));
  useEffect(()=>{
    if(pauseSession&&(!canPause||pauseSession!==current?.session_id))setPauseSession(null);
  },[pauseSession,canPause,current?.session_id]);
  useEffect(()=>{
    const phase=sequence?.phase;
    if(restDialog&&(current||!phase||!["REST","REST_PAUSED","WAIT_NEXT"].includes(phase)||
      (restDialog==="REST_PAUSE"&&phase!=="REST")))setRestDialog(null);
  },[restDialog,sequence?.phase,current]);
  function confirmPause(){
    if(!canPause||!pauseSession||pauseSession!==current?.session_id)return;
    setPauseSession(null);
    void work.run(()=>cadence.managed?cadence.send("PAUSE"):transitionBasicFocus());
  }
  const basicTransitionLabel=basicPending && `${basicPending.action==="PAUSE"?"일시정지":"재개"} ${basicPending.status==="UNCONFIRMED"?"적용 결과 미확인":"적용 확인 중…"}`;
  const ending=ended||status==="ENDING"||Boolean(resetRequested.current&&(work.busy||cadence.busy));
  const lastFocusId=lastFocusSession.current?.owner===owner?lastFocusSession.current?.id:undefined;
  const endingRound=!resetRequested.current&&!!sequence&&sequence.index<sequence.cycles&&
    (ending&&sequence.phase==="ENDING"||sequence.phase==="FOCUS"&&status==="ENDING"&&shown===0||
      !current&&["FOCUS","ENDING"].includes(sequence.phase));
  const breakSequence=sequence&&(
    (!current||current.execution_mode==="COORDINATED")&&
      ["REST","REST_PAUSED","WAIT_NEXT","STARTING_NEXT"].includes(sequence.phase)||
    sequence.phase==="FOCUS"&&sequence.index>1&&!!sequence.session_id&&
      ((current?.session_id??lastFocusId)!==sequence.session_id||status==="STARTING")
  )?sequence:null;
  const timerOnly=showRing||ending||endingRound||!!breakSequence;
  const showTimerGoals=!!owner&&(timerOnly||!!sequence);
  useLayoutEffect(()=>{
    if(ready&&!sequence)timerRingHistory.current=null;
  },[owner,ready,sequence]);
  const sequenceGoal=readSessionGoal(owner,sequence?.goal_session_id);
  const sessionGoal=readSessionGoal(owner,session?.session_id??coordinated?.state.focus_ref.session_id);
  const sequenceOwnsView=!!sequence&&(!current||!!breakSequence||current.session_id===sequence.session_id);
  const activeGoal=sequenceOwnsView&&(breakSequence||sessionGoal===undefined)&&sequenceGoal!==undefined?sequenceGoal:sessionGoal;
  useEffect(()=>{
    if(owner&&current&&localExecutor===current.executor_id&&current.session_id===sequence?.session_id&&
      sequence.index>1&&sequenceGoal!==undefined&&readSessionGoal(owner,current.session_id)===undefined){
      saveSessionGoal(owner,current.session_id,sequenceGoal??"");
    }
  },[owner,current,localExecutor,sequence?.session_id,sequence?.index,sequenceGoal]);
  const durationMs=(session?.duration_minutes??0)*60000;
  const elapsedRatio=durationMs>0?Math.max(0,Math.min(1,1-shown/durationMs)):0;
  const focusSequence=current&&sequence?.session_id===current.session_id&&["FOCUS","PAUSED","ENDING"].includes(sequence.phase)?sequence:null;
  const awaitingRounds=!!current&&!!browserOwner&&(!localExecutor||current.executor_id===localExecutor)&&!focusSequence&&
    !(sequenceMatches&&sequenceSnapshot?.observedSession===current.session_id&&sequenceSnapshot.value===null);
  const timerCaption=ended?"이번 집중을 마쳤어요":status==="RUNNING"?"집중 중":status==="PAUSED"?"일시정지":coordinated?focusControlLabel(coordinated.state.state):ready?"시작 준비":label(status);
  const canRequestOriginalRelease=Boolean(browserOwner&&fresh&&installationsReady&&current?.owner_user_id===browserOwner
    &&current?.origin==="MEMBER"&&current.source==="MANUAL"&&current.executor_id&&current.execution_mode==null
    &&current.execution_status==="RUNNING"&&!current.basic_focus_transition&&current.started_at
    &&current.duration_minutes>0&&current.duration_minutes<=180
    &&Date.parse(current.started_at)+current.duration_minutes*60000<=Date.now()
    &&(!current.planned_end_at||Date.parse(current.planned_end_at)<=Date.now()));
  // The control GET supplies a deadline five seconds after server time.
  // Compare with the original plan there so a fast local clock cannot expose END early.
  const canRequestCoordinatedRelease=Boolean(browserOwner&&localExecutor&&waitingForSessionChrome&&fresh&&installationsReady
    &&managedSession&&managedSession.owner_user_id===browserOwner&&managedSession.origin==="MEMBER"&&managedSession.source==="MANUAL"
    &&managedSession.execution_status==="RUNNING"&&managedSession.planned_end_at&&coordinated?.state.state==="RUNNING"
    &&coordinated.context.executor_id===managedSession.executor_id&&coordinated.state.focus_ref.session_id===managedSession.session_id
    &&Date.parse(managedSession.planned_end_at)<=Date.parse(coordinated.context.execute_before)-5000);
  const showEndRequest=expiredFocus||canRequestCoordinatedRelease;
  const elapsedTimerCaption=canRequestCoordinatedRelease?"설정한 집중 시간이 지났어요":timedOutOnDisconnectedChrome?"종료 확인 대기":null;
  const canReset=Boolean(current)&&(!waitingForSessionChrome||canRequestOriginalRelease||canRequestCoordinatedRelease)&&!waitingForEnd&&!work.busy&&(cadence.managed
    ? Boolean(coordinated&&canEndFocus(coordinated.state))&&!cadence.busy&&!cadence.error
    : current?.execution_mode!=="COORDINATED"&&fresh&&installationsReady&&!["STARTING","ENDING","ENDED","START_FAILED"].includes(status));
  function confirmReset() {
    if(!current||current.session_id!==resetSession||!canReset)return;
    resetRequested.current=current.session_id;
    setResetSession(null);
    void work.run(async()=>{
      try {
        if(cadence.managed)await cadence.send("END");
        else await end();
      } catch(error) {
        if(webReceipt.current?.action!=="END"||webReceipt.current.session_id!==resetSession)resetRequested.current=null;
        throw error;
      }
    });
  }
  async function changeSequence(action:"CANCEL"|"REST_PAUSE"|"REST_RESUME"){
    if(!canControlSequence||!browserOwner||!localExecutor)return;
    const value=await browserFocusCadence(browserOwner,localExecutor,action);
    if(value===undefined)throw new UiError("Chrome에서 반복 집중 상태를 확인하지 못했습니다.");
    setSequenceSnapshot({owner:browserOwner,executor:localExecutor,value});
    await load();
  }
  const restPaused=breakSequence?.phase==="REST_PAUSED";
  const resting=breakSequence?.phase==="REST"||restPaused;
  const noteSessionId=resting?breakSequence?.session_id:
    ["RUNNING","PAUSING","PAUSED","RESUMING","ENDING"].includes(status)?current?.session_id:undefined;
  const noteDraft=draftSession.current?.id===noteSessionId&&draftSession.current?.owner===owner
    ?draftSession.current?.saved:undefined;
  function clearSavedLegacyDraft(){
    if(!owner||!noteDraft||noteDraft!==readNoteDraft(owner))return;
    try {localStorage.removeItem(noteDraftKey(owner));}
    catch { /* The session note is already saved on the server. */ }
  }
  const restRemaining=breakSequence&&resting?Math.max(0,restPaused?breakSequence.rest_remaining_ms??0:(breakSequence.due_at??Date.now())-Date.now()):0;
  const startedAt=Date.parse(current?.started_at??"");
  const recordedRunMs=Math.max(current?.active_duration_ms??0,coordinated?.state.confirmed_ms??0);
  const activeDeadline=anchor?anchor.wall+anchor.remaining:0;
  const runningGoal=showTimerGoals&&current&&fresh&&!breakSequence&&!basicPending&&status==="RUNNING"&&
    anchor?.id===current.session_id&&anchor.status===status
    ? {from:Math.max(Number.isFinite(startedAt)?startedAt:0,activeDeadline-durationMs+recordedRunMs),
       until:activeDeadline-remaining}
    : null;
  const restProgress=breakSequence?1-restRemaining/(breakSequence.rest_minutes*60000):0;
  const timerAdvancing=breakSequence?resting&&!restPaused&&restRemaining>0:status==="RUNNING"&&!timerStale&&!timedOutOnDisconnectedChrome;
  const restSeconds=Math.ceil(restRemaining/1000);
  const restTime=[Math.floor(restSeconds/3600),Math.floor(restSeconds/60)%60,restSeconds%60].map(n=>String(n).padStart(2,"0")).join(":");
  const showClock=!!breakSequence||endingRound||showRing&&!ending;
  const policyCaption=breakSequence
    ?resting&&restRemaining>0?"집중 전용 제한 해제 · 상시 차단 유지":"다음 집중으로 전환 중"
    :endingRound?"휴식으로 전환 중":timedOutOnDisconnectedChrome?"집중 시간이 지났어요. 시작한 Chrome의 제한 해제를 확인해야 새로 시작할 수 있어요."
    :status==="RUNNING"?"집중 정책 적용 중":status==="PAUSED"?"집중 전용 제한 해제 · 상시 차단 유지":null;
  function renderBreakControls(sequence:FocusCadence){
    return <>
        <div className="timer-controls"><div className="session-actions">
          <button disabled={!canControlSequence||work.busy||(!resting&&sequence.phase!=="WAIT_NEXT")} onClick={()=>setRestDialog("CANCEL")}>초기화</button>
          <button className="primary" disabled={!canControlSequence||work.busy||(!restPaused&&restRemaining<=0)} onClick={()=>{
            if(restPaused)void work.run(()=>changeSequence("REST_RESUME"));else setRestDialog("REST_PAUSE");
          }}>{restPaused?"재개":"일시정지"}</button>
        </div></div>
      {restDialog&&<FocusConfirmDialog rest pause={restDialog==="REST_PAUSE"} close={()=>setRestDialog(null)}
        disabled={!canControlSequence||work.busy||(restDialog==="REST_PAUSE"&&(sequence.phase!=="REST"||restRemaining<=0))||
          (restDialog==="CANCEL"&&!resting&&sequence.phase!=="WAIT_NEXT")} confirm={()=>{
          const action=restDialog;setRestDialog(null);void work.run(()=>changeSequence(action));
        }}/>}
    </>;
  }
  return <section className={`page focus-session focus-compact ${ready&&!timerOnly?"is-ready":"has-session"} ${ended&&!breakSequence?"is-finished":""}${timerOnly?" is-timer-only":""}`} aria-busy={!loaded}>
    <header className="focus-heading"><h3>집중 세션</h3><span className="sr-only">{title}</span>{!timerOnly&&<p>{ready?"정해진 시간 동안 집중하고, 집중 세션용으로 설정한 사이트 제한을 적용하는 모드입니다. 반복 집중을 설정하면 휴식을 사이에 두고 여러 번 진행할 수 있어요.":ended?"집중 결과":"집중 진행 상태"}</p>}</header>
    {(work.error||refreshError||installationError)&&<p className="focus-global-error" role="alert">{work.error||refreshError||installationError}</p>}
    {waitingForSessionChrome&&<div className="focus-global-error">
      <p role="status">
      {canRequestCoordinatedRelease
        ?"집중 시간이 지났어요. 여기서 세션을 시작한 Chrome에 종료를 요청할 수 있어요. 그 Chrome이 제한 해제를 확인하면 세션이 종료됩니다."
        :status==="ENDING"&&cadence.managed
        ?"종료 요청이 접수됐어요. 세션을 시작한 Chrome의 제한 해제 확인을 기다리고 있어요."
        :expiredFocus
        ?"세션을 시작한 Chrome 확장의 연결을 확인하면 종료를 요청할 수 있어요. 그 Chrome에서 FoCurve를 열어 주세요."
        :localExecutor&&current?.executor_id!==localExecutor&&!browserNeedsConnection
        ?"이 집중 세션은 다른 Chrome 설치에서 시작됐습니다. 해당 Chrome에서 세션을 조작할 수 있습니다."
        :"이 세션을 시작한 Chrome 확장의 연결을 확인할 수 없습니다. 세션을 시작한 Chrome에서 FoCurve를 열어 주세요."}
      </p>
      {current?.executor_id&&<p>세션을 시작한 Chrome 설치 ID 끝자리 <strong>{current.executor_id.slice(-8)}</strong></p>}
      {openConnection&&<button type="button" onClick={openConnection}>확장 연결 관리</button>}
      {(expiredFocus||timedOutOnDisconnectedChrome)&&!waitingForEnd&&<button type="button" disabled={work.busy} onClick={()=>{void work.run(async()=>{
        checkedLinks.current=null;
        await Promise.all([cadence.recheck(),load()]);
      });}}>연결 다시 확인</button>}
    </div>}
    {ready&&browserNeedsConnection&&<p role="status">이 Chrome의 FoCurve 확장이 연결되면 집중을 시작할 수 있습니다.</p>}
    {ready&&cadenceLoading&&<p role="status">휴식·반복 설정 확인 중</p>}
    {ready&&!cadence.managed&&!timerOnly&&<div className="focus-start-actions">
      <button type="submit" form="focus-timer-settings" className="primary" aria-label={action||"집중 시작"} disabled={!loaded||!fresh||!installationsReady||work.busy||!executor||browserTimerPending||cadenceLoading}>{action||"집중 시작"}</button>

    </div>}
    {coordinated?.context.start_allowed&&!timerOnly&&<div className="focus-start-actions"><button className="primary" disabled={cadence.busy||!!cadence.error||work.busy} onClick={()=>{void work.run(()=>cadence.send("START",Number(minutes),saveGoal));}}>집중 시작</button></div>}


    {owner&&(ready||coordinated?.context.start_allowed)&&!timerOnly&&<section className="card focus-session-goal-entry">
     <form className="focus-list-entry-form" onSubmit={event=>{event.preventDefault();setGoalSaved(chooseGoal(goalDraft));}}>
      <label htmlFor="focus-session-goal-name">이번 집중 목표</label>
      <div className="focus-session-goal-controls">
        <input id="focus-session-goal-name" value={goalDraft} maxLength={SESSION_GOAL_LENGTH} disabled={work.busy||cadence.busy} onChange={event=>{setGoalDraft(event.target.value);setGoalSaved(false);setGoalError(false);}} placeholder="예: 자료 조사 마무리"/>
        <button className="primary" type="submit" disabled={work.busy||cadence.busy}>목표 저장</button>
      </div>
      {goalSaved&&<small role="status">저장했어요.</small>}
     </form>
     <FocusList key={owner} owner={owner} selected={goalDraft.trim()} disabled={work.busy||cadence.busy} onSelect={name=>{
       setGoalSaved(false);chooseGoal(name);
     }}/>
    </section>}
    {goalError&&<p role="alert">이 브라우저에 이번 집중 목표를 저장하지 못했습니다.</p>}

    <div className="focus-columns">
      <section className={`focus-card timer-card${showRing||breakSequence||endingRound?" focus-ring-card":""}`} aria-label={breakSequence?"반복 집중":"집중 타이머"}>
        {showTimerGoals&&<TimerGoal goal={activeGoal}/>}
        {!breakSequence&&<h4>{elapsedTimerCaption??(coordinated?focusControlLabel(coordinated.state.state):failed?"시작 실패 · 정책 정리 완료":ready?"타이머 설정":ended?"이번 집중을 마쳤어요":status==="RUNNING"?"지금, 집중을 이어가고 있어요":"확장 프로그램의 결과를 확인하고 있어요")}</h4>}
        {(breakSequence||showClock&&status!=="UNKNOWN")&&<TimerCycle
          sequence={breakSequence?.phase==="FOCUS"?{...breakSequence,index:breakSequence.index-1}:breakSequence??focusSequence??(endingRound?sequence:null)}
          progress={breakSequence?restProgress:endingRound?1:elapsedRatio}
          focusMinutes={breakSequence?undefined:session?.duration_minutes}
          rest={!!breakSequence} advancing={timerAdvancing} awaitingRounds={!breakSequence&&!endingRound&&awaitingRounds}
          caption={breakSequence?(restPaused?"휴식 일시정지":`${breakSequence.rest_minutes}분 동안 휴식`):
            elapsedTimerCaption??(status==="RUNNING"||endingRound?`${session?.duration_minutes??sequence?.focus_minutes??minutes}분 동안 집중`:
            session?.duration_minutes?`${session.duration_minutes}분 · ${timerCaption}`:timerCaption)}/>}
        <div className="focus-timer" data-execution-status={breakSequence?undefined:status}>
          {waitingForEnd?<div className="focus-end-result">
              <h4>종료 결과 미확인</h4>
              <p>{endNotice??"종료 요청 시간이 지났고, 서버가 아직 Chrome의 제한 해제를 확인하지 못했습니다."}</p>
              <button type="button" disabled={work.busy} onClick={()=>{void work.run(async()=>{
                checkedLinks.current=null;
                await Promise.all([cadence.recheck(),load()]);
              });}}>{work.busy?"조회 중…":"상태 다시 확인"}</button>
            </div>
            :showClock?<TimerClock time={breakSequence?restTime:endingRound?"00:00:00":status==="UNKNOWN"?"--:--:--":timer.join(":")}
             progress={breakSequence?restProgress:endingRound?1:status==="UNKNOWN"?0:elapsedRatio}
             phase={breakSequence?"REST":"FOCUS"} history={timerRingHistory} advancing={timerAdvancing}/>
            :ending?<div className="focus-ending-loader" role="status"><i aria-hidden="true"/>세션 종료 확인 중</div>
            :<>{timerCaption&&<span>{timerCaption}</span>}<strong>{displayTimer}</strong><small>{ready?"한 번에 하나씩, 나의 속도로":timerStale?"서버 확인 지연 · 시간 표시 대기":`설정 ${session?.duration_minutes??"—"}분`}</small></>}
        </div>
        {ready&&finished&&<p role="status" className="muted">{finished.record_status==="PENDING"?"기록 확인 중":finished.record_status==="COMPLETE"&&Number.isFinite(finished.active_duration_ms)&&finished.active_duration_ms>=0?<>직전 집중 시간 <strong>{formatFinishedTime(finished.active_duration_ms)}</strong></>:"직전 집중 기록을 확인하지 못했습니다."}</p>}
        {policyCaption&&showClock&&<p className="focus-policy-status" role="status">{policyCaption}</p>}
        {breakSequence?renderBreakControls(breakSequence):endingRound&&!showRing?
          <div className="timer-controls"><div className="session-actions">
            <button disabled>초기화</button><button className="primary" disabled>일시정지</button>
          </div></div>:<>
        {cadence.managed?<div className="timer-controls">{!showRing&&!ended&&<SessionContext session={session} status={status} ended={ended} goal={readSessionGoal(owner,session?.session_id??coordinated?.state.focus_ref.session_id)}/>}<div className="session-actions">
          {showRing&&!waitingForEnd&&<button disabled={!canReset} onClick={()=>setResetSession(current?.session_id??null)}>{showEndRequest?"종료 요청":"초기화"}</button>}
          {(["RUNNING","PAUSING"].includes(status)||endingRound)&&<button className="primary" disabled={!canPause} onClick={()=>setPauseSession(current?.session_id??null)}>{status==="PAUSING"?"일시정지 중…":"일시정지"}</button>}
          {["PAUSED","RESUMING"].includes(status)&&<button className="primary" aria-label="집중 재개" disabled={waitingForSessionChrome||status==="RESUMING"||cadence.busy||!!cadence.error||work.busy} onClick={()=>{void work.run(()=>cadence.send("RESUME"));}}>{status==="RESUMING"?"재개 중…":"재개"}</button>}
        </div>{expiredFocus&&!waitingForEnd&&<p role="status">{endNotice??(waitingForSessionChrome?"Chrome의 마지막 요청이 만료됐어요.":"Chrome의 마지막 요청이 만료됐어요. 세션이 계속 열려 있다면 종료를 요청하세요.")}</p>}
        {cadence.error&&<p role="alert">{cadence.error} · 기존 세션 제어로 전환하지 않습니다.</p>}
        {cadence.wakeNotice&&!waitingForEnd&&<p role="status">{cadence.wakeNotice}</p>}</div>:ready?<form id="focus-timer-settings" className="timer-controls" onSubmit={e=>{
          e.preventDefault();
          if(cadenceLoading||browserTimerPending)return;
          const form=new FormData(e.currentTarget);
          void work.run(()=>start(form));
        }}>
          <div className="focus-settings-grid">
            <CadenceSettingsSummary key={browserOwner?localExecutor??"":executor} executor={browserOwner?localExecutor??"":executor}
              settings={cadenceSettings} managed={cadence.managed} focusMinutes={minutes} disabled={work.busy||browserTimerPending}
              owner={browserOwner} visible={visible} repeatMode={repeatMode} onReadFocusMinutes={syncFocusMinutes}
              startSettingsRef={cadenceStartSettings} onStartReady={setCadenceReady} compact renderFocusInput={disabled=><label>
              <span>집중 시간<small>한 번에 집중할 시간입니다.</small></span>
              <span className="focus-setting-value"><input aria-label="집중 시간 (분)" name="minutes" disabled={disabled} type="number" min="1" max="180" step="1" required value={minutes} onChange={e=>{const input=e.currentTarget;
                setMinutes(input.value);key.current=crypto.randomUUID();
                if(input.validity.valid){
                  if(repeatMode==="coordinated")cadenceStartSettings.current?.rememberFocusMinutes(input.value);
                  else try{localStorage.setItem(timerMinutesKey(owner),input.value);}catch{/* Use the current value. */}
                }}}/><span aria-hidden="true">분</span></span>
            </label>}/>
          </div>
          {!localExecutor&&installations.length>1&&<label>실행 설치<select disabled={work.busy} aria-label="실행 설치" value={executor} onChange={e=>{setExecutor(e.target.value);key.current=crypto.randomUUID();}}>{installations.map(i=><option key={i.executor_id}>{i.executor_id}</option>)}</select></label>}
          {loaded&&fresh&&installationsReady&&!localExecutor&&browserAccount==="linked"&&<p role="status">확장 로그인 완료 · 집중 실행 준비 미확인</p>}
          {loaded&&fresh&&installationsReady&&!installations.length&&browserAccount!=="linked"&&<p role="status">이 브라우저의 집중 실행 준비를 확인하고 있습니다.</p>}

        </form>:<div className="timer-controls">{!showRing&&!ended&&<SessionContext session={session} status={status} ended={ended} goal={readSessionGoal(owner,session?.session_id??coordinated?.state.focus_ref.session_id)}/>}
          <div className="session-actions">{failed?<button className="primary" onClick={()=>prepareNext()}>다시 집중 준비</button>:ended?null:<><button disabled={!canReset} onClick={()=>setResetSession(current?.session_id??null)}>{action||"초기화"}</button><button className="primary" disabled={!canTransitionBasic} onClick={()=>{if(status==="PAUSED")void work.run(transitionBasicFocus);else setPauseSession(current?.session_id??null);}}>{status==="PAUSED"?"재개":"일시정지"}</button></>}</div>
          {timerStale&&<p className="muted" role="status">서버 확인 지연 · 시간 표시 대기</p>}
        </div>}
        <div className={ready&&!loaded&&!action&&!coordinated?"execution-message focus-preparing-status":"execution-message"} role="status" hidden={waitingForEnd||endingRound||!basicPending&&(ended&&!action||ready&&loaded&&installations.length>0&&!action||stableCoordinated&&!cadence.busy&&!cadence.error||ready&&loaded&&!installations.length&&!action)}>{coordinated?(cadence.error?"실행 결과 조회 미확인 · 조작 중지":cadence.busy?"요청 처리 대기 · 실제 결과 확인 전":focusControlLabel(coordinated.state.state)):basicTransitionLabel?basicTransitionLabel:action? action:!loaded?"세션과 연결 상태를 확인하고 있습니다.":status==="NATIVE_VERIFYING"?"문서 전환을 확인하고 있습니다. 확인 전에는 집중 진행을 확정하지 않습니다.":status==="EFFECT_VERIFYING"?"변경된 제한 대상을 확인하고 있습니다. 확인 전에는 집중 진행을 확정하지 않습니다.":status==="STARTING"?"확장 프로그램의 실제 적용 결과를 기다리고 있습니다. Chrome과 확장 프로그램을 열어 주세요.":status==="ENDING"?"정책 해제 결과를 기다리고 있습니다. 타이머가 0이 되어도 해제 확인 전에는 종료 완료가 아닙니다.":failed?"시작에 실패했지만 남은 정책의 해제는 확인했습니다. 연결·설정을 확인한 뒤 다시 준비할 수 있습니다.":status==="UNKNOWN"?"실행 결과가 미확인입니다. 신규 시작은 잠겨 있습니다. 확장 프로그램에서 복구 상태를 확인하거나 세션 종료로 해제를 요청하세요.":ended?`정책 해제 완료 · 기록 ${label(session?.record_status)}`:"설정 변경은 다음 세션부터 적용됩니다."}</div>
        </>}
        {showTimerGoals&&owner&&<DailyFocusGoal owner={owner} timerSummary runningFocus={runningGoal}/>}

      </section>

    </div>

    {visible&&resetSession&&resetSession===current?.session_id&&<FocusConfirmDialog close={()=>setResetSession(null)} confirm={confirmReset} disabled={!canReset} expired={showEndRequest}/>}
    {pauseSession&&pauseSession===current?.session_id&&canPause&&<FocusConfirmDialog pause close={()=>setPauseSession(null)} confirm={confirmPause} disabled={!canPause}/>}
    {owner&&<div className="focus-inline-goal" hidden={timerOnly}>
      <DailyFocusGoal owner={owner} editor compact simpleEditor openEditor/>
    </div>}
    {noteSessionId&&<section className="focus-inline-note" aria-label="집중 메모 편집">
      <div className="focus-inline-note-heading"><h4>집중 메모</h4></div>
      <SessionNote sessionId={noteSessionId} draft={noteDraft} presentation="focus-inline"
        onSaved={noteDraft?clearSavedLegacyDraft:undefined}/>
    </section>}
  </section>;
}

function FocusConfirmDialog({close,confirm,disabled,pause=false,rest=false,expired=false}:{close:()=>void;confirm:()=>void;disabled:boolean;pause?:boolean;rest?:boolean;expired?:boolean}) {
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const dialog=ref.current;
    const previous=document.activeElement;
    if(!dialog)return;
    const card=dialog.parentElement?.querySelector(".timer-card")?.getBoundingClientRect();
    if(card)dialog.style.setProperty("--reset-center",`${card.left+card.width/2}px`);
    if(typeof dialog.showModal==="function")dialog.showModal();
    else dialog.setAttribute("open","");
    dialog.querySelector("button")?.focus();
    return ()=>{
      if(dialog.open&&typeof dialog.close==="function")dialog.close();
      if(previous instanceof HTMLElement&&previous.isConnected)previous.focus();
    };
  },[]);
  return <dialog ref={ref} className="focus-reset-dialog" aria-labelledby="focus-reset-title" aria-describedby="focus-reset-description"
    onCancel={event=>{event.preventDefault();close();}}>
    <span className="focus-reset-symbol" aria-hidden="true">{pause?"Ⅱ":"↻"}</span>
    <h4 id="focus-reset-title">{pause?(rest?"휴식을 일시정지할까요?":"집중을 일시정지할까요?"):expired?"세션 종료를 요청할까요?":"계속 진행할까요?"}</h4>
    <p id="focus-reset-description">{rest
      ?pause?"휴식의 남은 시간이 유지됩니다.":"현재 휴식과 남은 반복을 종료하고 타이머 설정으로 돌아갑니다."
      :pause?"남은 시간은 유지되고, 집중 전용 사이트 제한은 해제됩니다.":"현재 세션을 종료하고 사이트 제한이 해제되면 타이머 설정으로 돌아갑니다."}</p>
    <div className="focus-reset-actions">
      <button className="primary" onClick={close}>세션으로 돌아가기</button>
      <button disabled={disabled} onClick={confirm}>{pause?"일시정지":expired?"종료 요청":"초기화"}</button>
    </div>
  </dialog>;
}

function TimerGoal({goal}:{goal?:string|null}) {
  return <div className="focus-session-active-goal">
    <div className="focus-timer-goal-summary">
      <span>이번 집중 목표</span>
      <strong>{goal||"목표 미설정"}</strong>
    </div>
  </div>;
}

function TimerCycle({sequence,caption,progress,focusMinutes,rest,advancing,awaitingRounds}:{
  sequence:FocusCadence|null;caption:string;progress:number;focusMinutes?:number;rest:boolean;advancing:boolean;awaitingRounds:boolean;
}) {
  const current=(sequence?.index??1)-1;
  const elapsed=Number.isFinite(progress)?Math.min(1,Math.max(0,progress)):0;
  const focus=focusMinutes??sequence?.focus_minutes??0;
  const restMinutes=sequence&&sequence.index<sequence.cycles?sequence.rest_minutes:0;
  const fill=focus>0&&restMinutes>0
    ?(rest?focus+restMinutes*elapsed:focus*elapsed)/(focus+restMinutes)
    :rest?1:elapsed;
  return <div className="focus-cycle">
    {!awaitingRounds&&<div className="focus-cycle-segments" aria-hidden="true">
      {Array.from({length:sequence?.cycles??1},(_,index)=>{
        const state=index<current||index===current&&fill===1?"complete":index===current?"current":"pending";
        return <span key={index} data-round={state}>
          {state==="current"&&<i data-advancing={advancing||undefined} style={{transform:`scaleX(${fill})`}}/>}
        </span>;
      })}
    </div>}
    <p role="status">{caption}</p>
  </div>;
}

type TimerRingFrame={phase:"FOCUS"|"REST";offset:number};
type TimerRingProps={progress:number;advancing:boolean;phase:TimerRingFrame["phase"];history:{current:TimerRingFrame|null}};

function TimerClock({time,...ring}:{time:string}&TimerRingProps) {
  return <>
    <TimerRing {...ring}/>
    <div className="focus-clock-face" role="timer" aria-label={"남은 시간 "+time}>
      <strong aria-hidden="true">{time}</strong>
      <small className="focus-clock-units" aria-hidden="true"><span>시간</span><span>분</span><span>초</span></small>
    </div>
  </>;
}

function TimerRing({progress,phase,history,advancing}:TimerRingProps) {
  const arc=useRef<SVGCircleElement>(null);
  const fraction=Number.isFinite(progress)?Math.min(1,Math.max(0,progress)):0;
  useLayoutEffect(()=>{
    const circle=arc.current;
    if(!advancing||document.hidden||!circle?.animate||window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)return;
    const previous=history.current;
    const offset=Number(circle.getAttribute("stroke-dashoffset"));
    const empty={strokeDashoffset:"1",opacity:1};
    const current={strokeDashoffset:String(offset),opacity:offset<1?1:0};
    const changingPhase=previous&&previous.phase!==phase&&previous.offset<1;
    if(!changingPhase)return;
    circle.classList.add("is-phase-transition");
    const animation=circle.animate([
        {strokeDashoffset:String(previous.offset),opacity:1,easing:"cubic-bezier(.42,0,.28,1)"},
        {...empty,offset:.7,easing:"cubic-bezier(.2,.7,.3,1)"},
        current,
      ],{duration:600});
    const clear=()=>circle.classList.remove("is-phase-transition");
    animation.addEventListener("finish",clear,{once:true});
    return()=>{animation.removeEventListener("finish",clear);animation.cancel();clear();};
  },[phase,history,advancing]);
  useLayoutEffect(()=>{
    history.current={phase,offset:1-fraction};
  },[phase,fraction,history]);
  return <svg className="focus-progress-ring" viewBox="0 0 120 120" aria-hidden="true">
    <circle className="focus-dial-face" cx="60" cy="60" r="59"/>
    <circle className="focus-progress-track" cx="60" cy="60" r="54"/>
    <circle ref={arc} className="focus-progress-fill" data-advancing={advancing||undefined} cx="60" cy="60" r="54" pathLength="1"
      opacity={fraction>0?1:0} strokeDasharray="1 1" strokeDashoffset={1-fraction} transform="rotate(-90 60 60)"/>
  </svg>;
}

function SessionHistory({refreshKey,open,records}:{refreshKey:string;open:(s:Session)=>Promise<void>;records:(s:Session)=>void}) {
  const work=useWork();const [items,setItems]=useState<Session[]>([]),[cursor,setCursor]=useState<string|null>(null),[loaded,setLoaded]=useState(false);
  const [from,setFrom]=useState(""),[to,setTo]=useState(""),[filter,setFilter]=useState("ENDED"),[counts,setCounts]=useState<Record<string,{access:number;repeat:number}>>({});
  const [countErrors,setCountErrors]=useState<Record<string,boolean>>({});
  const [applied,setApplied]=useState("");const queryKey=JSON.stringify({from,to,filter});
  async function load(next:string|null=null){const p=await request<Page<Session>>("/sessions?"+new URLSearchParams({...(from?{from_date:from}:{}),...(to?{to_date:to}:{}),...(filter?{status:filter}:{}),...(next?{cursor:next}:{})}));setItems(old=>next?[...old,...p.items]:p.items);setCursor(p.next_cursor);setApplied(queryKey);setLoaded(true);}
  useEffect(()=>{void work.run(()=>load());},[refreshKey]);
  async function count(s:Session){const rows=await allPages<Access>("/access-events?"+new URLSearchParams({session_id:s.session_id,from_date:s.started_at?seoulDay(new Date(s.started_at)):seoulDay(),to_date:s.ended_at?seoulDay(new Date(s.ended_at)):seoulDay()}));setCounts(old=>({...old,[s.session_id]:{access:rows.length,repeat:rows.filter(x=>x.is_repeat).length}}));}
  useEffect(()=>{let disposed=false;async function read(){for(const s of items){if(disposed)return;try{await count(s);}catch{setCountErrors(old=>({...old,[s.session_id]:true}));}}}void read();return()=>{disposed=true;};},[items]);
  return <section className="focus-card session-history-new"><div className="history-heading"><div><h4>최근 종료 세션</h4><p className="muted">세션 결과와 해당 행동 기록을 확인하세요. 기본 조회는 최근 7일입니다.</p></div><details><summary>기간·상태 필터</summary><form onSubmit={e=>{e.preventDefault();void work.run(()=>load());}}><DateFields from={from} to={to} onFrom={setFrom} onTo={setTo}/><label>실행 상태<select value={filter} onChange={e=>setFilter(e.target.value)}><option value="">전체</option>{["ENDED","STARTING","RUNNING","ENDING","START_FAILED","UNKNOWN"].map(v=><option value={v} key={v}>{label(v)}</option>)}</select></label><button disabled={work.busy}>세션 기록 조회</button></form></details></div>
    {loaded&&queryKey!==applied&&<p role="status">필터가 변경되었습니다. 세션 기록 조회를 눌러 적용하세요.</p>}
    <div className="table-scroll"><table className="session-table"><caption className="sr-only">집중 세션 기록</caption><colgroup><col style={{width:"50%"}}/><col style={{width:"20%"}}/><col style={{width:"15%"}}/><col style={{width:"15%"}}/></colgroup><thead><tr><th>시작–종료</th><th>집중 시간</th><th>접근</th><th>반복</th></tr></thead><tbody>{items.map(s=><tr key={s.session_id}><td><button className="row-link" onClick={()=>{void work.run(()=>open(s));}}>{dateTime(s.started_at)} – {clockTime(s.ended_at)}<small>{label(s.execution_status)} · {label(s.record_status)} · 결과 보기</small></button></td><td>{Math.floor(s.active_duration_ms/60000)}분 {Math.floor(s.active_duration_ms/1000)%60}초</td><td><button className="row-link" onClick={()=>records(s)}>{counts[s.session_id]?`${counts[s.session_id].access}회`:countErrors[s.session_id]?"조회 실패 · 기록 확인":"조회 중"}</button></td><td>{counts[s.session_id]?`${counts[s.session_id].repeat}회`:"—"}</td></tr>)}</tbody></table></div>
    {loaded&&!items.length&&<p className="empty-state">해당 기간에 세션 기록이 없습니다.</p>}{cursor&&queryKey===applied&&<button disabled={work.busy} onClick={()=>{void work.run(()=>load(cursor));}}>이전 세션 더 보기</button>}{work.error&&<p role="alert">{work.error}</p>}<small>접근 횟수는 수신된 기록 기준이며 미수집·반영 대기는 0회와 구분해 확인하세요.</small>
  </section>;
}

function SessionContext({session,status,ended,goal}:{session:Session|null;status:string;ended:boolean;goal?:string|null}){
 return <><div className="current-focus-goal"><span>현재 목표</span><strong>{goal===null?"목표 없음":goal??"목표 연결 미확인"}</strong><small>반복 진행 정보 미수집</small></div><p className="session-clock">{clockTime(session?.started_at)} 시작 · {ended?`${clockTime(session?.ended_at)} 종료`:status==="PAUSED"?"종료 예정은 재개 후 확인":session?.planned_end_at?`${clockTime(session.planned_end_at)} 종료 예정`:"실제 시작 시각 확인 중"}</p></>;
}
