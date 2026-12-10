import type {Session} from "./FocusShared";

export function finalizedFocusDuration(sessions:Session[],from:string,to:string):number|null{
  const start=Date.parse(from+"T00:00:00+09:00"),end=Date.parse(to+"T00:00:00+09:00")+86400000;
  const finalized=sessions.filter(session=>{
   const since=Date.parse(session.started_at??""),until=Date.parse(session.ended_at??"");
   return session.execution_status==="ENDED"&&session.record_status==="COMPLETE"&&(session.execution_mode==="COORDINATED"||session.time_accounting_mode==="MEMBER_A1_CONFIRMED_1")&&
    since>=start&&until>=since&&until<=end&&until===Date.parse(session.policy_released_at??"")&&
    Number.isSafeInteger(session.active_duration_ms)&&session.active_duration_ms>=0&&
    session.active_duration_ms<=session.duration_minutes*60000;
  });
  return finalized.length?finalized.reduce((sum,session)=>sum+session.active_duration_ms,0):null;
 }
