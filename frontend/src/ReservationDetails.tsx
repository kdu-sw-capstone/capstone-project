import {useState,type ReactNode} from "react";
import {canonicalDraftHost} from "./AdditionalUi";
import {sameConfigValue,type ConfigRecord,type ConfigValue} from "./additionalConfigApi";
import type {ScheduleObservation} from "./ScheduleExecutionPanel";
import type {DailyObservation} from "./DailyUsagePanel";
import {occurrenceLabel} from "./scheduleActorApi";
import QuotaCalendarFields from "./QuotaCalendarFields";
import QuotaLockFields from "./QuotaLockFields";
import ReservationDurationFields,{reservationDurationForMinutes,reservationDurationMinutes,type ReservationDuration} from "./ReservationDurationFields";
import {quotaLockDraft,quotaLockForSave,quotaLockValid,type QuotaLockDraft} from "./quotaLock";
import {quotaCalendarForEdit,quotaCalendarValid,withQuotaCalendar,type QuotaCalendar} from "./quotaSchedule";
export function ReservationResults({state,close}:{state:ScheduleObservation;close:()=>void}){return <section className="reservation-result-detail" aria-label="예약 실행 결과"><h3 className="reservation-detail-heading" tabIndex={-1}>예약 실행 결과</h3>
 {state.loading&&<p role="status">예약 실행 기록을 확인하고 있습니다.</p>}{state.error&&<p role="alert">{state.error} · 조회되지 않은 실행·해제 상태는 미확인입니다. 실제 실행 성공을 뜻하지 않습니다.</p>}
 {!state.loading&&!state.error&&!state.items.length&&<p>{state.schedules.length?"설정 저장됨 · 예약 actor 실행 요청·실제 적용 확인 대기":"확인된 예약 실행 기록이 없습니다. 실행·해제 성공을 뜻하지 않습니다."}</p>}
 <div className="reservation-results-scroll" role="region" aria-label="예약 실행 결과 목록" tabIndex={0}><table aria-label="예약 실행 결과"><thead><tr><th>예정 · UTC</th><th>상태</th><th>이유·고정 종료</th></tr></thead><tbody>{state.items.map(row=><tr key={row.occurrence_id}><td>{row.scheduled_start_at}</td><td>{occurrenceLabel(row)}</td><td>{row.reason??"별도 사유 없음"}<small>고정 종료: {row.scheduled_end_at} · 예약 버전 {row.schedule_version}</small>{!state.schedules.some(s=>s.config_id===row.schedule_id&&s.version===row.schedule_version)&&<small>이전 설정 버전의 실행 기록입니다.</small>}</td></tr>)}</tbody></table></div>
 {state.schedules.some(row=>(row.value.when as {recurrence?:string})?.recurrence==="ONCE")&&<p>일회성 예약 actor 연결은 계약 합의 대기입니다. 주간 예약으로 변환하지 않습니다.</p>}
 <button className="reservation-secondary" type="button" disabled={state.loading} onClick={state.refresh}>상태 다시 확인</button><p className="reservation-caution">같은 발생 건의 실행을 다시 요청하지 않습니다. 적용·해제 확인 전에는 성공이나 종료 완료로 표시하지 않습니다.</p><button className="reservation-primary reservation-close" aria-label="결과 닫기" type="button" onClick={close}>닫기</button></section>;}
