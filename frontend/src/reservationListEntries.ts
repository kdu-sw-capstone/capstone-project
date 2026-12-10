import type {ConfigRecord} from "./additionalConfigApi";
import {quotaLockDraft} from "./quotaLock";
import {quotaScheduleKey} from "./quotaSchedule";
import type {TimeWindow} from "./TimeRuleEditor";

export function commonQuotaSettings(members:ConfigRecord[]):boolean {
  const first=members[0]?.value;
  if(!first)return false;
  const schedule=quotaScheduleKey(first.quota_schedule);
  const lock=quotaLockDraft(first.quota_lock);
  return schedule!==null&&lock!==null&&members.every(({value})=>{
    const other=quotaLockDraft(value.quota_lock);
    return other!==null&&value.enabled===first.enabled&&value.daily_limit_ms===first.daily_limit_ms&&
      quotaScheduleKey(value.quota_schedule)===schedule&&other.lockMode===lock.lockMode&&
      other.lockHours===lock.lockHours&&other.lockMinutes===lock.lockMinutes&&other.repeat===lock.repeat;
  });
}

type Entry =
  | {kind:"site"; row:ConfigRecord; window:TimeWindow|null; showQuota:boolean}
  | {kind:"group"; key:string; members:ConfigRecord[]};

export function blockWindows(row:ConfigRecord):TimeWindow[] {
  return Array.isArray(row.value.windows)
    ? (row.value.windows as TimeWindow[]).filter(w=>w?.kind==="BLOCK_WINDOW") : [];
}

function quotaGroupKey(row:ConfigRecord):string|null {
  const v=row.value;
  if(typeof v.daily_limit_ms!=="number")return null;
  if(typeof v.quota_group_id==="string"&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v.quota_group_id))
    return row.executor_id+":group:"+v.quota_group_id.toLowerCase();

  // Older policies have no submission ID. Fold equivalent standalone quotas for display only.
  const scope=v.scope as {host?:string;include_subdomains?:boolean}|undefined;
  if(v.quota_group_id!==undefined||v.reservation!==undefined||
    !Array.isArray(v.windows)||v.windows.length!==0||!scope?.host||
    typeof scope.include_subdomains!=="boolean"||typeof v.enabled!=="boolean"||
    v.tracking_scope!=="BROWSER_ALWAYS"||!Number.isInteger(v.daily_limit_ms/60000)||
    v.daily_limit_ms<60000||v.daily_limit_ms>86400000)return null;
  const schedule=quotaScheduleKey(v.quota_schedule);
  const lock=quotaLockDraft(v.quota_lock);
  if(schedule===null||!lock)return null;
  return row.executor_id+":legacy:"+JSON.stringify([v.enabled,v.daily_limit_ms,scope.include_subdomains,lock,schedule]);
}

export function reservationListEntries(rows:ConfigRecord[]):Entry[] {
  const groups=new Map<string,ConfigRecord[]>();
  const memberships=new Map<string,string>();
  for(const row of rows){
    const key=quotaGroupKey(row);
    if(key===null)continue;
    memberships.set(row.config_id,key);
    const group=groups.get(key);
    if(group)group.push(row);
    else groups.set(key,[row]);
  }
  const entries:Entry[]=[];
  for(const row of rows){
    const windows=blockWindows(row);
    const key=memberships.get(row.config_id);
    const members=key?groups.get(key):undefined;
    const grouped=members!==undefined&&members.length>1;
    if(grouped&&key&&members[0]===row)entries.push({kind:"group",key,members});
    for(const window of windows)entries.push({kind:"site",row,window,showQuota:!grouped});
    if(!grouped&&!windows.length&&typeof row.value.daily_limit_ms==="number")
      entries.push({kind:"site",row,window:null,showQuota:true});
  }
  return entries;
}
