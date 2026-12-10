import {UiError} from "./api";
import {sameConfigValue,type ConfigRecord,type ConfigValue} from "./additionalConfigApi";
import {reservationListEntries} from "./reservationListEntries";
import type {QuotaLock} from "./quotaLock";
import {withQuotaCalendar,type QuotaCalendar} from "./quotaSchedule";

export const blankSiteTime=(id:string):ConfigValue=>({kind:"SITE_TIME",policy_id:id,version:1,site_id:null,
 scope:{host:"",include_subdomains:false},enabled:false,tracking_scope:"BROWSER_ALWAYS",daily_limit_ms:null,windows:[]});

const siteHost=(row:ConfigRecord)=>String((row.value.scope as {host?:string}|undefined)?.host??"");
const quotaRows=(rows:ConfigRecord[])=>rows.filter(row=>row.deleted_at===null&&row.value.kind==="SITE_TIME"&&typeof row.value.daily_limit_ms==="number");
const sameIds=(left:string[],right:string[])=>sameConfigValue([...left].sort(),[...right].sort());

export function quotaMemberIds(rows:ConfigRecord[],anchor:ConfigRecord):string[]{
 const quotas=quotaRows(rows).filter(row=>row.executor_id===anchor.executor_id);
 if(typeof anchor.value.quota_group_id==="string"){
  return quotas.filter(row=>row.value.quota_group_id===anchor.value.quota_group_id).map(row=>row.config_id);
 }
 const group=reservationListEntries(quotas).find(item=>item.kind==="group"&&item.members.some(row=>row.config_id===anchor.config_id));
 return group?.kind==="group"?group.members.map(row=>row.config_id):[anchor.config_id];
}

export class QuotaEditConflict extends UiError {
 constructor(){super("예약을 편집하는 동안 사이트나 설정이 변경됐습니다. 목록에서 예약을 다시 열어 주세요.");}
}

type Change={host:string;id:string;value:ConfigValue;version?:number};
type Options={
 rows:ConfigRecord[];draftId?:string;groupId:string;hosts:string[];limit:number|null;lock?:QuotaLock;calendar?:QuotaCalendar;
 originalMembers?:ConfigRecord[];memberIdsAtOpen?:string[];
};
export function planSiteQuotas({rows,draftId,groupId,hosts,limit,lock,calendar,originalMembers,memberIdsAtOpen}:Options){
 const editing=originalMembers!==undefined;
 const originals=originalMembers??[];
 const anchor=originals[0];
 const originalByHost=new Map(originals.map(row=>[siteHost(row),row]));
 if(editing){
  if(!anchor||originalByHost.size!==originals.length||originals.some(original=>!rows.some(row=>
    row.executor_id===original.executor_id&&row.config_id===original.config_id&&row.version===original.version&&
    row.deleted_at===null&&typeof row.value.daily_limit_ms==="number")))throw new QuotaEditConflict();
  if(memberIdsAtOpen&&!sameIds(memberIdsAtOpen,quotaMemberIds(rows,anchor)))throw new QuotaEditConflict();
 }
 const selected=new Set(hosts);
 if(selected.size!==hosts.length||(!selected.size&&limit!==null))throw new UiError("예약할 사이트를 확인하세요.");
 const changes:Change[]=[];
 let meaningful=false;
 for(const host of new Set([...hosts,...originalByHost.keys()])){
  const original=originalByHost.get(host);
  const active=selected.has(host)&&limit!==null;
  const candidates=rows.filter(row=>row.deleted_at===null&&row.value.kind==="SITE_TIME"&&siteHost(row)===host&&
   !(row.value.reservation as {additional_scopes?:unknown[]}|undefined)?.additional_scopes?.length);
  const limited=candidates.filter(row=>typeof row.value.daily_limit_ms==="number");
  if(limited.length>1)throw new UiError(host+"에 저장된 하루 한도가 여러 개 있습니다. 예약 목록에서 기존 정책을 확인하세요.");
  if(editing&&!original&&limited.length)throw new UiError(host+"에는 다른 예약의 사용시간 제한이 있습니다. 해당 예약에서 먼저 사이트를 빼 주세요.");
  const enabled=editing?anchor!.value.enabled:true;
  const includeSubdomains=editing?(anchor!.value.scope as {include_subdomains:boolean}).include_subdomains:true;
  const saved=original??limited[0]??candidates.find(row=>row.value.enabled===enabled&&
   (!editing||(row.value.scope as {include_subdomains:boolean}).include_subdomains===includeSubdomains));
  if(!active&&!saved)continue;
  if(!editing&&active&&saved?.value.enabled===false&&Array.isArray(saved.value.windows)&&saved.value.windows.length)
   throw new UiError(host+"의 기존 사이트 정책이 꺼져 있습니다. 해당 정책의 사용 설정을 확인하세요.");
  const id=saved?.config_id??draftId??crypto.randomUUID();
  if(!saved)draftId=undefined;
  const value:ConfigValue=saved?{...saved.value}:{...blankSiteTime(id),scope:{host,include_subdomains:includeSubdomains}};
  if(active){
   value.daily_limit_ms=limit;
   value.enabled=original?original.value.enabled:enabled;
   const scheduleBase=editing&&!original?anchor!.value.quota_schedule:saved?.value.quota_schedule;
   const schedule=calendar?withQuotaCalendar(scheduleBase,calendar):scheduleBase;
   if(schedule!==undefined)value.quota_schedule=schedule;
   else delete value.quota_schedule;
   if(lock)value.quota_lock=lock;
   else delete value.quota_lock;
   if(!saved||!sameConfigValue(value,saved.value)||editing&&!original)meaningful=true;
   value.quota_group_id=groupId;
  }else{
   value.daily_limit_ms=null;
   delete value.quota_lock;
   delete value.quota_schedule;
   delete value.quota_group_id;
   meaningful=true;
  }
  if(!saved||!sameConfigValue(saved.value,value))changes.push({id,host,value,version:saved?.version});
 }
 // Saving an unchanged legacy group must not rewrite or merge previously independent records.
 const writes=editing&&!meaningful?[]:changes;
 const expectedIds=new Set(quotaRows(rows).filter(row=>row.value.quota_group_id===groupId).map(row=>row.config_id));
 for(const change of writes){
  if(change.value.quota_group_id===groupId)expectedIds.add(change.id);
  else expectedIds.delete(change.id);
 }
 return {writes,expectedIds:[...expectedIds]};
}

export function verifyQuotaBatch(rows:ConfigRecord[],groupId:string,expectedIds:string[],versions:Map<string,number>){
 const actual=quotaRows(rows).filter(row=>row.value.quota_group_id===groupId).map(row=>row.config_id);
 if(!sameIds(actual,expectedIds)||[...versions].some(([id,version])=>!rows.some(row=>row.config_id===id&&row.version===version)))
  throw new QuotaEditConflict();
}