export function ReservationDelete({name,controls,back,busy,noun="예약"}:{name:string;controls:ReactNode;back:()=>void;busy:boolean;noun?:string}){return <div className="reservation-delete-column"><button type="button" className="reservation-delete-back" disabled={busy} onClick={back}>{noun} 목록</button><h1 className="reservation-detail-heading" tabIndex={-1}>{noun} 삭제</h1><section className="reservation-delete-card"><div className="reservation-delete-scroll" role="region" aria-label="삭제할 예약 확인" tabIndex={0}><h2>‘{name}’ {noun}을 삭제할까요?</h2><p>{noun==="예약"?"이후 예약 실행을 중단합니다.":"이 사이트 한도의 삭제를 요청합니다."} 이미 진행 중인 집중 세션과 지난 기록은 유지됩니다. 삭제 접수와 실제 해제·복원은 별도 확인합니다.</p></div>{controls}</section></div>;}
const duration=(ms:number|null)=>ms===null?"미확인":`${Math.floor(ms/60000)}분 ${Math.floor(ms%60000/1000)}초`;
type QuotaCalendarEdit={base:QuotaCalendar;value:QuotaCalendar};
type Editor={id:string;version?:number;value:ConfigValue;quotaLockEdit?:QuotaLockDraft;quotaCalendarEdit?:QuotaCalendarEdit};
export function ReservationQuota({state,editor,busy,loaded,blocked,pending,conflict,edit,change,changeQuotaLock,changeQuotaCalendar,save,close,sites,newQuota,onDelete}:{state:Pick<DailyObservation,"policies"|"policy"|"saved">;editor:Editor|null;busy:boolean;loaded:boolean;blocked:boolean;pending:boolean;conflict:ReactNode;edit:(row:ConfigRecord)=>void;change:(patch:Partial<ConfigValue>)=>void;changeQuotaLock:(draft:QuotaLockDraft)=>void;changeQuotaCalendar:(draft:QuotaCalendarEdit)=>void;save:(value?:ConfigValue)=>void;close:()=>void;sites:()=>void;newQuota:()=>void;onDelete?:()=>void}){
 const saved=state.saved,creating=editor?.value.kind==="SITE_TIME"&&editor.version===undefined,matching=creating||!!saved&&editor?.id===saved.config_id&&editor.value.kind==="SITE_TIME";
 const draft=matching?editor!.value:saved?.value;
 const update=(patch:Partial<ConfigValue>)=>{if(busy)return;if(matching)change(patch);else if(saved)edit({...saved,value:{...saved.value,...patch}});};
 const limit=draft?.daily_limit_ms,valid=limit===null&&!creating||typeof limit==="number"&&Number.isInteger(limit)&&limit>=60000&&limit<=86400000&&limit%60000===0;
 const durationKey=matching?editor!.id+"/"+(editor!.version??"new"):saved?.config_id+"/"+saved?.version;
 const [durationInput,setDurationInput]=useState<{key:string;limit:number|null;duration:ReservationDuration}|null>(null);
 const usageDuration=durationInput?.key===durationKey&&Object.is(durationInput.limit,limit)
  ?durationInput.duration:reservationDurationForMinutes(typeof limit==="number"?limit/60000:null);
 function changeDuration(duration:ReservationDuration){
  const minutes=reservationDurationMinutes(duration);
  const nextLimit=duration.hours===""&&duration.minutes===""?null:minutes===null?NaN:minutes*60000;
  setDurationInput({key:durationKey,limit:nextLimit,duration});
  update({daily_limit_ms:nextLimit});
 }
 const lockDraft=(matching?editor?.quotaLockEdit:undefined)??quotaLockDraft(draft?.quota_lock);
 const lockValid=limit===null||!!lockDraft&&quotaLockValid(lockDraft);
 const payloadLock=limit!==null&&lockDraft&&lockValid?quotaLockForSave(lockDraft):undefined;
 const latestSchedule=creating?draft?.quota_schedule:saved?.value.quota_schedule;
 const latestCalendar=quotaCalendarForEdit(latestSchedule);
 const calendarEdit=matching?editor?.quotaCalendarEdit:undefined;
 let calendar=latestCalendar;
 // Reapply the edited fields over the newer calendar after a save conflict.
 if(latestCalendar&&calendarEdit){
  const {base,value}=calendarEdit;
  const weekdaysChanged=!sameConfigValue(base.weekdays,value.weekdays);
  const datesChanged=base.start_date!==value.start_date||base.end_date!==value.end_date;
  calendar={
   weekdays:weekdaysChanged?value.weekdays:latestCalendar.weekdays,
   start_date:datesChanged?value.start_date:latestCalendar.start_date,
   end_date:datesChanged?value.end_date:latestCalendar.end_date,
  };
 }
 const calendarValid=limit===null||!calendarEdit||!!calendar&&quotaCalendarValid(calendar);
 const calendarChanged=!!calendarEdit&&!!calendar&&!sameConfigValue(calendar,latestCalendar);
 let hostValid=true;if(creating){try{const host=String((draft?.scope as {host?:string})?.host??"");hostValid=canonicalDraftHost(host)===host;}catch{hostValid=false;}}
 const canSave=matching&&valid&&hostValid&&lockValid&&calendarValid&&!blocked&&
    (creating||pending||calendarChanged||limit!==saved?.value.daily_limit_ms||
     !sameConfigValue(payloadLock,saved?.value.quota_lock));
 const saveQuota=()=>{
  if(!canSave||busy||!loaded||!draft)return;
  const value={...draft};
  const schedule=calendarChanged&&calendar?withQuotaCalendar(latestSchedule,calendar):latestSchedule;
  if(limit!==null&&schedule!==undefined)value.quota_schedule=schedule;
  else delete value.quota_schedule;
  if(payloadLock)value.quota_lock=payloadLock;
  else delete value.quota_lock;
  save(value);
 };
 const host=String((draft?.scope as {host?:string}|undefined)?.host??"");
 const hasSite=creating||state.policies.length>0;
 return <section className="reservation-rule-detail" aria-label="사이트 한도 설정 상세">
 <form onSubmit={event=>{event.preventDefault();saveQuota();}}><fieldset disabled={busy||!loaded}>
 <header className="reservation-quota-heading">
  <h2 className="reservation-detail-heading" tabIndex={-1}>하루 한도 설정</h2>
  {onDelete&&<button className="reservation-remove-rule" type="button" disabled={pending} onClick={onDelete}>삭제</button>}
 </header>
 <div className="reservation-rule-scroll" role="region" aria-label="하루 한도 편집 내용">
 {!hasSite?<><p>아직 설정한 사이트 한도가 없습니다.</p><button type="button" onClick={newQuota}>사이트 한도 추가</button><button type="button" onClick={sites}>사이트 목록 보기</button></>:<>
  {creating
   ?<label className="reservation-quota-site-field">사이트<input required aria-label="한도 설정 사이트 도메인" placeholder="예: youtube.com"
     value={String((draft?.scope as {host?:string})?.host??"")}
     onChange={event=>update({scope:{...(draft?.scope as object),host:event.target.value}})}
     onBlur={event=>{try{update({scope:{...(draft?.scope as object),host:canonicalDraftHost(event.target.value)}});}catch{/* Preserve the invalid draft for correction. */}}}/>
   </label>
   :state.policies.length>1
     ?<label className="reservation-quota-site-field">사이트<select aria-label="조회·설정할 사이트 정책" value={state.policy}
       onChange={event=>{const row=state.policies.find(policy=>policy.config_id===event.target.value);if(row)edit(row);}}>
       {state.policies.map(row=><option key={row.config_id} value={row.config_id}>{String((row.value.scope as {host?:string})?.host??row.config_id)}</option>)}
     </select></label>
     :<section className="reservation-form-section reservation-quota-site-field"><h3>사이트</h3><p>{host||"사이트 미확인"}</p></section>}
 <section className="reservation-form-section reservation-quota-limit">
  <h3>사용 가능 시간</h3>
  <ReservationDurationFields label="사용 가능 시간" {...usageDuration} onChange={changeDuration}/>
 </section>
 {lockDraft
   ?<QuotaLockFields draft={lockDraft} change={next=>{if(!matching&&saved)edit(saved);changeQuotaLock(next);}} disabled={pending||typeof limit!=="number"}/>
   :<p role="alert">저장된 잠금 설정을 확인할 수 없습니다. 예약을 다시 조회하세요.</p>}
 {!valid&&limit!==undefined&&limit!==null&&<p role="alert">사용 가능 시간을 1분부터 24시간 사이로 입력하세요.</p>}
 {calendar&&latestCalendar&&<QuotaCalendarFields key={durationKey} calendar={calendar}
   onChange={value=>{if(!matching&&saved)edit(saved);changeQuotaCalendar({base:latestCalendar,value});}}
   disabled={pending||typeof limit!=="number"}/>}
 </>}{conflict}</div>
 <footer className="reservation-rule-actions">
  <button className="reservation-primary" type="submit" disabled={!canSave}>{pending?"같은 저장 요청 결과 다시 확인":"규칙 저장"}</button>
  <button type="button" aria-label="이용 규칙 닫기" onClick={close}>취소</button>
 </footer></fieldset></form></section>;
}

