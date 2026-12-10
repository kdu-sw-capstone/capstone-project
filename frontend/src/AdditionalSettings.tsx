import {wakeContentSettings} from "./executionWake";
import {cadenceDefaults} from "./CadenceSettingsSummary";
import {confirmCadenceDraftReset} from "./cadenceDraftReset";
import ReservationEditorDialog from "./ReservationEditorDialog";
import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {ApiError,UiError,diagnosticCode,message} from "./api";
import {Panel,Toggle,canonicalDraftHost} from "./AdditionalUi";
import HostScopeEditor,{type HostScope} from "./HostScopeEditor";
import {WhenEditor,type RuleWhen} from "./TimeRuleEditor";
import {internalFeatures} from "./additionalFeatures";
import {configWrite,configDelete,listConfigs,readConfig,sameConfigValue,type ConfigRecord,type ConfigValue} from "./additionalConfigApi";
import RuntimeDeliveryPanel from "./RuntimeDeliveryPanel";
import DailyUsagePanel from "./DailyUsagePanel";
import ScheduleExecutionPanel from "./ScheduleExecutionPanel";
import DeletedConfigReleasePanel,{type DeletedConfigRef} from "./DeletedConfigReleasePanel";
import {configDelivery} from "./runtimeDeliveryState";
import ReservationView from "./ReservationView";
import {newBlockWindow} from "./SiteReservationEditor";
import type {QuotaLock,QuotaLockDraft} from "./quotaLock";
import type {QuotaCalendar} from "./quotaSchedule";
import {blankSiteTime,planSiteQuotas,quotaMemberIds,QuotaEditConflict,verifyQuotaBatch} from "./reservationQuotaBatch";
import SiteContentEditor,{contentEditorShape,loadBlurProfile,type ContentView,type ContentService} from "./SiteContentEditor";
import {builtInAdultCatalog} from "./SiteAdultDomains";

import {type LegacyContentEvidence} from "./contentSourceEvidence";

type Kind=ConfigValue["kind"];
type SiteQuotaWrite={host:string;id:string;version?:number;write:ReturnType<typeof configWrite>};
type SiteQuotaBatch={writes:SiteQuotaWrite[];completed:number;count:number;deleting:boolean;
 verification?:{groupId:string;ids:string[];versions:Map<string,number>}};

function focusScheduleLabel(value:ConfigValue){
 const name=typeof value.name==="string"&&value.name.trim()?value.name.trim():"집중 세션 예약";
 const when=value.when as RuleWhen|undefined;
 if(when?.recurrence==="WEEKLY"&&typeof when.start_local==="string"&&Array.isArray(when.weekdays)){
  const days=when.weekdays.map(day=>"월화수목금토일"[day-1]).filter(Boolean).join("·");
  return {name,time:["매주",days,when.start_local,when.timezone==="Asia/Seoul"?"":when.timezone].filter(Boolean).join(" ")};
 }
 if(when?.recurrence==="ONCE"&&Number.isFinite(Date.parse(when.start_at))){
  const time=new Intl.DateTimeFormat("ko-KR",{dateStyle:"short",timeStyle:"short",timeZone:"Asia/Seoul"}).format(Date.parse(when.start_at));
  return {name,time};
 }
 return {name,time:"시작 시각 미확인"};
}

const unsupportedFocusRecurrence=(value?:ConfigValue)=>
 value?.kind==="FOCUS_SCHEDULE"&&(value.when as RuleWhen|undefined)?.recurrence!=="WEEKLY";
// An automatic start needs one full minute left in its fixed window.
const minimumWeeklyFocusMinutes=2;
const scheduledFocusMinimum=(value:ConfigValue,version?:number)=>
 value.enabled===false&&version!==undefined?1:minimumWeeklyFocusMinutes;
function invalidScheduledFocusDuration(value:ConfigValue,version?:number){
 if(value.kind!=="FOCUS_SCHEDULE")return false;
 const minutes=value.duration_minutes;
 return typeof minutes!=="number"||!Number.isInteger(minutes)||minutes<scheduledFocusMinimum(value,version)||minutes>180;
}
const names:Record<Kind,string>={CONTENT:"콘텐츠 제한",CADENCE:"반복 집중·휴식",SITE_TIME:"사이트별 하루 이용 한도",FOCUS_SCHEDULE:"집중 세션 예약 · 별도"};
function blank(kind:Kind,id:string):ConfigValue {
 if(kind==="CONTENT")return {kind,features:internalFeatures.map(([feature_id])=>({feature_id,enabled:false,required:true})),keyword:{enabled:false,match_profile:"URL_BOUNDARY_1",terms:[],exceptions:[],scope:"FOCUS_FROZEN"},adult:{enabled:false,artifact_id:null,artifact_sha256:null,custom_hosts:[],exceptions:[],scope:"FOCUS_FROZEN"},blur:{enabled:false,sensitivity:"HIGH",model_profile_id:null,profile_sha256:null,scope:"FOCUS_FROZEN"}};
 if(kind==="CADENCE")return {kind,enabled:false,focus_minutes:25,...cadenceDefaults,auto_start_next:true,rest_clock:"ELAPSED_WALL_CLOCK",missed_focus:"WAIT_USER",deadline_at:null};
 if(kind==="SITE_TIME")return blankSiteTime(id);
 return {kind,schedule_id:id,enabled:false,name:"",when:{recurrence:"WEEKLY",weekdays:[1,2,3,4,5],start_local:"09:00",timezone:"Asia/Seoul",dst_gap:"SKIP",dst_overlap:"EARLIER_ONCE"},duration_minutes:25,conflict:"WAIT_FIXED_END",minimum_remaining_ms:60000};
}
// Apply only explicitly edited draft fields; retain the selected installation's provenance.
export function unboundContentPatch(draft:ConfigValue,current:ConfigValue):Partial<ConfigValue>{
 const base=blank("CONTENT",""),patch:Partial<ConfigValue>={};
 const edited=(draft.features as Feature[]).filter(feature=>JSON.stringify(feature)!==JSON.stringify((base.features as Feature[]).find(row=>row.feature_id===feature.feature_id)));
 if(edited.length)patch.features=[...(current.features as Feature[]).filter(row=>!edited.some(edit=>edit.feature_id===row.feature_id)),...edited];
 for(const [field,keys] of [["keyword",["enabled","terms","exceptions"]],["adult",["enabled","custom_hosts","exceptions"]],["blur",["enabled"]]] as const){const before=base[field] as Nested,after=draft[field] as Nested,existing=current[field] as Nested,changed=Object.fromEntries(keys.filter(key=>JSON.stringify(before[key])!==JSON.stringify(after[key])).map(key=>[key,after[key]]));if(Object.keys(changed).length)patch[field]={...existing,...changed};}
 return patch;
}

