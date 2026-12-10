import {valid,same,digest,fail} from './contract.mjs';
import {validP1} from './p1.mjs';
import {A1Registry} from './registry.mjs';
import {freezeCopy} from '../content/local-evidence.mjs';
const strict=x=>{if(x&&typeof x.then==='function')Promise.resolve(x).catch(()=>{});return x===true;};
const raw=m=>{const c=structuredClone(m);delete c.request_id;return c;};
const opkey=(b,o)=>'a1:operation:'+b+':'+o;
const cleanupKey=op=>'amvp:ig01-media-cleanup:'+op.original.binding_id+':'+op.original.operation_id;

// Shared readback/CONTROL-consumption predicate. Hashes are checked OUTSIDE
// IDB, followed by equality of this exact snapshot inside its transaction.
export function validateCleanupSnapshot(row,release,applied){
 if(!valid(row,'ig01_cleanup_record')||row.key!==cleanupKey(release)||release.command.payload.operation!=='RELEASE')fail('INVALID_RELEASE_EVIDENCE');
 const i=row.input,g=i.grant_original,e=row.observations[0],p=release.command.payload,s=release.original.scope;
 if(!same(i.original,applied.original)||!same(i.issued,applied)||!same(i.release_original,release.original)||!same(i.release_issued,release)
  ||!same(e.original,i.observation)||!validP1(g)||g.record_kind!=='CLEANUP_LEASE'||!['OPEN','EXECUTING'].includes(g.phase)
  ||i.grant_ref.key!==g.key||g.binding_id!==s.binding_id||g.operation_id!==p.operation_id||g.command_sha256!==release.command_sha256
  ||g.owner_context!==s.owner_context||g.executor_id!==s.executor_id||g.session_id!==s.session_id||g.fence_epoch!==release.owner_fence
  ||g.generation!==release.original.generation||g.cleanup_authorization_id!==p.cleanup_authorization_id||g.scope_sha256!==i.scope_sha256)fail('INVALID_RELEASE_EVIDENCE');
 const o=e.original;
 if((o.local_state==='PARTIAL_FAILURE')!==(o.failure!==null)||o.failure&&o.failure.request_id!==release.command.request_id
  ||o.local_state==='RELEASE_OBSERVED'&&(o.result.restored!==true||o.result.error_count!==0||o.result.remaining_targets!==0))fail('INVALID_RELEASE_EVIDENCE');
 return e;
}

