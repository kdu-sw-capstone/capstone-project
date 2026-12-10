import {useEffect,useState} from "react";
import {ApiError,request} from "./api";
import {allPages,type Access,type Policy} from "./FocusShared";
import {analysisRange,type Metrics} from "./behaviorMetrics";
import {selectSitePolicy} from "./sitePolicy";
import {PURPOSES,uncollectedPurposeHours,type Purpose,type PurposePoint} from "./StatisticsPurposeCharts";

export type AccessReceipt=Access&{policy_snapshot_id?:string|null};
export const knownPurpose=(value:unknown):value is Purpose=>PURPOSES.some(p=>p===value);

export async function readReceiptPurpose(receipt:AccessReceipt,snapshots:Map<string,Policy|null>,signal:AbortSignal){
 if(knownPurpose(receipt.purpose))return receipt.purpose;
 const id=receipt.policy_snapshot_id;
 if(!receipt.session_id||!id)return undefined;
 if(!snapshots.has(id)){
  const detail=await request<AccessReceipt>("/access-events/"+encodeURIComponent(receipt.event_id),"GET",undefined,{signal});
  snapshots.set(id,detail.event_id===receipt.event_id&&detail.policy_snapshot_id===id&&detail.snapshot?.sites?detail.snapshot:null);
 }
 const purpose=selectSitePolicy(snapshots.get(id)?.sites??[],receipt.target_host)?.purpose;
 return knownPurpose(purpose)?purpose:undefined;
}

async function readPurposeHours(from:string,to:string,hours:Metrics[],signal:AbortSignal){
 const query=new URLSearchParams(analysisRange(from,to));
 query.set("limit","100");
 const receipts=await allPages<AccessReceipt>("/access-events?"+query,signal);
 if(receipts.length!==hours.reduce((sum,h)=>sum+(h.total_access??0),0))return;
 const snapshots=new Map<string,Policy|null>(),seen=new Set<string>();
 const rows=uncollectedPurposeHours.map((point,h)=>hours[h].total_access===null?{...point}:{label:point.label,FOCUS:0,DISTRACTION:0,GENERAL:0});
 for(const receipt of receipts){
  if(signal.aborted||!receipt?.event_id||seen.has(receipt.event_id))return;
  seen.add(receipt.event_id);
  const purpose=await readReceiptPurpose(receipt,snapshots,signal);
  if(!knownPurpose(purpose))return;
  const clock=new Date(Date.parse(receipt.occurred_at)+9*3600000);
  if(!Number.isFinite(clock.getTime()))return;
  const day=clock.toISOString().slice(0,10),hour=clock.getUTCHours();
  const count=rows[hour][purpose];
  if((from&&day<from)||(to&&day>to)||count===null)return;
  rows[hour][purpose]=count+1;
 }
 if(rows.some((r,h)=>PURPOSES.reduce((sum,p)=>sum+(r[p]??0),0)!==(hours[h].total_access??0)))return;
 return rows;
}

// Use the breakdown only once every receipt matches its hour and frozen purpose.
export function useRecordedPurposeHours(owner:string,from:string,to:string,hours:Metrics[]|null|undefined){
 const key=JSON.stringify([owner,from,to]);
 const [data,setData]=useState<{key:string;hours:Metrics[];rows:PurposePoint[]|undefined}|null>(null);
 const needed=Boolean(owner&&hours?.some(h=>(h.total_access??0)>0));
 useEffect(()=>{
  if(!needed||!hours)return;
  const abort=new AbortController();
  void readPurposeHours(from,to,hours,abort.signal).then(rows=>{
   if(!abort.signal.aborted)setData({key,hours,rows});
  }).catch(error=>{
   if(abort.signal.aborted)return;
   setData({key,hours,rows:undefined});
   if(error instanceof ApiError&&error.status===401)window.dispatchEvent(new Event("focurve:authentication-expired"));
  });
  return ()=>abort.abort();
 },[key,hours,needed]);
 const settled=data?.key===key&&data.hours===hours;
 return {rows:settled?data.rows:undefined,pending:needed&&!settled};
}
