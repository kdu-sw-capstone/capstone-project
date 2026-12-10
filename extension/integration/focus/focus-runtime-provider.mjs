import {canonical,digest} from '../../a1/contract.mjs';
import {FocusControlActor} from './focus-control.mjs';
import {IG04ProviderStore} from '../../src/ig04-provider-store.js';
const copy=structuredClone,same=(a,b)=>canonical(a)===canonical(b);
const need=(ok,code)=>{if(!ok)throw Error(code);};
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v);
/** Read-only INTERNAL consumption of existing protected actor completion.
 * No issuer, bootstrap adoption, executor, clock sample, public Receipt mapping
 * or transport. Current STATUS + original lookup permissions are both required.
 */
export class FocusRuntimeProvider {
 #actor;#source;#live=true;
 constructor({actor,sourceStore}={}){
  need(actor instanceof FocusControlActor&&sourceStore instanceof IG04ProviderStore
   &&sourceStore.store.db===actor.db,'FOCUS_RUNTIME_SHARED_STORE_REQUIRED');
  this.#actor=actor;this.#source=sourceStore;
 }
 #current(trusted,c){
  need(this.#live,'FOCUS_RUNTIME_RETIRED');this.#actor.current(trusted,c);
  const captured=this.#actor.capture(trusted);
  need(same(captured,c)&&this.#live,'FOCUS_RUNTIME_CURRENT_UNCONFIRMED');
 }
 async #snapshot(trusted,c,sid,operationId,expected=null){
  const localId='focus-issued:'+sid+':'+operationId;
  const result=await this.#source.atomic('lookup',{id:c.authority_id,expected:c.authority_token,localId},(rows,_md,args)=>{
   this.#current(trusted,c);const authority=this.#source.authority(rows,args.id,args.expected);
   need(authority.owner===c.owner_key,'FOCUS_RUNTIME_OWNER_MISMATCH');
   const guarded=this.#actor.localGuard(trusted,copy(c),copy(rows));
   if(guarded&&typeof guarded.then==='function')Promise.resolve(guarded).catch(()=>{});
   need(guarded===true,'FOCUS_LOCAL_GUARD');this.#current(trusted,c);
   const row=rows.find(r=>r.key==='candidate:coordinated-focus:'+sid);
   this.#actor.scope(row,c);
   const original=rows.find(r=>r.key==='ig04:provider:original:'+canonical([args.id,args.localId]));
   need(original&&original.authorityId===args.id&&original.localId===args.localId&&original.version===1&&original.closedBy===null,'FOCUS_RUNTIME_ISSUED_UNAVAILABLE');
   const value=original.original,operation=row.operations.find(op=>op.envelope?.command?.operation_id===operationId);
   need(operation?.status==='COMPLETED'&&operation.result&&operation.completion,'FOCUS_RUNTIME_COMPLETION_UNAVAILABLE');
   need(value&&Object.keys(value).length===4&&['issued','frozen','generation','currentVersion'].every(k=>Object.hasOwn(value,k))
    &&same(value.issued,operation.envelope)&&operation.envelope.owner_binding_id===c.owner_binding_id
    &&operation.envelope.executor_id===c.executor_id&&operation.envelope.owner_epoch===c.owner_epoch
    &&same(operation.envelope.command.focus_ref,row.frozen.focus_ref)&&same(value.frozen,row.frozen)&&same(value.frozen,c.frozen)
    &&value.generation===c.generation&&Number.isSafeInteger(value.currentVersion)
    &&value.currentVersion===operation.envelope.command.expected_version+1,'FOCUS_RUNTIME_ORIGINAL_MISMATCH');
   const snapshot={row,original};need(expected===null||same(snapshot,expected),'FOCUS_RUNTIME_SNAPSHOT_CHANGED');
   this.#current(trusted,c);return snapshot;
  });this.#current(trusted,c);return result;
 }
 async readCompletion(trusted,{sessionId,operationId}={}){
  need(uuid(sessionId)&&uuid(operationId),'FOCUS_RUNTIME_REFERENCE_INVALID');
  const c=this.#actor.context(trusted);this.#current(trusted,c);
  need(c.frozen?.focus_ref?.session_id===sessionId,'FOCUS_RUNTIME_SESSION_MISMATCH');
  await this.#actor.auth(trusted,c,{kind:'STATUS',session_id:sessionId});this.#current(trusted,c);
  const snapshot=await this.#snapshot(trusted,c,sessionId,operationId);this.#current(trusted,c);
  const {row}=snapshot,operation=row.operations.find(op=>op.envelope.command.operation_id===operationId),done=operation.completion;
  await this.#actor.frozenOriginal(trusted,c,row);this.#current(trusted,c);
  const evidenceHash=await digest(done.evidence);this.#current(trusted,c);
  need(evidenceHash===done.evidence_sha256&&done.generation===c.generation&&done.frozen_sha256===row.frozen_sha256
   &&same(done.state,operation.result)&&done.state.operation_id===operationId&&same(done.state.focus_ref,row.frozen.focus_ref)
   &&done.state.state===({START:'RUNNING',PAUSE:'PAUSED',RESUME:'RUNNING',END:'ENDED'}[operation.envelope.command.action]),'FOCUS_RUNTIME_COMPLETION_MISMATCH');
  const clock=done.clock;
  need(uuid(clock?.boot_id)&&Number.isSafeInteger(clock.mono_ms)&&clock.mono_ms>=0
   &&typeof clock.observed_at==='string'&&Number.isFinite(Date.parse(clock.observed_at))
   &&new Date(Date.parse(clock.observed_at)).toISOString()===clock.observed_at
   &&Date.parse(clock.observed_at)<Date.parse(operation.envelope.execute_before),'FOCUS_RUNTIME_CLOCK_ORIGINAL_INVALID');
  // Hashing may yield. Re-read the SAME protected originals and current fence;
  // no repair, retry, new time observation or write is performed.
  await this.#snapshot(trusted,c,sessionId,operationId,snapshot);this.#current(trusted,c);
  return copy(operation); // Existing operation original, not a new public Receipt.
 }
 async publishCompletion(trusted, {sessionId, operationId}, publish) {
  need(typeof publish==='function','FOCUS_RECEIPT_TRANSPORT_UNAVAILABLE');
  const context=this.#actor.context(trusted);
  const operation=await this.readCompletion(trusted,{sessionId,operationId});
  this.#current(trusted,context);
  // The protected operation is retained if transport or projection fails.
  // Re-delivery reads this same completion; it does not execute Chrome again.
  const ack=await publish(copy(operation));
  this.#current(trusted,context);
  need(ack?.session_id===sessionId&&ack.operation_id===operationId&&
   typeof ack.duplicate==='boolean'&&ack.projected===true,'FOCUS_RECEIPT_UNCONFIRMED');
  return copy(ack);
 }
 retire(){this.#live=false;} // Never discharges an existing effect/cleanup obligation.
}
