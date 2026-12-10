import {canonical,freezeCopy,localDigest,boundContext} from './local-evidence.mjs';
// Private IG06/IG03 effect scheduling proposal, DRAFT_NOT_ADOPTED. No issuer,
// Worker listener, durable store, public ACK schema or Server result conversion.
// reserve returns opaque provider material; only verifyReservation may qualify it.
const strict=fn=>{try{const v=fn();if(v&&typeof v.then==='function')Promise.resolve(v).catch(()=>{});return v===true;}catch{return false;}};
export class GrayscaleReservationGate {
 #feature;#methods;#ledger;#hooks;#refresh;#owner;#context=null;#generation;#closed=false;#records=new Map();#issued=[];#id=crypto.randomUUID();#revision=0;#completionPending=0;
 constructor(ledger,hooks={},refresh=()=>{},owner={}){
  const conceal=new.target===ConcealReservationGate;this.#feature=conceal?'IG-03':'IG-06';
  this.#methods=conceal?{plan:'planConceal',apply:'applyConcealPlan',owns:'isConcealedBy'}:{plan:'planGrayscale',apply:'applyGrayscalePlan',owns:'isGrayscaledBy'};
  const {timeoutMs=5000,maxPlans=256}=hooks;
  if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>60000||!Number.isSafeInteger(maxPlans)||maxPlans<1||maxPlans>4096)throw Error('INVALID_FILTER_RESERVATION_LIMIT');
  this.#ledger=ledger;this.#hooks={...hooks,timeoutMs,maxPlans};this.#refresh=refresh;this.#owner=freezeCopy(owner);this.#generation=this.#epoch();
  try{this.#context=boundContext(hooks.context,owner,this.#generation);}catch{}
 }
 #run(name,fn){return this.#hooks.localLifetime?this.#hooks.localLifetime.run('filterGate.'+name,fn):fn();}
 #epoch(){try{const v=this.#hooks.getGeneration?.();if(v&&typeof v.then==='function')Promise.resolve(v).catch(()=>{});return Number.isSafeInteger(v)&&v>0?v:null;}catch{return null;}}
 #expected(){return freezeCopy({feature_id:this.#feature,gate_instance_id:this.#id,owner:this.#owner,context:this.#context,generation:this.#generation});}
 #valid(current){if(this.#closed||!this.#context||this.#generation===null)return false;
  const valid=this.#epoch()===this.#generation&&strict(()=>this.#hooks.verifyContext?.(this.#context,this.#expected()))&&strict(current);
  if(this.#closed||!valid||this.#epoch()!==this.#generation){this.close();return false;}return true;
 }
 grayscale(claim,element,current){
  if(!this.#valid(current))return false;
  let r=this.#records.get(claim);
  if(r?.state==='APPLIED'&&this.#ledger[this.#methods.owns](claim,element,r.plan))return true;
  if(r?.state==='READY'){
   const applied=this.#ledger[this.#methods.apply](r.plan,element,()=>this.#valid(current)
     &&strict(()=>this.#hooks.verifyReservation?.(r.proof,r.input))&&this.#valid(current));
   if(applied!==null){r.state=applied?'APPLIED':'FAILED';return applied;}
   r.state='STALE';this.#records.delete(claim);r=null;
  }
  if(r&&r.state!=='APPLIED')return r.state==='PENDING'?null:false;
  if(typeof this.#hooks.reserve!=='function'||typeof this.#hooks.verifyReservation!=='function'||this.#issued.length>=this.#hooks.maxPlans)return false;
  let plan;try{plan=this.#ledger[this.#methods.plan](claim,element);}catch{return false;}
  r={plan,state:'PENDING',controller:new AbortController(),reserve_called:false,settled:false,task_done:false,completed:false};
  this.#records.set(claim,r);this.#issued.push(r);
  const finish=state=>{if(r.state!=='PENDING')return;clearTimeout(r.timer);r.state=state;if(state!=='READY')r.controller.abort();if(!this.#closed)this.#refresh();};
  r.timer=setTimeout(()=>finish('TIMED_OUT'),this.#hooks.timeoutMs);
  r.hashes=this.#run('plan_hash',async()=>{
   const context_sha256=await localDigest(this.#context),plan_sha256=await localDigest({feature_id:this.#feature,plan,context_sha256});
   r.identity=freezeCopy({feature_id:this.#feature,gate_instance_id:this.#id,reservation_instance_id:crypto.randomUUID(),local_plan_id:plan.local_plan_id,operation_id:this.#context.operation_id,generation:this.#generation,context_sha256,plan_sha256});
   if(r.state!=='PENDING'||!this.#valid(current)){finish('DENIED');return;}
   const input=freezeCopy({feature_id:this.#feature,plan,reservation_identity:r.identity,context:this.#context});r.input=input;r.reserve_called=true;
   try{
    const ack=await this.#run('reserve',()=>this.#hooks.reserve(input,{signal:r.controller.signal}));r.settled=true;
    if(r.state!=='PENDING')return;
    r.proof=freezeCopy(ack);
    const qualified=strict(()=>this.#hooks.verifyReservation(r.proof,input));
    finish(qualified&&this.#valid(current)?'READY':'DENIED');
   }catch{r.settled=true;finish('UNCONFIRMED');}
  });
  // Hash completion and reserve callback completion are separately observable.
  r.hashes.catch(()=>{r.settled=true;finish('UNCONFIRMED');}).finally(()=>{r.task_done=true;});
  return null;
 }
 cancel(claim){const r=this.#records.get(claim);if(!r)return;this.#revision++;clearTimeout(r.timer);r.controller.abort();if(['PENDING','READY'].includes(r.state))r.state='CANCELLED';this.#records.delete(claim);}
 close(){this.#closed=true;this.#revision++;for(const claim of this.#records.keys())this.cancel(claim);}
 claims(){return [...new Set(this.#issued.map(r=>r.plan.claim))];}
 canCleanup(claim){return !!this.#context&&strict(()=>this.#hooks.canCleanup?.(freezeCopy({...this.#expected(),claim})));}
 #rows(){return this.#issued.map(r=>({identity:r.identity??null,local_plan_id:r.plan.local_plan_id,state:r.state,completed:r.completed,reserve_called:r.reserve_called,reserve_reply_pending:r.reserve_called&&!r.settled}));}
 inspect(){return structuredClone({pending_reservations:this.#issued.filter(r=>r.state==='PENDING').length,
  local_tracking:{local_only:true,native_verified:false,gate_id:this.#id,pending_gate_tasks:this.#issued.filter(r=>!r.task_done).length,completion_callbacks_unsettled:this.#completionPending,reserve_callbacks_unsettled:this.#issued.filter(r=>r.reserve_called&&!r.settled).length},
  local_records:this.#rows(),reservation_obligations:this.#rows().filter(r=>!r.completed)});}
 async snapshot(){
  // Never await user reservation responses to provide an evidence query.
  await Promise.resolve();return structuredClone({gate_id:this.#id,closed:this.#closed,context_bound:!!this.#context,...this.inspect(),reservations:this.#rows()});
 }
 async completeReservation(identity,proof,restored){
  const reject=reason=>({local_only:true,accepted:false,reason});let r;
  try{r=this.#issued.find(r=>r.identity&&canonical(r.identity)===canonical(identity));}catch{}
  if(!r)return reject('FILTER_RESERVATION_IDENTITY_MISMATCH');
  const revision=this.#revision;
  if(!this.#closed||!strict(restored))return reject('LOCAL_CLEANUP_UNCONFIRMED');
  let verified=false;this.#completionPending++;try{verified=await this.#run('completion',()=>this.#hooks.verifyCompletion?.(proof,freezeCopy({identity:r.identity,context:this.#context,feature_id:this.#feature})))===true;}catch{}finally{this.#completionPending--;}
  if(!verified)return reject('DURABLE_COMPLETION_UNCONFIRMED');
  if(!this.#closed||revision!==this.#revision||!strict(restored)||r.reserve_called&&!r.settled)return reject('LOCAL_CLEANUP_UNCONFIRMED');
  const duplicate=r.completed;r.completed=true;return {local_only:true,accepted:true,duplicate};
 }
}

// IG03 reuses scheduling/receipt/cleanup machinery while retaining a distinct
// feature identity, local plan registry and opacity/inert effect. Inactive only.
export class ConcealReservationGate extends GrayscaleReservationGate {
 conceal(claim,element,current){return this.grayscale(claim,element,current);}
}