// UNADOPTED internal candidate. No cleanup issuer, executor, listener or clock.
// Takes a newly produced local release original under a separately supplied
// actual protected cleanup grant; never repurposes an initial observation.
export class Ig01CleanupCandidate {
 #tail=Promise.resolve();
 constructor(control,{source={}}={}){if(!(control?.registry instanceof A1Registry))fail('IG01_REGISTRY_REQUIRED');this.control=control;this.registry=control.registry;this.source=source;}
 guard(m,native,fp,rows){
  const p=m.payload,{b,a,f}=this.control.context(rows,p.scope,{oldDuty:true});this.control.registered(m,b);
  const op=rows.find(r=>r.key===opkey(p.scope.binding_id,p.operation_id));this.control.exact(op,p.scope);
  if(op.command.payload.operation!=='RELEASE'||op.owner_fence!==f.epoch)fail('OWNER_MISMATCH');
  this.control.liveOriginal(op,b,a,rows,{oldDuty:true});const applied=this.control.releaseOriginal(op,rows);
  if(!strict(this.control.source.verifyStoredOriginalSync?.(applied,rows,{oldDuty:true})))fail('IG01_ISSUED_SOURCE_UNSUPPLIED');
  this.registry.p1.guard(native.p1_context,m,rows,b,a,f,fp);
  if(!strict(this.control.source.requestCurrentSync?.(m,op,rows,{oldDuty:true})))fail('IG01_CURRENT_UNSUPPLIED');return {b,a,f,op,applied};
 }
 handle(message,sender){
  const p=message?.payload;if(p?.selector!=='IG01_CLEANUP'&&p?.change?.kind!=='IG01_CLEANUP_OBSERVATION')return this.control.handle(message,sender);
  if(!valid(message,'ig01_cleanup_storage'))return Promise.reject(Error('INVALID_SCHEMA'));
  const m=freezeCopy(message),s=structuredClone(sender);if(new TextEncoder().encode(JSON.stringify(m)).length>262144)return Promise.reject(Error('STORE_CAPACITY'));
  const id=p.registration_id,q=this.registry.queues.get(id)??{normal:0,cleanup:0};if(q.normal>=32)return Promise.reject(Error('STORE_CAPACITY'));q.normal++;this.registry.queues.set(id,q);
  const work=this.#tail.then(()=>this.perform(m,s));this.#tail=work.catch(()=>{});return work.finally(()=>{q.normal--;});
 }
 async perform(m,sender){
  const native=await this.registry.native(m,sender);if(!native.p1_context||typeof this.registry.p1?.guard!=='function')fail('IG01_NATIVE_UNSUPPLIED');
  const fp=await digest(raw(m)),before=await this.registry.update(rows=>this.guard(m,native,fp,rows)),{op,applied}=before;
  if(await digest(raw(op.command))!==op.command_sha256||await digest(op.original)!==op.original_sha256
   ||await digest(raw(applied.command))!==applied.command_sha256||await digest(applied.original)!==applied.original_sha256)fail('IG01_ORIGINAL_MISMATCH');
  const journal=await this.control.verifiedJournal(op,{m,native,fp,oldDuty:true});this.control.journalExact(journal,op);
  if(m.payload.action==='READ')return this.read(m,native,fp,before);
  if(journal.phase!=='IN_FLIGHT')fail('INVALID_TRANSITION');
  const observation=m.payload.change.observation,grant=await this.registry.store.read('a1:p1:CLEANUP_LEASE:'+op.original.binding_id);
  // The callback verifies the actual producer/input, not a caller's success flag.
  if(!grant||await this.source.verifyCleanupObservation?.(m,op,applied,observation,freezeCopy(grant))!==true)fail('IG01_CLEANUP_SOURCE_UNSUPPLIED');
  const input=freezeCopy({purpose:'IG01_LOCAL_CLEANUP_OBSERVATION',original:applied.original,issued:applied,release_original:op.original,release_issued:op,
   scope_sha256:await digest(op.original.scope),grant_ref:{key:grant.key,sha256:await digest(grant)},grant_original:grant,observation});
  const row=freezeCopy({key:cleanupKey(op),record_kind:'IG01_CLEANUP_OBSERVATION_CANDIDATE',input,input_sha256:await digest(input),
   observations:[{original:observation,sha256:await digest(observation),report_status:'UNMAPPED_LOCAL_ONLY'}],cleanup_pending:true,release_verified:false});
  validateCleanupSnapshot(row,op,applied);
  return this.registry.update((rows,tx)=>{
   const current=this.guard(m,native,fp,rows);if(!same(current.op,op)||!same(current.applied,applied)||!same(rows.find(r=>r.key===journal.key),journal))fail('STORE_UNCONFIRMED');
   const live=rows.find(r=>r.key===grant.key),proof=rows.find(r=>r.key==='a1:p1:NATIVE_BINDING_PROOF:'+op.original.binding_id),ctx=native.p1_context;
   if(!same(live,grant)||ctx.lease_version!==grant.record_version||ctx.native_hash!==grant.native_url_sha256||ctx.boot!==grant.boot||ctx.generation!==grant.generation
    ||proof?.proof_id!==grant.proof_id||proof?.record_version!==grant.proof_version||proof?.profile!==grant.profile
    ||!strict(this.source.cleanupCurrentSync?.(m,op,applied,observation,grant,rows)))fail('IG01_CLEANUP_CURRENT_UNSUPPLIED');
   const old=rows.find(r=>r.key===row.key);if(old){if(!same(old,row))fail('OPERATION_CONFLICT');return this.response(m,current.b,old);}
   tx.objectStore('metadata').add(row);return this.response(m,current.b,row);
  });
 }
 async verifyStored(row,op,applied){
  validateCleanupSnapshot(row,op,applied);
  if(await digest(row.input)!==row.input_sha256||await digest(row.observations[0].original)!==row.observations[0].sha256
   ||await digest(row.input.grant_original)!==row.input.grant_ref.sha256||await digest(op.original.scope)!==row.input.scope_sha256)fail('IG01_CLEANUP_HASH_MISMATCH');
 }
 async read(m,native,fp,before){
  const {op,applied}=before,row=await this.registry.store.read(cleanupKey(op));await this.verifyStored(row,op,applied);
  return this.registry.update(rows=>{
   const current=this.guard(m,native,fp,rows);if(!same(current.op,op)||!same(current.applied,applied)||!same(rows.find(r=>r.key===row.key),row))fail('STORE_UNCONFIRMED');
   if(!strict(this.source.cleanupReadCurrentSync?.(m,op,applied,row,rows)))fail('IG01_CLEANUP_READ_UNSUPPLIED');return this.response(m,current.b,row);
  });
 }
 response(m,b,row){
  const i=row.input,view={view:'IG01_CLEANUP_OBSERVATION',operation_id:i.release_original.operation_id,applied_operation_id:i.original.operation_id,
   release_original_sha256:i.release_issued.original_sha256,applied_original_sha256:i.issued.original_sha256,observation_ref:{key:row.key,sha256:row.observations[0].sha256},
   observation:row.observations[0].original,cleanup_pending:true,release_verified:false};
  const response=this.control.response(m,b,view);if(!valid(response,'ig01_cleanup_result'))fail('INVALID_CURRENT_RESPONSE');return response;
 }
}