export function ReservationGuide({close}:{close:()=>void}){return <section className="reservation-guidance" role="region" aria-label="사이트 이용 규칙 안내"><h3 className="reservation-detail-heading" tabIndex={-1}>적용 규칙 안내</h3><div className="reservation-guidance-scroll" role="region" aria-label="적용 규칙 내용" tabIndex={0}>
 <div><h4>우선순위</h4><p className="reservation-guide-value reservation-priority">예약 · 이용 시간대 · 일일 한도 · 전역 제한 &gt; 사이트 허용</p></div>
 <div><h4>자정 초기화</h4><p className="reservation-guide-value">사용량이 0분이 되어도 남은 예약·전역 제한은 유지</p></div>
 <div><h4>집중 세션</h4><p className="reservation-guide-value">한도 도달 시 해당 사이트만 차단 · 세션/메모/목표 유지</p></div>
 <p>예약 정책과 이용시간 정책은 독립적으로 적용됩니다.</p><p className="reservation-caution">정책의 동작 안내입니다. 현재 설치의 실제 적용·해제 성공을 뜻하지 않습니다.</p></div><button type="button" className="reservation-primary reservation-close" aria-label="규칙 안내 닫기" onClick={close}>닫기</button></section>;}
export function ReservationTimezone({state,close}:{state:DailyObservation;close:()=>void}){
 const [draft,setDraft]=useState(""),[inputError,setInputError]=useState("");
 function validate(){if(!draft){setInputError("");return;}try{if(draft.length>80||draft!==draft.trim())throw Error();new Intl.DateTimeFormat("en-US",{timeZone:draft});setInputError("");}catch{setInputError("유효한 IANA 시간대를 입력하세요.");}}
 const data=state.data;
 return <section className="reservation-guidance reservation-timezone" role="region" aria-label="설치 시간대 변경 준비"><h3 className="reservation-detail-heading" tabIndex={-1}>시간대 변경</h3><form onSubmit={e=>e.preventDefault()}><div className="reservation-timezone-scroll" role="region" aria-label="시간대 변경 내용" tabIndex={0}>
 {state.policies.length>0&&<label>조회할 사이트 기록<select value={state.policy} onChange={e=>state.select(e.target.value)}>{state.policies.map(row=><option key={row.config_id} value={row.config_id}>{String((row.value.scope as {host?:string})?.host??row.config_id)}</option>)}</select></label>}
 <label>정책 시간대 기준 조회 날짜<input type="date" value={state.date} onChange={e=>state.setDate(e.target.value)}/></label>
 <div><h4>기록에서 확인한 시간대</h4>{state.error?<p role="alert">{state.error}</p>:!state.policy?<p className="reservation-guide-value">확인된 사이트 시간대 기록이 없습니다.</p>:!state.date?<p className="reservation-guide-value">조회 날짜를 선택하세요.</p>:!data?<p role="status">일일 기록의 시간대를 확인하고 있습니다.</p>:<><p className="reservation-guide-value">{data.timezone} · 기록 버전 {data.timezone_version}</p><small>관측: {data.as_of} · {data.day_kind==="TRANSITION"?"시간대 전환 구간":"자연일"} · 승계 차감 {duration(data.budget_carry_debit_ms)}</small></>}</div>
 <p>기록의 시간대와 현재 적용 중인 시간대·변경 예약은 구분합니다. 현재 적용 상태와 변경 예약 버전은 확인되지 않았습니다.</p>
 <label>변경할 시간대<input maxLength={80} value={draft} onChange={e=>{setDraft(e.target.value);setInputError("");}} onBlur={validate} autoComplete="off" placeholder="IANA 시간대"/></label>{inputError&&<p role="alert">{inputError}</p>}
 <p>시간대 변경은 현재 날짜가 끝난 뒤 적용하며 남은 한도를 이어받는 계약입니다. 변경 때문에 하루 한도가 두 번 생기면 안 됩니다.</p>
 <p role="note">현재 설치의 시간대 변경 연결은 준비 중입니다. 입력은 화면 초안이며 저장·변경 예약되지 않습니다. 계정 목표 시간대를 대신 변경하지 않습니다.</p><button type="button" disabled={!state.date||!state.policy} onClick={state.refresh}>시간대 기록 다시 조회</button>
 </div><footer className="reservation-guidance-actions"><button className="reservation-primary" type="submit" disabled title="현재 설치의 변경 권한·원장 연결 대기">변경 예약</button><button type="button" aria-label="시간대 닫기" onClick={close}>취소</button></footer></form></section>;
}
