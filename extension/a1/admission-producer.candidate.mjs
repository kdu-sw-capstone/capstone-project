import {validSourceReceipt,QUOTA} from './operating-quota.candidate.mjs';
// DRAFT_NOT_ADOPTED. No production trust key, quota policy or Native issuer.
// Existing USER_UI_SERVICES_AND_SAFE_STOP grant is never accepted as quota.
import {canonical,same,digest,fail,valid} from './contract.mjs';
const slots=new WeakMap(),enc=new TextEncoder(),hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
export const ADMISSION='R11_QUOTA_ADMISSION_DRAFT_1';
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&same(Object.keys(x).sort(),[...keys].sort());
const identities=['installation','launch','profile','executable','extension','native_binding','approval'];
function identity(x){return exact(x,identities)&&identities.every(k=>hex(x[k]));}
function live(p,clock,monotonic){const wall=clock(),mono=monotonic();if(!Number.isSafeInteger(wall)||!Number.isFinite(mono)||wall<p.started||mono<p.mono||Math.abs((wall-p.started)-(mono-p.mono))>2000||wall>=p.deadline)fail('REVALIDATION_REQUIRED');return wall;}
// Only explicit internal attachment enables this source boundary. Public runtime
// messages, raw IDs and boolean verification callbacks cannot create a ticket.
const descriptorRecord=(value,keys)=>{if(!value||![Object.prototype,null].includes(Object.getPrototypeOf(value)))fail('UNAUTHORIZED_SENDER');const d=Object.getOwnPropertyDescriptors(value);if(Reflect.ownKeys(d).some(k=>typeof k!=='string')||!same(Object.keys(d).sort(),[...keys].sort())||Object.values(d).some(x=>!Object.hasOwn(x,'value')||!x.enumerable))fail('UNAUTHORIZED_SENDER');return Object.fromEntries(keys.map(k=>[k,d[k].value]));};
function snapshotJSON(value,depth=0){
 if(depth>12)fail('UNAUTHORIZED_SENDER');if(value===null||typeof value==='boolean'||typeof value==='string')return value;if(typeof value==='number'&&Number.isFinite(value))return value;
 if(!value||typeof value!=='object')fail('UNAUTHORIZED_SENDER');
 if(Array.isArray(value)){const d=Object.getOwnPropertyDescriptors(value);if(Reflect.ownKeys(d).some(k=>typeof k!=='string')||!d.length||!Object.hasOwn(d.length,'value')||Object.keys(d).length!==d.length.value+1)fail('UNAUTHORIZED_SENDER');return Array.from({length:d.length.value},(_,i)=>{if(!d[i]||!Object.hasOwn(d[i],'value')||!d[i].enumerable)fail('UNAUTHORIZED_SENDER');return snapshotJSON(d[i].value,depth+1);});}
 const d=Object.getOwnPropertyDescriptors(value);if(![Object.prototype,null].includes(Object.getPrototypeOf(value))||Reflect.ownKeys(d).some(k=>typeof k!=='string')||Object.values(d).some(x=>!Object.hasOwn(x,'value')||!x.enumerable))fail('UNAUTHORIZED_SENDER');return Object.fromEntries(Object.entries(d).map(([k,v])=>[k,snapshotJSON(v.value,depth+1)]));
}
function bytes(value){
 if(!value||typeof value!=='object')fail('UNAUTHORIZED_SENDER');
 if(Object.getPrototypeOf(value)===ArrayBuffer.prototype)return ArrayBuffer.prototype.slice.call(value,0);
 if(Object.getPrototypeOf(value)===Uint8Array.prototype){const proto=Object.getPrototypeOf(Uint8Array.prototype),buffer=Object.getOwnPropertyDescriptor(proto,'buffer').get.call(value),offset=Object.getOwnPropertyDescriptor(proto,'byteOffset').get.call(value),length=Object.getOwnPropertyDescriptor(proto,'byteLength').get.call(value);return ArrayBuffer.prototype.slice.call(buffer,offset,offset+length);}
 fail('UNAUTHORIZED_SENDER');
}
export async function attachAdmissionProducer(store,options={}){
 if(slots.has(store))fail('UNSUPPORTED_POLICY');
 const o=descriptorRecord(options,['trustSPKI','expectedIdentity','policy','revocationEpoch','obtain','clock','monotonic']);
 const spki=bytes(o.trustSPKI),expected=snapshotJSON(o.expectedIdentity),policy=snapshotJSON(o.policy),epoch=o.revocationEpoch;
 const vector=x=>exact(x,['entries','transactions','bytes'])&&Object.values(x).every(n=>Number.isSafeInteger(n)&&n>0);
 if(!identity(expected)||!exact(policy,['id','global','owner'])||typeof policy.id!=='string'||!policy.id||!vector(policy.global)||!vector(policy.owner)||Object.keys(policy.owner).some(k=>policy.owner[k]>policy.global[k])||!hex(epoch)||typeof o.obtain!=='function'||typeof o.clock!=='function'||typeof o.monotonic!=='function')fail('UNSUPPORTED_POLICY');
 const preparing={preparing:true};slots.set(store,preparing);
 try{const key=await crypto.subtle.importKey('spki',spki,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);if(slots.get(store)!==preparing)fail('UNAUTHORIZED_SENDER');slots.set(store,{key,identity:expected,policy,revocationEpoch:epoch,obtain:o.obtain,clock:o.clock,monotonic:o.monotonic,pending:new Set()});}
 catch{if(slots.get(store)===preparing)slots.delete(store);fail('UNAUTHORIZED_SENDER');}
}
export function detachAdmissionProducer(store){slots.delete(store);}
export async function produceQuotaSupplier(store,binding,expectedVersion,fenceEpoch){
 const source=slots.get(store);if(!source)return null;binding=structuredClone(binding);if(source.preparing)fail('UNAUTHORIZED_SENDER');
 const a=await store.read('a1:aggregate:'+binding.scope.session_id);
 if(!a||a.record_version!==expectedVersion||a.intent==='END'||a.owner_context!==binding.scope.owner_context||a.executor_id!==binding.scope.executor_id||!same(a.snapshot_ref,binding.scope.snapshot_ref))fail('STALE_AGGREGATE');
 const started=source.clock(),mono=source.monotonic();if(!Number.isSafeInteger(started)||!Number.isFinite(mono))fail('REVALIDATION_REQUIRED');
 const deadline=Math.min(started+5000,a.native_transition&&['VERIFYING','READY'].includes(a.native_transition.phase)?a.native_transition.deadline_at:Infinity);
 const p={started,mono,deadline},challenge=crypto.randomUUID();live(p,source.clock,source.monotonic);
 const request={contract:ADMISSION,challenge,identity:source.identity,scope:structuredClone(binding.scope),aggregate_version:expectedVersion,owner_fence_epoch:fenceEpoch,policy_sha256:await digest(source.policy),not_after:deadline};
 live(p,source.clock,source.monotonic);if(slots.get(store)!==source)fail('UNAUTHORIZED_SENDER');source.pending.add(challenge);
 let timer,reply;
 try{
  try{reply=await Promise.race([Promise.resolve().then(()=>source.obtain(structuredClone(request))),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('REVALIDATION_REQUIRED')),Math.max(0,deadline-source.clock()));})]);}catch{fail('REVALIDATION_REQUIRED');}
  live(p,source.clock,source.monotonic);if(slots.get(store)!==source||!source.pending.has(challenge))fail('UNAUTHORIZED_SENDER');
  const fixed=descriptorRecord(reply,['payload','signature']),raw=snapshotJSON(fixed.payload),signature=bytes(fixed.signature);if(enc.encode(canonical(raw)).length>32768)fail('UNAUTHORIZED_SENDER');
  if(!exact(raw,['contract','request','claim','budget','not_before','not_after','revocation_epoch'])||raw.contract!==ADMISSION||!same(raw.request,request)||!hex(raw.claim)||!Number.isSafeInteger(raw.not_before)||!Number.isSafeInteger(raw.not_after)||raw.not_before>source.clock()||raw.not_after>deadline||raw.not_after<=source.clock()||raw.revocation_epoch!==source.revocationEpoch)fail('UNAUTHORIZED_SENDER');
  let verified=false;try{verified=await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},source.key,signature,enc.encode(canonical(raw)));}catch{}
  live(p,source.clock,source.monotonic);if(!verified||slots.get(store)!==source)fail('UNAUTHORIZED_SENDER');
  // No successful receipt persistence outside reserve. Abort/ACK loss/restart
  // reuse the quota row's immutable claim, not a RAM 'consumed' boolean.
  const quotaRequest={contract:'R11_OPERATING_QUOTA_DRAFT_1',claim:raw.claim,scope:structuredClone(request.scope),policy:structuredClone(source.policy),budget:structuredClone(raw.budget)};
  const receipt={contract:ADMISSION,claim:raw.claim,request_sha256:await digest(request),original_sha256:await digest(raw),identity_sha256:await digest(source.identity),policy_sha256:request.policy_sha256,not_before:raw.not_before,not_after:raw.not_after,revocation_epoch:raw.revocation_epoch};
  live(p,source.clock,source.monotonic);
  return {supplier:{request:quotaRequest,verify:context=>{
   try{const now=live(p,source.clock,source.monotonic);return slots.get(store)===source&&now>=raw.not_before&&now<raw.not_after&&same(context.request,quotaRequest)&&same(context.binding.scope,request.scope)&&context.aggregate.record_version===expectedVersion&&context.aggregate.intent!=='END'&&context.ownerFenceEpoch===fenceEpoch&&context.aggregate.owner_context===binding.scope.owner_context&&context.aggregate.executor_id===binding.scope.executor_id&&same(context.aggregate.snapshot_ref,binding.scope.snapshot_ref);}catch{return false;}
  }},receipt};
 }finally{clearTimeout(timer);source.pending.delete(challenge);}
}

