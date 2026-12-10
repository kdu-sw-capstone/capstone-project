import type {DailyQuotaReadback} from "./executionWake";

export type QuotaLock = {duration_ms:number;repeat:boolean};
export type QuotaLockDraft = {lockMode:"day"|"duration";lockHours:string;lockMinutes:string;repeat:boolean};

export const defaultQuotaLockDraft=():QuotaLockDraft=>({lockMode:"day",lockHours:"0",lockMinutes:"30",repeat:false});

export function quotaLockDraft(value:unknown):QuotaLockDraft|null {
 if(value===undefined)return defaultQuotaLockDraft();
 if(!value||typeof value!=="object"||Object.keys(value).length!==2)return null;
 const {duration_ms,repeat}=value as Partial<QuotaLock>;
 if(typeof duration_ms!=="number"||!Number.isInteger(duration_ms/60000)||duration_ms<60000||
    duration_ms>86400000||typeof repeat!=="boolean")return null;
 const minutes=duration_ms/60000;
 return {lockMode:"duration",lockHours:String(Math.floor(minutes/60)),lockMinutes:String(minutes%60),repeat};
}

export function quotaLockValid(draft:QuotaLockDraft) {
 if(draft.lockMode==="day")return true;
 const hours=Number(draft.lockHours),minutes=Number(draft.lockMinutes),total=hours*60+minutes;
 return /^\d{1,2}$/.test(draft.lockHours)&&/^\d{1,2}$/.test(draft.lockMinutes)&&minutes<60&&total>=1&&total<=1440;
}

export function quotaLockForSave(draft:QuotaLockDraft):QuotaLock|undefined {
 if(draft.lockMode==="day")return undefined;
 return {duration_ms:(Number(draft.lockHours)*60+Number(draft.lockMinutes))*60000,repeat:draft.repeat};
}

export function quotaLockText(value:unknown):string {
 const lock=quotaLockDraft(value);
 if(!lock)return "잠금 설정 미확인";
 if(lock.lockMode==="day")return "종일 잠금";
 const duration=[Number(lock.lockHours)&&lock.lockHours+"시간",Number(lock.lockMinutes)&&lock.lockMinutes+"분"].filter(Boolean).join(" ");
 return duration+" 잠금"+(lock.repeat?" · 반복":"");
}

const lockTime=new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",hourCycle:"h23",
 hour:"2-digit",minute:"2-digit",second:"2-digit"});

export function quotaReadbackStatus(row:DailyQuotaReadback,{scheduled,timed}:{scheduled:boolean;timed:boolean}) {
 if(row.in_schedule===false)return "현재 적용 시간 외";
 if(scheduled&&row.in_schedule===undefined)return "한도 적용 일정 확인 중";
 if(timed&&row.lock_mode!=="TIMED")return "잠금 상태 확인 중";
 if(row.lock_state==="LOCKED"&&row.locked_until_ms!=null)
  return row.blocked?`차단 중 · ${lockTime.format(row.locked_until_ms)}까지`:"차단 확인 중";
 if(row.lock_state==="RELEASED")return "잠금 해제";
 if(row.blocked)return "차단 중";
 return row.remaining_ms===0?"차단 확인 중":"";
}
