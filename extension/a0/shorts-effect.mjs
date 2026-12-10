import { ShortsControl, shortsTargets } from '../content/shorts.mjs';
import { featureEntry } from '../content/entry.mjs';
import { confirmedEffect } from './contract.mjs';
export class A0ShortsEffect {
 constructor(document,{deadline=3000,preserveOnFailure=false,ledger}={}){this.document=document;this.window=document.defaultView;this.control=new ShortsControl(document,{ledger});this.deadline=deadline;this.preserveOnFailure=preserveOnFailure;this.epoch=0;this.nodeIds=new WeakMap();this.nextId=0;this.plans=new Map();}
 id(element){if(!this.nodeIds.has(element))this.nodeIds.set(element,++this.nextId);return this.nodeIds.get(element);}
 plan(){
  // Plan only nodes that ShortsControl.apply can mutate on this route.
  // Keep all previous plans: route changes never erase restoration baselines.
  const elements=shortsTargets(this.document);
  if(this.segmentedCandidate){const selected=[],additions=new Map();for(const el of elements){const id=this.id(el),entry=this.plans.get(id)??{node_id:id,display:el.style.getPropertyValue('display'),priority:el.style.getPropertyPriority('display'),inert:el.inert};if(selected.length<512&&(!this.acknowledgedPlan?.has(id)||el.style.getPropertyValue('display')!=='none'||el.style.getPropertyPriority('display')!=='important'||el.inert!==true))selected.push(entry);if(!this.plans.has(id))additions.set(id,entry);}if(this.plans.size+additions.size>this.segmentedCandidate.budget.entries)throw Error('STORE_CAPACITY');for(const [id,entry]of additions)this.plans.set(id,entry);if(selected.length===0&&this.acknowledgedSelection?.length){const current=new Set([...elements].map(el=>this.nodeIds.get(el)));return this.acknowledgedSelection.filter(entry=>current.has(entry.node_id));}return selected;}
  for(const el of elements){const id=this.id(el);if(!this.plans.has(id))this.plans.set(id,{node_id:id,display:el.style.getPropertyValue('display'),priority:el.style.getPropertyPriority('display'),inert:el.inert});}
  return [...this.plans.values()];
 }
 restorationMatchesCandidate(entries){
  const same=(a,b)=>a&&b&&a.node_id===b.node_id&&a.display===b.display&&a.priority===b.priority&&a.inert===b.inert,ids=new Set(entries.map(e=>e.node_id));
  return ids.size===entries.length&&entries.every(e=>same(this.plans.get(e.node_id),e))&&this.control.changes.snapshot().every(e=>ids.has(this.nodeIds.get(e.element)));
 }
 evidence(){
  const e={route_kind:featureEntry(this.document.location.href)==='YOUTUBE_SHORTS'?'SHORTS':'OTHER',viewer_count:0,hidden_viewer_count:0,inert_viewer_count:0,media_count:0,paused_media_count:0,error_count:this.errors??0,observer_ready:!!this.observer&&this.running===true,scan_completed_without_error:!this.scanning&&!this.queuedScans};
  try{for(const v of this.document.querySelectorAll('ytd-shorts')){e.viewer_count++;if(this.window.getComputedStyle(v).display==='none')e.hidden_viewer_count++;if(v.inert===true)e.inert_viewer_count++;for(const m of v.querySelectorAll('video, audio')){e.media_count++;if(m.paused===true)e.paused_media_count++;}}}catch{e.error_count++;e.scan_completed_without_error=false;}
  return e;
 }
 holdScans(){
  const epoch=this.epoch;this.scanHolds=(this.scanHolds??0)+1;let released=false;return ()=>{if(released)return;released=true;this.scanHolds--;if(this.scanHolds===0&&this.deferredRefresh){this.deferredRefresh=false;if(this.running&&this.epoch===epoch)this.refresh();}};
 }
 async start(saveLedger){
  const epoch=++this.epoch;if(this.segmentedCandidate){this.acknowledgedPlan=new Set();this.acknowledgedSelection=[];}this.running=true;this.errors=0;this.firstScanFailure=null;this.queuedScans=0;this.startedURL=this.document.location.href;let initializing=true,startupTimedOut=false;const end=Date.now()+this.deadline;
  this.observer=new this.window.MutationObserver(()=>{if(this.running&&!this.scanning)this.refresh();});
  this.scan=async()=>{
   if(!this.running||epoch!==this.epoch)return;
   this.scanning=true;this.observer.disconnect();
   let deferred=false,boundary='PLAN';
   try{if(initializing&&Date.now()>=end){startupTimedOut=true;this.stopEpoch();return;}const plan=this.plan();boundary='LEDGER_PLAN';await saveLedger(plan);if(!this.running||epoch!==this.epoch)return;if(initializing&&Date.now()>=end){startupTimedOut=true;this.stopEpoch();return;}boundary='APPLY';const durable=new Set(plan.map(x=>x.node_id));if(this.segmentedCandidate){for(const id of durable)this.acknowledgedPlan.add(id);this.acknowledgedSelection=structuredClone(plan);}const admitted=element=>{const id=this.nodeIds.get(element);return durable.has(id)||this.segmentedCandidate&&this.acknowledgedPlan.has(id)&&element.style.getPropertyValue('display')==='none'&&element.style.getPropertyPriority('display')==='important'&&element.inert===true;},result=this.control.apply({canApply:()=>this.running&&epoch===this.epoch,allowElement:element=>this.running&&epoch===this.epoch&&admitted(element)});if(!this.running||epoch!==this.epoch)return;boundary='EVIDENCE';deferred=result.deferred>0||[...shortsTargets(this.document)].some(element=>!admitted(element));const evidence=this.evidence();if(!deferred&&result.status==='FAILED'&&evidence.route_kind==='SHORTS'&&evidence.viewer_count>0&&evidence.media_count>0){this.errors++;try{console.error('FOCURVE_SHORTS_APPLY_REJECTED',JSON.stringify(this.control.lastApplyFailure));}catch{}}}
   catch(error){
    // Evidence only: reserve the first bounded projection before any async sink.
    let code='SCAN_UNCONFIRMED';try{const message=error?.message;if(new Set(['INVALID_SCHEMA','UNAUTHORIZED_SENDER','SCOPE_MISMATCH','OWNER_MISMATCH','GENERATION_CHANGED','REVALIDATION_REQUIRED','STORE_UNCONFIRMED','STORE_CAPACITY','STORE_CAS_CONFLICT','STORE_UNKNOWN_OPERATION','STORE_WRITE_CONFLICT','INACTIVE_SCOPE','INVALID_TRANSITION','INVALID_CURRENT_RESPONSE','INVALID_EFFECT_EVIDENCE','CLEANUP_REQUIRED']).has(message))code=message;}catch{}
    let at=null;try{const now=Date.now();if(Number.isSafeInteger(now)&&now>=0)at=now;}catch{}
    const first=!this.firstScanFailure;if(first)this.firstScanFailure=Object.freeze({stage:boundary,code,at_epoch_ms:at});
    this.errors++;this.stopEpoch();if(!this.preserveOnFailure)this.control.release();
    if(first){try{console.error('FOCURVE_EFFECT_SCAN_FAILED',JSON.stringify({...this.firstScanFailure,context_status:'PARTIAL'}));}catch{}try{Promise.resolve(this.onScanFailure?.(this.firstScanFailure)).catch(()=>{});}catch{}}
   }
   finally{this.scanning=false;if(this.running&&epoch===this.epoch){this.observer.observe(this.document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['style','inert','href','is-shorts','aria-label','page-subtype','selected','aria-selected','aria-pressed','class','hidden','role']});if(deferred)this.refresh();}}
  };
  this.refresh=()=>{if(this.scanHolds>0){this.deferredRefresh=true;return;}this.queuedScans++;this.pending=this.pending.then(()=>{this.queuedScans--;return this.scan();}).catch(()=>{this.errors++;});};this.pending=Promise.resolve();
  this.observer.observe(this.document.documentElement,{childList:true,subtree:true});this.refresh();
  for(let pending;;){pending=this.pending;await pending;if(pending===this.pending||!this.running)break;}
  initializing=false;if(startupTimedOut)return {result_state:'TIMED_OUT',evidence:this.evidence()};
  while(this.running&&epoch===this.epoch){const evidence=this.evidence();if(evidence.error_count)return {result_state:'APPLY_FAILED',evidence};if(evidence.route_kind==='OTHER')return {result_state:'NOT_APPLICABLE',evidence};if(confirmedEffect(evidence))return {result_state:'APPLIED',evidence};if(Date.now()>=end)return {result_state:'TIMED_OUT',evidence};await new Promise(resolve=>{this.waitResolve=resolve;this.timer=this.window.setTimeout(resolve,30);});}
  return {result_state:'APPLY_FAILED',evidence:this.evidence()};
 }
 stopEpoch(){this.epoch++;this.running=false;this.control.suspend();this.observer?.disconnect();this.window.clearTimeout(this.timer);this.waitResolve?.();this.waitResolve=null;}
 async release(){
  this.stopEpoch();await this.pending;let restored=false,error_count=0;
  try{restored=this.control.release();}catch{error_count++;}
  const remaining=this.control.changes.size;
  if(!restored)error_count++;
  return {observer_stopped:!this.running,timers_cleared:!this.running,listeners_removed:this.control.active===false,notice_removed:!this.control.notice?.isConnected,owned_changes_restored:restored&&remaining===0,remaining_owned_changes:remaining,error_count};
 }
}
