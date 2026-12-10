import {createPortal} from "react-dom";
import ReservationEditorDialog from "./ReservationEditorDialog";
import ReservationListRow from "./ReservationListRow";
import ReservationQuotaGroupRow from "./ReservationQuotaGroupRow";
import {commonQuotaSettings,reservationListEntries} from "./reservationListEntries";
import {browserSiteTimeReadback,type SiteTimeReadback} from "./executionWake";
import {ReservationPreviewContext,previewDefaults,type PreviewDraft} from "./ReservationPreviewControls";
import {useState,useRef,useEffect,useLayoutEffect,type ReactNode} from "react";
import {type ConfigRecord,type ConfigValue} from "./additionalConfigApi";
import {ReservationDelete} from "./ReservationDetails";import SiteReservationEditor,{newBlockWindow} from "./SiteReservationEditor";import type {TimeWindow} from "./TimeRuleEditor";import "./reservation.css";
import "./reservation-overview.css";
import {quotaScheduleText,type QuotaCalendar} from "./quotaSchedule";
import "./reservation-rule-layout.css";
import {quotaReadbackStatus,type QuotaLock,type QuotaLockDraft} from "./quotaLock";
type Editor={id:string;version?:number;value:ConfigValue;purpose?:"reservation"|"quota";quotaMembers?:ConfigRecord[];quotaLockEdit?:QuotaLockDraft;quotaCalendarEdit?:{base:QuotaCalendar;value:QuotaCalendar}};
type Props={executor:string;rows:ConfigRecord[];editor:Editor|null;busy:boolean;loaded:boolean;error:string;notice:string;reload:()=>void;binding:ReactNode;conflict:ReactNode;deletion:ReactNode;deleteTarget:ConfigRecord|null;cancelDelete:()=>void;newSchedule:()=>void;newQuota:()=>void;edit:(row:ConfigRecord,purpose?:"reservation"|"quota",members?:ConfigRecord[])=>void;remove:(row:ConfigRecord)=>void;change:(patch:Partial<ConfigValue>)=>void;changeQuotaLock:(draft:QuotaLockDraft)=>void;changeQuotaCalendar:(draft:{base:QuotaCalendar;value:QuotaCalendar})=>void;save:(value?:ConfigValue)=>void;saveQuotas:(hosts:string[],limit:number|null,lock?:QuotaLock,calendar?:QuotaCalendar,originalMembers?:ConfigRecord[])=>void;close:()=>void;sites:()=>void;blocked:boolean;pending:boolean};
const reservationStateLabel={WAITING:"예약 대기",ACTIVE:"차단 중",ENDED:"종료",DISABLED:"꺼짐"};
type Example = {name:string;hosts:string[];summary:string;weekdays:number[];start?:string;end?:string;from?:string;to?:string};
const reservationExamples: Example[] = [];
function exampleDraft(example:Example):PreviewDraft {
 return {...previewDefaults(),setName:example.name,setHosts:example.hosts,setSummary:example.summary,tab:example.start?"window":"usage",noPeriod:!example.from,startDate:example.from??"",endDate:example.to??""};
}
export default function ReservationView(p:Props){const retainedEditors=useRef(new Map<string,Editor>());const previewOwner=useRef(p.executor),previewDrafts=useRef(new Map<string,PreviewDraft>());if(previewOwner.current!==p.executor){if(previewOwner.current===""&&p.executor){for(const [key,draft] of previewDrafts.current)if(key.startsWith(":")){previewDrafts.current.set(p.executor+key,draft);previewDrafts.current.delete(key);}}else{previewDrafts.current.clear();retainedEditors.current.clear();}previewOwner.current=p.executor;}
 const readFailed=!!p.executor&&!p.loaded&&!p.busy&&!!p.error;
 const draftOnly=p.editor?.version===undefined&&(!p.executor||!p.loaded);
 const retryRead=readFailed&&<button type="button" onClick={p.reload}>예약 다시 조회</button>;
 const [readback,setReadback]=useState<{executor:string;data:SiteTimeReadback}|null>(null);
 useEffect(()=>{
  if(!p.executor||!p.loaded)return;
  let stopped=false,timer:number|undefined;
  const poll=async()=>{
   let data:SiteTimeReadback|null=null;
   try{data=await browserSiteTimeReadback(p.executor);}catch{/* Treat lost responses as unconfirmed. */}
   if(stopped)return;
   setReadback(data?{executor:p.executor,data}:null);
   timer=window.setTimeout(poll,4000);
  };
  void poll();
  return()=>{stopped=true;window.clearTimeout(timer);};
 },[p.executor,p.loaded,p.notice]);
 const verified=readback?.executor===p.executor?readback.data:null;
 const reservationLabel=(row:ConfigRecord,window:TimeWindow)=>{
  const status=verified?.reservations.find(item=>item.policy_id===row.config_id&&item.version===row.version&&item.window_id===window.window_id);
  return status?reservationStateLabel[status.phase]:"미확인";
 };
 const quotaLabel=(row:ConfigRecord)=>{
  const quota=verified?.daily_quotas.find(item=>item.policy_id===row.config_id&&item.version===row.version);
  if(!quota)return null;
  const status=quotaReadbackStatus(quota,{scheduled:row.value.quota_schedule!==undefined,timed:row.value.quota_lock!==undefined});
  if(status)return status==="차단 중"?"하루 한도 도달 · 차단 중":status;
  return `현재 Chrome에서 ${Math.floor(quota.used_ms/60000)}분 ${Math.floor(quota.used_ms%60000/1000)}초 사용`;
 };
 const root=useRef<HTMLElement|null>(null),entry=useRef<HTMLElement|null>(null),entryKey=useRef<string|null>(null),priorMode=useRef("list");
 const reservationEditing=p.editor?.value.kind==="SITE_TIME";
 const mode=p.deleteTarget?"delete":reservationEditing?"editor":"list";
 useLayoutEffect(()=>{
  const prior=priorMode.current;
  priorMode.current=mode;
  if(mode==="editor")return;
  if(mode!=="list"){
   (root.current?.querySelector<HTMLElement>(".reservation-detail-heading, h1"))?.focus();
  }else if(prior!=="list"){
   if(entry.current?.isConnected){entry.current.focus();return;}
   const id=entryKey.current;
   const buttons=Array.from(root.current?.querySelectorAll<HTMLElement>("[data-reservation-row]")??[]);
   const replacement=id&&buttons.find(button=>button.dataset.reservationRow===id||button.dataset.reservationMembers?.split(" ").includes(id));
   (replacement||root.current?.querySelector<HTMLElement>("h1"))?.focus();
  }
 },[mode]);
 const lastReservation=useRef<Editor|null>(null);if(reservationEditing)lastReservation.current=p.editor;else if(!p.editor&&p.notice&&lastReservation.current){const prior=lastReservation.current;const draft=previewDrafts.current.get(p.executor+":"+(reservationKey(prior)));if(draft?.tab==="usage"||p.rows.some(row=>row.config_id===prior.id&&row.version>(prior.version??0))){retainedEditors.current.delete(reservationKey(prior));previewDrafts.current.delete(p.executor+":"+(reservationKey(prior)));lastReservation.current=null;}}
 function reservationKey(editor:Editor){
  if(editor.quotaMembers?.length)return "quota:"+editor.quotaMembers.map(row=>row.config_id+"@"+row.version).sort().join(",");
  return editor.version===undefined?"new":editor.id;
 }
 const closeDraft=(confirmed=false)=>{
  if(p.busy||p.pending)return;
  if(p.editor){
   const key=reservationKey(p.editor);
   const draftKey=p.executor+":"+key;
   const draft=previewDrafts.current.get(draftKey);
   if(confirmed&&draft?.setSummary&&p.editor.version===undefined){
    const savedKey=p.executor+":"+p.editor.id;
    previewDrafts.current.set(savedKey,draft);
    previewDrafts.current.delete(draftKey);
    retainedEditors.current.set(p.editor.id,structuredClone(p.editor));
    retainedEditors.current.delete(key);
   }else retainedEditors.current.set(key,structuredClone(p.editor));
  }
  p.close();
 };
 const discardReservation=()=>{
  if(p.busy||p.pending)return;
  if(p.editor){
   const key=reservationKey(p.editor);
   retainedEditors.current.delete(key);
   previewDrafts.current.delete(p.executor+":"+key);
  }
  p.close();
 };
 const editReservation=(row:ConfigRecord)=>{entryKey.current=row.config_id;p.edit(row,"reservation");const draft=retainedEditors.current.get(row.config_id);if(draft?.version===row.version)p.change(structuredClone(draft.value));};
 const newReservation=()=>{entryKey.current=null;p.newSchedule();const draft=retainedEditors.current.get("new");if(draft){const {scope,enabled,windows}=draft.value;p.change({scope:structuredClone(scope),enabled,windows:structuredClone(windows)});}};
 const [cardEdit,setCardEdit]=useState<{key:string;draft:PreviewDraft;value:ConfigValue}|null>(null);
 const [draftDelete,setDraftDelete]=useState<{key:string;name:string}|null>(null);
 const exampleValues=useRef(new Map<string,ConfigValue>());
 const openCard=(key:string,draft:PreviewDraft,value:ConfigValue)=>{
  previewDrafts.current.set("card-edit",structuredClone(draft));
  setCardEdit({key,draft,value:structuredClone(value)});
 };
 const closeCard=(save=false)=>{
  if(save&&cardEdit){
   const draft=previewDrafts.current.get("card-edit");
   if(draft){previewDrafts.current.set(cardEdit.key,draft);exampleValues.current.set(cardEdit.key,cardEdit.value);}
  }
  previewDrafts.current.delete("card-edit");setCardEdit(null);
 };
 const openExample=(example:Example,key:string,draft:PreviewDraft)=>{
  const window=newBlockWindow();
  if(example.start&&example.end&&window.when.recurrence==="WEEKLY")window.when={...window.when,weekdays:example.weekdays,start_local:example.start,end_local:example.end,end_day_offset:example.end<=example.start?1:0};
  openCard(key,draft,exampleValues.current.get(key)??{kind:"SITE_TIME",scope:{host:"",include_subdomains:true},enabled:true,windows:[window],daily_limit_ms:null});
 };
 const card=(key:string,draft:PreviewDraft,hosts:string[],open:()=>void)=><button type="button" className="reservation-set-list-draft reservation-card-trigger" key={key} onClick={event=>{entry.current=event.currentTarget;open();}}><strong>{draft.setName?.trim()||"사용시간 제한"}</strong><span>{hosts.join(" · ")}</span><span>{draft.setSummary}</span><small>{draft.noPeriod?"기간 없음":draft.startDate+" ~ "+draft.endDate}</small></button>;
 const policies=p.rows.filter(r=>r.executor_id===p.executor&&r.value.kind==="SITE_TIME"&&r.deleted_at===null);
 const scheduled=reservationListEntries(policies);
 const [memberChoices,setMemberChoices]=useState<ConfigRecord[]>([]);
 const [confirmQuotaRemoval,setConfirmQuotaRemoval]=useState(false);
 const editingMembers=p.editor?.quotaMembers;
 function openQuota(members:ConfigRecord[],trigger:HTMLButtonElement){
  entry.current=trigger;
  entryKey.current=members[0].config_id;
  const mixed=members.length>1&&!commonQuotaSettings(members);
  setMemberChoices(mixed?members:[]);
  setConfirmQuotaRemoval(false);
  const selection=mixed?[members[0]]:members;
  for(const group of [selection,...(mixed?members.map(member=>[member]):[])]){
   const key=reservationKey({id:group[0].config_id,value:group[0].value,quotaMembers:group});
   previewDrafts.current.delete(p.executor+":"+key);
  }
  p.edit(selection[0],"reservation",selection);
 }
 const siteRow=(row:ConfigRecord,window:TimeWindow|null,showQuota:boolean)=>{
  const quotaSchedule=showQuota&&typeof row.value.daily_limit_ms==="number"?quotaScheduleText(row.value.quota_schedule):null;
  return <ReservationListRow key={row.config_id+":"+(window?.window_id??"quota")} row={row} window={window}
    showQuota={showQuota} quotaSchedule={quotaSchedule} windowStatus={window?reservationLabel(row,window):null}
    quotaStatus={showQuota?quotaLabel(row):null} disabled={p.busy||!!p.editor} open={trigger=>{
      entry.current=trigger;entryKey.current=row.config_id;
      if(window)editReservation(row);else openQuota([row],trigger);
    }}/>;
 };
 return <ReservationPreviewContext.Provider value={{key:p.executor+":"+(p.editor?reservationKey(p.editor):"new"),drafts:previewDrafts.current}}><section ref={root} className={"reservation-page"+(p.deleteTarget?" reservation-delete-page":"")} aria-label="예약 관리">
 <div className="reservation-context" inert={reservationEditing} aria-hidden={reservationEditing?true:undefined}>
 {!p.deleteTarget&&<header className="reservation-heading"><h1 tabIndex={-1}>예약 관리</h1></header>}
 {p.binding&&<details className="reservation-binding" open={!p.executor||!p.loaded}><summary>연결 기기</summary>{p.binding}</details>}
 {p.busy&&<p role="status">설정 확인 중</p>}{!reservationEditing&&p.error&&<p role="alert">{p.error}</p>}{!reservationEditing&&retryRead}{p.notice&&<p role="status">{p.notice}</p>}
 {p.deleteTarget?<ReservationDelete noun="사이트 정책" name={String((p.deleteTarget.value.scope as {host?:string})?.host??"사이트 미확인")} controls={p.deletion} back={p.cancelDelete} busy={p.busy}/>:

 <section className="reservation-card reservation-list reservation-index">
   <header className="reservation-index-header">
     <div className="reservation-index-title"><span className="reservation-index-icon" aria-hidden="true"/><h2>등록한 예약</h2></div>
     <button type="button" className="reservation-primary" disabled={!!p.editor}
       onClick={event=>{entry.current=event.currentTarget;newReservation();}}>예약 추가</button>
   </header>
 {reservationExamples.length>0&&<section aria-label="예약 예시">{reservationExamples.map((example,index)=>{const key="example-"+index,draft=previewDrafts.current.get(key)??exampleDraft(example);return card(key,draft,draft.setHosts??[],()=>openExample(example,key,draft));})}</section>}
 {[...previewDrafts.current.entries()].filter(([key,d])=>key.startsWith(p.executor+":")&&d.setSummary).map(([key,d])=>{const value=exampleValues.current.get(key)??retainedEditors.current.get(key.slice(p.executor.length+1))?.value;if(!value)return null;const host=(value.scope as {host?:string}|undefined)?.host;return card(key,d,[...new Set([...(host?[host]:[]),...(d.setHosts??[])])],()=>openCard(key,d,value));})}
 {scheduled.length>0&&<div className="reservation-index-table" role="table" aria-label="등록한 예약">
   <div className="reservation-index-columns" role="row">
     <span role="columnheader">사이트</span><span role="columnheader">제한 설정</span>
     <span role="columnheader">적용 일정</span><span role="columnheader">상태</span>
   </div>
   {scheduled.map(item=>item.kind==="site"?siteRow(item.row,item.window,item.showQuota):
     <ReservationQuotaGroupRow key={item.key} members={item.members} quotaStatus={quotaLabel}
       open={trigger=>openQuota(item.members,trigger)}
       disabled={p.busy||!!p.editor}/>)}
 </div>}
 {p.loaded&&!scheduled.length&&<p className="reservation-list-empty">저장된 예약이 없습니다.</p>}
 {p.rows.some(r=>r.value.kind==="FOCUS_SCHEDULE")&&<details><summary>이전 예약 안내</summary><p>이전 집중 세션 예약은 원문대로 보존합니다. 이 사이트 시간대 예약 목록과는 별도입니다.</p></details>}
 </section>}
 </div>
 {draftDelete&&<ReservationEditorDialog title="예약 삭제" locked={false} close={()=>setDraftDelete(null)}>{footer=><><p>{draftDelete.name} 예약을 삭제할까요?</p>{footer&&<div className="reservation-actions"><button type="button" onClick={()=>setDraftDelete(null)}>취소</button><button type="button" className="danger" onClick={()=>{previewDrafts.current.delete(draftDelete.key);exampleValues.current.delete(draftDelete.key);retainedEditors.current.delete(draftDelete.key.slice(p.executor.length+1));closeCard();setDraftDelete(null);}}>삭제</button></div>}</>}</ReservationEditorDialog>}
 {cardEdit&&!draftDelete&&<ReservationPreviewContext.Provider value={{key:"card-edit",drafts:previewDrafts.current}}><ReservationEditorDialog title="예약 수정" locked={false} close={()=>closeCard()}>{footer=><>{footer&&!cardEdit.key.startsWith("example-")&&createPortal(<button type="button" className="reservation-editor-delete danger" onClick={()=>setDraftDelete({key:cardEdit.key,name:cardEdit.draft.setName?.trim()||"예약"})}>삭제</button>,footer)}<SiteReservationEditor modal localEdit actionsContainer={footer} id="card-edit" value={cardEdit.value} rows={[]} creating={false} busy={false} loaded blocked pending={false} conflict={null} openExisting={()=>{}} change={patch=>setCardEdit(old=>old?{...old,value:{...old.value,...patch}}:old)} save={()=>closeCard(true)} close={()=>closeCard()} closeDraft={()=>closeCard(true)}/></>}</ReservationEditorDialog></ReservationPreviewContext.Provider>}
 {reservationEditing&&p.editor&&<ReservationEditorDialog className="reservation-settings-modal"
   title={p.editor.version===undefined?"예약 추가":"예약 수정"} locked={p.busy||p.pending}
   close={editingMembers?discardReservation:closeDraft}>{footer=><>
    {p.error&&!confirmQuotaRemoval&&<p role="alert">{p.error}</p>}{retryRead}
    {!p.executor&&<p role="note">현재 Chrome의 FoCurve 확장 연결을 확인 중입니다. 연결되면 예약을 저장할 수 있습니다.</p>}
    {p.busy&&<p role="status">설정 확인 중</p>}
    {footer&&p.editor?.version!==undefined&&createPortal(
      <button type="button" className="reservation-editor-delete danger" disabled={p.busy||p.pending} onClick={()=>{
       if(editingMembers){setConfirmQuotaRemoval(true);return;}
       const saved=policies.find(row=>row.config_id===p.editor?.id);
       if(saved){p.close();p.remove(saved);}
      }}>삭제</button>,footer)}
    {editingMembers&&memberChoices.length>1&&<label className="reservation-quota-member-picker">
      설정을 수정할 사이트
      <select value={p.editor!.id} disabled={p.busy||p.pending} onChange={e=>{
        const member=memberChoices.find(row=>row.config_id===e.currentTarget.value);
        if(member)p.edit(member,"reservation",[member]);
      }}>{memberChoices.map(row=><option key={row.config_id} value={row.config_id}>{String((row.value.scope as {host:string}).host)}</option>)}</select>
    </label>}
    <SiteReservationEditor modal awaitingConnection={draftOnly} persistMetadata={!!p.executor&&!draftOnly}
      actionsContainer={footer} key={p.editor!.version===undefined?p.editor!.id:p.executor+":"+reservationKey(p.editor!)} value={p.editor!.value}
      id={p.editor!.id} quotaMembers={editingMembers} rows={policies} creating={p.editor!.version===undefined}
      busy={p.busy} loaded={p.loaded||draftOnly} blocked={p.blocked||draftOnly} pending={p.pending}
      change={p.change} save={p.save} close={discardReservation} closeDraft={editingMembers?discardReservation:closeDraft}
      conflict={p.conflict} openExisting={editReservation}
      saveQuotas={(hosts,limit,lock,calendar)=>p.saveQuotas(hosts,limit,lock,calendar,editingMembers)}/>
   </>}</ReservationEditorDialog>}
 {reservationEditing&&confirmQuotaRemoval&&editingMembers&&<ReservationEditorDialog title="예약 삭제"
   closeLabel="삭제 확인 닫기" locked={p.busy||p.pending} close={()=>setConfirmQuotaRemoval(false)}>{footer=><>
   <p className="reservation-delete-members">{editingMembers.map(row=>(row.value.scope as {host:string}).host).join(" · ")}의 사용시간 제한을 삭제할까요?</p>
   {p.error&&<p role="alert">{p.error}</p>}
   {footer&&createPortal(<div className="reservation-actions">
     <button type="button" disabled={p.busy||p.pending} onClick={()=>setConfirmQuotaRemoval(false)}>취소</button>
     <button className="danger" type="button" disabled={p.busy} onClick={()=>p.saveQuotas([],null,undefined,undefined,editingMembers)}>
       {p.pending?"삭제 결과 다시 확인":"삭제"}
     </button></div>,footer)}
 </>}</ReservationEditorDialog>}
 </section></ReservationPreviewContext.Provider>;
}
