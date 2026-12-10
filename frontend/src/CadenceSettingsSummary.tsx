import {useEffect,useImperativeHandle,useLayoutEffect,useRef,useState,type ReactNode,type Ref} from "react";
import {configWrite,listConfigs,type ConfigRecord,type ConfigValue} from "./additionalConfigApi";
import {ApiError,message,UiError} from "./api";
import {cadenceDraftKey,cadenceDraftResetKey,readCadenceDraftReset} from "./cadenceDraftReset";
export const cadenceDefaults={rest_minutes:5,cycles:2} as const;
const preferenceKey=(owner:string,executor:string)=>"focurve.timer.repeat:"+JSON.stringify([owner,executor]);
const valid=(v:string,max:number)=>/^\d+$/.test(v)&&Number(v)>=1&&Number(v)<=max;
type TimerDraft={rest:string;cycles:string;focus?:string;base?:string|null;resetToken?:string|null};
type RepeatMode="basic"|"coordinated";
type CadenceRow=ConfigRecord|null|undefined;
const savedBase=(row:CadenceRow)=>row&&JSON.stringify([row.config_id,row.version]);
function readPreferences(key:string|undefined,base:string|null|undefined,basicRepeat:boolean,resetToken:string|null):TimerDraft|null {
 if(!key||!basicRepeat&&base===undefined)return null;
 try{
  const value=JSON.parse(localStorage.getItem(key)??"null");
  if(!basicRepeat&&value&&(value.base!==base||(value.resetToken??null)!==resetToken))return null;
  if(typeof value?.rest==="string"&&typeof value?.cycles==="string"&&valid(value.rest,180)&&valid(value.cycles,12))return value;
 }catch { /* The form can still use the current values. */ }
 return null;
}
export type CadenceStartSettings={
 rememberFocusMinutes:(minutes:string)=>void;
 saveForStart:(target:string,repeatSupported:boolean,basicRepeat:boolean,form:FormData)=>Promise<void|{cycles:number;rest_minutes:number}>;
};

