import {createContext,useContext,useState} from "react";
import {reservationDurationMinutes} from "./ReservationDurationFields";
import ReservationDateFields from "./ReservationDateFields";
import {quotaLockValid} from "./quotaLock";
import {quotaCalendarValid,type QuotaCalendar} from "./quotaSchedule";
export type PreviewDraft={setName?:string;setHosts?:string[];setSummary?:string;siteInput?:string;quotaPolicyDraft?:true;quotaCalendar?:QuotaCalendar;tab:"usage"|"window";usageHours:string;usageMinutes:string;lockMode:"duration"|"day";lockHours:string;lockMinutes:string;repeat:boolean;noPeriod:boolean;startDate:string;endDate:string};
export const ReservationPreviewContext=createContext<{key:string;drafts:Map<string,PreviewDraft>}|null>(null);
export const previewDefaults=():PreviewDraft=>({tab:"window",usageHours:"0",usageMinutes:"30",lockMode:"duration",lockHours:"0",lockMinutes:"30",repeat:false,noPeriod:true,startDate:"",endDate:""});
export function useReservationPreview(initial:Partial<PreviewDraft>={}){
 const owner=useContext(ReservationPreviewContext);
 const [draft,set]=useState<PreviewDraft>(()=>structuredClone(owner?.drafts.get(owner.key)??{...previewDefaults(),...initial}));
 return [draft,(patch:Partial<PreviewDraft>)=>{
  const next={...(owner?.drafts.get(owner.key)??draft),...patch};
  if(owner)owner.drafts.set(owner.key,structuredClone(next));
  set(next);
 }] as const;
}
// Preview inputs deliberately have no production form owner; draft validation cannot block legacy writes.
function dateValid(value:string){return /^\d{4}-\d\d-\d\d$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;}
export function periodValid(d:PreviewDraft){return d.noPeriod||(dateValid(d.startDate)&&dateValid(d.endDate)&&d.startDate<=d.endDate);}
export function previewValid(d:PreviewDraft){return d.tab==="usage"?reservationDurationMinutes({hours:d.usageHours,minutes:d.usageMinutes})!==null&&quotaLockValid(d)&&(!d.quotaCalendar||quotaCalendarValid(d.quotaCalendar)):periodValid(d);}
export function PreviewPeriod({draft:d,change}:{draft:PreviewDraft;change:(p:Partial<PreviewDraft>)=>void}){
 return <section className="reservation-period">
  <h3>날짜</h3>
  <ReservationDateFields value={d} change={change} startLabel="예약 시작일" endLabel="예약 종료일" form="reservation-ui-preview-only"/>
  {!periodValid(d)&&<p role="alert">시작일·종료일을 선택하고 날짜 순서를 확인하세요.</p>}
 </section>;
}
