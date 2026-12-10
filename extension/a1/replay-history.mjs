import {digest,fail,valid,same} from './contract.mjs';
export const REPLAY='SEQ_FENCED_REPLAY_1';
const text36=v=>typeof v==='string'&&v.length>0&&v.length<=36,positive=v=>Number.isSafeInteger(v)&&v>0;
function proofShape(p){
 const g=p.grant;if(!g||!['OPEN','CONFIRMED'].includes(g.phase))return false;
 const ids=['binding_id','grant_id','token','operation_id','plan_write_id','fence','proof_version'],hashes=['plan_hash','operation_fingerprint','scope_hash','credential_hash','native_hash'],counts=['generation','plan_version'];
 if(Object.keys(g).length!==ids.length+hashes.length+counts.length+1||!ids.every(k=>text36(g[k]))||!hashes.every(k=>typeof g[k]==='string'&&/^[a-f0-9]{64}$/.test(g[k]))||!counts.every(k=>positive(g[k])))return false;
 if(!text36(p.transition_id))return false;
 if(p.phase==='OPEN')return positive(p.anchor_generation)&&positive(p.started_at)&&positive(p.deadline_at)&&p.deadline_at>p.started_at&&p.deadline_at-p.started_at<=3000&&text36(p.boot)&&text36(p.profile)&&(p.base_ledger===null||Array.isArray(p.base_ledger)&&p.base_ledger.every(x=>valid(x,'ledger_entry')))&&Array.isArray(p.delta)&&p.delta.every(x=>valid(x,'ledger_entry'));
 const effect=valid(p.effect,'effect'),coverage=valid(p.coverage,'coverage');
 return p.phase==='CONFIRMED'&&positive(p.confirmed_at)&&(effect||p.effect===null)&&(coverage||p.coverage===null)&&(effect||coverage);
}
export function initializeReplay(binding,enabled){if(enabled)binding.replay_window={contract:REPLAY,next_operation_sequence:1,operation_floor:0,next_write_sequence:1,write_floor:0};return binding;}
export async function sequenceId(scope,kind,sequence){
 if(!Number.isSafeInteger(sequence)||sequence<1||!['OPERATION','WRITE'].includes(kind))fail('INVALID_SCHEMA');
 const chars=(await digest({contract:REPLAY,scope,kind,sequence})).slice(0,32).split('');chars[12]='8';chars[16]='a';const h=chars.join('');return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);
}
export function admitOperationSequence(binding,message,expectedId){
 const r=binding.replay_window,p=message.payload;if(!r){if(p.operation_sequence!==undefined)fail('INVALID_SCHEMA');return;}
 if(p.operation==='RELEASE')return;
 if(p.operation_id!==expectedId||!Number.isSafeInteger(p.operation_sequence))fail('OPERATION_CONFLICT');
 if(p.operation_sequence<=r.operation_floor)fail('OPERATION_RESULT_EVICTED');
 if(p.operation_sequence!==r.next_operation_sequence)fail('OPERATION_CONFLICT');
 if(r.next_operation_sequence===Number.MAX_SAFE_INTEGER)fail('STORE_CAPACITY');r.next_operation_sequence++;
}
export function admitWriteSequence(binding,payload,cleanup,expectedId){
 const r=binding.replay_window;if(!r){if(payload.write_sequence!==undefined)fail('INVALID_SCHEMA');return;}
 if(cleanup)return;
 if(payload.write_id!==expectedId||!Number.isSafeInteger(payload.write_sequence))fail('STORE_WRITE_CONFLICT');
 if(payload.write_sequence<=r.write_floor)fail('STORE_RESULT_EVICTED');
 if(payload.write_sequence!==r.next_write_sequence)fail('STORE_WRITE_CONFLICT');
 if(r.next_write_sequence===Number.MAX_SAFE_INTEGER)fail('STORE_CAPACITY');r.next_write_sequence++;
}
// Reclaim only completed sequence-fenced normal history. Retired IDs are
// rejected by their monotonic floor, before any new operation/write admission.
// Restoration baselines, their ACK records, current actors and cleanup remain.
export function compactReplay(rows,binding,aggregate,tx,{liveWrites=[],extraOperation=null}={}){
 const r=binding.replay_window;if(!r)return;
 const b=binding.scope.binding_id,md=tx.objectStore('metadata'),all=extraOperation?[...rows,extraOperation]:rows;
 const ops=all.filter(x=>x.record_kind==='A1_OPERATION'&&x.binding_id===b),receipts=rows.filter(x=>x.record_kind==='A1_WRITE_RECEIPT'&&x.binding_id===b);
 // Validate the complete retirement snapshot before issuing any delete or
 // advancing floors. Damaged evidence is an obligation, never GC material.
 if(!valid(r,'replay_window'))fail('INVALID_A1_RECORD');
 for(const op of ops){const p=op.command?.payload;if(!valid(op,'operation')||op.key!=='a1:operation:'+b+':'+op.operation_id||!same(p.scope,binding.scope)||op.scope_epoch!==binding.scope.scope_epoch||p.operation_id!==op.operation_id||p.command_revision!==op.command_revision||op.cleanup_slot!==(p.operation==='RELEASE')||(!op.cleanup_slot&&(!positive(op.operation_sequence)||op.operation_sequence!==p.operation_sequence||op.operation_sequence>=r.next_operation_sequence)))fail('INVALID_A1_RECORD');}
 for(const receipt of receipts)if(!valid(receipt,'receipt')||receipt.key!=='a1:receipt:'+b+':'+receipt.write_id||receipt.scope_epoch!==binding.scope.scope_epoch||(!receipt.cleanup_slot&&(!positive(receipt.write_sequence)||receipt.write_sequence>=r.next_write_sequence)))fail('INVALID_A1_RECORD');
 const proofs=rows.filter(x=>x.record_kind==='DOM_EFFECT_PROOF'&&x.binding_id===b);
 for(const proof of proofs){const g=proof.grant;if(!proofShape(proof)||g.binding_id!==b||proof.session_id!==binding.scope.session_id||proof.key!=='a1:dom:'+g.grant_id+':'+(proof.phase==='OPEN'?'plan':'confirmed'))fail('INVALID_A1_RECORD');}
 const protectedOps=new Set(),protectedWrites=new Set(liveWrites),protectedGrants=new Set();
 if(binding.retained_effect?.apply_operation_id)protectedOps.add(binding.retained_effect.apply_operation_id);else for(const op of ops)if(op.command.payload.operation==='APPLY'&&op.command.payload.round_id===binding.evidence_round_id)protectedOps.add(op.operation_id);
 for(const op of ops)if(op.cleanup_slot||op.reply_pending||!['COMPLETED','RESULT_EVICTED'].includes(op.phase))protectedOps.add(op.operation_id);
 for(const row of rows){
  if(row.record_kind==='R11_SEGMENTED_PLAN_RECORD'&&row.scope?.binding_id===b){protectedOps.add(row.operation_id);protectedWrites.add(row.ack_write_id);}
  if(row.record_kind==='CLEANUP_LEASE'&&row.binding_id===b){protectedOps.add(row.operation_id);for(const id of row.receipt_ids??[])protectedWrites.add(id);}
 }
 for(const grant of aggregate.effect_transition?.grants??[])if(grant.binding_id===b){protectedOps.add(grant.operation_id);protectedWrites.add(grant.plan_write_id);protectedGrants.add(grant.grant_id);}
 const operationFloor=Math.max(r.operation_floor,r.next_operation_sequence-1-64),writeFloor=Math.max(r.write_floor,r.next_write_sequence-1-128);
 const retainedReceipts=receipts.filter(x=>x.cleanup_slot||protectedWrites.has(x.write_id)||!Number.isSafeInteger(x.write_sequence)||x.write_sequence>writeFloor);
 for(const receipt of retainedReceipts){const cap=receipt.first_response?.data?.view?.dom_cap;if(cap)protectedGrants.add(cap.grant_id);}
 for(const op of ops)if(!op.cleanup_slot&&!protectedOps.has(op.operation_id)&&Number.isSafeInteger(op.operation_sequence)&&op.operation_sequence<=operationFloor)md.delete(op.key);
 for(const receipt of receipts)if(!receipt.cleanup_slot&&!protectedWrites.has(receipt.write_id)&&Number.isSafeInteger(receipt.write_sequence)&&receipt.write_sequence<=writeFloor)md.delete(receipt.key);
 for(const proof of proofs)if(!protectedGrants.has(proof.grant.grant_id))md.delete(proof.key);
 r.operation_floor=operationFloor;r.write_floor=writeFloor;md.put(binding);
}

// Bound the active interval index; preserve every actual interval in its store.
export function linkReplayInterval(aggregate,intervalId,enabled){const links=aggregate.local_links;links.interval_ids.push(intervalId);if(!enabled)return;const prior=links.interval_index?.total_count??links.interval_ids.length-1;if(prior>=Number.MAX_SAFE_INTEGER)fail('STORE_CAPACITY');links.interval_index={contract:'BOUNDED_INTERVAL_INDEX_1',total_count:prior+1};if(links.interval_ids.length>512)links.interval_ids.splice(0,links.interval_ids.length-512);}