type Editor={id:string;version?:number;value:ConfigValue;purpose?:"reservation"|"quota";quotaMembers?:ConfigRecord[];quotaMemberIdsAtOpen?:string[];quotaLockEdit?:QuotaLockDraft;quotaCalendarEdit?:{base:QuotaCalendar;value:QuotaCalendar}};
// Typed projections of already schema-tagged editor objects; the server revalidates every field.
type Feature={feature_id:string;enabled:boolean;required:true};
type Nested=Record<string,unknown>;
// Only switch edits can be replayed automatically against a newer settings version.
function rebaseContentSwitches(base:ConfigValue,draft:ConfigValue,prepared:ConfigValue,latest:ConfigValue):ConfigValue|null {
 if(!contentEditorShape(latest))return null;
 const rebased={...latest};
 const switchFields=["keyword","adult","blur"];
 for(const field of new Set([...Object.keys(base),...Object.keys(draft)])){
  if(sameConfigValue(base[field],draft[field]))continue;
  if(!switchFields.includes(field))return null;
  const before=base[field] as Nested,desired=draft[field] as Nested,current=latest[field] as Nested;
  const evidence=field==="adult"?["artifact_id","artifact_sha256"]:field==="blur"?["model_profile_id","profile_sha256"]:[];
  const changed=Object.keys({...before,...desired}).filter(key=>!sameConfigValue(before[key],desired[key]));
  if(before.enabled===desired.enabled||changed.some(key=>key!=="enabled"&&
     !(desired.enabled===true&&evidence.includes(key)&&before[key]===null)))return null;
  rebased[field]={...current,enabled:desired.enabled};
  if(desired.enabled===true&&evidence.every(key=>current[key]===null)){
   for(const key of evidence)(rebased[field] as Nested)[key]=(prepared[field] as Nested)[key];
  }
 }
 return rebased;
}

