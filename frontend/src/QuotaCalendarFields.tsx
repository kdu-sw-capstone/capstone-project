import {quotaCalendarValid,type QuotaCalendar} from "./quotaSchedule";
import ReservationDateFields from "./ReservationDateFields";

const weekdayNames=["월","화","수","목","금","토","일"];

type Props={calendar:QuotaCalendar;onChange:(calendar:QuotaCalendar)=>void;disabled?:boolean};

export default function QuotaCalendarFields({calendar,onChange,disabled}:Props){
 const {weekdays,start_date,end_date}=calendar;
 const noPeriod=start_date===null&&end_date===null;
 return <section className="reservation-form-section reservation-quota-calendar">
  <h3>요일</h3>
  <div className="reservation-weekdays" role="group" aria-label="한도 적용 요일">
   {weekdayNames.map((name,index)=>{
    const day=index+1;
    const selected=weekdays.includes(day);
    return <button type="button" key={day} className={selected?"active":undefined} aria-pressed={selected} disabled={disabled}
     onClick={()=>onChange({...calendar,weekdays:selected?weekdays.filter(value=>value!==day):[...weekdays,day].sort((a,b)=>a-b)})}>{name}</button>;
   })}
  </div>
  <section className="reservation-period">
   <h3>날짜</h3>
   <ReservationDateFields value={{startDate:start_date??"",endDate:end_date??"",noPeriod}}
    startLabel="한도 적용 시작일" endLabel="한도 적용 종료일" disabled={disabled}
    change={({startDate,endDate,noPeriod})=>onChange({...calendar,start_date:noPeriod?null:startDate,end_date:noPeriod?null:endDate})}/>
  </section>
  {!quotaCalendarValid(calendar)&&<p role="alert">요일과 시작일·종료일을 확인하세요.</p>}
 </section>;
}
