import {IG04ProviderStore} from '../../src/ig04-provider-store.js';
import {freezeCopy,canonical,localDigest,boundContext} from '../../content/local-evidence.mjs';
const need=(v,c)=>{if(!v)throw Error(c);},same=(a,b)=>canonical(a)===canonical(b);
const strict=fn=>{try{const v=fn();if(v&&typeof v.then==='function')Promise.resolve(v).catch(()=>{});return v===true;}catch{return false;}};
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
// Private DRAFT_NOT_ADOPTED mapping. No issuer, public proof, clock or transport.
// Existing protected engine/transaction guard is reused; every qualifier is external.
export class Ig03ConcealReservationProvider {
 #bindings=new Map();#receipts=new Map();#sealed=new Set();#realm=crypto.randomUUID();
 constructor({store,source={}}={}){need(store instanceof IG04ProviderStore,'IG03_STORE_REQUIRED');this.store=store;this.source={...source};}
 epoch(t,b){try{const value=this.source.getGenerationSync?.(t,b.c,b.pair);if(value&&typeof value.then==='function')Promise.resolve(value).catch(()=>{});return Number.isSafeInteger(value)&&value>0?value:null;}catch{return null;}}
 capture(t){const value=this.source.capture?.(t);if(value&&typeof value.then==='function'){Promise.resolve(value).catch(()=>{});throw Error('IG03_CAPTURE_ASYNC');}return freezeCopy(value);}
 current(t,b){need(this.epoch(t,b)===b.c.context.scope.generation&&!b.recovery&&same(this.capture(t),b.c)&&strict(()=>this.source.isCurrentSync?.(t,b.c,b.pair))&&same(this.capture(t),b.c)&&this.epoch(t,b)===b.c.context.scope.generation,'IG03_CURRENT_UNCONFIRMED');}
 cleanup(t,b,expected=null){need(strict(()=>this.source.canCleanupSync?.(t,b.c,b.pair,expected)),'IG03_CLEANUP_UNCONFIRMED');}
 binding(t){const b=this.#bindings.get(t);need(b,'IG03_BINDING_UNAVAILABLE');return b;}
 async attach(t,original,pair,{recovery=false}={}){
  need(!this.#bindings.has(t)&&pair?.session&&pair?.document,'IG03_PAIR_REQUIRED');
  const c=this.capture(t),saved=freezeCopy(original),fixedPair=Object.freeze({session:pair.session,document:pair.document});
  need(same(c.original,saved)&&c.issued?.key,'IG03_ORIGINAL_REQUIRED');
  boundContext(c.context,{owner_binding_id:c.context.scope.owner_binding_id,binding_id:c.context.scope.binding_id},c.context.scope.generation);
  const b={c,pair:fixedPair,recovery:recovery===true};
  need(await this.source.verifyOriginal?.(t,c,fixedPair,{recovery:b.recovery})===true,'IG03_ORIGINAL_UNVERIFIED');
  if(b.recovery)this.cleanup(t,b);else this.current(t,b);
  need(!this.#bindings.has(t),'IG03_BINDING_CHANGED');this.#bindings.set(t,b);
  return this.hooks(t);
 }
 hooks(t){const b=this.binding(t),owner=this;return Object.freeze({context:b.c.context,
  getGeneration(){try{owner.current(t,b);return owner.epoch(t,b);}catch{return null;}},
  verifyContext(context,expected){try{owner.current(t,b);return same(context,b.c.context)&&same(expected.context,b.c.context)&&expected.owner?.owner_binding_id===b.c.context.scope.owner_binding_id&&expected.owner?.binding_id===b.c.context.scope.binding_id&&expected.feature_id==='IG-03'&&expected.generation===b.c.context.scope.generation&&strict(()=>owner.source.beforeEffectSync?.(t,b.c,b.pair));}catch{return false;}},
  reserve:(input,options)=>owner.reserve(t,input,options),verifyReservation:(proof,input)=>owner.verifyReservation(t,proof,input),
  canCleanup(expected){try{owner.cleanup(t,b,expected);return expected.feature_id==='IG-03'&&same(expected.context,b.c.context);}catch{return false;}},
  verifyCompletion:(proof,expected)=>{need(expected?.feature_id==='IG-03'&&same(expected.context,b.c.context),'IG03_COMPLETION_CONTEXT');return owner.complete(t,expected.identity,proof);}
 });}
 async input(t,value){const b=this.binding(t),input=freezeCopy(value),i=input.reservation_identity,p=input.plan;
  need(input.feature_id==='IG-03'&&same(input.context,b.c.context)&&i?.feature_id==='IG-03'&&i.operation_id===b.c.context.operation_id&&i.generation===b.c.context.scope.generation
   &&[i.gate_instance_id,i.reservation_instance_id,i.local_plan_id].every(uuid)&&p?.local_plan_id===i.local_plan_id&&typeof p.claim==='string'&&p.claim.length>0&&p.claim.length<=256,'IG03_INPUT_MISMATCH');
  need(Array.isArray(p.properties)&&p.properties.length===2&&p.properties[0].property==='opacity'&&p.properties[1].property==='inert'
   &&same(p.properties[0].target,{value:'0',priority:'important'})&&same(p.properties[1].target,{value:true}),'IG03_PLAN_MISMATCH');
  need(i.context_sha256===await localDigest(input.context)&&i.plan_sha256===await localDigest({feature_id:'IG-03',plan:p,context_sha256:i.context_sha256}),'IG03_INPUT_HASH_MISMATCH');
  return {b,input,key:'amvp:draft:ig03-conceal:'+await localDigest([input.context,i]),hash:await localDigest(input)};
 }
 proof(row){return freezeCopy({contract:'IG03_PRIVATE_CONCEAL_COMMIT_DRAFT_1',key:row.key,input_sha256:row.input_sha256,authority:false});}
 atomic(action,t,b,key,work,{cleanup=false,signal=null}={}){return this.store.atomic('ig03ConcealDraft:'+action,{key,original:b.c.original,context:b.c.context,purpose:'IG03_OPACITY_INERT_DRAFT'},(rows,md)=>{
  if(cleanup)this.cleanup(t,b);else{this.current(t,b);need(!signal?.aborted,'IG03_CANCELLED');need(rows.some(r=>same(r,b.c.issued)),'IG03_ISSUED_CHANGED');}
  return work(rows.find(r=>r.key===key)??null,md);
 });}
 async reserve(t,value,{signal}={}){const {b,input,key,hash}=await this.input(t,value);this.current(t,b);need(!this.#sealed.has(key),'IG03_OUTCOME_UNCONFIRMED');
  need(await this.source.verifyPlan?.(t,b.c,input,b.pair)===true,'IG03_PLAN_UNVERIFIED');this.current(t,b);
  const row=await this.atomic('reserve',t,b,key,(old,md)=>{
   need(!this.#sealed.has(key),'IG03_OUTCOME_UNCONFIRMED');
   if(old){need(same(old.input,input)&&old.input_sha256===hash&&same(old.source,b.c),'IG03_RESERVATION_CONFLICT');need(old.realm===this.#realm&&old.phase==='RESERVED'&&old.cleanup_observation===null,'IG03_OUTCOME_UNCONFIRMED');return old;}
   const row={key,contract:'IG03_CONCEAL_DUTY_DRAFT_1',source:b.c,input,input_sha256:hash,realm:this.#realm,phase:'RESERVED',cleanup_pending:true,cleanup_observation:null,completion:null};md.add(row);return row;
  },{signal});this.current(t,b);need(!this.#sealed.has(key),'IG03_OUTCOME_UNCONFIRMED');need(!signal?.aborted,'IG03_CANCELLED');
  const proof=this.proof(row);this.#receipts.set(key,{t,b,input,proof,signal});return proof;
 }
 // Same-realm re-reserve recovers a lost commit reply; a new realm only reads debt.
 verifyReservation(t,proof,value){try{const offered=freezeCopy(proof),input=freezeCopy(value),b=this.binding(t);this.current(t,b);const saved=this.#receipts.get(offered.key);
  if(this.#sealed.has(offered.key)||!saved||saved.t!==t||saved.b!==b||saved.signal?.aborted||!same(saved.input,input)||!same(saved.proof,offered))return false;
  if(!strict(()=>this.source.isReservationCurrentSync?.(t,b.c,saved.input,saved.proof,b.pair))||!strict(()=>this.source.beforeEffectSync?.(t,b.c,b.pair)))return false;
  this.current(t,b);
  // External validators may synchronously close this reservation. No callbacks
  // occur after this final cache/seal/cancellation check.
  return !this.#sealed.has(offered.key)&&this.#receipts.get(offered.key)===saved&&this.#bindings.get(t)===b&&!saved.signal?.aborted;
 }catch{return false;}}

 async lookupDuty(t,key){const b=this.binding(t);need(typeof key==='string'&&/^amvp:draft:ig03-conceal:[a-f0-9]{64}$/.test(key),'IG03_DUTY_KEY');
  const row=await this.atomic('lookup',t,b,key,row=>{need(row&&same(row.source,b.c),'IG03_DUTY_UNAVAILABLE');return row;},{cleanup:true});
  const expected=await this.input(t,row.input);need(expected.key===key&&expected.hash===row.input_sha256,'IG03_DUTY_HASH_MISMATCH');this.cleanup(t,b);return freezeCopy(row);
 }
 async observeCleanup(t,key,observation){const b=this.binding(t),value=freezeCopy(observation);this.#sealed.add(key);this.#receipts.delete(key);
  return this.atomic('observeCleanup',t,b,key,(row,md)=>{need(row&&same(row.source,b.c),'IG03_DUTY_UNAVAILABLE');if(row.cleanup_observation!==null)need(same(row.cleanup_observation,value),'IG03_OBSERVATION_CONFLICT');else{row.cleanup_observation=value;row.phase='CLEANUP_OBSERVED_UNVERIFIED';md.put(row);}return row;},{cleanup:true});
 }
 async complete(t,identity,proof){const b=this.binding(t),key='amvp:draft:ig03-conceal:'+await localDigest([b.c.context,identity]),savedProof=freezeCopy(proof),row=await this.lookupDuty(t,key);
  need(same(row.input.reservation_identity,identity),'IG03_COMPLETION_IDENTITY');
  need(row.cleanup_observation!==null&&strict(()=>this.source.verifyCleanupObservationSync?.(t,b.c,row.cleanup_observation,b.pair)),'IG03_RESTORE_UNCONFIRMED');
  need(await this.source.verifyCompletionOriginal?.(t,b.c,row,savedProof,b.pair)===true,'IG03_COMPLETION_UNVERIFIED');this.cleanup(t,b);
  const committed=await this.atomic('complete',t,b,key,(current,md)=>{need(current&&same(current,row),'IG03_COMPLETION_CHANGED');
   need(strict(()=>this.source.verifyCleanupObservationSync?.(t,b.c,current.cleanup_observation,b.pair)),'IG03_RESTORE_UNCONFIRMED');
   need(strict(()=>this.source.verifyCompletionCurrentSync?.(t,b.c,current,savedProof,b.pair)),'IG03_COMPLETION_UNVERIFIED');
   if(current.completion!==null)need(same(current.completion,savedProof),'IG03_COMPLETION_CONFLICT');
   else{current.completion=savedProof;current.cleanup_pending=false;current.phase='COMPLETED';md.put(current);}return current;
  },{cleanup:true});this.#receipts.delete(key);this.cleanup(t,b);need(strict(()=>this.source.verifyCompletionCurrentSync?.(t,b.c,committed,savedProof,b.pair)),'IG03_COMPLETION_UNVERIFIED');return true;
 }
}
