import {useId} from "react";
import ReservationDurationFields from "./ReservationDurationFields";
import {quotaLockValid,type QuotaLockDraft} from "./quotaLock";

export default function QuotaLockFields({draft,change,disabled=false,form}:{
 draft:QuotaLockDraft;
 change:(draft:QuotaLockDraft)=>void;
 disabled?:boolean;
 form?:string;
}) {
 const title=useId();
 const timed=draft.lockMode==="duration";
 const timedTitle=title+"-timed";
 const dayTitle=title+"-day";
 const repeatTitle=title+"-repeat";
 return <section className="reservation-form-section reservation-quota-lock" aria-labelledby={title}>
  <h3 id={title}>잠금 시간</h3>
  <div className="reservation-quota-lock-modes" role="group" aria-label="잠금 시간 선택">
   <label>
    <input type="radio" name={title} checked={timed} disabled={disabled} form={form}
      aria-labelledby={timedTitle} aria-describedby={timedTitle+"-help"}
      onChange={()=>change({...draft,lockMode:"duration"})}/>
    <span className="reservation-lock-option">
     <strong id={timedTitle}>일정 시간 잠금</strong>
     <span id={timedTitle+"-help"}>정한 시간만 잠금</span>
    </span>
   </label>
   <label>
    <input type="radio" name={title} checked={!timed} disabled={disabled} form={form}
      aria-labelledby={dayTitle} aria-describedby={dayTitle+"-help"}
      onChange={()=>change({...draft,lockMode:"day",repeat:false})}/>
    <span className="reservation-lock-option">
     <strong id={dayTitle}>종일 잠금</strong>
     <span id={dayTitle+"-help"}>남은 하루 동안 잠금</span>
    </span>
   </label>
  </div>
  {timed&&<div className="reservation-quota-lock-duration">
   <div className="reservation-lock-length">
    <span>잠글 시간</span>
    <ReservationDurationFields label="잠금 시간" hours={draft.lockHours} minutes={draft.lockMinutes}
      disabled={disabled} form={form} onChange={({hours,minutes})=>change({...draft,lockHours:hours,lockMinutes:minutes})}/>
   </div>
   <label className="reservation-quota-repeat">
    <input type="checkbox" checked={draft.repeat} disabled={disabled} form={form}
      aria-labelledby={repeatTitle} aria-describedby={repeatTitle+"-help"}
      onChange={event=>change({...draft,repeat:event.target.checked})}/>
    <span className="reservation-lock-option">
     <strong id={repeatTitle}>반복 잠금</strong>
     <span id={repeatTitle+"-help"}>해제 후 사용 시간 다시 계산</span>
    </span>
   </label>
   {!quotaLockValid(draft)&&<p role="alert">잠금 시간은 1분부터 24시간까지 설정할 수 있습니다.</p>}
  </div>}
 </section>;
}