export default function AdditionalSettings({installations,contentView,featureNavigation=0,autoSaveContent=false,scheduleView=false,currentExecutor,cadenceOwner,onSites=()=>{}}:{installations:{executor_id:string;client_version:string}[];contentView?:ContentView;featureNavigation?:number;autoSaveContent?:boolean;scheduleView?:boolean;currentExecutor?:string|null;cadenceOwner?:string;onSites?:()=>void;legacy?:LegacyContentEvidence}) {
 const [executor,setExecutor]=useState(""),[rows,setRows]=useState<ConfigRecord[]>([]),[editor,setEditor]=useState<Editor|null>(null);
 const [busy,setBusy]=useState(false),[loaded,setLoaded]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const deletePending=useRef<ReturnType<typeof configDelete>|null>(null);
 const pendingQuotas=useRef<SiteQuotaBatch|null>(null);
 const quotaGroupId=useRef<string|null>(null);
 const generation=useRef(0),pending=useRef<ReturnType<typeof configWrite>|null>(null);
 const [keywordText,setKeywordText]=useState("");
 const [contentReset,setContentReset]=useState(0);
 const [selectedService,setSelectedService]=useState<{navigation:number;service:ContentService}|null>(null);
 const serviceSelection={
  value:selectedService?.navigation===featureNavigation?selectedService.service:null,
  select:(service:ContentService)=>setSelectedService({navigation:featureNavigation,service}),
 };
 const [pendingContentEdit,setPendingContentEdit]=useState(false);
 const [retry,setRetry]=useState(0),[confirmDelete,setConfirmDelete]=useState<ConfigRecord|null>(null);
 const [deleted,setDeleted]=useState<DeletedConfigRef[]>([]);
 const priorExecutor=useRef("");
 function fail(error:unknown){
  const cause=error instanceof UiError&&error.cause instanceof ApiError?error.cause:error;
  if(scheduleView&&cause instanceof ApiError&&cause.code==="EXTENSION_UPDATE_REQUIRED"){
   setError("이 예약 설정을 저장하려면 FoCurve Chrome 확장을 0.1.41 이상으로 업데이트하세요.");
   return;
  }
  if(scheduleView&&cause instanceof ApiError&&cause.code==="UNSUPPORTED_CONTRACT"){
   const version=installations.find(row=>row.executor_id===executor)?.client_version;
   setError(`현재 Chrome 확장${version?` ${version}`:""}이 이 예약 설정을 지원하지 않습니다. 확장을 최신 버전으로 업데이트한 뒤 저장하세요.`);
   return;
  }
  if(scheduleView&&cause instanceof ApiError&&(cause.code==="CAPABILITY_NOT_VERIFIED"||cause.code==="STALE_OWNER")){
   setError("현재 Chrome의 예약 실행 권한을 확인하지 못했습니다. 초안을 작성하고 권한이 확인되면 저장할 수 있습니다. ("+diagnosticCode(cause)+")");
   return;
  }
  setError(contentView&&cause instanceof ApiError&&cause.code==="CAPABILITY_NOT_VERIFIED"
   ? "브라우저 제한을 적용할 수 있는 연결이 아직 확인되지 않았습니다. ("+diagnosticCode(cause)+")"
   : contentView&&cause instanceof ApiError&&cause.code==="UNSUPPORTED_CONTRACT"
   ? "현재 연결된 Chrome 확장이 이 제한을 지원하지 않아 저장하지 못했습니다. ("+diagnosticCode(cause)+")"
   : message(error));
  if(cause instanceof ApiError&&cause.status===401)window.dispatchEvent(new Event("focurve:authentication-expired"));
 }
 const [conflict,setConflict]=useState<{id:string;latest:ConfigRecord|null}|null>(null);
 useEffect(()=>{if((scheduleView||contentView)&&currentExecutor!==undefined)setExecutor(currentExecutor&&installations.some(i=>i.executor_id===currentExecutor)?currentExecutor:"");},[scheduleView,currentExecutor,installations,Boolean(contentView)]);
 useEffect(()=>{if(executor&&!installations.some(i=>i.executor_id===executor))setExecutor("");},[installations,executor]);
 useEffect(()=>{
  const current=++generation.current;
  if(priorExecutor.current!==executor){
   const attachingDraft=scheduleView&&priorExecutor.current===""&&!!executor;
   priorExecutor.current=executor;
   pending.current=null;pendingQuotas.current=null;deletePending.current=null;
   setEditor(previous=>attachingDraft&&previous?.version===undefined?previous:null);
   setConfirmDelete(null);setConflict(null);
  }
  setRows([]);setLoaded(false);setError("");setNotice("");setBusy(false);
  if(!executor)return;const controller=new AbortController();setBusy(true);
  const load=async()=>{
   try{return await listConfigs(executor,controller.signal);}
   catch(error){
    if(!(scheduleView||autoSaveContent&&contentView)||controller.signal.aborted||
       !(error instanceof ApiError)||error.code!=="CAPABILITY_NOT_VERIFIED")throw error;
    if(!await wakeContentSettings(executor)||controller.signal.aborted)throw error;
    return listConfigs(executor,controller.signal);
   }
  };
  void load().then(data=>{if(current===generation.current){setRows(data);setLoaded(true);}}).catch(e=>{if(current===generation.current&&!controller.signal.aborted)fail(e);}).finally(()=>{if(current===generation.current)setBusy(false);});
  return()=>{++generation.current;controller.abort();};
 },[executor,retry]);
 const deferredContentRefresh=useRef<string|null>(null);
 useLayoutEffect(()=>{
  if(!contentView||!executor||loaded){
   deferredContentRefresh.current=null;
   return;
  }
  const refresh=()=>{
   if(document.hidden)return;
   if(busy){
    deferredContentRefresh.current=executor;
    return;
   }
   if(error.includes("CAPABILITY_NOT_VERIFIED"))setRetry(value=>value+1);
  };
  window.addEventListener("focus",refresh);
  document.addEventListener("visibilitychange",refresh);
  if(!busy){
   const returnedWhileLoading=deferredContentRefresh.current===executor;
   deferredContentRefresh.current=null;
   if(returnedWhileLoading)refresh();
  }
  return()=>{
   window.removeEventListener("focus",refresh);
   document.removeEventListener("visibilitychange",refresh);
  };
 },[contentView,executor,loaded,busy,error]);

 function openEditor(next:Editor){pendingQuotas.current=null;quotaGroupId.current=null;setEditor(next);setConflict(null);if(!scheduleView||loaded)setError("");setKeywordText(((next.value.keyword as Nested|undefined)?.terms as string[]|undefined)?.join("\n")??"");}
 function change(patch:Partial<ConfigValue>){pending.current=null;setNotice("");if(autoSaveContent)setError("");setEditor(old=>old?{...old,value:{...old.value,...patch}}:null);}
 function changeQuotaLock(quotaLockEdit:QuotaLockDraft){pending.current=null;setNotice("");setEditor(old=>old?{...old,quotaLockEdit}:null);}
 function changeQuotaCalendar(quotaCalendarEdit:{base:QuotaCalendar;value:QuotaCalendar}){pending.current=null;setNotice("");setEditor(old=>old?{...old,quotaCalendarEdit}:null);}
 async function save(reservationValue?:ConfigValue){
  if(contentView&&pendingContentEdit)return;
   if(!editor||busy||!loaded||conflict)return;
   const draft=reservationValue??editor.value;
   if(unsupportedFocusRecurrence(draft)||invalidScheduledFocusDuration(draft,editor.version))return;
  setBusy(true);setError("");setNotice("");const current=generation.current;
  try {
   // Freeze this payload/key. Explicit retry reuses it after a lost response.
    let value=editor.value.kind==="CADENCE"?{...editor.value,auto_start_next:Number(editor.value.cycles)>1}:draft;
   if(value.kind==="SITE_TIME"&&value.daily_limit_ms===null&&(value.quota_schedule!==undefined||value.quota_lock!==undefined||value.quota_group_id!==undefined)){
    value={...value};
    delete value.quota_schedule;
    delete value.quota_lock;
    delete value.quota_group_id;
   }
   if(value.kind==="CONTENT"&&contentEditorShape(value)){
    const adult=value.adult as Nested;
    if(adult.enabled===true&&adult.artifact_id===null&&adult.artifact_sha256===null)
     value={...value,adult:{...adult,...builtInAdultCatalog}};
    const blur=value.blur as Nested;
    if(blur.enabled===true&&blur.model_profile_id===null&&blur.profile_sha256===null){
     const profile=await loadBlurProfile();
     if(!profile)throw Error("BLUR_MODEL_UNAVAILABLE");
     if(current!==generation.current)return;
     value={...value,blur:{...blur,...profile}};
    }
   }
   pending.current??=configWrite(executor,editor.id,value,editor.version);
   const send=(write:ReturnType<typeof configWrite>)=>write.send().catch(async error=>{
    // A readable settings list can be backed by the focus capability alone.
    // Reuse the same write after waking the installed content negotiator.
    if(!(value.kind==="CONTENT"&&autoSaveContent||value.kind==="SITE_TIME"&&scheduleView)||current!==generation.current||
       !(error instanceof ApiError)||error.code!=="CAPABILITY_NOT_VERIFIED")throw error;
    if(!await wakeContentSettings(executor)||current!==generation.current||pending.current!==write)throw error;
    return write.send();
   });
   const write=pending.current;
   const saved=await send(write).catch(async error=>{
    const base=rows.find(row=>row.config_id===editor.id&&row.version===editor.version);
    if(!autoSaveContent||value.kind!=="CONTENT"||!base||current!==generation.current||
       !(error instanceof ApiError)||error.status!==412)throw error;
    pending.current=null;
    const latest=await readConfig(executor,editor.id);
    if(current!==generation.current||latest.deleted_at!==null||latest.version<=base.version)throw error;
    const rebased=rebaseContentSwitches(base.value,editor.value,value,latest.value);
    if(!rebased)throw error;
    if(sameConfigValue(rebased,latest.value))return latest;
    pending.current=configWrite(executor,editor.id,rebased,latest.version);
    return send(pending.current);
   });
   if(current!==generation.current)return;pending.current=null;setRows(old=>[...old.filter(row=>row.config_id!==saved.config_id),saved]);setEditor(scheduleView&&editor.purpose==="reservation"?null:{id:saved.config_id,version:saved.version,value:structuredClone(saved.value),purpose:editor.purpose});
   if(saved.value.kind==="CONTENT"||saved.value.kind==="SITE_TIME"&&scheduleView)void wakeContentSettings(executor);
   setNotice(saved.value.kind==="FOCUS_SCHEDULE"
    ?"예약 설정을 저장했습니다. 자동 시작은 확인되지 않았습니다."
    :"설정을 저장하고 다시 조회했습니다. 브라우저 적용 상태는 별도 확인이 필요합니다.");
  }catch(e){if(current===generation.current){fail(e);if(e instanceof ApiError&&e.status>=400&&e.status<500)pending.current=null;if(e instanceof ApiError&&e.status===412&&editor.version!==undefined)setConflict({id:editor.id,latest:null});}}
  finally{if(current===generation.current)setBusy(false);}
 }
 async function saveQuotas(hosts:string[],limit:number|null,lock?:QuotaLock,calendar?:QuotaCalendar,originalMembers?:ConfigRecord[]){
  if(!editor||editor.purpose!=="reservation"&&!originalMembers||busy||!loaded||conflict)return;
  const current=generation.current;
  setBusy(true);setError("");setNotice("");
  let batch=pendingQuotas.current;
  const locked=typeof navigator.locks?.request==="function";
  const writeQuotas=async()=>{
   if(current!==generation.current)return;
   if(!batch){
    const members=originalMembers??editor.quotaMembers;
    const latest=locked||members?await listConfigs(executor):rows;
    if(current!==generation.current)return;
    if(members)setRows(latest);
    const savedId=members?.[0]?.value.quota_group_id;
    quotaGroupId.current??=typeof savedId==="string"?savedId:crypto.randomUUID();
    const groupId=quotaGroupId.current;
    const draftId=editor.version===undefined&&!latest.some(row=>row.config_id===editor.id)?editor.id:undefined;
    const plan=planSiteQuotas({rows:latest,draftId,groupId,hosts,limit,lock,calendar,originalMembers:members,
     memberIdsAtOpen:editor.quotaMemberIdsAtOpen});
    const writes=plan.writes.map(({host,id,value,version})=>({host,id,version,write:configWrite(executor,id,value,version)}));
    const verification=members?{groupId,ids:plan.expectedIds,versions:new Map(members.map(row=>[row.config_id,row.version]))}:undefined;
    batch={writes,completed:0,count:hosts.length,deleting:!!members&&limit===null,verification};
    pendingQuotas.current=batch;
   }
   while(batch.completed<batch.writes.length){
    const {write}=batch.writes[batch.completed];
    const saved=await write.send().catch(async error=>{
     if(current!==generation.current||!(error instanceof ApiError)||error.code!=="CAPABILITY_NOT_VERIFIED")throw error;
     if(!await wakeContentSettings(executor)||current!==generation.current||pendingQuotas.current!==batch)throw error;
     return write.send();
    });
    if(current!==generation.current)return;
    batch.completed++;
    batch.verification?.versions.set(saved.config_id,saved.version);
    setRows(old=>[...old.filter(row=>row.config_id!==saved.config_id),saved]);
   }
   if(batch.verification&&batch.writes.length){
    const latest=await listConfigs(executor);
    if(current!==generation.current)return;
    setRows(latest);
    verifyQuotaBatch(latest,batch.verification.groupId,batch.verification.ids,batch.verification.versions);
   }
   pendingQuotas.current=null;
   setEditor(null);
   setNotice(batch.deleting?"예약을 삭제했습니다.":batch.verification?batch.count+"개 사이트의 예약을 저장했습니다.":
    batch.count+"개 사이트의 하루 한도를 저장하고 다시 조회했습니다.");
  };
  try{
   if(locked)await navigator.locks.request("focurve-site-quotas:"+executor,writeQuotas);
   else await writeQuotas();
  }catch(error){
   if(current!==generation.current)return;
   const active=batch?.writes[batch.completed];
   // A replay after a lost response can return a valid receipt whose readback has since advanced.
   if(batch?.verification&&active&&error instanceof UiError&&!(error instanceof QuotaEditConflict)){
    const latest=await readConfig(executor,active.id).catch(()=>null);
    if(current!==generation.current)return;
    if(latest&&latest.version>(active.version??0)+1)error=new QuotaEditConflict();
   }
   if(error instanceof QuotaEditConflict||error instanceof ApiError&&error.status>=400&&error.status<500){
    if(error instanceof QuotaEditConflict||error instanceof ApiError&&error.status===412){
     const latest=await listConfigs(executor).catch(()=>null);
     if(current!==generation.current)return;
     if(latest)setRows(latest);
    }
    pendingQuotas.current=null;
   }
   fail(batch?.verification&&error instanceof ApiError&&error.status===412?new QuotaEditConflict():error);
   if(batch?.completed&&active&&!(error instanceof ApiError&&error.status===401)){
    const savedCount=batch.completed;
    setError(previous=>`하루 한도 ${savedCount}개를 저장했습니다. ${active?.host??"다음 사이트"} 저장을 확인하세요. ${previous}`);
   }
  }finally{
   if(current===generation.current){
    setBusy(false);
    if(batch?.completed)void wakeContentSettings(executor);
   }
  }
 }
 async function readLatest(){
  if(!editor||!conflict||busy||!loaded)return;const current=generation.current;setBusy(true);setError("");setConflict({id:editor.id,latest:null});
  try{
   const latest=await readConfig(executor,editor.id);
   if(current!==generation.current)return;
   if(latest.value.kind!==editor.value.kind||latest.version<=(editor.version??0)||(latest.value.kind==="SITE_TIME"&&(latest.value.policy_id!==editor.id||latest.value.version!==latest.version)))throw new Error("충돌한 설정의 최신 종류·버전을 확인하지 못했습니다.");
   setRows(old=>[...old.filter(row=>row.config_id!==latest.config_id),...(latest.deleted_at===null?[latest]:[])]);setConflict({id:editor.id,latest});
  }catch(e){if(current===generation.current)fail(e);}
  finally{if(current===generation.current)setBusy(false);}
 }
 function resolveConflict(keepDraft:boolean){
  const latest=conflict?.latest;if(!editor||!latest||latest.deleted_at!==null||busy||!loaded)return;
  const value=structuredClone(keepDraft?editor.value:latest.value);
  if(value.kind==="SITE_TIME"){
   value.version=latest.version;
   if(keepDraft){
    if(latest.value.quota_group_id===undefined)delete value.quota_group_id;
    else value.quota_group_id=latest.value.quota_group_id;
   }
   if(scheduleView&&keepDraft&&editor.quotaLockEdit===undefined){
    if(latest.value.quota_lock===undefined)delete value.quota_lock;
    else value.quota_lock=structuredClone(latest.value.quota_lock);
   }
   if(scheduleView&&keepDraft){
    if(latest.value.quota_schedule===undefined)delete value.quota_schedule;
    else value.quota_schedule=structuredClone(latest.value.quota_schedule);
   }
  }
  pending.current=null;openEditor({id:latest.config_id,version:latest.version,value,purpose:editor.purpose,quotaLockEdit:keepDraft?editor.quotaLockEdit:undefined,quotaCalendarEdit:keepDraft?editor.quotaCalendarEdit:undefined});
  setNotice(keepDraft?"최신 버전 기준으로 편집을 계속합니다. 내 편집은 아직 저장되지 않았습니다.":"서버의 최신 저장 설정으로 바꿨습니다. 브라우저 적용 성공을 뜻하지 않습니다.");
 }
 useEffect(()=>{
  if(!contentView||!loaded||editor||!executor)return;
  const content=rows.filter(row=>row.value.kind==="CONTENT");
  if(content.length===1&&!contentEditorShape(content[0].value)){setError("저장된 콘텐츠 설정의 형식을 확인하지 못했습니다. 편집하지 않고 원본을 보존합니다.");return;}
  if(content.length===1)openEditor({id:content[0].config_id,version:content[0].version,value:structuredClone(content[0].value)});
  if(content.length===0&&autoSaveContent){const id=crypto.randomUUID();openEditor({id,value:blank("CONTENT",id)});}
  if(content.length>1)setError("콘텐츠 설정이 여러 개입니다. 설정 화면에서 확인한 뒤 편집하세요.");
 },[autoSaveContent,contentView,loaded,editor,executor,rows]);

 const value=editor?.value;
 const [unboundContent,setUnboundContent]=useState<ConfigValue>(()=>blank("CONTENT",""));
 const [connectionRequested,setConnectionRequested]=useState(false);
 const saveConnectionTrigger=useRef<HTMLButtonElement|null>(null);
 const closeConnection=()=>{setConnectionRequested(false);queueMicrotask(()=>saveConnectionTrigger.current?.focus());};
 const savedContent=editor&&rows.find(row=>row.config_id===editor.id)?.value;
 const contentBaseline=savedContent??(editor&&autoSaveContent&&contentView&&editor.version===undefined?blank("CONTENT",editor.id):undefined);
 const contentDirty=!!editor&&JSON.stringify(editor.value)!==JSON.stringify(contentBaseline);
 const contentStatus=contentDirty?"저장 전 변경사항이 있습니다.":savedContent?"저장된 설정을 보고 있습니다.":"아직 저장한 설정이 없습니다.";
 const hasUnboundChanges=JSON.stringify(unboundContent)!==JSON.stringify(blank("CONTENT",""));
 useEffect(()=>{
  if(!autoSaveContent||!contentView||!executor||!loaded||!contentDirty||!editor||busy||error||conflict||pendingContentEdit||pending.current)return;
  const timer=window.setTimeout(()=>{void save();},250);
  return()=>window.clearTimeout(timer);
 });
 function nested(field:string,patch:Nested){if(value)change({[field]:{...(value[field] as Nested),...patch}});}
 function requestDeletion(target:ConfigRecord){
  if(!loaded||busy)return;
  setBusy(true);setError("");
  const current=generation.current;
  deletePending.current??=configDelete(target);
  void deletePending.current.send().then(receipt=>{
   if(cadenceOwner&&target.value.kind==="CADENCE")confirmCadenceDraftReset(cadenceOwner,target.executor_id);
   if(current!==generation.current)return;
   if(scheduleView){setNotice("예약을 목록에서 삭제했습니다.");void wakeContentSettings(executor).catch(()=>{});}
   else{
    setNotice("삭제 요청을 저장했습니다. 실제 제한 해제는 확인 대기 중입니다.");
    setDeleted(old=>[...old.filter(r=>r.id!==target.config_id),{executor,id:target.config_id,previousVersion:target.version,operationId:receipt.operation_id}]);
   }
   setRows(old=>old.filter(r=>r.config_id!==target.config_id));
   setConfirmDelete(null);deletePending.current=null;
  }).catch(e=>{if(current===generation.current)fail(e);}).finally(()=>{if(current===generation.current)setBusy(false);});
 }
 const deletion=confirmDelete&&<div role="group" aria-label="설정 삭제 확인">{!scheduleView&&<p>설정 삭제를 요청할까요? 실제 제한 해제 확인까지 완료로 표시하지 않습니다.</p>}<button disabled={busy||!loaded} onClick={()=>requestDeletion(confirmDelete)} aria-label={scheduleView?"삭제 요청 확인":undefined}>{scheduleView?"사이트 정책 삭제":"삭제 요청 확인"}</button><button disabled={busy} onClick={()=>{deletePending.current=null;setConfirmDelete(null);}}>취소</button></div>;
 const conflictControls=conflict&&<div role="group" aria-label="설정 버전 충돌"><p>다른 변경이 먼저 저장됐습니다. 내 편집은 보존하며 자동으로 덮어쓰지 않습니다. 내 편집 전체를 계속하면 최신 서버 값과 다른 항목은 다음 저장 때 덮어쓸 수 있습니다.</p><button type="button" onClick={()=>{void readLatest();}}>최신 저장 버전 확인</button>{conflict.latest&&<><p>확인한 서버 버전 {conflict.latest.version} · {conflict.latest.deleted_at===null?"실제 적용과 별도로 확인합니다.":"설정 삭제됨 · 실제 해제 완료를 뜻하지 않습니다. 편집을 닫고 삭제 상태를 확인하세요."}</p>{conflict.latest.deleted_at===null&&<><button type="button" onClick={()=>resolveConflict(false)}>서버의 최신 설정으로 바꾸기</button><button type="button" onClick={()=>resolveConflict(true)}>최신 버전 기준으로 내 편집 계속</button></>}</>}</div>;
 const setup=<Panel title={contentView?"저장 대상 설치":"추가 집중 설정"}><p>설치별로 저장합니다. 저장 완료는 정책 적용 완료를 뜻하지 않습니다. 현재 집중의 고정 설정은 유지됩니다.</p>
   <label>설치 선택<select aria-label="설치 선택" value={executor} disabled={busy} onChange={e=>{++generation.current;setRows([]);setLoaded(false);setExecutor(e.target.value);}}><option value="">설치를 선택하세요</option>{installations.map(i=><option key={i.executor_id} value={i.executor_id}>{i.client_version} · {i.executor_id}</option>)}</select></label>
   {!installations.length&&<p>연결된 회원 설치가 없습니다. 비회원 자료는 확장 프로그램에서 관리합니다.</p>}
   {!contentView&&!scheduleView&&<>{busy&&<p role="status">설정 결과를 확인하고 있습니다.</p>}{error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}</>}
   {executor&&<button disabled={busy} onClick={()=>setRetry(n=>n+1)}>현재 저장 설정 다시 조회</button>}
   {loaded&&!scheduleView&&<><div className="additional-actions">{(Object.keys(names) as Kind[]).filter(kind=>!contentView||kind==="CONTENT").map(kind=><button key={kind} disabled={busy||!!editor||((kind==="CONTENT"||kind==="CADENCE")&&rows.some(row=>row.value.kind===kind))} onClick={()=>{const id=crypto.randomUUID();openEditor({id,value:blank(kind,id)});setNotice("");}}>{names[kind]} 추가</button>)}</div>
    {!rows.length&&<p>저장된 추가 설정이 없습니다.</p>}
    <ul>{rows.filter(row=>!contentView||row.value.kind==="CONTENT").map(row=>{
      const schedule=row.value.kind==="FOCUS_SCHEDULE"?focusScheduleLabel(row.value):null;
      return <li key={row.config_id}><strong>{schedule?.name??names[row.value.kind]}</strong>{schedule&&<> · {schedule.time}</>} · 버전 {row.version} · {configDelivery(row).label}<button disabled={busy||!!editor||!!contentView&&!contentEditorShape(row.value)} onClick={()=>{pending.current=null;openEditor({id:row.config_id,version:row.version,value:structuredClone(row.value)});setNotice("");}}>수정</button><button disabled={busy||!!editor} onClick={()=>{deletePending.current=null;setConfirmDelete(row);}}>삭제</button></li>;
    })}</ul>
   </>}
   {!scheduleView&&deletion}

  </Panel>;
 if(scheduleView)return <ReservationView executor={executor} rows={rows} editor={editor} busy={busy} loaded={loaded} error={error} notice={notice} reload={()=>setRetry(n=>n+1)} binding={currentExecutor===undefined?setup:null} conflict={conflictControls} deletion={deletion} deleteTarget={confirmDelete} cancelDelete={()=>{deletePending.current=null;setConfirmDelete(null);}} blocked={!!conflict} pending={!!pending.current||!!pendingQuotas.current} sites={onSites} newQuota={()=>{const id=crypto.randomUUID();pending.current=null;openEditor({id,value:{...blank("SITE_TIME",id),enabled:true},purpose:"quota"});setNotice("");}} newSchedule={()=>{const id=crypto.randomUUID();pending.current=null;openEditor({id,value:{...blank("SITE_TIME",id),scope:{host:"",include_subdomains:true},enabled:true,windows:[newBlockWindow()]},purpose:"reservation"});setNotice("");}} edit={(row,purpose,members)=>{pending.current=null;openEditor({id:row.config_id,version:row.version,value:structuredClone(row.value),purpose:purpose??"quota",
  quotaMembers:members?structuredClone(members):undefined,quotaMemberIdsAtOpen:members?quotaMemberIds(rows,row):undefined});setNotice("");}} remove={row=>{deletePending.current=null;setConfirmDelete(row);}} change={change} changeQuotaLock={changeQuotaLock} changeQuotaCalendar={changeQuotaCalendar} save={value=>{void save(value);}} saveQuotas={saveQuotas} close={()=>{pending.current=null;deletePending.current=null;setConflict(null);setNotice("");setEditor(null);}}/>;
 return <section className={"additional-ui"+(contentView?" site-content-settings":"")} aria-label={contentView?"사이트 콘텐츠 저장 설정":"추가 집중 설정"}>
  {!contentView&&setup}
  {contentView&&!executor&&<section className="site-unbound-draft"><SiteContentEditor key={featureNavigation} view={contentView} value={unboundContent} serviceSelection={serviceSelection} dirty change={patch=>setUnboundContent(old=>({...old,...patch}))}/>{autoSaveContent&&hasUnboundChanges&&<p role="status">편집한 설정을 아직 저장하지 않았습니다. 저장할 브라우저 연결을 선택하세요.</p>}{(!autoSaveContent||hasUnboundChanges)&&<button hidden={(contentView==="adult"||contentView==="features")&&!hasUnboundChanges} ref={saveConnectionTrigger} type="button" onClick={()=>setConnectionRequested(true)}>{autoSaveContent?"저장 연결 선택":contentView==="features"?"변경사항 저장":"설정 저장"}</button>}</section>}
  {contentView&&connectionRequested&&<ReservationEditorDialog title="설정 저장 연결" closeLabel="연결 설정 닫기" locked={busy} close={closeConnection}>{()=> <><p>저장할 연결을 확인한 뒤 내용을 검토하세요. 아직 저장하지 않습니다.</p>{installations.length?installations.map((installation,index)=><button type="button" key={installation.executor_id} onClick={()=>{++generation.current;setRows([]);setLoaded(false);setExecutor(installation.executor_id);closeConnection();}}>이 설치에서 저장 · {installation.client_version} · {index+1}</button>):<p role="status">연결된 회원 설치가 없습니다. 계정 설정에서 확장 프로그램 연결을 먼저 완료해 주세요.</p>}<button type="button" onClick={()=>{setExecutor("");closeConnection();}}>선택 없이 편집</button></>}</ReservationEditorDialog>}

  {contentView&&executor&&loaded&&editor&&value?.kind==="CONTENT"&&JSON.stringify(unboundContent)!==JSON.stringify(blank("CONTENT",""))&&<div className="site-unbound-transfer"><p>선택 전 초안이 있습니다. 선택한 설치의 편집값에 반영한 뒤 저장 내용을 확인하세요.</p><button type="button" disabled={busy||!!conflict||!!pending.current} onClick={()=>{if(busy||conflict||pending.current||!loaded)return;change(unboundContentPatch(unboundContent,value));setUnboundContent(blank("CONTENT",""));}}>선택 전 초안 반영</button></div>}
  {contentView&&executor&&!autoSaveContent&&<button ref={saveConnectionTrigger} type="button" disabled={busy||!!pending.current} onClick={()=>setConnectionRequested(true)}>저장 연결 변경</button>}
  {contentView&&<>{(busy||notice)&&<div aria-live="polite">{busy&&<p role="status">설정 결과를 확인하고 있습니다.</p>}{notice&&<p role="status">{notice}</p>}</div>}{error&&<p role="alert">{error}</p>}</>}
  {contentView&&executor&&!loaded&&!busy&&error&&<button type="button" onClick={()=>setRetry(n=>n+1)}>저장 설정 다시 조회</button>}
  {!contentView&&loaded&&executor&&<RuntimeDeliveryPanel executor={executor} records={rows} onRefresh={()=>setRetry(n=>n+1)} />}
  {!contentView&&loaded&&executor&&<DeletedConfigReleasePanel executor={executor} targets={deleted}/>}
  {!contentView&&loaded&&executor&&<DailyUsagePanel executor={executor} records={rows} />}
  {!contentView&&loaded&&executor&&<ScheduleExecutionPanel executor={executor} records={rows} />}
  {editor&&value&&<Panel title={names[value.kind]+" 편집"}><form onSubmit={e=>{e.preventDefault();void save();}}><fieldset disabled={busy||!loaded}>
   {value.kind!=="CONTENT"&&value.kind!=="SITE_TIME"&&<Toggle title="이 설정 사용" checked={Boolean(value.enabled)} onChange={enabled=>change({enabled})}/>}
   {value.kind==="CONTENT"&&(contentView?<SiteContentEditor key={editor.id+":"+contentReset+":"+featureNavigation} view={contentView} value={value} serviceSelection={serviceSelection} dirty={contentDirty} change={change} onPendingEdit={setPendingContentEdit}/>:<>
    {internalFeatures.map(([feature_id,title,description])=><Toggle key={feature_id} title={title} description={description} checked={(value.features as Feature[]).find(f=>f.feature_id===feature_id)?.enabled??false} onChange={enabled=>change({features:[...(value.features as Feature[]).filter(f=>f.feature_id!==feature_id),{feature_id,enabled,required:true}]})}/>)}
    <Toggle title="URL 키워드 제한" checked={Boolean((value.keyword as Nested).enabled)} onChange={enabled=>nested("keyword",{enabled})}/>
    <label>키워드 · 한 줄에 하나<textarea value={keywordText} onChange={e=>{setKeywordText(e.target.value);nested("keyword",{terms:e.target.value.split("\n").map(s=>s.trim()).filter(Boolean)});}}/></label>
    <HostScopeEditor title="키워드 예외" rows={(value.keyword as Nested).exceptions as HostScope[]} onChange={exceptions=>nested("keyword",{exceptions})}/>
    <Toggle title="성인 사이트 제한" checked={Boolean((value.adult as Nested).enabled)} onChange={enabled=>nested("adult",{enabled})}/>
    <HostScopeEditor title="성인 사이트 직접 목록" rows={(value.adult as Nested).custom_hosts as HostScope[]} onChange={custom_hosts=>nested("adult",{custom_hosts})}/>
    <HostScopeEditor title="성인 사이트 예외" rows={(value.adult as Nested).exceptions as HostScope[]} onChange={exceptions=>nested("adult",{exceptions})}/>
    <Toggle title="이미지 블러" checked={Boolean((value.blur as Nested).enabled)} onChange={enabled=>nested("blur",{enabled})}/><p>블러 민감도는 높음입니다. 검증된 모델·목록이 없으면 실행이 제한되며 저장만으로 활성화되지 않습니다.</p>
   </>)}
   {value.kind==="CADENCE"&&<><label>집중 시간(분)<input type="number" min={1} max={180} value={Number(value.focus_minutes)} onChange={e=>change({focus_minutes:e.target.valueAsNumber})}/></label><label>휴식 시간(분)<input type="number" min={1} max={180} value={Number(value.rest_minutes)} onChange={e=>change({rest_minutes:e.target.valueAsNumber})}/></label><label>반복 횟수<input type="number" min={1} max={12} value={Number(value.cycles)} onChange={e=>change({cycles:e.target.valueAsNumber})}/></label><label>반복 종료 기한(UTC) · 비우면 없음<input type="datetime-local" step="0.001" value={typeof value.deadline_at==="string"?value.deadline_at.slice(0,-1):""} onChange={e=>{try{change({deadline_at:e.target.value?new Date(e.target.value+"Z").toISOString():null});}catch{setError("반복 종료 기한을 확인하세요.");}}}/></label><p>휴식이 끝나면 다음 집중이 자동으로 시작됩니다. 종료 기한 변경은 다음 실행부터 적용됩니다.</p></>}
   {value.kind==="SITE_TIME"&&<>
    <label>사이트 도메인<input required value={String((value.scope as Nested).host)} onChange={e=>nested("scope",{host:e.target.value})} onBlur={e=>{try{nested("scope",{host:canonicalDraftHost(e.target.value)});}catch{setError("사이트 도메인을 확인하세요.");}}}/></label>
    <Toggle title="하위 도메인 포함" checked={Boolean((value.scope as Nested).include_subdomains)} onChange={include_subdomains=>nested("scope",{include_subdomains})}/>
    <label>하루 한도(분) · 비우면 무제한<input type="number" min={1} max={1440} value={value.daily_limit_ms===null?"":Number(value.daily_limit_ms)/60000} onChange={e=>change({daily_limit_ms:e.target.value===""?null:e.target.valueAsNumber*60000})}/></label>
    <p>빈칸은 제한 없음입니다. 제한 없음은 다른 제한의 해제 완료를 뜻하지 않습니다.</p>
    <p>초기화 기준: 설치에 적용된 시간대의 하루 경계입니다. 실제 기준과 오늘 사용량은 일일 기록에서 확인하며, 미확인 값은 확정하지 않습니다.</p>
    <p>저장된 사용 설정: {value.enabled?"켜짐":"꺼짐"} · 이 화면에서 자동 변경하지 않습니다. 한도 저장과 실제 제한 적용은 별도로 확인합니다.</p>
    {Array.isArray(value.windows)&&value.windows.length>0&&<p role="note">이전 시간창 {value.windows.length}개는 원본대로 보존합니다. 이 화면은 시간창을 편집하거나 해제하지 않습니다.</p>}
   </>}
   {value.kind==="FOCUS_SCHEDULE"&&<>
    <p>이 항목은 집중 세션 시작 예약이며, 예약 관리의 사이트 시간대 차단과 별도입니다.</p>
    <label>예약 이름<input required maxLength={80} value={String(value.name)} onChange={e=>change({name:e.target.value})}/></label>
    <label>집중 시간(분)<input type="number" min={scheduledFocusMinimum(value,editor.version)} max={180} required
     value={Number(value.duration_minutes)} onChange={e=>change({duration_minutes:e.target.valueAsNumber})}/></label>
    <p>자동으로 시작할 주간 집중 예약은 2분 이상으로 설정해 주세요.</p>
    <WhenEditor value={value.when as RuleWhen} allowOneTime={false} onChange={when=>change({when})}/>
    <p>집중 세션 예약은 매주 반복으로 저장할 수 있습니다.{unsupportedFocusRecurrence(value)&&" 기존 한 번 예약을 변경하려면 매주를 선택하고 요일과 시각을 확인하세요."}</p>
    <p>저장 후 자동 시작 여부는 예약 실행 기록에서 확인할 수 있습니다.</p>
   </>}
   {conflictControls}
   {contentView&&pendingContentEdit&&<p role="note" className="site-keyword-pending">키워드 탭에서 수정을 완료하거나 취소한 뒤 설정을 저장하세요. 입력한 값은 보존됩니다.</p>}
   <div className="additional-actions" hidden={autoSaveContent?(!error||!!conflict||busy||!contentDirty):(contentView==="adult"||contentView==="features")&&!contentDirty&&!busy&&!conflict&&!pending.current}><button disabled={busy||!!conflict||!!contentView&&pendingContentEdit||unsupportedFocusRecurrence(value)||invalidScheduledFocusDuration(value,editor.version)} type="submit">{pending.current?"같은 저장 요청 결과 다시 확인":autoSaveContent?"다시 시도":contentView==="features"?"변경사항 저장":"설정 저장"}</button><button type="button" disabled={busy} onClick={()=>{pending.current=null;deletePending.current=null;setConflict(null);setNotice("");if(contentView){setSelectedService(null);setContentReset(n=>n+1);const saved=rows.find(row=>row.config_id===editor.id);openEditor({id:editor.id,version:saved?.version,value:saved?structuredClone(saved.value):blank("CONTENT",editor.id)});}else setEditor(null);}}>{contentView?"취소":"편집 닫기"}</button></div>
  </fieldset></form></Panel>}
  {contentView&&editor&&value&&<p role="note">{contentStatus} 현재 세션의 설정은 유지됩니다.</p>}
 </section>;
}
