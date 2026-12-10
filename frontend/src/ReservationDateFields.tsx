export type ReservationDatePeriod = {startDate:string;endDate:string;noPeriod:boolean};

const displayDate=new Intl.DateTimeFormat("ko-KR",{
 timeZone:"Asia/Seoul",year:"2-digit",month:"2-digit",day:"2-digit",weekday:"short",
});

type Props = {
 value:ReservationDatePeriod;
 change:(period:ReservationDatePeriod)=>void;
 startLabel:string;
 endLabel:string;
 disabled?:boolean;
 form?:string;
};

export default function ReservationDateFields({value,change,startLabel,endLabel,disabled=false,form}:Props) {
 const {startDate,endDate,noPeriod}=value;
 const dateDisabled=disabled||noPeriod;
 return <>
  <div className="reservation-clock-range">
   <label>시작일
    <input form={form} aria-label={startLabel} type={noPeriod?"text":"date"}
     className={noPeriod?"reservation-date-readout":undefined}
     value={noPeriod?displayDate.format(new Date()):startDate} disabled={dateDisabled}
     onChange={event=>change({startDate:event.target.value,endDate,noPeriod})}/>
   </label>
   <span aria-hidden="true">~</span>
   <label>종료일
    <input form={form} aria-label={endLabel} type={noPeriod?"text":"date"}
     className={noPeriod?"reservation-date-readout":undefined}
     value={noPeriod?"∞":endDate} min={startDate||undefined} disabled={dateDisabled}
     onChange={event=>change({startDate,endDate:event.target.value,noPeriod})}/>
   </label>
  </div>
  <label className="reservation-enable">
   <input form={form} type="checkbox" checked={noPeriod} disabled={disabled}
    onChange={event=>change({startDate:"",endDate:"",noPeriod:event.target.checked})}/>
   기간 없음
  </label>
 </>;
}
