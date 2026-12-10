import CompactRefresh from "./CompactRefresh";
import {shiftDay,todayKst} from "./DashboardDatePicker";
import {useEffect,useEffectEvent,useRef,useState} from "react";
import {ApiError,request} from "./api";
import "./daily-focus-goal.css";

export type Goal={goal_minutes:number|null;timezone:string|null;version:number;goal_effective_date:string|null;updated_at:string|null;confirmed_ms:number|null;last_confirmed_at:string|null;date:string|null;time_status:string;period_start?:string;day_end?:string;partial_day?:boolean;has_unconfirmed_session?:boolean};
type RunningFocus={from:number;until:number};

function runningFocusToday(goal:Goal|null, running:RunningFocus|null){
 if(!goal||goal.confirmed_ms===null||!running)return 0;
 const periodStart=Date.parse(goal.period_start??"");
 const dayEnd=Date.parse(goal.day_end??"");
 const confirmedUntil=goal.last_confirmed_at===null?periodStart:Date.parse(goal.last_confirmed_at);
 if(![periodStart,dayEnd,confirmedUntil,running.from,running.until].every(Number.isFinite))return 0;
 return Math.max(0,Math.min(dayEnd,running.until)-Math.max(periodStart,confirmedUntil,running.from));
}
type Write={body:{goal_minutes:number|null;timezone:string|null};version:number;key:string};
export function goalMinutes(hours:string,minutes:string){
 if(!/^\d{1,2}$/.test(hours)||!/^\d{1,2}$/.test(minutes))throw Error("목표는 시간·분으로 입력해 주세요.");
 const h=Number(hours),m=Number(minutes),n=h*60+m;
 if(n===0)throw Error("하루 집중 목표는 1분 이상으로 설정해 주세요.");
 if(m>59||n>1499)throw Error("하루 집중 목표는 최대 24시간 59분까지 설정할 수 있어요.");return n;
}
export function goalRemainingMinutes(goal:number|null,confirmed:number|null){return goal===null||confirmed===null?null:Math.max(0,Math.ceil((goal*60000-confirmed)/60000));}
export function focusTime(ms:number){const minutes=Math.floor(ms/60000);return `${Math.floor(minutes/60)}시간 ${minutes%60}분`;}
function shortDuration(minutes:number){
 const h=Math.floor(minutes/60),m=minutes%60;
 return h&&m?`${h}시간 ${m}분`:h?`${h}시간`:`${m}분`;
}
function valid(value:Goal){
 if(!value||!Number.isSafeInteger(value.version)||value.version<0||!(value.goal_minutes===null||Number.isInteger(value.goal_minutes)&&value.goal_minutes>=1&&value.goal_minutes<=1499)||!(value.timezone===null||typeof value.timezone==="string")||!(value.confirmed_ms===null||Number.isSafeInteger(value.confirmed_ms)&&value.confirmed_ms>=0))throw Error("목표 조회 결과를 확인하지 못했습니다.");
 return value;
}
async function loadGoal(signal:AbortSignal):Promise<Goal>{
 try {
  return valid(await request<Goal>("/daily-focus-goal/today","GET",undefined,{signal}));
 } catch(error){
  if(signal.aborted||!(error instanceof ApiError&&error.status===409&&error.code==="READ_UNCONFIRMED"))throw error;
  const settings=await request<Pick<Goal,"goal_minutes"|"timezone"|"version"|"goal_effective_date"|"updated_at">>("/daily-focus-goal","GET",undefined,{signal});
  return valid({...settings,confirmed_ms:null,last_confirmed_at:null,date:null,time_status:"SUMMARY_UNAVAILABLE"});
 }
}
export default function DailyFocusGoal({owner,editor=false,compact=false,confirmedTodayMs=null,summaryOnly=false,timerSummary=false,runningFocus=null,openEditor=false,onEditorClose,simpleEditor=false,openSettings}:{owner:string;editor?:boolean;compact?:boolean;confirmedTodayMs?:number|null;summaryOnly?:boolean;timerSummary?:boolean;runningFocus?:RunningFocus|null;openEditor?:boolean;onEditorClose?:()=>void;simpleEditor?:boolean;openSettings?:()=>void}){
 return <GoalView key={owner} editor={editor} compact={compact} confirmedTodayMs={confirmedTodayMs} summaryOnly={summaryOnly} timerSummary={timerSummary} runningFocus={runningFocus} openEditor={openEditor} onEditorClose={onEditorClose} simpleEditor={simpleEditor} openSettings={openSettings}/>;
}
function GoalView({editor,compact,confirmedTodayMs,summaryOnly,timerSummary,runningFocus,openEditor,onEditorClose,simpleEditor,openSettings}:{editor:boolean;compact:boolean;confirmedTodayMs:number|null;summaryOnly:boolean;timerSummary:boolean;runningFocus:RunningFocus|null;openEditor:boolean;onEditorClose?:()=>void;simpleEditor:boolean;openSettings?:()=>void}){
 const [value,setValue]=useState<Goal|null>(null),[error,setError]=useState(""),[writeError,setWriteError]=useState(""),[busy,setBusy]=useState(false),[editing,setEditing]=useState(false);
 const [hours,setHours]=useState("0"),[minutes,setMinutes]=useState("0"),[timezone,setTimezone]=useState(""),[pending,setPending]=useState<Write|null>(null);
 const [saved,setSaved]=useState(false),[autoEdited,setAutoEdited]=useState(false),[autoWriteFailure,setAutoWriteFailure]=useState<"conflict"|"retry"|null>(null);
 const [browserZone]=useState(()=>Intl.DateTimeFormat().resolvedOptions().timeZone||"");
 const scope=useRef({current:false}),reading=useRef(false),writing=useRef(false),readEpoch=useRef(0),editRevision=useRef<number|null>(null),loadRef=useRef<()=>Promise<Goal|undefined>>(async()=>undefined);
 const readAbort=useRef<AbortController|null>(null);
 const confirmedVersion=useRef(0);
 // A retired GET must neither block a post-save read nor unlock its successor.
 function retireRead(){readEpoch.current++;readAbort.current?.abort();readAbort.current=null;reading.current=false;}
 useEffect(()=>{
  const life={current:true};scope.current=life;
  const fail=(e:unknown)=>{if(!life.current)return;setError(e instanceof Error?e.message:"결과를 확인하지 못했습니다.");if(e instanceof ApiError&&e.status===401)window.dispatchEvent(new Event("focurve:authentication-expired"));};
  const load=async()=>{if(!life.current||reading.current||writing.current)return;reading.current=true;const epoch=readEpoch.current,abort=new AbortController();readAbort.current=abort;try{
   const row=await loadGoal(abort.signal);if(!life.current||epoch!==readEpoch.current)return;
   if(row.version<confirmedVersion.current)throw Error("저장된 목표보다 이전 버전의 조회입니다. 목표 상태를 다시 확인해 주세요.");
   confirmedVersion.current=row.version;setValue(row);setError("");return row;
  }catch(e){if(epoch===readEpoch.current)fail(e);}finally{if(life.current&&epoch===readEpoch.current){reading.current=false;readAbort.current=null;}}};
  loadRef.current=load;void load();const timer=setInterval(()=>void load(),5000);
  const changed=()=>{retireRead();void load();};window.addEventListener("focurve:goal-changed",changed);
  return()=>{life.current=false;retireRead();clearInterval(timer);window.removeEventListener("focurve:goal-changed",changed);};
 },[]);
 function edit(){if(!value)return;editRevision.current=value.version;const n=value.goal_minutes??0;setHours(String(Math.floor(n/60)));setMinutes(String(n%60));setTimezone(value.timezone??browserZone);setEditing(true);}
 const opened=useRef(false),wasEditing=useRef(false);
 const inlineEditing=openEditor&&simpleEditor&&!onEditorClose;
 useEffect(()=>{if(!openEditor){opened.current=false;return;}if(value&&!opened.current&&!busy&&!pending){opened.current=true;edit();}},[openEditor,value,busy,pending]);
 useEffect(()=>{if(wasEditing.current&&!editing&&openEditor)onEditorClose?.();wasEditing.current=editing;},[editing,openEditor,onEditorClose]);
 async function refresh(){const life=scope.current;const row=await loadRef.current();if(!life.current||!row)return; if(editing&&!pending)editRevision.current=row.version;return row;}
 async function save(unset=false,zoneOnly=false){
  if(!value||writing.current)return;setSaved(false);setAutoEdited(false);const life=scope.current;let intent=pending;
  try{if(!intent){
   const body=zoneOnly?{goal_minutes:value.goal_minutes,timezone:browserZone}:
    {goal_minutes:unset?null:goalMinutes(hours,minutes),timezone:timezone||null};
   if(inlineEditing&&body.goal_minutes===value.goal_minutes&&body.timezone===value.timezone)return;
   intent={body,version:zoneOnly?value.version:editRevision.current??value.version,key:crypto.randomUUID()};
  }}
  catch(e){setWriteError((e as Error).message);return;}
  setPending(intent);retireRead();writing.current=true;setBusy(true);setWriteError("");setAutoWriteFailure(null);
  try{const ack=await request<Goal>("/daily-focus-goal","PUT",intent.body,{version:intent.version,key:intent.key});if(!life.current)return;
   if(ack?.goal_minutes!==intent.body.goal_minutes||ack?.timezone!==intent.body.timezone||ack?.version!==intent.version+1)throw Error("목표 저장 응답 불일치");
   confirmedVersion.current=Math.max(confirmedVersion.current,ack.version);
   setValue(previous=>previous&&previous.version<ack.version?{...previous,goal_minutes:ack.goal_minutes,timezone:ack.timezone,version:ack.version,goal_effective_date:ack.goal_effective_date,updated_at:ack.updated_at,...(previous.timezone!==ack.timezone?{confirmed_ms:null,last_confirmed_at:null,date:null,partial_day:false,has_unconfirmed_session:false}:{})}:previous);
   setPending(null);
   if(inlineEditing){editRevision.current=ack.version;setSaved(true);}
   else setEditing(false);
   window.dispatchEvent(new Event("focurve:goal-changed"));
  }catch(e){if(!life.current)return;
   if(e instanceof ApiError&&[400,403,412,422,428].includes(e.status))setPending(null);
   if(inlineEditing)setAutoWriteFailure(e instanceof ApiError&&e.status===412?"conflict":"retry");
   setWriteError(e instanceof ApiError&&e.status===412?"다른 화면에서 목표를 변경했습니다. 재조회 후 입력을 확인하고 저장해 주세요.":"저장 결과를 확인하지 못했습니다. 입력을 유지합니다. 미확정 요청은 같은 요청으로 재확인하세요.");
   if(e instanceof ApiError&&e.status===401)window.dispatchEvent(new Event("focurve:authentication-expired"));
  }finally{if(life.current){writing.current=false;setBusy(false);void loadRef.current();}}
 }
 function saveEditedGoal(){
  if(inlineEditing&&autoEdited&&!busy&&!pending&&!autoWriteFailure&&timezone)void save();
 }
 const saveAfterTyping=useEffectEvent(saveEditedGoal);
 useEffect(()=>{
  if(!inlineEditing||!editing||!autoEdited||busy||pending||autoWriteFailure||!hours||!minutes||!timezone)return;
  const timer=setTimeout(()=>saveAfterTyping(),700);
  return()=>clearTimeout(timer);
 },[inlineEditing,editing,autoEdited,busy,pending,autoWriteFailure,hours,minutes,timezone]);
 const zones=[...new Set(["UTC",...(Intl.supportedValuesOf?.("timeZone")??["Asia/Seoul"]),...(timezone?[timezone]:[])])];
 const zoneAction=value&&value.goal_minutes!==null&&value.timezone===null&&browserZone?
  <button type="button" className="daily-goal-zone-action" disabled={busy} onClick={()=>void save(false,true)}>
   {busy?"저장 중…":pending?"시간대 저장 재확인":`${browserZone} 기준으로 집계`}
  </button>:null;
 if(openEditor)return <section className="focus-goal-inline" aria-label="하루 집중 목표 설정" aria-busy={busy}>
  {!value&&<p role="status">목표와 확인 집중량을 조회하고 있습니다.</p>}
  {editing&&<form onChange={()=>{
   setSaved(false);
   if(inlineEditing){setAutoEdited(true);if(!autoWriteFailure)setWriteError("");}
  }} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))saveEditedGoal();}}
   onKeyDown={event=>{
    if(inlineEditing&&event.key==="Enter"&&event.target instanceof HTMLInputElement){
     event.preventDefault();
     saveEditedGoal();
    }
   }} onSubmit={event=>{event.preventDefault();if(inlineEditing)saveEditedGoal();else void save();}}>
   <div className={inlineEditing?"focus-goal-inline-row focus-goal-settings-row":"focus-goal-inline-row"}>
   {inlineEditing&&<header className="focus-goal-settings-header">
    <h4 className="focus-goal-settings-title">하루 집중 목표</h4>
    <span className="focus-goal-inline-save-status" role="status">{busy?"저장 중…":saved?"저장됨":""}</span>
   </header>}
   <div className="focus-goal-inline-label">{inlineEditing?<span>목표 시간</span>:<h4>하루 집중 목표</h4>}<small>{simpleEditor?"하루 동안 집중할 총 시간을 설정합니다.":"개별 세션 시간과 별도"}</small></div>
   <fieldset disabled={!inlineEditing&&(busy||!!pending)} className="focus-goal-time-inputs"><label><input aria-label="목표 시간" type="number" readOnly={inlineEditing&&(busy||!!pending)} min="0" max="24" step="1" value={hours} onChange={e=>setHours(e.target.value)}/>시간</label><label><input aria-label="목표 분" type="number" readOnly={inlineEditing&&(busy||!!pending)} min="0" max="59" step="1" value={minutes} onChange={e=>setMinutes(e.target.value)}/>분</label></fieldset>
   {!inlineEditing&&<div className="focus-goal-inline-actions"><button type="submit" disabled={busy}>{busy?"저장 중…":pending?"같은 저장 요청 재확인":"목표 저장"}</button><button type="button" disabled={busy||!!pending} onClick={()=>setEditing(false)}>취소</button></div>}</div>
   {simpleEditor&&value?.timezone===null&&!browserZone&&<label className="focus-goal-first-zone">
    집계 시간대<select aria-label="집계 시간대" required disabled={busy||!!pending} value={timezone} onChange={e=>setTimezone(e.target.value)}>
     {!timezone&&<option value="" disabled>선택</option>}{zones.map(zone=><option key={zone}>{zone}</option>)}
    </select></label>}
   {!simpleEditor&&<details className="focus-goal-options"><summary>시간대·목표 적용 기준</summary><label>계정 시간대<select aria-label="계정 시간대" disabled={busy||!!pending} value={timezone} onChange={e=>setTimezone(e.target.value)}><option value="" disabled={!!value?.timezone}>미설정</option>{zones.map(zone=><option key={zone}>{zone}</option>)}</select></label><p>목표 변경은 오늘부터 적용합니다. 시간대 변경은 변경 이후에만 적용하며 과거 목표 없는 날의 달성률은 추정하지 않습니다.</p><button type="button" disabled={busy||!!pending} onClick={()=>void save(true)}>목표 미설정으로 변경</button></details>}
  </form>}
  {inlineEditing&&autoWriteFailure&&!busy&&<button type="button" onClick={()=>void (async()=>{
   if(autoWriteFailure==="conflict"&&!await refresh())return;
   await save();
  })()}>{pending?"같은 저장 요청 재확인":autoWriteFailure==="conflict"?"재조회 후 다시 저장":"목표 다시 저장"}</button>}
  {(error||writeError)&&<p role="alert">{writeError||error}</p>}
  {error&&<button disabled={busy} onClick={()=>void refresh()}>목표 상태 재조회</button>}
 </section>;
 if(timerSummary){
  const target=value?.goal_minutes??null, confirmed=value?.confirmed_ms??null;
  const pendingMs=runningFocusToday(value,runningFocus);
  const displayed=confirmed===null?null:confirmed+pendingMs;
  const max=target===null?null:target*60000;
  const percent=displayed!==null&&max!==null?Math.min(100,Math.floor(displayed/max*100)):null;
  const remaining=goalRemainingMinutes(target,displayed);
  const elapsed=displayed===null?null:pendingMs>0||displayed%60000>=1000?
   `${Math.floor(displayed/60000)>0?shortDuration(Math.floor(displayed/60000))+" ":""}${Math.floor(displayed/1000)%60}초`:
   shortDuration(Math.floor(displayed/60000));
  return <div className="focus-timer-goal-summary focus-timer-daily-goal">
   <span>하루 집중 목표</span>
   <strong>{elapsed??(
    target!==null?shortDuration(target):value?"목표 미설정":error?"목표 조회 실패":"불러오는 중…")}</strong>
   {max!==null&&displayed!==null&&<progress aria-label="하루 집중 목표 진행률" max={max} value={Math.min(max,displayed)}/>}
   {value&&<div className="focus-timer-daily-meta">
    <span>{percent!==null?`목표 ${shortDuration(target!)} · ${percent}%`:
     target===null&&confirmed!==null?"목표 미설정":target===null?"하루 목표를 설정해 주세요.":zoneAction?"오늘의 집중 시간을 집계할 시간대를 선택해 주세요.":"오늘의 집중 시간을 기다리고 있어요."}</span>
    {remaining!==null?<span>{remaining===0?"목표 달성":`${shortDuration(remaining)} 남음`}</span>:zoneAction}
   </div>}
   {pendingMs>0&&<small>진행 중인 집중 시간 포함</small>}
   {(writeError||error)&&<p role="alert">{writeError||error}</p>}
  </div>;
 }
 const shortSummary=!editor&&(compact||summaryOnly);
 const visibleFocusMs=value?.confirmed_ms??(compact&&value?.timezone===null?confirmedTodayMs:null);
 const remaining=value&&goalRemainingMinutes(value.goal_minutes,value.confirmed_ms);
 return <section className={openEditor?"daily-goal focus-goal-inline":editor?"settings-card daily-goal":"card daily-goal daily-goal-progress"} aria-label={editor?"하루 집중 목표 설정":"오늘의 집중 목표"}>
  <div className="daily-goal-heading"><h4>{editor?"하루 집중 목표":summaryOnly?"오늘 집중 목표":"오늘의 집중"}</h4>{editor&&!openEditor&&<button disabled={!value||busy||!!pending} onClick={edit}>목표 수정</button>}</div>
  {!value&&<p role="status">목표와 확인 집중량을 조회하고 있습니다.</p>}
  {value&&<>
   {editor?<p className="daily-goal-current">{value.goal_minutes===null?"목표 미설정":`현재 목표 ${focusTime(value.goal_minutes*60000)}`} · 회원 계정 공통</p>:<>
    {summaryOnly?<>
     <strong className="daily-goal-total">{remaining!==null?`${shortDuration(remaining)} 남음`:
       value.goal_minutes===null?"목표 미설정":`하루 목표 ${shortDuration(value.goal_minutes)}`}</strong>
     {value.goal_minutes!==null&&value.confirmed_ms!==null&&<progress aria-label="하루 목표 진행률"
       aria-valuetext={`${shortDuration(Math.floor(value.confirmed_ms/60000))} 집중 · 목표 ${shortDuration(value.goal_minutes)}`}
       max={value.goal_minutes*60000} value={Math.min(value.confirmed_ms,value.goal_minutes*60000)}/>}
    </>:<>    <strong className={compact&&visibleFocusMs===null?"daily-goal-total daily-goal-awaiting":"daily-goal-total"}>{visibleFocusMs===null?"집중량 확인 필요":focusTime(visibleFocusMs)}</strong>
    {value.goal_minutes!==null&&value.confirmed_ms!==null?<><progress aria-label="하루 목표 진행률" max={value.goal_minutes*60000} value={Math.min(value.confirmed_ms,value.goal_minutes*60000)}/><div className="daily-goal-totals"><span>목표 {focusTime(value.goal_minutes*60000)} · {Math.min(100,Math.floor(value.confirmed_ms/(value.goal_minutes*60000)*100))}%</span><span>{shortDuration(goalRemainingMinutes(value.goal_minutes,value.confirmed_ms)!)} 남음</span></div></>:<>{value.goal_minutes!==null&&<div className="daily-goal-totals"><span>목표 {focusTime(value.goal_minutes*60000)}</span></div>}<p>{value.goal_minutes===null?"하루 집중 목표를 설정하면 여기에 표시됩니다.":value.timezone?"집중 시간이 확인되면 진행률을 표시합니다.":"계정 시간대를 설정하면 진행률을 표시합니다."}</p></>}</>}

   </>}
   {!editor&&zoneAction}
   {!summaryOnly&&!shortSummary&&(compact?<details className="daily-goal-evidence"><summary>집계 기준</summary>   <p className="muted">{value.timezone?`${value.date??"오늘"} · ${value.timezone}`:"계정 시간대를 먼저 선택해 주세요. 자동으로 KST를 적용하지 않습니다."}</p>
   {!editor&&<p className="muted">{value.last_confirmed_at?`마지막 확인 ${new Date(value.last_confirmed_at).toLocaleString("ko-KR",{timeZone:value.timezone??"UTC"})}`:"수신된 확인 집중 구간이 없습니다."} · 새 확인 결과를 조회해 갱신합니다.</p>}
<CompactRefresh label="목표 상태 재조회" busy={busy} onClick={()=>void refresh()}/></details>:<>   <p className="muted">{value.timezone?`${value.date??"오늘"} · ${value.timezone}`:"계정 시간대를 먼저 선택해 주세요. 자동으로 KST를 적용하지 않습니다."}</p>
   {!editor&&<p className="muted">{value.last_confirmed_at?`마지막 확인 ${new Date(value.last_confirmed_at).toLocaleString("ko-KR",{timeZone:value.timezone??"UTC"})}`:"수신된 확인 집중 구간이 없습니다."} · 새 확인 결과를 조회해 갱신합니다.</p>}
</>)}
   {value.partial_day&&<p>시간대 변경 이후의 오늘 확인량입니다. 이전 시간대 기록은 보존됩니다.</p>}
   {value.has_unconfirmed_session&&<p>미확인 세션 구간은 합계에서 제외했습니다. 이전 확인 구간은 유지합니다.</p>}
  </>}
  {editing&&<form onSubmit={e=>{e.preventDefault();void save();}}>
   {openEditor&&<div className="focus-goal-inline-label">하루 집중 목표<small>개별 세션 시간과 별도</small></div>}
   <fieldset disabled={busy||!!pending} className="daily-goal-inputs"><label><input aria-label="목표 시간" type="number" min="0" max="24" step="1" value={hours} onChange={e=>setHours(e.target.value)}/>시간</label><label><input aria-label="목표 분" type="number" min="0" max="59" step="1" value={minutes} onChange={e=>setMinutes(e.target.value)}/>분</label>
    <label>계정 시간대<select aria-label="계정 시간대" value={timezone} onChange={e=>setTimezone(e.target.value)}><option value="" disabled={!!value?.timezone}>미설정</option>{zones.map(zone=><option key={zone}>{zone}</option>)}</select></label>
   </fieldset><p>목표 변경은 오늘부터 적용합니다. 시간대 변경은 변경 이후에만 적용하며 과거 목표 없는 날의 달성률은 추정하지 않습니다.</p>
   <div className="settings-actions"><button type="submit" disabled={busy}>{pending?"같은 저장 요청 재확인":"목표 저장"}</button><button type="button" disabled={busy||!!pending} onClick={()=>setEditing(false)}>취소</button><button type="button" disabled={busy||!!pending} onClick={()=>void save(true)}>목표 미설정으로 변경</button></div>
  </form>}
  {(error||writeError)&&<p role="alert">{writeError||error}</p>}
  {summaryOnly&&value&&<GoalProgressDays goal={{...value,date:value.date??todayKst()}}/>}
  {!summaryOnly&&!compact&&<button disabled={busy} onClick={()=>void refresh()}>목표 상태 재조회</button>}
 </section>;
}