export default function CadenceSettingsSummary({executor,settings,managed,compact=false,focusMinutes="30",disabled=false,repeatMode,owner,visible=true,onReadFocusMinutes,renderFocusInput,startSettingsRef,onStartReady}:{executor:string;settings:()=>void;managed:boolean;compact?:boolean;focusMinutes?:string;disabled?:boolean;repeatMode?:RepeatMode;owner?:string;visible?:boolean;onReadFocusMinutes?:(minutes:string|null)=>void;renderFocusInput?:(disabled:boolean)=>ReactNode;startSettingsRef?:Ref<CadenceStartSettings>;onStartReady?:(ready:boolean)=>void}){
 const [retry,setRetry]=useState(0);
 const scope=JSON.stringify([owner,executor]);
 const [view,setView]=useState<{scope:string;row:CadenceRow;resetToken:string|null;error:string;loaded:boolean}>();
 const activeRead=useRef<AbortController|null>(null);
 const resetKey=owner&&executor&&repeatMode==="coordinated"?cadenceDraftResetKey(owner,executor):undefined;
 useEffect(()=>{
  if(!resetKey||!visible)return;
  function changed(event:StorageEvent){if(event.key===resetKey)setRetry(n=>n+1);}
  window.addEventListener("storage",changed);
  return()=>window.removeEventListener("storage",changed);
 },[resetKey,visible]);
 useEffect(()=>{
  if(!executor||!visible)return;
  const abort=activeRead.current=new AbortController();
  const resetToken=readCadenceDraftReset(resetKey);
  setView(previous=>({scope,row:previous?.scope===scope?previous.row:undefined,resetToken:previous?.scope===scope?previous.resetToken:null,error:"",loaded:false}));
  void listConfigs(executor,abort.signal).then(rows=>{
   const cadence=rows.filter(row=>row.value.kind==="CADENCE"&&!row.deleted_at);
   if(cadence.length>1)throw new Error("반복 설정 소유권이 중복됐습니다.");
   if(abort.signal.aborted)return;
   if(readCadenceDraftReset(resetKey)!==resetToken){setRetry(n=>n+1);return;}
   setView({scope,row:cadence[0]??null,resetToken,error:"",loaded:true});
  }).catch(error=>{
   if(!abort.signal.aborted)setView(previous=>({scope,row:previous?.scope===scope?previous.row:undefined,resetToken:previous?.scope===scope?previous.resetToken:null,error:message(error),loaded:true}));
  });
  return()=>abort.abort();
 },[scope,executor,retry,visible,resetKey]);
 const current=view?.scope===scope?view:undefined,row=current?.row,base=savedBase(row);
 const resetToken=resetKey?current?.resetToken??null:null;
 const basicRepeat=repeatMode==="basic";
 const storageKey=owner&&executor&&repeatMode?(basicRepeat?preferenceKey:cadenceDraftKey)(owner,executor):undefined;
 const available=!!executor&&!!current?.loaded&&(basicRepeat||!current.error);
 useLayoutEffect(()=>{
  onStartReady?.(available);
  return()=>onStartReady?.(false);
 },[available,onStartReady,scope]);
 if(compact)return <>{renderFocusInput?.(disabled||repeatMode==="coordinated"&&!available)}<CadenceEditor key={JSON.stringify([scope,repeatMode,base,base===undefined,resetToken])} executor={executor}
  storageKey={storageKey} resetKey={resetKey} resetToken={resetToken} basicRepeat={basicRepeat} row={row} focusMinutes={focusMinutes} onReadFocusMinutes={onReadFocusMinutes}
  disabled={disabled} available={available} loadError={basicRepeat?undefined:current?.error} startSettingsRef={startSettingsRef}
  reload={()=>setRetry(n=>n+1)} onSaved={saved=>{
   activeRead.current?.abort();
   setView({scope,row:saved,resetToken,error:"",loaded:true});
  }}/></>;
 return <details className="historical-policy"><summary>반복 집중·휴식 설정</summary>
  {!executor?<p>실행 설치를 선택하면 저장된 설정을 확인합니다.</p>:!current?.loaded?<p role="status">반복 설정 확인 중</p>:current.error?<p role="alert">{current.error}</p>:row?<p>저장 버전 {row.version} · {row.value.enabled===true?"활성 설정 저장됨":"설정 비활성"} · 실행 성공과 별도로 확인합니다.</p>:<p>저장된 반복 설정이 없습니다.</p>}
  {row&&<><p>{summary(row)}</p><p>저장된 반복 종료 기한(UTC): {row.value.deadline_at===null?"없음":typeof row.value.deadline_at==="string"?row.value.deadline_at:"미확인"}</p></>}<p>{managed?"현재 실행의 Snapshot·Attachment·반복 설정은 최초 값으로 고정됩니다. 변경·삭제는 현재 실행을 바꾸지 않습니다.":"Core CADENCE 연결 대기 · 일반 집중 세션에 반복 설정을 적용한 것으로 표시하지 않습니다."}</p>
  <p>휴식 단계·주기 번호는 현재 RC2 FocusState에 없습니다. PAUSED를 휴식으로 추정하지 않습니다.</p><button onClick={settings}>반복 설정 확인·수정</button><button disabled={!executor||!current?.loaded} onClick={()=>setRetry(n=>n+1)}>반복 설정 다시 조회</button>
 </details>;
}
function CadenceEditor({executor,storageKey,resetKey,resetToken,basicRepeat,row,focusMinutes,onReadFocusMinutes,disabled,available,loadError,reload,onSaved,startSettingsRef}:{executor:string;storageKey?:string;resetKey?:string;resetToken:string|null;basicRepeat:boolean;row:CadenceRow;focusMinutes:string;onReadFocusMinutes?:(minutes:string|null)=>void;disabled:boolean;available:boolean;loadError?:string;reload:()=>void;onSaved:(row:ConfigRecord)=>void;startSettingsRef?:Ref<CadenceStartSettings>}){
 const base=savedBase(row);
 const [preferences]=useState(()=>readPreferences(storageKey,base,basicRepeat,resetToken));
 const [rest,setRest]=useState(preferences?.rest??String(row?.value.rest_minutes??cadenceDefaults.rest_minutes));
 const [cycles,setCycles]=useState(preferences?.cycles??String(row?.value.cycles??cadenceDefaults.cycles));
 const pending=useRef<ReturnType<typeof configWrite>|null>(null);
 useLayoutEffect(()=>{
  if(!storageKey||basicRepeat||base===undefined)return;
  const restored=preferences?.focus;
  const saved=String(row?.value.focus_minutes??"");
  const minutes=typeof restored==="string"&&valid(restored,180)?restored:saved;
  onReadFocusMinutes?.(valid(minutes,180)?minutes:null);
 },[storageKey,basicRepeat,base,preferences,row?.value.focus_minutes,onReadFocusMinutes]);
 useEffect(()=>{
  if(!storageKey||basicRepeat||!base||preferences)return;
  // A draft created before a setting existed must not reappear after that setting is deleted.
  try{
   const prior=JSON.parse(localStorage.getItem(storageKey)??"null");
   if(prior&&prior.base===null&&(prior.resetToken??null)===resetToken&&readCadenceDraftReset(resetKey)===resetToken)localStorage.removeItem(storageKey);
  }catch { /* Storage may be unavailable for this profile. */ }
 },[storageKey,resetKey,resetToken,basicRepeat,base,preferences]);
 function remember(nextRest:string,nextCycles:string,nextFocus=focusMinutes){
  if(!storageKey||!valid(nextRest,180)||!valid(nextCycles,12))return;
  if(!basicRepeat&&(base===undefined||!valid(nextFocus,180)||readCadenceDraftReset(resetKey)!==resetToken))return;
  try{
   const values={rest:nextRest,cycles:nextCycles};
   localStorage.setItem(storageKey,JSON.stringify(basicRepeat?values:{...values,focus:nextFocus,base,resetToken}));
  }catch { /* Storage may be unavailable for this profile. */ }
 }
 async function saveForStart(target:string,repeatSupported:boolean,basicRepeat:boolean,form:FormData){
  // The submitted form keeps all three values together while the connection is checked.
  const enteredMinutes=String(form.get("minutes")??"");
  const enteredRest=String(form.get("rest_minutes")??"");
  const enteredCycles=String(form.get("cycles")??"");
  const canSave=valid(enteredMinutes,180)&&valid(enteredRest,180)&&valid(enteredCycles,12);
  const automatic=Number(enteredCycles)>1;
  if(!repeatSupported&&basicRepeat){
   if(target!==executor||!canSave)throw new UiError("집중 시간과 휴식 시간은 1~180분, 반복 횟수는 1~12회로 입력해 주세요.");
   if(automatic)return {cycles:Number(enteredCycles),rest_minutes:Number(enteredRest)};
   return;
  }
  if(!repeatSupported){
   if((enteredRest&&enteredRest!==String(row?.value.rest_minutes??cadenceDefaults.rest_minutes))||
      (enteredCycles&&enteredCycles!==String(row?.value.cycles??cadenceDefaults.cycles)))
    throw new UiError("현재 Chrome 연결에서는 휴식·반복 설정을 적용할 수 없습니다.");
   return;
  }
  if(!available||target!==executor)throw new UiError("이 브라우저의 타이머 설정을 먼저 불러와야 합니다.");
  if(readCadenceDraftReset(resetKey)!==resetToken){reload();throw new UiError("다른 화면에서 타이머 설정이 삭제됐습니다. 다시 확인해 주세요.");}
  if(!canSave)throw new UiError("집중 시간과 휴식 시간은 1~180분, 반복 횟수는 1~12회로 입력해 주세요.");
  const value:ConfigValue={...row?.value,kind:"CADENCE",enabled:true,focus_minutes:Number(enteredMinutes),
   rest_minutes:Number(enteredRest),cycles:Number(enteredCycles),auto_start_next:automatic,rest_clock:"ELAPSED_WALL_CLOCK",
   missed_focus:"WAIT_USER",deadline_at:row?.value.deadline_at??null};
  async function send(request:ReturnType<typeof configWrite>){
   pending.current=request;
   try{
    const saved=await request.send();
    pending.current=null;
    return saved;
   }catch(error){
    if(error instanceof ApiError&&error.status>=400&&error.status<500)pending.current=null;
    throw error;
   }
  }
  const previous=pending.current?await send(pending.current):row;
  const savedValue=previous?.value;
  if(savedValue?.enabled===true&&savedValue.focus_minutes===value.focus_minutes&&savedValue.rest_minutes===value.rest_minutes&&
    savedValue.cycles===value.cycles&&savedValue.auto_start_next===value.auto_start_next){
   if(previous!==row&&previous)onSaved(previous);
   return;
  }
  const request=configWrite(executor,previous?.config_id??crypto.randomUUID(),value,previous?.version);
  const saved=await send(request);
  if(saved.value.enabled!==true||saved.value.focus_minutes!==value.focus_minutes||
     saved.value.rest_minutes!==value.rest_minutes||saved.value.cycles!==value.cycles||
     saved.value.auto_start_next!==value.auto_start_next)
   throw new UiError("입력한 반복 설정이 저장되지 않았습니다. 설정을 다시 확인해 주세요.");
  onSaved(saved);
 }
 useImperativeHandle(startSettingsRef,()=>({saveForStart,rememberFocusMinutes:(minutes)=>{
  if(!basicRepeat)remember(rest,cycles,minutes);
 }}));
 const editingDisabled=disabled||!available;
 return <>
  <label><span>휴식 시간<small>집중과 다음 집중 사이에 쉬는 시간입니다.</small></span><span className="focus-setting-value">
   <input type="number" min={1} max={180} step={1} name="rest_minutes" required disabled={editingDisabled} aria-label="세션 사이 휴식 (분)" value={rest} onChange={e=>{setRest(e.target.value);remember(e.target.value,cycles);}}/><span aria-hidden="true">분</span>
  </span></label>
  <label><span>반복 횟수<small>휴식이 끝나면 다음 집중이 자동으로 시작됩니다.</small></span><span className="focus-setting-value">
   <input type="number" min={1} max={12} step={1} name="cycles" required disabled={editingDisabled} aria-label="총 집중 횟수 (회)" value={cycles} onChange={e=>{setCycles(e.target.value);remember(rest,e.target.value);}}/><span aria-hidden="true">회</span>
  </span></label>
  {loadError&&<p role="alert">휴식·반복 설정을 조회하지 못했습니다. <button type="button" onClick={reload}>다시 조회</button></p>}
 </>;
}
function summary(row:ConfigRecord){const v=row.value;const valid=(n:unknown,max:number)=>typeof n==="number"&&Number.isInteger(n)&&n>=1&&n<=max;if(!valid(v.focus_minutes,180)||!valid(v.rest_minutes,180)||!valid(v.cycles,12)||typeof v.auto_start_next!=="boolean")return "반복 설정 값 확인 필요 · 실행 성공으로 판단하지 않습니다.";return `집중 ${v.focus_minutes}분 · 휴식 ${v.rest_minutes}분 · ${v.cycles}주기${Number(v.cycles)>1?" · 다음 집중 자동 시작":""}`;}
