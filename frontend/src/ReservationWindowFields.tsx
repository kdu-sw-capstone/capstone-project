import type {RuleWhen,Weekly} from "./TimeRuleEditor";

const seoulOffsetMs=9*60*60*1000;
export function seoulReservationDateTime(utc:string){
 const time=Date.parse(utc);
 return Number.isFinite(time)?new Date(time+seoulOffsetMs).toISOString().slice(0,16):"";
}
function utcFromSeoul(value:string){
 const time=Date.parse(value+"+09:00");
 return Number.isFinite(time)?new Date(time).toISOString():"";
}
export function automaticWindowOffset(start:string,end:string){return end<=start?1:0;}
export default function ReservationWindowFields({value,onChange}:{value:RuleWhen;onChange:(v:RuleWhen)=>void}){
 if(value.recurrence==="ONCE")return <div className="reservation-window-fields">
  <div className="reservation-clock-range">
   <label>시작 날짜·시각<input type="datetime-local" required value={seoulReservationDateTime(value.start_at)} onChange={e=>onChange({...value,start_at:utcFromSeoul(e.target.value)})}/></label>
   <span aria-hidden="true">~</span>
   <label>종료 날짜·시각<input type="datetime-local" required value={seoulReservationDateTime(value.end_at??"")} onChange={e=>onChange({...value,end_at:utcFromSeoul(e.target.value)})}/></label>
  </div>
  <p className="reservation-period-hint">지정 날짜에 한 번 차단합니다. 한국 시간 기준입니다.</p>
 </div>;
 const t=value,update=(patch:Partial<Weekly>)=>{const next={...t,...patch};onChange({...next,end_day_offset:automaticWindowOffset(next.start_local,next.end_local??"")});};
 return <div className="reservation-window-fields">
 <div className="reservation-clock-range"><label>시작 시각<input type="time" required value={t.start_local} onChange={e=>update({start_local:e.target.value})}/></label><span aria-hidden="true">~</span><label>종료 시각<input type="time" required value={t.end_local??""} onChange={e=>update({end_local:e.target.value})}/></label></div>
 {t.end_day_offset===1&&<p role="status">{t.start_local===t.end_local?"같은 시각까지 24시간 차단합니다.":"자정을 넘어 다음 날 종료합니다."}</p>}
 <h4 className="reservation-weekdays-title">요일</h4>
 <div role="group" aria-label="차단 요일" className="reservation-weekdays">{["월","화","수","목","금","토","일"].map((day,i)=><button key={day} type="button" aria-label={`${day}요일`} aria-pressed={t.weekdays.includes(i+1)} onClick={()=>onChange({...t,weekdays:t.weekdays.includes(i+1)?t.weekdays.filter(d=>d!==i+1):[...t.weekdays,i+1].sort((a,b)=>a-b)})}>{day}</button>)}</div>
</div>;
}
