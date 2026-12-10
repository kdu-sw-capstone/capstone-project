import {A1Registry} from './registry.mjs';
import {valid,same,digest,fail} from './contract.mjs';
import {freezeCopy} from '../content/local-evidence.mjs';
import {Ig01MediaReservationProvider} from '../integration/ig01/media-reservation-provider.mjs';
import {validateCleanupSnapshot} from './ig01-cleanup-candidate.mjs';
const strict=x=>{if(x&&typeof x.then==='function')Promise.resolve(x).catch(()=>{});return x===true;};
const key=(b,o)=>'a1:operation:'+b+':'+o;
const journalKey=op=>'a1:ig01-control:'+op.original.binding_id+':'+op.original.operation_id;
const raw=m=>{const c=structuredClone(m);delete c.request_id;return c;};

// UNADOPTED shared-Wire candidate. No listener/bootstrap/exported product route.
// Reuses the actual registry's native/P1 guards, owner snapshot and persistence.
// No IG01 P1 issuer or document-local authority is manufactured here.
export class Ig01A1Candidate {
 #runtime=new Map();#active=null;#tail=Promise.resolve();
 constructor(registry,{source={}}={}){if(!(registry instanceof A1Registry))fail('IG01_REGISTRY_REQUIRED');this.registry=registry;this.source=source;}
 context(rows,scope,{oldDuty=false}={}){
  const b=rows.find(r=>r.key==='a1:binding:'+scope.binding_id),a=rows.find(r=>r.key==='a1:aggregate:'+scope.session_id),f=rows.find(r=>r.key==='a1:owner-fence');
  if(!b||!a||!f||f.transitioning||f.owner_context!==scope.owner_context||a.owner_context!==scope.owner_context||!same(b.scope,scope))fail('SCOPE_MISMATCH');
  if(b.readiness!=='READY')fail('INACTIVE_SCOPE');
  if(!oldDuty&&(a.intent==='END'||['ENDED','START_FAILED','INTERRUPTED'].includes(a.session_status)||b.ordinary_authority!=='ACTIVE'||b.apply_closed))fail('INACTIVE_SCOPE');
  return {b,a,f};
 }
 exact(op,scope){
  if(!op||op.record_kind!=='A1_IG01_CANDIDATE_OPERATION'||!valid(op.command,'ig01_candidate_control')||!valid(op.original,'ig01_candidate_original')
   ||op.key!==key(scope.binding_id,op.command.payload.operation_id)||!same(op.command.payload.scope,scope)||!same(op.original.scope,scope)
   ||op.original.operation_id!==op.command.payload.operation_id||op.original.binding_id!==scope.binding_id
   ||op.command.payload.operation==='APPLY'&&(op.original.profile_sha256!==op.command.payload.projection.profile_sha256||op.original.semantic_sha256!==op.command.payload.projection.semantic_sha256)
   ||op.command.payload.operation==='RELEASE'&&op.command.payload.applied_binding_id!==scope.binding_id)fail('IG01_ORIGINAL_MISMATCH');
 }
 releaseOriginal(op,rows){
  if(op.command.payload.operation!=='RELEASE')return op;
  const prior=rows.find(r=>r.key===key(op.original.binding_id,op.command.payload.applied_operation_id));this.exact(prior,op.original.scope);
  if(prior.command.payload.operation!=='APPLY'||prior.owner_fence!==op.owner_fence||prior.command.payload.cleanup_authorization_id!==op.command.payload.cleanup_authorization_id
    ||!rows.some(r=>r.key===journalKey(prior)&&r.cleanup_pending===true))fail('CLEANUP_REQUIRED');return prior;
 }
 registered(m,b){const p=m.payload;if(m.owner_context!==b.scope.owner_context||p.registration_id!==b.registration_id||p.registration_epoch!==b.registration_epoch||p.channel_credential!==b.channel_credential)fail('SCOPE_MISMATCH');}
 liveOriginal(op,b,a,rows,{oldDuty=false}={}){
  if(!oldDuty&&(op.original.generation!==a.generation||op.command.payload.command_revision!==a.desired_revision||!same(op.command.payload.projection,b.projection)))fail('STALE_SESSION_REVISION');
  if(!strict(this.source.verifyStoredOriginalSync?.(op,rows,{oldDuty})))fail('IG01_ISSUED_SOURCE_UNSUPPLIED');
 }
 response(m,b,view){return freezeCopy({request_id:m.request_id,status:'OK',data:{protocol_version:'d06-member-a1-1',candidate_revision:'IG01_A1_DRAFT_1',family:'STORAGE',registration_id:b.registration_id,registration_epoch:b.registration_epoch,action:m.payload.action,write_id:m.payload.write_id??null,view},error:null});}
 async issue(binding,command,original){
  binding=freezeCopy(binding);
  const m=freezeCopy(command),o=freezeCopy(original);if(!valid(m,'ig01_candidate_control')||!valid(o,'ig01_candidate_original'))fail('INVALID_SCHEMA');
  const op={key:key(binding.scope.binding_id,m.payload.operation_id),record_kind:'A1_IG01_CANDIDATE_OPERATION',command:m,original:o,
   command_sha256:await digest(raw(m)),original_sha256:await digest(o),owner_fence:null};this.exact(op,binding.scope);
  if(await this.source.verifyIssuedOriginal?.(binding,m,o)!==true)fail('IG01_ISSUED_SOURCE_UNSUPPLIED');
  return this.registry.update((rows,tx)=>{
   const release=m.payload.operation==='RELEASE';const {b,a,f}=this.context(rows,binding.scope,{oldDuty:release});if(!same(b,binding)||m.payload.command_revision!==a.desired_revision||!release&&!same(b.projection,m.payload.projection))fail('STALE_SESSION_REVISION');
   if(!strict(this.source.issueCurrentSync?.(op,rows)))fail('IG01_CURRENT_UNSUPPLIED');
   op.owner_fence=f.epoch;this.releaseOriginal(op,rows);const prior=rows.find(r=>r.key===op.key);
   if(prior){if(!same(prior,{...op,command:{...op.command,request_id:prior.command?.request_id}}))fail('OPERATION_CONFLICT');return prior;}
   if(o.generation!==a.generation)fail('STALE_SESSION_REVISION');
   if(rows.filter(r=>r.key?.startsWith('a1:operation:'+b.scope.binding_id+':')).length>=256)fail('STORE_CAPACITY');
   tx.objectStore('metadata').add(op);return op;
  });
 }
 async dispatch(binding,command,original){
  const op=await this.issue(binding,command,original);
  const journal=await this.verifiedJournal(op,{dispatch:true});
  if(journal){this.journalExact(journal,op);if(journal.phase==='RESULT_EVICTED')fail('OPERATION_RESULT_EVICTED');if(journal.first_response)return {...structuredClone(journal.first_response),request_id:command.request_id};fail('STORE_UNCONFIRMED');}
  // Final synchronous source check after persistence await, immediately before
  // the existing exact-document transport. This is no remote revocation proof.
  if(!strict(this.source.dispatchCurrentSync?.(op)))fail('IG01_CURRENT_UNSUPPLIED');
  const response=await this.registry.chrome.tabs.sendMessage(op.command.payload.scope.tab_id,structuredClone(op.command),{documentId:op.command.payload.scope.document_id});
  if(!valid(response,'ig01_candidate_control_response')||response.request_id!==op.command.request_id)fail('INVALID_CURRENT_RESPONSE');
  const stored=await this.verifiedJournal(op,{dispatch:true});this.journalExact(stored,op);
  if(stored.phase!=='COMPLETED'||!same(stored.first_response,response))fail('STORE_UNCONFIRMED');return {...structuredClone(response),request_id:command.request_id};
 }
 bindRuntime(operationId,provider,t){
  if(!(provider instanceof Ig01MediaReservationProvider)||provider.store.store!==this.registry.store||this.#runtime.has(operationId))fail('IG01_RUNTIME_UNQUALIFIED');
  this.#runtime.set(operationId,{provider,t});
 }
 // Install only as the SAME protected provider-store transaction guard. A
 // caller-provided receipt/boolean is never an authenticated runtime binding.
 guardProvider(action,input,rows){
  const c=this.#active;if(!c||!action.startsWith('ig01Media:')||!same(input.original,c.op.original))return false;
  const kind=c.m.payload.change.kind,expected={IG01_INITIAL_RESERVE:'initialPrepare',IG01_PAUSE_RESERVE:'reservePause',IG01_PAUSE_DISPATCH:'commitPauseDispatch',IG01_INITIAL_OBSERVATION:'recordPauseObservation',IG01_PAUSE_OBSERVATION:'recordPauseObservation'}[kind];
  if(action!=='ig01Media:'+expected||input.purpose!==(kind.startsWith('IG01_INITIAL_')?'IG01_INITIAL_RESOURCES':'IG01_DYNAMIC_MEDIA_PAUSE'))return false;
  if(kind==='IG01_INITIAL_RESERVE'&&input.key!=='amvp:ig01-media-initial:'+c.m.payload.change.initial_id)return false;
  const oldDuty=c.oldDuty;
  if(oldDuty&&!['ig01Media:recordInitialObservation','ig01Media:recordPauseObservation'].includes(action))return false;
  try{const {b,a,f}=this.context(rows,c.m.payload.scope,{oldDuty}),op=rows.find(r=>r.key===c.op.key);this.registered(c.m,b);this.exact(op,b.scope);
   if(!same(op,c.op)||op.owner_fence!==f.epoch)return false;
   this.liveOriginal(op,b,a,rows,{oldDuty});
   const journal=rows.find(r=>r.key===journalKey(op));this.journalExact(journal,op);if(!same(journal,c.journal))return false;
   if(!oldDuty&&journal.phase!=='IN_FLIGHT'&&!(kind!=='IG01_INITIAL_RESERVE'&&journal.phase==='COMPLETED'&&journal.first_response?.status==='OK'&&journal.first_response.data.local_state==='LISTENER_STARTED'))return false;
   this.registry.p1.guard(c.native.p1_context,c.m,rows,b,a,f,c.fp);
   return strict(this.source.requestCurrentSync?.(c.m,op,rows,{oldDuty}))&&strict(this.source.providerPurposeSync?.(action,input,op,rows,{oldDuty}));
  }catch{return false;}
 }
 handle(message,sender){
  // Shares the existing registry's normal per-registration queue budget. An
  // observation marker alone grants no reserved cleanup slot or authority.
  if(!valid(message,'ig01_candidate_storage'))return Promise.reject(Error('INVALID_SCHEMA'));
  const frozen=freezeCopy(message),nativeSender=structuredClone(sender);
  const id=message.payload.registration_id,q=this.registry.queues.get(id)??{normal:0,cleanup:0};if(q.normal>=32)return Promise.reject(Error('STORE_CAPACITY'));
  q.normal++;this.registry.queues.set(id,q);
  const work=this.#tail.then(()=>this.perform(frozen,nativeSender));this.#tail=work.catch(()=>{});return work.finally(()=>{q.normal--;});
 }
 async perform(message,sender){
  const m=freezeCopy(message);if(!valid(m,'ig01_candidate_storage')||new TextEncoder().encode(JSON.stringify(m)).length>262144)fail('INVALID_SCHEMA');
  const p=m.payload;let oldDuty=['IG01_INITIAL_OBSERVATION','IG01_PAUSE_OBSERVATION'].includes(p.change?.kind)
    ||p.change?.kind==='IG01_COMPLETE_OPERATION'&&['PARTIAL_FAILURE','UNCONFIRMED'].includes(p.change.local_state)||p.action==='READ'&&p.selector==='IG01_CONTROL';
  // Native/P1 remain mandatory. Existing Youtube-only P1 does NOT authorize IG01.
  const native=await this.registry.native(m,sender);if(!native.p1_context||typeof this.registry.p1?.guard!=='function')fail('IG01_NATIVE_UNSUPPLIED');
  const selected=await this.registry.store.read(key(p.scope.binding_id,p.operation_id));oldDuty ||=selected?.command.payload.operation==='RELEASE';
  const fp=await digest(raw(m));let op,binding;
  await this.registry.update(rows=>{
   const {b,a,f}=this.context(rows,p.scope,{oldDuty});
   this.registered(m,b);binding=b;
   op=rows.find(r=>r.key===key(b.scope.binding_id,p.operation_id));this.exact(op,b.scope);if(op.owner_fence!==f.epoch)fail('OWNER_MISMATCH');
   this.releaseOriginal(op,rows);
   this.liveOriginal(op,b,a,rows,{oldDuty});
   this.registry.p1.guard(native.p1_context,m,rows,b,a,f,fp);
   if(!strict(this.source.requestCurrentSync?.(m,op,rows,{oldDuty})))fail('IG01_CURRENT_UNSUPPLIED');
  });
  if(await digest(raw(op.command))!==op.command_sha256||await digest(op.original)!==op.original_sha256)fail('IG01_ORIGINAL_MISMATCH');
  if(p.action==='READ'){
   if(p.selector==='IG01_CONTROL'){const j=await this.verifiedJournal(op,{m,native,fp,oldDuty});this.journalExact(j,op);return this.response(m,binding,this.journalView(j));}
   let view;
   // Revalidate snapshot/native authority after hashing awaits before returning.
   await this.registry.update(rows=>{const {b,a,f}=this.context(rows,p.scope,{oldDuty});this.registered(m,b);if(!same(rows.find(r=>r.key===op.key),op)||op.owner_fence!==f.epoch)fail('OWNER_MISMATCH');this.liveOriginal(op,b,a,rows,{oldDuty});this.releaseOriginal(op,rows);this.registry.p1.guard(native.p1_context,m,rows,b,a,f,fp);if(!strict(this.source.requestCurrentSync?.(m,op,rows,{oldDuty})))fail('IG01_CURRENT_UNSUPPLIED');
    view={view:'IG01_ORIGINAL',operation_id:p.operation_id,command:op.command,original:op.original,command_sha256:op.command_sha256,original_sha256:op.original_sha256};});
   return this.response(m,binding,view);
  }
  if(['IG01_BEGIN_OPERATION','IG01_COMPLETE_OPERATION'].includes(p.change.kind))return this.lifecycle(m,op,native,fp,oldDuty);
  const journal=await this.verifiedJournal(op,{m,native,fp,oldDuty});this.journalExact(journal,op);
  const runtime=this.#runtime.get(p.operation_id);if(!runtime||runtime.provider.store.guard!==this.providerGuard)fail('IG01_RUNTIME_UNQUALIFIED');
  if(!same(runtime.provider.source.capture?.(runtime.t)?.issued,op))fail('IG01_ISSUED_SOURCE_UNSUPPLIED');
  this.#active={m,op,native,fp,oldDuty,journal};
  try{const {provider,t}=runtime,c=p.change;let result;
   if(c.input&&!same(c.input.original,op.original))fail('IG01_ORIGINAL_MISMATCH');
   if(c.kind==='IG01_INITIAL_RESERVE')result=await provider.prepareInitial(t,c.initial_id,op.original,c.resources);
   else if(c.kind==='IG01_PAUSE_RESERVE')result=await provider.reservePause(t,c.input);
   else if(c.kind==='IG01_PAUSE_DISPATCH')result=await provider.commitPauseDispatch(t,c.input,c.receipt);
   else if(c.kind==='IG01_INITIAL_OBSERVATION')result=await provider.recordInitialObservation(t,c.observation);
   else if(c.kind==='IG01_PAUSE_OBSERVATION')result=await provider.recordPauseObservation(t,c.input,c.observation);
   else fail('INVALID_SCHEMA');
   return this.response(m,binding,{view:'IG01_LOCAL_RESULT',operation_id:p.operation_id,kind:c.kind,result});
  }finally{this.#active=null;}
 }
 // Stable identity lets bindRuntime reject a store with a permissive guard.
 providerGuard=(action,input,rows)=>this.guardProvider(action,input,rows);
 journalExact(j,op){
  if(!valid(j,'ig01_candidate_control_journal')||j.key!==journalKey(op)||j.original_key!==op.key||j.command_sha256!==op.command_sha256||j.original_sha256!==op.original_sha256||j.operation_id!==op.original.operation_id||!j.cleanup_pending
   ||!['IN_FLIGHT','COMPLETED','RESULT_EVICTED'].includes(j.phase)||j.phase==='IN_FLIGHT'&&j.first_response!==null||j.phase==='RESULT_EVICTED'&&j.first_response!==null)fail('STORE_UNCONFIRMED');
  if(j.phase==='COMPLETED'&&(!j.completion_original||!valid(j.first_response,'ig01_candidate_control_response')||j.first_response.request_id!==op.command.request_id||!same(j.first_response,this.controlResponse(op,j.completion_original))))fail('INVALID_CURRENT_RESPONSE');
 }
 controlResponse(op,c){return c.failure??{request_id:op.command.request_id,status:'OK',data:{protocol_version:'d06-member-a1-1',candidate_revision:'IG01_A1_DRAFT_1',family:'CONTROL',
  operation_id:op.original.operation_id,operation:op.command.payload.operation,scope:op.original.scope,generation:op.original.generation,result_state:'UNCONFIRMED',local_state:c.local_state,
  cleanup_pending:true,effect_verified:false,release_verified:false,observation_ref:c.observation_ref},error:null};}
 journalView(j){return {view:'IG01_CONTROL_JOURNAL',operation_id:j.operation_id,phase:j.phase,cleanup_pending:true,first_response:j.first_response};}
 async verifiedJournal(op,{m=null,native=null,fp=null,oldDuty=op.command.payload.operation==='RELEASE',dispatch=false}={}){
  const journal=await this.registry.store.read(journalKey(op))??null;
  if(journal){this.journalExact(journal,op);if(journal.phase!=='IN_FLIGHT'&&await digest(journal.completion_original)!==journal.completion_sha256)fail('IG01_JOURNAL_HASH_MISMATCH');}
  // Hash verification is outside IDB; rebind the exact bytes and all authority
  // after that await. No mismatching row/hash is repaired or rewritten.
  return this.registry.update(rows=>{
   const scope=m?.payload.scope??op.original.scope,{b,a,f}=this.context(rows,scope,{oldDuty});
   if(!same(rows.find(r=>r.key===op.key),op)||op.owner_fence!==f.epoch||!same(rows.find(r=>r.key===journalKey(op))??null,journal))fail('STORE_UNCONFIRMED');
   this.liveOriginal(op,b,a,rows,{oldDuty});this.releaseOriginal(op,rows);
   if(m){this.registered(m,b);this.registry.p1.guard(native.p1_context,m,rows,b,a,f,fp);if(!strict(this.source.requestCurrentSync?.(m,op,rows,{oldDuty})))fail('IG01_CURRENT_UNSUPPLIED');}
   if(dispatch&&!strict(this.source.dispatchCurrentSync?.(op)))fail('IG01_CURRENT_UNSUPPLIED');
   return journal;
  });
 }
 async lifecycle(m,op,native,fp,oldDuty){
  const verified=await this.verifiedJournal(op,{m,native,fp,oldDuty});
  const c=m.payload.change,ref=c.observation_ref;let observationRow=null;
  if(ref){
   observationRow=await this.registry.store.read(ref.key);const e=observationRow?.observations?.find(e=>e.sha256===ref.sha256);
   if(!e||await digest(e.original)!==e.sha256||await digest(observationRow.input)!==observationRow.input_sha256)fail('INVALID_EFFECT_EVIDENCE');
   if(observationRow.record_kind==='IG01_CLEANUP_OBSERVATION_CANDIDATE'&&(await digest(observationRow.input.grant_original)!==observationRow.input.grant_ref.sha256||await digest(op.original.scope)!==observationRow.input.scope_sha256))fail('INVALID_RELEASE_EVIDENCE');
  }
  const completionHash=c.kind==='IG01_COMPLETE_OPERATION'?await digest(c):null;
  return this.registry.update((rows,tx)=>{
   const {b,a,f}=this.context(rows,m.payload.scope,{oldDuty});this.registered(m,b);
   if(!same(rows.find(r=>r.key===op.key),op)||op.owner_fence!==f.epoch)fail('OWNER_MISMATCH');
   this.liveOriginal(op,b,a,rows,{oldDuty});const applied=this.releaseOriginal(op,rows);
   this.registry.p1.guard(native.p1_context,m,rows,b,a,f,fp);
   if(!strict(this.source.requestCurrentSync?.(m,op,rows,{oldDuty})))fail('IG01_CURRENT_UNSUPPLIED');
   const md=tx.objectStore('metadata'),jk=journalKey(op);let j=rows.find(r=>r.key===jk);
   if(!same(j??null,verified))fail('STORE_UNCONFIRMED');
   if(c.kind==='IG01_BEGIN_OPERATION'){
    if(j){this.journalExact(j,op);if(j.phase==='RESULT_EVICTED')fail('OPERATION_RESULT_EVICTED');if(j.phase==='IN_FLIGHT'&&j.begin_fingerprint!==fp)fail('OPERATION_CONFLICT');return this.response(m,b,this.journalView(j));}
    j={key:jk,record_kind:'A1_IG01_CONTROL_JOURNAL',original_key:op.key,operation_id:op.original.operation_id,command_sha256:op.command_sha256,original_sha256:op.original_sha256,
     phase:'IN_FLIGHT',begin_fingerprint:fp,cleanup_pending:true,first_response:null};this.journalExact(j,op);md.add(j);return this.response(m,b,this.journalView(j));
   }
   this.journalExact(j,op);
   if(j.phase==='RESULT_EVICTED')fail('OPERATION_RESULT_EVICTED');
   if(j.phase==='COMPLETED'){if(j.completion_sha256!==completionHash||!same(j.completion_original,c))fail('OPERATION_CONFLICT');return this.response(m,b,this.journalView(j));}
   if(j.phase!=='IN_FLIGHT')fail('INVALID_TRANSITION');
   if(c.failure!==null&&(!valid(c.failure,'error')||c.failure.request_id!==op.command.request_id)||c.local_state==='PARTIAL_FAILURE'!==(c.failure!==null))fail('INVALID_CURRENT_RESPONSE');
   const release=op.command.payload.operation==='RELEASE';
   if(release&&c.local_state==='LISTENER_STARTED'||!release&&c.local_state==='RELEASE_OBSERVED')fail('INVALID_CURRENT_RESPONSE');
   if(['LISTENER_STARTED','RELEASE_OBSERVED'].includes(c.local_state)&&!observationRow)fail('INVALID_EFFECT_EVIDENCE');
   if(observationRow){
    const live=rows.find(r=>r.key===ref.key),entry=live?.observations?.find(e=>e.sha256===ref.sha256);
    if(!same(live,observationRow)||entry?.original.local_state!==c.local_state||!same(entry.original.failure,c.failure))fail('INVALID_EFFECT_EVIDENCE');
    if(release)validateCleanupSnapshot(live,op,applied);
    else if(!same(live.input?.original,applied.original)||live.input?.purpose!=='IG01_INITIAL_RESOURCES'||!same(live.input?.issued,applied))fail('INVALID_EFFECT_EVIDENCE');
   }
   // Completion is transport/journal completion only. No local statement is
   // promoted to verified effect, release, session RUNNING or durable closure.
   const response=this.controlResponse(op,c);
   if(!valid(response,'ig01_candidate_control_response'))fail('INVALID_CURRENT_RESPONSE');
   const sequence=Math.max(0,...rows.filter(r=>r.record_kind==='A1_IG01_CONTROL_JOURNAL'&&r.original_key.startsWith('a1:operation:'+op.original.binding_id+':')).map(r=>r.completion_sequence??0))+1;
   if(!Number.isSafeInteger(sequence))fail('STORE_CAPACITY');
   Object.assign(j,{phase:'COMPLETED',completion_original:structuredClone(c),completion_sha256:completionHash,completion_sequence:sequence,first_response:structuredClone(response)});this.journalExact(j,op);md.put(j);
   const fifo=[...rows.filter(r=>r.record_kind==='A1_IG01_CONTROL_JOURNAL'&&r.key!==jk&&r.original_key.startsWith('a1:operation:'+op.original.binding_id+':')&&r.first_response),j].sort((x,y)=>x.completion_sequence-y.completion_sequence);
   while(fifo.length>64){const evicted=fifo.shift();evicted.first_response=null;evicted.phase='RESULT_EVICTED';md.put(evicted);}
   return this.response(m,b,this.journalView(j));
  });
 }
}