export function focusCalendarDays(monthKey:string){
 const firstDay=monthKey+"-01";
 const month=new Date(firstDay+"T00:00:00Z");
 const leading=(month.getUTCDay()+6)%7;
 const daysInMonth=new Date(Date.UTC(month.getUTCFullYear(),month.getUTCMonth()+1,0)).getUTCDate();
 const cellCount=Math.ceil((leading+daysInMonth)/7)*7;
 return Array.from({length:cellCount},(_,index)=>shiftDay(firstDay,index-leading));
}

function GoalProgressDays({goal}:{goal:Goal}){
 const {date,goal_effective_date:effective,goal_minutes:target,confirmed_ms:today}=goal;
 const [offset,setOffset]=useState(0);
 const month=new Date(date!.slice(0,7)+"-01T00:00:00Z");
 month.setUTCMonth(month.getUTCMonth()+offset);
 const monthKey=month.toISOString().slice(0,7);
 const days=focusCalendarDays(monthKey);
 const [history,setHistory]=useState<Record<string,number>>({});
 useEffect(()=>{
  const abort=new AbortController();
  setHistory({});
  for(const day of days){
   if(target===null||!day.startsWith(monthKey)||day>=date!||!effective||day<effective)continue;
   const query=new URLSearchParams({from_date:day,to_date:day});
   void request<{active_duration_ms:number|null}>("/statistics/summary?"+query,"GET",undefined,{signal:abort.signal}).then(row=>{
    const ms=row.active_duration_ms;
    if(!abort.signal.aborted&&ms!==null&&Number.isSafeInteger(ms)&&ms>=0)setHistory(previous=>({...previous,[day]:ms}));
   }).catch(()=>{});
  }
  return ()=>abort.abort();
 },[date,effective,monthKey,target]);
 return <div className="focus-goal-days"><header><button type="button" aria-label="이전 달" onClick={()=>setOffset(n=>n-1)}><svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true"><polyline points="11 4 6 9 11 14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg></button><h5>{month.getUTCFullYear()}년 {month.getUTCMonth()+1}월</h5><button type="button" aria-label="다음 달" disabled={offset===0} onClick={()=>setOffset(n=>n+1)}><svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true"><polyline points="7 4 12 9 7 14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg></button></header><div className="focus-goal-weekdays" aria-hidden="true">{["월","화","수","목","금","토","일"].map(day=><span key={day}>{day}</span>)}</div><div className="focus-goal-month-grid" role="group" aria-label="날짜별 목표 달성률">{days.map(day=>{
  const ms=day===date?today:effective&&day>=effective?history[day]:undefined;
  const ratio=ms==null||target===null?null:Math.min(100,Math.floor(ms/(target*60000)*100));
  const label=day+" · "+(ratio===null?"달성률 미확인":ratio===100?"목표 달성":ratio+"% 달성");
  return <div key={day} className="focus-goal-date" data-outside={!day.startsWith(monthKey)} data-today={day===date} title={label} aria-label={label} role="img">
   {ratio!==null&&<svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15"/>{ratio>0&&<circle className="focus-goal-ring-fill" cx="18" cy="18" r="15" pathLength="100" strokeDasharray={ratio+" 100"} transform="rotate(-90 18 18)"/>}</svg>}
   <span>{Number(day.slice(-2))}</span>
  </div>;
 })}</div></div>;
}
