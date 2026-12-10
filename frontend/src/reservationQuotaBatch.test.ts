import {describe,expect,it} from "vitest";
import type {ConfigRecord,ConfigValue} from "./additionalConfigApi";
import {blankSiteTime,planSiteQuotas,quotaMemberIds,QuotaEditConflict,verifyQuotaBatch} from "./reservationQuotaBatch";

const group="10000000-0000-4000-8000-000000000001",other="10000000-0000-4000-8000-000000000002";
const calendar={weekdays:[1,2],start_date:"2026-12-01",end_date:"2026-12-31"};
const schedule={...calendar,start_local:"22:15",end_local:"01:15",end_day_offset:1,timezone:"Asia/Seoul"};
function member(host:string,fields:Partial<ConfigValue>={}):ConfigRecord{
 return {config_id:host,executor_id:"executor",version:4,value:{...blankSiteTime(host),version:4,
  enabled:true,scope:{host,include_subdomains:true},daily_limit_ms:60000,quota_group_id:group,...fields},deleted_at:null,
  saved_state:"SAVED",runtime_apply_state:"PENDING",saved_runtime_revision:4,applied_runtime_revision:null,next_focus_revision:4,
  updated_at:"2026-12-03T00:00:00.000Z"};
}
const a=member("a.test",{quota_schedule:schedule}),b=member("b.test",{quota_schedule:schedule,windows:[{kind:"ALLOW_WINDOW"}]});
const args={rows:[a,b],groupId:group,hosts:["a.test","b.test"],limit:60000,calendar,originalMembers:[a,b],memberIdsAtOpen:["a.test","b.test"]};
describe("editing a saved quota reservation",()=>{
 it("keeps an untouched member byte-for-byte, adds the new host with the existing overnight clock, and clears only the removed quota",()=>{
  const p=planSiteQuotas({...args,hosts:["a.test","c.test"]});
  expect(p.writes.map(c=>c.host)).toEqual(["c.test","b.test"]);
  expect(p.writes[0].value).toMatchObject({quota_group_id:group,quota_schedule:schedule,daily_limit_ms:60000,windows:[]});
  expect(p.writes[1].value).toMatchObject({daily_limit_ms:null,windows:b.value.windows,enabled:true});
  expect(p.writes[1].value).not.toHaveProperty("quota_group_id");expect(p.writes[1].value).not.toHaveProperty("quota_schedule");
  expect(p.expectedIds.sort()).toEqual(["a.test",p.writes[0].id].sort());
  expect(a.value.quota_schedule).toEqual(schedule);expect(b.value.daily_limit_ms).toBe(60000);
 });
 it("checks membership changes and edited row version before writing",()=>{
  const newcomer=member("c.test");
  expect(()=>planSiteQuotas({...args,rows:[a,b,newcomer]})).toThrow(QuotaEditConflict);
  expect(()=>planSiteQuotas({...args,rows:[a,{...b,version:5}]})).toThrow(QuotaEditConflict);
  expect(()=>planSiteQuotas({...args,rows:[a]})).toThrow(QuotaEditConflict);
  expect(()=>planSiteQuotas({...args,rows:[a,{...b,value:{...b.value,quota_group_id:other}}]})).toThrow(QuotaEditConflict);
 });
 it("does not replace another reservation's quota on add and can preserve an independent blocking window",()=>{
  const reserved=member("c.test",{quota_group_id:other});
  const inputs={...args,hosts:["a.test","b.test","c.test"]};
  expect(()=>planSiteQuotas({...inputs,rows:[a,b,reserved]})).toThrow(/다른 예약/);
  const window=member("c.test",{daily_limit_ms:null,windows:[{kind:"BLOCK_WINDOW"}]});
  delete window.value.quota_group_id;
  const plan=planSiteQuotas({...inputs,rows:[a,b,window]});
  expect(plan.writes).toHaveLength(1);
  expect(plan.writes[0]).toMatchObject({id:"c.test",version:4,value:{windows:window.value.windows,quota_group_id:group,quota_schedule:schedule}});
 });
 it("does not tag legacy rows on no-op and tags retained legacy members when the reservation changes",()=>{
  const old=[member("a.test"),member("b.test")];
  old.forEach(row=>delete row.value.quota_group_id);
  const options={...args,rows:old,originalMembers:old,calendar:undefined};
  expect(planSiteQuotas(options).writes).toEqual([]);
  const added=planSiteQuotas({...options,hosts:["a.test","b.test","c.test"]});
  expect(added.writes.map(item=>item.value.quota_group_id)).toEqual([group,group,group]);
  expect(quotaMemberIds(old,old[0])).toEqual(["a.test","b.test"]);
 });
 it("edits a single group member with its own settings and keeps its siblings",()=>{
  const options={...args,originalMembers:[b],hosts:["b.test"],limit:120000};
  const plan=planSiteQuotas(options);
  expect(plan.writes).toHaveLength(1);expect(plan.writes[0]).toMatchObject({id:"b.test",value:{quota_group_id:group,windows:b.value.windows}});
  expect(plan.expectedIds.sort()).toEqual(["a.test","b.test"]);
 });
 it("clears all selected quotas on delete, including duration and repeat, and detects later changes on reread",()=>{
  const timed=member("a.test",{quota_lock:{duration_ms:60000,repeat:true}});
  const clear=planSiteQuotas({...args,rows:[timed,b],originalMembers:[timed,b],hosts:[],limit:null});
  expect(clear.expectedIds).toEqual([]);
  for(const c of clear.writes){
   expect(c.value.daily_limit_ms).toBeNull();expect(c.value).not.toHaveProperty("quota_lock");
   expect(c.value).not.toHaveProperty("quota_group_id");expect(c.version).toBe(4);
  }
  const last=new Map([["a.test",4],["b.test",4]]);
  expect(()=>verifyQuotaBatch([a,b],group,["a.test","b.test"],last)).not.toThrow();
  expect(()=>verifyQuotaBatch([a,b,member("c.test")],group,["a.test","b.test"],last)).toThrow(QuotaEditConflict);
  expect(()=>verifyQuotaBatch([a,{...b,version:5}],group,["a.test","b.test"],last)).toThrow(QuotaEditConflict);
 });
});
