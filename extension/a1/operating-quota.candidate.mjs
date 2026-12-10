// NOT_ADOPTED, default OFF. No clock, authority issuer or operating limits here.
import {same,fail,valid} from './contract.mjs';
export const QUOTA='R11_OPERATING_QUOTA_DRAFT_1';
const dims=['entries','transactions','bytes'],prefix='r11:quota:';
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&same(Object.keys(x).sort(),[...keys].sort());
const vector=x=>exact(x,dims)&&dims.every(k=>Number.isSafeInteger(x[k])&&x[k]>=0);
const add=(a,b)=>Object.fromEntries(dims.map(k=>{const n=a[k]+b[k];if(!Number.isSafeInteger(n))fail('STORE_CAPACITY');return[k,n];}));
const zero=()=>({entries:0,transactions:0,bytes:0});
const charge=r=>{const use=r.settled?r.used:r.budget;const overhead=new TextEncoder().encode(JSON.stringify({...r,used:r.budget,settled:false})).length;return add(use,{entries:0,transactions:1,bytes:overhead});};
const within=(a,b)=>dims.every(k=>a[k]<=b[k]);
export const quotaKey=b=>prefix+b.scope.binding_id;
export function validSourceReceipt(r,claim){return exact(r,['contract','claim','request_sha256','original_sha256','identity_sha256','policy_sha256','not_before','not_after','revocation_epoch'])&&r.contract==='R11_QUOTA_ADMISSION_DRAFT_1'&&r.claim===claim&&['claim','request_sha256','original_sha256','identity_sha256','policy_sha256'].every(k=>typeof r[k]==='string'&&/^[a-f0-9]{64}$/.test(r[k]))&&Number.isSafeInteger(r.not_before)&&Number.isSafeInteger(r.not_after)&&r.not_after>r.not_before&&typeof r.revocation_epoch==='string'&&/^[a-f0-9]{64}$/.test(r.revocation_epoch);}
function inspect(rows){
 const reservations=rows.filter(r=>typeof r?.key==='string'&&r.key.startsWith(prefix));
 const ids=new Set(),claims=new Set();
 for(const r of reservations){
  if(!exact(r,['key','record_kind','contract','scope','claim','policy','budget','used','settled',...(Object.hasOwn(r,'source_receipt')?['source_receipt']:[])])||r.record_kind!=='R11_QUOTA_RESERVATION'||r.contract!==QUOTA||typeof r.claim!=='string'||!r.claim||!valid(r.budget,'segmented_budget')||!vector(r.used)||!within(r.used,r.budget)||typeof r.settled!=='boolean'||!exact(r.policy,['id','global','owner'])||typeof r.policy.id!=='string'||!r.policy.id||!vector(r.policy.global)||!vector(r.policy.owner)||!within(r.budget,r.policy.owner)||!within(r.policy.owner,r.policy.global)||ids.has(r.key)||claims.has(r.claim))fail('STORE_UNCONFIRMED');
  if(Object.hasOwn(r,'source_receipt')&&!validSourceReceipt(r.source_receipt,r.claim))fail('STORE_UNCONFIRMED');
  const b=rows.find(x=>x.key==='a1:binding:'+r.scope?.binding_id);
  if(!b||!same(b.scope,r.scope)||r.key!==quotaKey(b)||!b.segmented_ledger||!same(b.segmented_ledger.budget,r.budget)||!same(r.used,{entries:b.segmented_ledger.entries,transactions:b.segmented_ledger.seq,bytes:b.segmented_ledger.bytes})||r.settled&&(b.resolution==='NONE'||b.cleanup_pending))fail('STORE_UNCONFIRMED');
  if(r.settled){const a=rows.find(x=>x.key==='a1:aggregate:'+b.scope.session_id);if(!a||!['ENDED','START_FAILED'].includes(a.session_status)||a.cleanup_pending||a.time.open_interval_id||rows.some(x=>x.record_kind==='A1_BINDING'&&x.scope.session_id===b.scope.session_id&&(x.resolution==='NONE'||x.cleanup_pending)))fail('STORE_UNCONFIRMED');}
  ids.add(r.key);claims.add(r.claim);
 }
 // A segmented binding without its allocation is not silently ignored on restart.
 if(rows.some(b=>b.record_kind==='A1_BINDING'&&b.segmented_ledger&&!reservations.some(r=>r.key===quotaKey(b))))fail('STORE_UNCONFIRMED');
 if(reservations.length){const policy=reservations[0].policy;let total=zero();const owners=new Map();for(const r of reservations){if(!same(r.policy,policy))fail('STORE_UNCONFIRMED');const charged=charge(r);total=add(total,charged);const own=add(owners.get(r.scope.owner_context)??zero(),charged);if(!within(own,policy.owner))fail('STORE_UNCONFIRMED');owners.set(r.scope.owner_context,own);}if(!within(total,policy.global))fail('STORE_UNCONFIRMED');}
 return reservations;
}
export function reserveQuota(rows,b,a,tx,supplier,fenceEpoch,sourceReceipt=null){
 if(!supplier){if(b.segmented_ledger)fail('UNSUPPORTED_POLICY');return false;}
 if(!exact(supplier,['request','verify'])||typeof supplier.verify!=='function')fail('UNSUPPORTED_POLICY');
 const q=structuredClone(supplier.request);
 if(!exact(q,['contract','claim','scope','policy','budget'])||q.contract!==QUOTA||typeof q.claim!=='string'||!q.claim||!same(q.scope,b.scope)||!valid(q.budget,'segmented_budget')||!exact(q.policy,['id','global','owner'])||typeof q.policy.id!=='string'||!q.policy.id||!vector(q.policy.global)||!vector(q.policy.owner)||!within(q.budget,q.policy.owner)||!within(q.policy.owner,q.policy.global))fail('UNSUPPORTED_POLICY');
 // Trusted internal admission verifier must authenticate qualification, approval,
 // deadline, installation and owner from its own original sources. Strict boolean;
 // Promise, exception, missing provider and a user-supplied truthy value reject.
 let admitted=false;try{admitted=supplier.verify(structuredClone({request:q,aggregate:a,binding:b,ownerFenceEpoch:fenceEpoch,rows}))===true;}catch{}
 if(!admitted)fail('UNAUTHORIZED_SENDER');
 const existing=inspect(rows);if(existing.some(r=>r.claim===q.claim||r.key===quotaKey(b)))fail('IDEMPOTENCY_CONFLICT');
 // One fixed allocation policy across retained debts. A new policy requires a
 // separately adopted migration, not opportunistic mixing of larger ceilings.
 if(existing.some(r=>!same(r.policy,q.policy)))fail('UNSUPPORTED_POLICY');
 if(sourceReceipt&&!validSourceReceipt(sourceReceipt,q.claim))fail('UNAUTHORIZED_SENDER');
 const record={key:quotaKey(b),record_kind:'R11_QUOTA_RESERVATION',contract:QUOTA,scope:structuredClone(b.scope),claim:q.claim,policy:structuredClone(q.policy),budget:structuredClone(q.budget),used:zero(),settled:false,...(sourceReceipt?{source_receipt:structuredClone(sourceReceipt)}:{})};
 let global=zero(),owner=zero();for(const r of existing){const charged=charge(r);global=add(global,charged);if(r.scope.owner_context===b.scope.owner_context)owner=add(owner,charged);}
 if(!within(add(global,charge(record)),q.policy.global)||!within(add(owner,charge(record)),q.policy.owner))fail('STORE_CAPACITY');
 if(b.segmented_ledger||b.readiness!=='PROVISIONAL'||b.resolution!=='NONE'||b.cleanup_pending||b.ledger.length)fail('CLEANUP_REQUIRED');
 b.segmented_ledger={contract:'R11_SEGMENTED_PLAN_CANDIDATE_2',budget:structuredClone(q.budget),seq:0,entries:0,bytes:0,head:null,selection_hash:null};
 tx.objectStore('metadata').add(record);return true;
}
export function consumeQuota(rows,b,next,tx,{reuseSelection=false}={}){
 const reservations=inspect(rows),r=reservations.find(x=>x.key===quotaKey(b));
 if(!r||r.settled)fail('STORE_UNCONFIRMED');
 const used={entries:next.entries,transactions:next.seq,bytes:next.bytes};
 if(reuseSelection){if(!same(used,r.used)||!same(next,b.segmented_ledger))fail('STORE_UNCONFIRMED');return;}
 if(!vector(used)||!within(used,r.budget)||dims.some(k=>used[k]<r.used[k])||used.transactions!==r.used.transactions+1)fail('STORE_CAPACITY');
 tx.objectStore('metadata').put({...r,used});
}
export function settleQuota(rows,a,tx){
 const reservations=inspect(rows);
 if(!['ENDED','START_FAILED'].includes(a.session_status)||a.cleanup_pending||a.time.open_interval_id||rows.some(b=>b.record_kind==='A1_BINDING'&&b.scope.session_id===a.session_id&&(b.resolution==='NONE'||b.cleanup_pending)))fail('CLEANUP_REQUIRED');
 for(const r of reservations.filter(r=>r.scope.session_id===a.session_id&&!r.settled))tx.objectStore('metadata').put({...r,settled:true});
 // Consumed rows remain charged while original segment/receipt evidence remains.
}