export async function readAdmissionReceipt(store,bindingId,{ownerContext,fenceEpoch}={}){
 if(typeof ownerContext!=='string'||!ownerContext||typeof fenceEpoch!=='string'||!fenceEpoch)fail('OWNER_MISMATCH');
 return store.db.transaction('readonly',(tx,done)=>{const md=tx.objectStore('metadata'),records={},keys=['r11:quota:'+bindingId,'a1:binding:'+bindingId,'a1:owner-fence'];let pending=keys.length;
  for(const key of keys){const q=md.get(key);q.onsuccess=()=>{records[key]=q.result;if(--pending)return;const row=records[keys[0]],b=records[keys[1]],fence=records[keys[2]];
   if(!row||row.record_kind!=='R11_QUOTA_RESERVATION'||row.contract!==QUOTA||!b||!valid(b,'binding')||!same(b.scope,row.scope)||row.scope.binding_id!==bindingId||row.scope.owner_context!==ownerContext||!fence||fence.transitioning!==false||fence.owner_context!==ownerContext||fence.epoch!==fenceEpoch||!validSourceReceipt(row.source_receipt,row.claim)){done({error:'STORE_UNCONFIRMED'});return;}
   done({receipt:structuredClone(row.source_receipt),authority_granted:false});
  };}
 }).then(result=>{if(result?.error)fail(result.error);return result;});
}
