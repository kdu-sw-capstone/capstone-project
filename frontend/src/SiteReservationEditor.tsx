import {SiteMark} from "./FocusShared";
import {createPortal} from "react-dom";
import {useReservationPreview,PreviewPeriod,previewValid,periodValid} from "./ReservationPreviewControls";
import {useState,useId,useRef,type ReactNode,type KeyboardEvent} from "react";
import "./reservation-form.css";
import type {ConfigRecord,ConfigValue} from "./additionalConfigApi";
import {canonicalDraftHost} from "./AdditionalUi";
import ReservationWindowFields,{seoulReservationDateTime} from "./ReservationWindowFields";
import {defaultWeekly,type TimeWindow,type RuleWhen} from "./TimeRuleEditor";
import QuotaLockFields from "./QuotaLockFields";
import QuotaCalendarFields from "./QuotaCalendarFields";
import {quotaLockDraft,quotaLockForSave,quotaLockText,quotaLockValid,type QuotaLock} from "./quotaLock";
import {quotaCalendarForEdit,quotaCalendarValid,type QuotaCalendar} from "./quotaSchedule";
import ReservationDurationFields,{reservationDurationForMinutes,reservationDurationMinutes} from "./ReservationDurationFields";
export function reservationWindowValid(w:TimeWindow):boolean{if(!w||typeof w.window_id!=="string"||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(w.window_id)||w.kind!=="BLOCK_WINDOW"||typeof w.enabled!=="boolean"||!w.when)return false;const t=w.when;if(t.recurrence==="WEEKLY"){if(!Array.isArray(t.weekdays)||!t.weekdays.length||new Set(t.weekdays).size!==t.weekdays.length||!t.weekdays.every(d=>Number.isInteger(d)&&d>=1&&d<=7)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(t.start_local)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(t.end_local??"")||![0,1].includes(t.end_day_offset??-1)||typeof t.timezone!=="string"||!t.timezone||t.timezone.length>80||t.timezone!==t.timezone.trim()||t.dst_gap!=="SKIP"||t.dst_overlap!=="EARLIER_ONCE")return false;try{new Intl.DateTimeFormat("en",{timeZone:t.timezone});}catch{return false;}const mins=(s:string)=>Number(s.slice(0,2))*60+Number(s.slice(3)),n=mins(t.end_local!)-mins(t.start_local)+1440*t.end_day_offset!;return n>0&&n<=1440;}if(t.recurrence!=="ONCE"||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(t.start_at)||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(t.end_at??""))return false;const n=Date.parse(t.end_at!)-Date.parse(t.start_at);return Number.isFinite(n)&&new Date(t.start_at).toISOString()===t.start_at&&new Date(t.end_at!).toISOString()===t.end_at&&n>0&&n<=86400000;}
export const newBlockWindow=():TimeWindow=>({window_id:crypto.randomUUID(),kind:"BLOCK_WINDOW",enabled:true,when:{...defaultWeekly(),end_local:"10:00",end_day_offset:0}});
export function reservationWindowLabel(w:TimeWindow){if(!reservationWindowValid(w))return "저장 원문 확인 필요";const t=w.when;return t.recurrence==="WEEKLY"?`${t.start_local}–${t.end_day_offset?"다음 날 ":""}${t.end_local} · ${t.timezone}`:`${seoulReservationDateTime(t.start_at).replace("T"," ")}–${seoulReservationDateTime(t.end_at??"").replace("T"," ")} · 한국 시간`;}
type ReservationMetadata={name:string;additional_scopes:{host:string;include_subdomains:boolean}[];start_date:string|null;end_date:string|null};
type EditorProps={modal?:boolean;localEdit?:boolean;persistMetadata?:boolean;awaitingConnection?:boolean;actionsContainer?:HTMLElement|null;value:ConfigValue;rows:ConfigRecord[];quotaMembers?:ConfigRecord[];id:string;creating:boolean;busy:boolean;loaded:boolean;blocked:boolean;pending:boolean;change:(patch:Partial<ConfigValue>)=>void;save:(value?:ConfigValue)=>void;close:()=>void;closeDraft?:(confirmed?:boolean)=>void;conflict:ReactNode;openExisting:(row:ConfigRecord)=>void;saveQuotas?:(hosts:string[],limit:number|null,lock?:QuotaLock,calendar?:QuotaCalendar)=>void};
const weekdayNames=["월","화","수","목","금","토","일"];
function ConfirmationSummary({host,preview,blocks}:{host:string;preview:ReturnType<typeof useReservationPreview>[0];blocks:TimeWindow[]}){
 const days=(v:number[])=>Array.isArray(v)?v.map(d=>weekdayNames[d-1]).filter(Boolean).join("·")||"요일 선택 필요":"요일 확인 필요";
 const period=preview.noPeriod?"기간 없음":`${preview.startDate||"시작일 선택"} ~ ${preview.endDate||"종료일 선택"}`;
 return <section className="reservation-confirmation" aria-label="예약 설정 상태"><h3>설정 상태</h3><dl><div><dt>사이트</dt><dd>{host||"사이트 입력 필요"}</dd></div>
 {blocks.length?blocks.map((w,i)=><div key={w.window_id}><dt>시간대 {i+1}</dt><dd>{w.enabled?"사용":"꺼짐"} · {!reservationWindowValid(w)?"시간 설정 확인 필요":w.when?.recurrence==="WEEKLY"?`${days(w.when.weekdays)} ${w.when.start_local}–${w.when.end_day_offset?"다음 날 ":""}${w.when.end_local}`:reservationWindowLabel(w)}</dd></div>):<div><dt>시간대</dt><dd>없음 · 저장하면 기존 차단 시간대만 제거</dd></div>}
 <div><dt>적용 기간</dt><dd>{period}{!preview.noPeriod?" · 미리보기":""}</dd></div></dl></section>;
}
export default function SiteReservationEditor(p:EditorProps){
 const {value,rows,id,creating,busy,loaded,blocked,pending,change,save,close,closeDraft,conflict,openExisting}=p;
 const metadata=value.reservation as ReservationMetadata|undefined;
 const quotaSource=p.quotaMembers?.[0]?.value??value;
 const editingQuota=Boolean(p.quotaMembers?.length);
 const originalHosts=p.quotaMembers?.map(row=>(row.value.scope as {host?:string}|undefined)?.host??"")??[];
 const savedQuotaLock=quotaLockDraft(quotaSource.quota_lock);
 const savedCalendar=quotaCalendarForEdit(quotaSource.quota_schedule);
 const startingUsage=reservationDurationForMinutes(creating?30:typeof quotaSource.daily_limit_ms==="number"?quotaSource.daily_limit_ms/60000:null);
 const fixedTab=editingQuota?"usage":null;
 const [draft,updatePreview]=useReservationPreview({
  ...((p.persistMetadata||p.awaitingConnection||editingQuota)?{...savedQuotaLock,usageHours:startingUsage.hours,usageMinutes:startingUsage.minutes,quotaPolicyDraft:true as const}:{}),
  ...(metadata?{setName:metadata.name,setHosts:metadata.additional_scopes.map(scope=>scope.host),
   noPeriod:!metadata.start_date,startDate:metadata.start_date??"",endDate:metadata.end_date??""}:{}),
  ...(editingQuota?{tab:"usage",setHosts:originalHosts}:{}),
 });
 const preview:typeof draft=fixedTab?{...draft,tab:fixedTab}:draft;
 const formId=useId();
 const siteField=useRef<HTMLInputElement>(null);
 const [previewConfirmed,setPreviewConfirmed]=useState(false);
 const [setError,setSetError]=useState("");
 const setInput=preview.siteInput??"";
 const changePreview=(patch:Parameters<typeof updatePreview>[0])=>{setPreviewConfirmed(false);updatePreview(patch);};
 const scope=value.scope as {host?:string}|undefined;
 const setHosts=[...new Set([...(!editingQuota&&scope?.host?[scope.host]:[]),...(preview.setHosts??[])])];
 const pendingHost=(()=>{try{return setInput.trim()?canonicalDraftHost(setInput):"";}catch{return "";}})();
 const hostsToSave=[...new Set([...setHosts,...(pendingHost?[pendingHost]:[])])];
 const setDraft=!editingQuota&&!p.persistMetadata&&(!!p.localEdit||p.awaitingConnection||creating&&!scope?.host||!!preview.setName?.trim()||!!preview.setHosts?.length||!!setInput.trim());
 const addSetHost=(raw:string)=>{
  try{
   const host=canonicalDraftHost(raw);
   if(!host)throw Error();
   changePreview({setHosts:[...new Set([...(preview.setHosts??[]),host])],siteInput:""});
   setSetError("");
  }catch{setSetError("사이트 도메인을 확인하세요.");}
  siteField.current?.focus();
 };
 const validSet=(!setInput.trim()||!!pendingHost)&&hostsToSave.length>0&&hostsToSave.every(h=>{try{return canonicalDraftHost(h)===h;}catch{return false;}})&&previewValid(preview)&&(preview.tab==="usage"||blocksValid());
 const quotaPolicyDraft=p.persistMetadata||p.awaitingConnection||preview.quotaPolicyDraft;
 const usageDuration={hours:preview.usageHours,minutes:preview.usageMinutes};
 const usageMinutes=reservationDurationMinutes(usageDuration);
 function blocksValid(){const ws=Array.isArray(value.windows)?value.windows as TimeWindow[]:[];return ws.length>0&&ws.every(reservationWindowValid);}
 const confirmSet=()=>{
  changePreview({setName:preview.setName?.trim()||hostsToSave[0],setHosts:hostsToSave.filter(host=>host!==scope?.host),
   setSummary:preview.tab==="usage"?[`${usageMinutes??0}분 사용`,quotaLockText(quotaLockForSave(preview))].join(" · "):
    (Array.isArray(value.windows)?(value.windows as TimeWindow[]).map(w=>w.when.recurrence==="WEEKLY"?`${w.when.weekdays.map(d=>weekdayNames[d-1]).join("·")} ${w.when.start_local}–${w.when.end_local}`:reservationWindowLabel(w)).join(" / "):"")});
  if(closeDraft)closeDraft(true);else setPreviewConfirmed(true);
 };
 const windows=Array.isArray(value.windows)?value.windows as TimeWindow[]:null;
 const blocks=windows?.filter(w=>w?.kind==="BLOCK_WINDOW")??[];
 let hostValid=false;try{hostValid=!!scope?.host&&canonicalDraftHost(scope.host)===scope.host;}catch{/* Do not replace invalid input. */}
 const savedScope=hostValid?scope?.host:(creating||p.localEdit)&&!scope?.host?hostsToSave[0]:undefined;
 const duplicate=creating?rows.filter(r=>r.config_id!==id&&r.value.kind==="SITE_TIME"&&(r.value.scope as {host?:string})?.host===savedScope&&Array.isArray(r.value.windows)&&r.value.windows.some(w=>w?.kind==="BLOCK_WINDOW")):[];
 const uniqueWindows=!!windows&&new Set(windows.map(w=>w?.window_id)).size===windows.length;
 const otherWindowsValid=!!windows&&windows.filter(w=>w?.kind!=="BLOCK_WINDOW").every(w=>w?.kind==="ALLOW_WINDOW"&&reservationWindowValid({...w,kind:"BLOCK_WINDOW"}));
 const weeklyOnly=blocks.length>0&&blocks.every(w=>w.when?.recurrence==="WEEKLY");
 const enabledWindows=blocks.filter(w=>w.enabled);
 const noMatchingDay=weeklyOnly&&!preview.noPeriod&&periodValid(preview)&&enabledWindows.length>0&&enabledWindows.every(w=>
  w.when?.recurrence==="WEEKLY"&&Array.isArray(w.when.weekdays)&&!quotaCalendarValid({
   weekdays:w.when.weekdays,start_date:preview.startDate,end_date:preview.endDate,
  }));
 const valid=value.kind==="SITE_TIME"&&!!windows&&!!savedScope&&!duplicate.length&&uniqueWindows&&otherWindowsValid&&blocks.every(reservationWindowValid)&&
  (!p.persistMetadata||(!setInput.trim()||!!pendingHost)&&hostsToSave.length<=50&&
   (hostsToSave.length<2||value.daily_limit_ms===null)&&(!weeklyOnly||periodValid(preview)&&!noMatchingDay));
 const saveWindow=()=>{
  if(!p.persistMetadata){save();return;}
  if(!savedScope)return;
  const baseScope=value.scope as {host?:string;include_subdomains?:boolean};
  const additional_scopes=hostsToSave.filter(host=>host!==savedScope).map(host=>
   metadata?.additional_scopes.find(prior=>prior.host===host)??{host,include_subdomains:true});
  const hasPeriod=weeklyOnly&&!preview.noPeriod;
  const reservation:ReservationMetadata={name:metadata?.name??"",additional_scopes,
   start_date:hasPeriod?preview.startDate:null,end_date:hasPeriod?preview.endDate:null};
  save({...value,scope:{host:savedScope,include_subdomains:baseScope.include_subdomains??true},reservation});
 };
 const update=(windowId:string,patch:Partial<TimeWindow>)=>change({windows:windows!.map(w=>w.kind==="BLOCK_WINDOW"&&w.window_id===windowId?{...w,...patch}:w)});
 const tabKeyDown=(event:KeyboardEvent<HTMLButtonElement>)=>{if(fixedTab||!["ArrowLeft","ArrowRight","Home","End"].includes(event.key))return;event.preventDefault();const tab=event.key==="Home"?"usage":event.key==="End"?"window":preview.tab==="usage"?"window":"usage";changePreview({tab});event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`#reservation-tab-${tab}`)?.focus();};
 const siteLimitMode=Boolean(quotaPolicyDraft)&&preview.tab==="usage";
 const noLimit=!usageDuration.hours&&!usageDuration.minutes;
 const limitValid=usageMinutes!==null||noLimit&&!creating&&!editingQuota;
 const quotaCalendar=preview.quotaCalendar??savedCalendar;
 const calendarValid=!!quotaCalendar&&quotaCalendarValid(quotaCalendar);
 const lockForSave=quotaLockForSave(preview);
 const priorLock=savedQuotaLock?quotaLockForSave(savedQuotaLock):undefined;
 const sameLock=lockForSave?.duration_ms===priorLock?.duration_ms&&lockForSave?.repeat===priorLock?.repeat;
 const quotaChanged=!editingQuota||usageMinutes!==Number(quotaSource.daily_limit_ms)/60000||!sameLock||
  JSON.stringify(quotaCalendar)!==JSON.stringify(savedCalendar)||
  hostsToSave.length!==originalHosts.length||hostsToSave.some(host=>!originalHosts.includes(host));
 const quotaValid=limitValid&&(noLimit||!!savedQuotaLock&&quotaLockValid(preview)&&calendarValid)&&
  (editingQuota?hostsToSave.length>0:!!savedScope)&&hostsToSave.length<=50&&(!setInput.trim()||!!pendingHost);
 const canPreview=hostValid&&!duplicate.length&&previewValid(preview);
 const saveQuota=()=>{
  p.saveQuotas?.(hostsToSave,usageMinutes===null?null:usageMinutes*60000,
   noLimit?undefined:lockForSave,noLimit?undefined:editingQuota?quotaCalendar??undefined:preview.quotaCalendar);
 };
 const draftValid=siteLimitMode?quotaValid:validSet;
 const actions=<div className="reservation-submit-area">
  {setDraft&&<p className="reservation-save-note">초안은 Chrome 연결이 확인되면 저장할 수 있습니다.</p>}
  {!p.persistMetadata&&!setDraft&&preview.tab==="usage"&&<p className="reservation-save-note">미리보기 · 아직 실제 차단에 적용되지 않습니다.</p>}
  {previewConfirmed&&<p role="status">미리보기를 확인했습니다. 실제 차단은 적용하지 않았습니다.</p>}
  <footer className="reservation-actions">
   <button className="reservation-secondary" type="button" disabled={busy||pending} onClick={close}>취소</button>
   {setDraft?<button className="reservation-primary" type="button" disabled={busy||!draftValid} onClick={confirmSet}>{p.localEdit?"변경사항 저장":p.awaitingConnection?"초안 저장":"예약 추가"}</button>
   :!siteLimitMode&&preview.tab==="usage"?<button className="reservation-primary" type="button" disabled={busy||!loaded||!canPreview} onClick={confirmSet}>{creating?"예약 추가":"변경사항 저장"}</button>
   :<button className="reservation-primary" type="submit" form={formId} disabled={busy||!loaded||blocked||(siteLimitMode?!p.saveQuotas||!quotaValid||!quotaChanged&&!pending:!valid)}>{pending?"같은 저장 요청 결과 다시 확인":creating&&p.modal?"예약 추가":"예약 저장"}</button>}
  </footer>
 </div>;
 return <div className="reservation-editor-column">{!p.modal&&<button type="button" className="reservation-back" disabled={busy} onClick={()=>{if(closeDraft)closeDraft();else close();}}>예약 목록</button>}
 <form id={formId} className="reservation-editor reservation-card reservation-site-editor" onSubmit={e=>{
  e.preventDefault();
  if(setDraft||blocked||busy||!loaded)return;
  if(siteLimitMode&&quotaValid&&(quotaChanged||pending))saveQuota();
  else if(preview.tab==="window"&&valid)saveWindow();
 }}>
 <fieldset disabled={busy&&!p.awaitingConnection||!loaded||!editingQuota&&!!windows&&!uniqueWindows}>
 {!p.modal&&<header className="reservation-form-title"><h2>{creating?"예약 추가":"변경사항 저장"}</h2></header>}
 <section className="reservation-form-section reservation-mode-section">
  <div role="tablist" aria-label="제한 방식" className="reservation-mode-tabs">
   {(["usage","window"] as const).map(tab=><button key={tab} id={`reservation-tab-${tab}`} type="button" role="tab"
    aria-label={tab==="usage"?"사용시간 제한":"시간대 제한"} aria-selected={preview.tab===tab}
    tabIndex={preview.tab===tab?0:-1} disabled={pending||!!fixedTab&&fixedTab!==tab} onKeyDown={tabKeyDown}
    aria-controls={`reservation-panel-${tab}`} onClick={()=>changePreview({tab})}>
    <span className={"reservation-mode-icon reservation-mode-icon-"+tab} aria-hidden="true"/>
    <strong>{tab==="usage"?"사용시간 제한":"시간대 제한"}</strong>
   </button>)}
  </div>
 </section>
 <section className="reservation-form-section reservation-set-draft">
  <h3>사이트</h3>
  <div className="reservation-set-add">
   <input ref={siteField} aria-label="묶음에 추가할 사이트" aria-invalid={setError?true:undefined} aria-describedby={setError?formId+"-site-error":undefined}
    inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="예: youtube.com" value={setInput} disabled={pending}
    onChange={e=>{changePreview({siteInput:e.target.value});setSetError("");}}
    onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing){e.preventDefault();if(setInput.trim())addSetHost(setInput);}}}/>
   <button type="button" disabled={pending||!setInput.trim()} onClick={()=>addSetHost(setInput)}>사이트 추가</button>
  </div>
  {setHosts.length>0&&<div className="reservation-set-chips">{setHosts.map(host=><span key={host}>
   <SiteMark host={host}/><span className="reservation-chip-domain">{host}</span>
   {(editingQuota||creating||host!==scope?.host)&&<button type="button" aria-label={host+" 묶음에서 제외"} disabled={pending} onClick={()=>{
    if(host===scope?.host&&creating)change({scope:{...value.scope as object,host:""}});
    changePreview({setHosts:(preview.setHosts??[]).filter(h=>h!==host)});
    siteField.current?.focus();
   }}>×</button>}
  </span>)}</div>}
  {setError&&<p role="alert" id={formId+"-site-error"}>{setError}</p>}
  {!creating&&preview.tab==="window"&&<p className="reservation-existing-scope">기존 설정: {Boolean((value.scope as {include_subdomains?:boolean})?.include_subdomains)?"하위 도메인 포함":"입력한 도메인만"} · {value.enabled?"사용 중":"사용 안 함"}</p>}
 </section>
 {!setDraft&&!!scope?.host&&!hostValid&&<p role="alert">기존 사이트 도메인을 확인할 수 없습니다.</p>}
 {!setDraft&&!siteLimitMode&&duplicate.length>0&&<div role="alert"><p>이미 시간대 제한이 있는 사이트입니다.</p>{duplicate.map(r=><button key={r.config_id} type="button" onClick={()=>openExisting(r)}>기존 사이트 정책 열기</button>)}</div>}
 <div hidden={preview.tab!=="usage"} id="reservation-panel-usage" role="tabpanel" aria-labelledby="reservation-tab-usage">
  {preview.tab==="usage"&&<><section className="reservation-form-section reservation-quota-limit">
   <h3>사용 가능 시간</h3>
   <ReservationDurationFields label="사용 가능 시간" {...usageDuration} disabled={pending} form={siteLimitMode?undefined:"reservation-ui-preview-only"}
    onChange={({hours,minutes})=>changePreview({usageHours:hours,usageMinutes:minutes})}/>
   {!limitValid&&<p role="alert">사용 가능 시간을 1분부터 24시간 사이로 입력하세요.</p>}
  </section>{(savedQuotaLock||!siteLimitMode)
   ?<QuotaLockFields draft={preview} change={changePreview} disabled={pending||noLimit} form={siteLimitMode?undefined:"reservation-ui-preview-only"}/>
   :<p role="alert">저장된 잠금 설정을 확인할 수 없습니다. 예약을 다시 조회하세요.</p>}
   {quotaCalendar
    ?<QuotaCalendarFields calendar={quotaCalendar} disabled={pending||noLimit}
      onChange={calendar=>changePreview({quotaCalendar:calendar})}/>
    :<p role="alert">저장된 요일과 날짜를 확인할 수 없습니다. 예약을 다시 조회하세요.</p>}</>}
 </div>
 <div hidden={preview.tab!=="window"} id="reservation-panel-window" role="tabpanel" aria-labelledby="reservation-tab-window">
 {preview.tab==="window"&&<>
 {windows&&!uniqueWindows&&<p role="alert">중복된 시간 설정을 확인해 주세요. 기존 설정은 유지됩니다.</p>}
 {windows&&!otherWindowsValid&&<p role="alert">기존 시간 설정을 확인할 수 없습니다. 설정을 유지합니다.</p>}
 {!windows?<p role="alert">저장된 시간 설정을 확인할 수 없습니다.</p>:<section className="reservation-form-section reservation-window-section"><h3>잠금 시간</h3>
 {blocks.map(w=><section className="reservation-window-card" key={w.window_id} aria-label="차단 시간 설정">{!w.enabled&&<p role="status">사용 중지된 예약입니다.</p>}
 {w.when&&((w.when.recurrence==="WEEKLY"&&Array.isArray(w.when.weekdays)&&typeof w.when.start_local==="string"&&typeof w.when.timezone==="string")||(w.when.recurrence==="ONCE"&&typeof w.when.start_at==="string"))?<ReservationWindowFields value={w.when} onChange={(when:RuleWhen)=>update(w.window_id,{when})}/>:<p role="alert">시간 설정을 확인할 수 없습니다. 다시 조회해 주세요.</p>}
 {!reservationWindowValid(w)&&<p role="alert">요일과 시작·종료 시각을 확인하세요. 차단 시간은 최대 24시간입니다.</p>}</section>)}
 {!blocks.length&&<p>차단 시간대가 없습니다. 기존 하루 한도는 유지됩니다.</p>}
</section>}
 {quotaPolicyDraft&&weeklyOnly&&<><PreviewPeriod draft={preview} change={changePreview}/>
  {noMatchingDay&&<p role="alert">선택한 날짜에 해당하는 요일을 포함해 주세요.</p>}</>}
 </>}
 </div>
 {!quotaPolicyDraft&&preview.tab==="window"&&<><PreviewPeriod draft={preview} change={changePreview}/>
  <ConfirmationSummary host={setDraft?hostsToSave.join(", "):scope?.host??""} preview={preview} blocks={blocks}/></>}
 {conflict}
 {p.actionsContainer?createPortal(actions,p.actionsContainer):actions}

 </fieldset></form></div>;
}
