import {consumeQuota} from './operating-quota.candidate.mjs';
// Inactive private protocol candidate. No production import or default activation.
import {valid,same,digest,fail} from './contract.mjs';
import {id} from './domain.mjs';
export const SEG='R11_SEGMENTED_PLAN_CANDIDATE_2';
export const segmentKey=b=>'r11:segment:'+b.scope.binding_id+':';
export function admitSegmented(binding,input){
 if(!input)return;
 if(!input.budget||!valid(input.budget,'segmented_budget')||input.budget.entries>512&&input.allowExpandedFixture!==true)fail('UNSUPPORTED_POLICY');
 if(binding.readiness!=='PROVISIONAL'||binding.cleanup_pending||binding.ledger.length||binding.resolution!=='NONE')fail('CLEANUP_REQUIRED');
 binding.segmented_ledger={contract:SEG,budget:structuredClone(input.budget),seq:0,entries:0,bytes:0,head:null,selection_hash:null};
}
export const segmentBody=(scope,operation,seq,previous,current)=>({contract:SEG,scope,operation_id:operation,seq,previous,current});
export async function inspectSegmented(rows,b){
 const mode=b.segmented_ledger;
 if(!mode||!valid(mode,'segmented_header')||b.ledger.length!==0)fail('INVALID_TRANSITION');
 if(mode.seq>mode.budget.transactions||mode.entries>mode.budget.entries||mode.bytes>mode.budget.bytes)fail('INVALID_SCHEMA');
 const prefix=segmentKey(b),stored=rows.filter(r=>r.key.startsWith(prefix)).sort((a,b)=>a.seq-b.seq),known=new Map(),ackWrites=new Set(),ackVersions=new Set();let prior=null;
 if(stored.length!==mode.seq)fail('STORE_UNCONFIRMED');
 if(mode.seq===0&&(mode.head!==null||mode.selection_hash!==null||mode.entries!==0||mode.bytes!==0))fail('INVALID_SCHEMA');
 for(let i=0;i<stored.length;i++){
  const r=stored[i];if(!valid(r,'segmented_record')||r.key!==prefix+i||r.seq!==i||r.previous!==prior||!same(r.scope,b.scope)||await digest(segmentBody(r.scope,r.operation_id,r.seq,r.previous,r.current))!==r.digest)fail('INVALID_SCHEMA');
  const delta=[];for(const e of r.current){const old=known.get(e.node_id);if(old&&!same(old,e))fail('OPERATION_CONFLICT');if(!old)delta.push(e);}
  if(!same(delta,r.delta)||new Set(r.current.map(e=>e.node_id)).size!==r.current.length)fail('INVALID_SCHEMA');for(const e of delta)known.set(e.node_id,e);prior=r.digest;
  const receipt=rows.find(x=>x.key==='a1:receipt:'+b.scope.binding_id+':'+r.ack_write_id),operation=rows.find(x=>x.key==='a1:operation:'+b.scope.binding_id+':'+r.operation_id);
  if(!receipt||!valid(receipt,'receipt')||receipt.binding_id!==b.scope.binding_id||receipt.scope_epoch!==b.scope.scope_epoch||receipt.cleanup_slot||receipt.fingerprint!==r.ack_fingerprint||receipt.write_id!==r.ack_write_id||receipt.committed_record_version!==r.ack_record_version||!operation||!valid(operation,'operation')||operation.binding_id!==b.scope.binding_id||operation.command.payload.operation!=='APPLY'||!same(operation.command.payload.scope,b.scope))fail('STORE_UNCONFIRMED');
  const origin=receipt.segmented_plan_ref;if(!origin||origin.contract!==SEG||origin.record_key!==r.key||origin.seq!==r.seq||origin.head!==r.digest||origin.selection_hash!==await digest(r.current)||ackWrites.has(r.ack_write_id)||ackVersions.has(r.ack_record_version))fail('INVALID_CURRENT_RESPONSE');ackWrites.add(r.ack_write_id);ackVersions.add(r.ack_record_version);
  if(receipt.first_response){const d=receipt.first_response.data,h=d?.view?.segmented_ledger;if(!h||!same(h.budget,mode.budget)||h.contract!==SEG||h.seq!==i+1||h.entries!==known.size||h.head!==r.digest||h.selection_hash!==origin.selection_hash||d.record_version!==r.ack_record_version||d.write_id!==r.ack_write_id)fail('INVALID_CURRENT_RESPONSE');}
 }
 if(known.size!==mode.entries||prior!==mode.head)fail('STORE_UNCONFIRMED');
 if(mode.seq>0&&mode.selection_hash!==await digest(stored.at(-1).current))fail('INVALID_SCHEMA');
 const storedBytes=new TextEncoder().encode(JSON.stringify(stored)).length;if(mode.seq&&storedBytes!==mode.bytes)fail('STORE_UNCONFIRMED');
 return {before:structuredClone(mode),observed:structuredClone(stored),known,receiptsObserved:rows.filter(x=>stored.some(r=>x.key==='a1:receipt:'+b.scope.binding_id+':'+r.ack_write_id||x.key==='a1:operation:'+b.scope.binding_id+':'+r.operation_id)).map(x=>structuredClone(x))};
}
export async function prepareSegment(rows,b,c,{receiptReplay=false,writeId=null,writeFingerprint=null}={}){
 const state=await inspectSegmented(rows,b),{before:mode,observed:stored,known}=state,prefix=segmentKey(b);
 if(c.segmented_contract!==SEG||!receiptReplay&&c.previous_head!==mode.head)fail('INVALID_TRANSITION');
 // Original immutable A1 write receipt still decides replay after unchanged guards.
 // Validate retained history, but do not reinterpret an old previous_head as a new append.
 if(receiptReplay)return {...state,receiptReplay:true};
 const selection=await digest(c.entries);if(c.selection_hash!==selection)fail('INVALID_CURRENT_RESPONSE');
 // A selection of already recorded exact originals creates no new restoration debt.
 // Keep the immutable restoration head/header; this request still has its own ACK
 // and DOM plan hash, with the same native/owner/DP authorization checks.
 const delta=[];for(const e of c.entries){const old=known.get(e.node_id);if(old&&!same(old,e))fail('OPERATION_CONFLICT');if(!old)delta.push(e);}
 if(new Set(c.entries.map(e=>e.node_id)).size!==c.entries.length)fail('STORE_CAPACITY');
 if(mode.seq>0&&(selection===mode.selection_hash||delta.length===0&&c.next_head===mode.head)){if(c.next_head!==mode.head)fail('INVALID_CURRENT_RESPONSE');return {...state,newRecordVersion:id(),reuseSelection:true,next:structuredClone(mode),planHash:await digest({current:c.entries,head:mode.head})};}
 if(mode.seq>=mode.budget.transactions)fail('STORE_CAPACITY');
 if(known.size+delta.length>mode.budget.entries)fail('STORE_CAPACITY');
 const head=await digest(segmentBody(b.scope,c.operation_id,mode.seq,mode.head,c.entries));
 if(c.next_head!==head||c.selection_hash!==selection)fail('INVALID_CURRENT_RESPONSE');
 const newRecordVersion=id();const record={ack_write_id:writeId,ack_fingerprint:writeFingerprint,ack_record_version:newRecordVersion,key:prefix+mode.seq,record_kind:'R11_SEGMENTED_PLAN_RECORD',...segmentBody(b.scope,c.operation_id,mode.seq,mode.head,c.entries),digest:head,delta};
 if(!valid(record,'segmented_record'))fail('INVALID_SCHEMA');
 const bytes=new TextEncoder().encode(JSON.stringify([...stored,record])).length;if(bytes>mode.budget.bytes)fail('STORE_CAPACITY');
 return {...state,newRecordVersion,record,next:{...structuredClone(mode),seq:mode.seq+1,entries:known.size+delta.length,bytes,head,selection_hash:selection},planHash:await digest({current:c.entries,head})};
}
export function guardSegmentSnapshot(prepared,rows,b){
 if(!prepared||!same(b.segmented_ledger,prepared.before)||!same(rows.filter(r=>r.key.startsWith(segmentKey(b))).sort((a,b)=>a.seq-b.seq),prepared.observed))fail('STORE_CAS_CONFLICT');
 if(prepared.receiptsObserved&&!same(rows.filter(x=>prepared.receiptsObserved.some(r=>r.key===x.key)).sort((a,b)=>a.key.localeCompare(b.key)),[...prepared.receiptsObserved].sort((a,b)=>a.key.localeCompare(b.key))))fail('STORE_CAS_CONFLICT');
}
export function commitSegment(prepared,rows,b,tx){
 guardSegmentSnapshot(prepared,rows,b);if(prepared.receiptReplay)fail('STORE_UNCONFIRMED');
 consumeQuota(rows,b,prepared.next,tx,{reuseSelection:prepared.reuseSelection===true});if(prepared.reuseSelection)return;
 tx.objectStore('metadata').add(structuredClone(prepared.record));b.segmented_ledger=structuredClone(prepared.next);
}
