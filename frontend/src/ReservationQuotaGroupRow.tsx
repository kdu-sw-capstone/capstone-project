import type {ConfigRecord} from "./additionalConfigApi";
import {quotaLockText} from "./quotaLock";
import {quotaScheduleText} from "./quotaSchedule";
import {configDelivery} from "./runtimeDeliveryState";

type Props={
  members:ConfigRecord[];
  open:(trigger:HTMLButtonElement)=>void;
  disabled:boolean;
  quotaStatus:(row:ConfigRecord)=>string|null;
};

export default function ReservationQuotaGroupRow({members,open,disabled,quotaStatus}:Props){
  const hosts=members.map(row=>(row.value.scope as {host:string}).host);
  const first=members[0].value;
  const lock=quotaLockText(first.quota_lock);
  const schedule=quotaScheduleText(first.quota_schedule);
  const sameRule=members.every(({value})=>value.daily_limit_ms===first.daily_limit_ms&&quotaLockText(value.quota_lock)===lock);
  const sameSchedule=members.every(({value})=>{
    const {days,time,period}=quotaScheduleText(value.quota_schedule);
    return days===schedule.days&&time===schedule.time&&period===schedule.period;
  });
  const enabled=members.filter(row=>row.value.enabled===true).length;
  const statuses=members.map(row=>quotaStatus(row)??configDelivery(row).label);
  const commonStatus=statuses.every(status=>status===statuses[0])?statuses[0]:null;
  const title=hosts[0]+" 외 "+(hosts.length-1)+"곳";
  return <div role="row" className="reservation-index-row reservation-group-row"
      onClick={event=>{
        if(!disabled&&!(event.target as HTMLElement).closest("button"))
          event.currentTarget.querySelector<HTMLButtonElement>(".reservation-group-edit")?.click();
      }}>
      <div role="cell" className="reservation-index-site">
        <button type="button" className="reservation-row-trigger reservation-group-edit"
          data-reservation-row={members[0].config_id} data-reservation-members={members.map(row=>row.config_id).join(" ")}
          disabled={disabled} onClick={e=>open(e.currentTarget)}>
          {title}
        </button>
        <small className="reservation-other-hosts">{hosts.slice(1).join(" · ")}</small>
      </div>
      <div role="cell" className="reservation-index-rule">
        {sameRule?<><span>사이트별 {Number(first.daily_limit_ms)/60000}분</span><small>한도 도달 후 {lock}</small></>:<span>사이트별 한도 설정</span>}
      </div>
      <div role="cell" className="reservation-index-calendar">
        {sameSchedule?<><span>{schedule.days}</span><small>{schedule.time}</small>{schedule.period&&<small>{schedule.period}</small>}</>:<span>사이트별 일정</span>}
      </div>
      <div role="cell" className="reservation-index-status">
        <span className="reservation-index-switch" data-enabled={enabled===members.length}>
          {enabled===members.length?"저장 켜짐":enabled===0?"저장 꺼짐":members.length+"곳 중 "+enabled+"곳 켜짐"}
        </span>
        <small title={commonStatus?undefined:hosts.map((host,i)=>host+" · "+statuses[i]).join("\n")}>
          {commonStatus?.startsWith("현재 Chrome에서 ")?"사이트별 "+commonStatus.replace("현재 Chrome에서 ",""):
            commonStatus??"사이트마다 상태가 다름"}
        </small>
      </div>
    </div>;
}
