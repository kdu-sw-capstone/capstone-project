import {A0ShortsEffect} from '../a0/shorts-effect.mjs';
import {shortsTargets} from '../content/shorts.mjs';
import {confirmedEffect} from '../a0/contract.mjs';
export class ShortsEffectLifecycle extends A0ShortsEffect {
 constructor(document,options={}){super(document,options);this.pending=Promise.resolve();this.phase='IDLE';this.refresh=this.refresh.bind(this);}
 // A run owns its observer, queue, holds and callbacks. Outgoing work may
 // finish persistence, but cannot scan/apply or resume the next run.
 current(run){return this.run===run&&this.running===true&&run.epoch===this.epoch;}
 observe(run){if(this.current(run))run.observer.observe(this.document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['style','inert','href','is-shorts','aria-label','page-subtype','selected','aria-selected','aria-pressed','class','hidden','role']});}
 sync(run){if(this.run!==run)return;this.scanHolds=run.holds;this.deferredRefresh=run.dirty&&run.holds>0;this.queuedScans=run.dirty&&!run.holds&&!this.scanning?1:0;}
 holdScans(){
  const run=this.run;if(!run)return ()=>{};run.holds++;this.sync(run);if(this.current(run)&&!this.scanning)this.phase='HELD';let released=false;
  return ()=>{if(released)return;released=true;run.holds--;if(!this.current(run))return;this.sync(run);if(!run.holds)this.schedule(run);};
 }
 refresh(){const run=this.run;if(!run||!this.current(run))return;run.dirty=true;this.sync(run);this.schedule(run);}
 requestCheckpoint(){const run=this.run;if(!run||!this.current(run))return;run.checkpoint=true;run.checkpointForce=true;this.schedule(run);}
 schedule(run){
  if(!this.current(run)||run.holds||run.pump||!run.dirty&&!run.checkpoint)return;
  const task=Promise.resolve().then(()=>this.drain(run));run.pump=task;this.pending=task;
  // drain owns all failures. Its settlement only schedules work for this run.
  task.then(()=>{if(run.pump===task)run.pump=null;if(this.current(run)){this.sync(run);this.schedule(run);}},()=>{});
 }
 async drain(run){
  try{
   while(this.current(run)&&!run.holds&&(run.dirty||run.checkpoint)){
    if(run.dirty){
     run.dirty=false;this.scanning=true;this.queuedScans=0;this.phase='PLANNING';run.observer.disconnect();let boundary='PLAN';
     try{
      if(run.initializing&&Date.now()>=run.deadline){run.timedOut=true;this.stopEpoch();break;}
      const plan=this.plan();boundary='LEDGER_PLAN';await run.saveLedger(plan);
      if(!this.current(run))break;
      if(run.initializing&&Date.now()>=run.deadline){run.timedOut=true;this.stopEpoch();break;}
      boundary='APPLY';this.phase='APPLYING';const durable=new Set(plan.map(x=>x.node_id));
      if(this.segmentedCandidate){for(const id of durable)this.acknowledgedPlan.add(id);this.acknowledgedSelection=structuredClone(plan);}
      const admitted=element=>{const id=this.nodeIds.get(element);return durable.has(id)||this.segmentedCandidate&&this.acknowledgedPlan.has(id)&&element.style.getPropertyValue('display')==='none'&&element.style.getPropertyPriority('display')==='important'&&element.inert===true;};
      const result=this.control.apply({canApply:()=>this.current(run),allowElement:element=>this.current(run)&&admitted(element)});
      if(!this.current(run))break;boundary='EVIDENCE';
      if(result.deferred>0||[...shortsTargets(this.document)].some(element=>!admitted(element)))run.dirty=true;
      const evidence=this.evidence();if(!run.dirty&&result.status==='FAILED'&&evidence.route_kind==='SHORTS'&&evidence.viewer_count>0&&evidence.media_count>0){this.errors++;try{console.error('FOCURVE_SHORTS_APPLY_REJECTED',JSON.stringify(this.control.lastApplyFailure));}catch{}}
     }catch(error){this.scanFailed(run,boundary,error);}
     finally{if(this.run===run){this.scanning=false;this.sync(run);this.observe(run);}}
     if(!this.current(run))break;run.checkpoint=true;
    }
    // A single post-scan checkpoint, never a wrapper around mutable pending.
    if(!run.dirty&&!run.holds&&run.checkpoint){run.checkpoint=false;const force=run.checkpointForce===true;run.checkpointForce=false;this.phase='VERIFYING';await this.onSettled?.(force);}
   }
  }catch(error){this.scanFailed(run,'EVIDENCE',error);}
  finally{if(this.current(run)){this.phase=run.holds?'HELD':'OBSERVING';this.sync(run);}}
 }
 scanFailed(run,boundary,error){
  if(!this.current(run))return;let code='SCAN_UNCONFIRMED';try{const message=error?.message;if(new Set(['INVALID_SCHEMA','UNAUTHORIZED_SENDER','SCOPE_MISMATCH','OWNER_MISMATCH','GENERATION_CHANGED','REVALIDATION_REQUIRED','STORE_UNCONFIRMED','STORE_CAPACITY','STORE_CAS_CONFLICT','STORE_UNKNOWN_OPERATION','STORE_WRITE_CONFLICT','INACTIVE_SCOPE','INVALID_TRANSITION','INVALID_CURRENT_RESPONSE','INVALID_EFFECT_EVIDENCE','CLEANUP_REQUIRED']).has(message))code=message;}catch{}
  let at=null;try{const now=Date.now();if(Number.isSafeInteger(now)&&now>=0)at=now;}catch{}
  const first=!this.firstScanFailure;if(first)this.firstScanFailure=Object.freeze({stage:boundary,code,at_epoch_ms:at});this.errors++;this.stopEpoch();if(!this.preserveOnFailure)this.control.release();
  if(first){try{console.error('FOCURVE_EFFECT_SCAN_FAILED',JSON.stringify({...this.firstScanFailure,context_status:'PARTIAL'}));}catch{}try{Promise.resolve(this.onScanFailure?.(this.firstScanFailure)).catch(()=>{});}catch{}}
 }
 async start(saveLedger){
  this.stopEpoch();const startEpoch=this.epoch;await this.pending;if(this.epoch!==startEpoch)return {result_state:'APPLY_FAILED',evidence:this.evidence()};const epoch=++this.epoch;
  if(this.segmentedCandidate){this.acknowledgedPlan??=new Set();this.acknowledgedSelection??=[];}
  const run={epoch,saveLedger,deadline:Date.now()+this.deadline,initializing:true,timedOut:false,dirty:false,holds:0,pump:null,checkpoint:false,checkpointForce:false,observer:null};
  this.run=run;this.running=true;this.errors=0;this.firstScanFailure=null;this.scanning=false;this.queuedScans=0;this.scanHolds=0;this.deferredRefresh=false;this.startedURL=this.document.location.href;this.phase='STARTING';this.onSettled=null;
  run.observer=new this.window.MutationObserver(()=>{if(this.current(run))this.refresh();});this.observer=run.observer;this.observe(run);this.refresh();
  for(let pending;;){pending=this.pending;await pending;if(pending===this.pending||!this.current(run))break;}
  run.initializing=false;if(run.timedOut)return {result_state:'TIMED_OUT',evidence:this.evidence()};
  while(this.current(run)){const evidence=this.evidence();if(evidence.error_count)return {result_state:'APPLY_FAILED',evidence};if(evidence.route_kind==='OTHER')return {result_state:'NOT_APPLICABLE',evidence};if(confirmedEffect(evidence))return {result_state:'APPLIED',evidence};if(Date.now()>=run.deadline)return {result_state:'TIMED_OUT',evidence};await new Promise(resolve=>{this.waitResolve=resolve;this.timer=this.window.setTimeout(resolve,30);});}
  return {result_state:'APPLY_FAILED',evidence:this.evidence()};
 }
 stopEpoch(){
  this.epoch++;this.running=false;this.phase='SUSPENDED';const run=this.run;if(run){run.dirty=false;run.checkpoint=false;run.observer?.disconnect();}this.queuedScans=0;this.deferredRefresh=false;this.onSettled=null;this.control.suspend();this.observer?.disconnect();this.window.clearTimeout(this.timer);this.waitResolve?.();this.waitResolve=null;
 }
 async release(){
  this.stopEpoch();await this.pending;this.phase='RESTORING';let restored=false,error_count=0;try{restored=this.control.release();}catch{error_count++;}const remaining=this.control.changes.size;if(restored&&remaining===0){this.acknowledgedPlan?.clear();this.acknowledgedSelection=[];this.acknowledgedScope=null;}if(!restored)error_count++;this.phase=restored&&remaining===0?'CLOSED':'SUSPENDED';return {observer_stopped:!this.running,timers_cleared:!this.running,listeners_removed:this.control.active===false,notice_removed:!this.control.notice?.isConnected,owned_changes_restored:restored&&remaining===0,remaining_owned_changes:remaining,error_count};
 }
}
