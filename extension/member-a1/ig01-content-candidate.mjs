import {valid,same,digest,workerSender,VERSION} from './contract.mjs';
import {error} from './domain.mjs';
import {freezeCopy} from '../content/local-evidence.mjs';
import {ClaimLedger} from '../content/claim-ledger.mjs';
import {Ig01MediaReservationProvider} from '../integration/ig01/media-reservation-provider.mjs';
import {startIg01StoriesMedia} from '../integration/ig01/media-root.mjs';
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const strict=x=>{if(x!==true){try{if(x&&typeof x.then==='function')Promise.resolve(x).then(()=>{},()=>{});}catch{}return false;}return true;};
const raw=m=>{const copy=structuredClone(m);delete copy.request_id;return copy;};
// UNADOPTED IG01_A1_DRAFT_1 consumer. Explicit injected branch only: no listener,
// bootstrap relaxation, issuer, IPC of runtime/store objects, or cache synthesis.
export class Ig01CandidateContent {
 #config;#configOriginal;#runtime;#document;#local;#closed=false;#epoch=0;#admitted=new WeakSet();#tail=Promise.resolve();#pending=0;#records=new Map();#timeout;
 constructor(config,runtime,document,{local={},timeoutMs=5000}={}){
  if(!valid(config?.scope,'ig01_candidate_scope')||!valid(config?.projection,'ig01_candidate_projection')
    ||!['owner_binding_id','registration_id','registration_epoch','cleanup_authorization_id'].every(k=>UUID.test(config[k]))
    ||typeof config.rule_id!=='string'||!config.rule_id||!/^[a-f0-9]{64}$/.test(config.channel_credential)
    ||!Number.isSafeInteger(timeoutMs)||timeoutMs<=0)throw Error('INVALID_SCHEMA');
  this.#configOriginal=config;this.#config=freezeCopy(config);this.#runtime=runtime;this.#document=document;this.#local={...local};this.#timeout=timeoutMs;
 }
 matches(config,runtime,document){return same(config,this.#config)&&runtime===this.#runtime&&document===this.#document;}
 #bindingStable(binding){return !binding||(binding.source.core===binding.core&&binding.source.t===binding.t&&binding.source.ledger===binding.ledger
   &&binding.source.document===binding.document&&binding.source.initial_id===binding.initial_id&&binding.source.claim===binding.claim
   &&same(binding.source.original,binding.original)&&same(binding.source.resources,binding.resources));}
 #current(command,binding=null,{oldDuty=false}={}){try{
   oldDuty||=command.payload.operation==='RELEASE';
   const current=oldDuty?(this.#local.oldDutyCurrentSync??this.#local.currentSync):this.#local.currentSync;
   return (oldDuty||!this.#closed)&&this.#document.defaultView?.document===this.#document&&this.#bindingStable(binding)
    &&same(this.#configOriginal,this.#config)&&strict(current?.({command,config:this.#config,document:this.#document,binding,oldDuty}))
    &&(oldDuty||!this.#closed)&&same(this.#configOriginal,this.#config)&&this.#bindingStable(binding)&&this.#document.defaultView?.document===this.#document;
  }catch{return false;}}
 scope(command){const p=command.payload,c=this.#config;
  if(!valid(command,'ig01_candidate_control')||!same(p.scope,c.scope)||command.owner_context!==c.scope.owner_context||p.cleanup_authorization_id!==c.cleanup_authorization_id
    ||p.operation==='APPLY'&&(!same(p.projection,c.projection)||p.rule_id!==c.rule_id)
    ||p.operation==='RELEASE'&&p.applied_binding_id!==c.scope.binding_id)throw Error('SCOPE_MISMATCH');
 }
 #message(operationId,action,extra){const c=this.#config;return freezeCopy({request_id:crypto.randomUUID(),type:'D06_MEMBER_A1_STORAGE',owner_context:c.scope.owner_context,
   payload:{protocol_version:VERSION,candidate_revision:'IG01_A1_DRAFT_1',scope:c.scope,registration_id:c.registration_id,registration_epoch:c.registration_epoch,
     channel_credential:c.channel_credential,operation_id:operationId,action,...extra}});}
 async rpc(command,action,extra,{oldDuty=false}={}){
  if(!this.#current(command,null,{oldDuty}))throw Error('REVALIDATION_REQUIRED');
  const request=this.#message(command.payload.operation_id,action,extra);
  const cleanup=extra.selector==='IG01_CLEANUP'||extra.change?.kind==='IG01_CLEANUP_OBSERVATION';
  if(cleanup&&command.payload.operation!=='RELEASE')throw Error('SCOPE_MISMATCH');
  if(!valid(request,cleanup?'ig01_cleanup_storage':'ig01_candidate_storage'))throw Error('INVALID_SCHEMA');
  let timer,response;
  try{response=await Promise.race([this.#runtime.sendMessage(structuredClone(request)),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('STORE_UNCONFIRMED')),this.#timeout);})]);}
  catch{throw Error('STORE_UNCONFIRMED');}finally{clearTimeout(timer);}
  // No A1Client read_result/write_result fallback or retry under a new identity.
  if(!this.#current(command,null,{oldDuty}))throw Error('REVALIDATION_REQUIRED');
  if(!valid(response,response?.status==='ERROR'?'error':cleanup?'ig01_cleanup_result':'ig01_candidate_result')||response.request_id!==request.request_id)throw Error('INVALID_CURRENT_RESPONSE');
  if(response.status==='ERROR')throw Error(response.error.code);
  const d=response.data,c=this.#config;
  if(d.candidate_revision!=='IG01_A1_DRAFT_1'||d.registration_id!==c.registration_id||d.registration_epoch!==c.registration_epoch
    ||d.action!==action||d.write_id!==(request.payload.write_id??null)||d.view.operation_id!==command.payload.operation_id)throw Error('SCOPE_MISMATCH');
  return freezeCopy(d.view);
 }
 async #original(command){
  const view=await this.rpc(command,'READ',{selector:'IG01_ORIGINAL'}),p=command.payload;
  if(view.view!=='IG01_ORIGINAL'||!valid(view.original,'ig01_candidate_original')||!same(raw(view.command),raw(command))
    ||!same(view.original.scope,p.scope)||view.original.binding_id!==p.scope.binding_id||view.original.owner_binding_id!==this.#config.owner_binding_id
    ||view.original.operation_id!==p.operation_id||p.operation==='APPLY'&&(view.original.profile_sha256!==this.#config.projection.profile_sha256
    ||view.original.semantic_sha256!==this.#config.projection.semantic_sha256))throw Error('SCOPE_MISMATCH');
  const [commandHash,originalHash]=await Promise.all([digest(raw(view.command)),digest(view.original)]);
  if(commandHash!==view.command_sha256||originalHash!==view.original_sha256||!this.#current(command))throw Error('REVALIDATION_REQUIRED');
  return view;
 }
 handle(message,sender){
  if(!valid(message,'ig01_candidate_control'))return Promise.resolve(error(message?.request_id??crypto.randomUUID(),'INVALID_SCHEMA'));
  if(!workerSender(sender,this.#runtime))return Promise.resolve(error(message.request_id,'UNAUTHORIZED_SENDER'));
  if(this.#pending>=32)return Promise.resolve(error(message.request_id,'STORE_CAPACITY'));
  const command=freezeCopy(message);this.#admitted.add(command);this.#pending++;
  const work=this.#tail.then(()=>this.perform(command));this.#tail=work.catch(()=>{});
  return work.catch(e=>error(command.request_id,e.message)).finally(()=>{this.#pending--;});
 }
 async perform(command){
  if(!this.#admitted.has(command))throw Error('UNAUTHORIZED_SENDER');this.#admitted.delete(command);
  this.scope(command);
  const operationId=command.payload.operation_id,old=this.#records.get(operationId),replay={oldDuty:!!old};
  if(!this.#current(command,null,replay))throw Error('REVALIDATION_REQUIRED');
  const fingerprint=await digest(raw(command));
  if(!this.#current(command,null,replay))throw Error('REVALIDATION_REQUIRED');
  if(old){if(old.fingerprint!==fingerprint)throw Error('OPERATION_CONFLICT');try{return this.#reply(await this.#journal(command),old,command);}catch(e){return error(command.request_id,e.message);}}
  if(this.#records.size>=256)throw Error('STORE_CAPACITY');
  const record={fingerprint,epoch:this.#epoch,state:'LOOKUP',binding:null,bindingQualified:false,root:null,view:null,beginConfirmed:false,completionAttempted:false,failure:null,completion:null};this.#records.set(operationId,record);
  try{
   record.view=await this.#original(command);
   let journal;
   try{journal=await this.#journal(command);}catch(e){
    // This revision returns STORE_UNCONFIRMED even when no journal exists.
    // Do not infer absence. A new local record may try ONE fresh BEGIN intent;
    // Core's begin_fingerprint/write_id conflict guard denies an older IN_FLIGHT
    // attempt. An uncertain BEGIN never reaches Root, including after restart.
    if(e.message!=='STORE_UNCONFIRMED')throw e;
   }
   if(journal)return this.#reply(journal,record,command);
   record.beginWriteId=crypto.randomUUID();record.state='BEGIN_PENDING';
   try{journal=await this.rpc(command,'COMMIT',{write_id:record.beginWriteId,change:{kind:'IG01_BEGIN_OPERATION'}});}
   catch(e){try{return this.#reply(await this.#journal(command),record,command);}catch{throw e;}}
   if(journal.phase==='COMPLETED')return this.#reply(journal,record,command);
   if(journal.view!=='IG01_CONTROL_JOURNAL'||journal.phase!=='IN_FLIGHT'||journal.first_response!==null)throw Error('STORE_UNCONFIRMED');
   record.beginConfirmed=true;record.beginView=journal;record.state='BEGIN_CONFIRMED';
   const c=command.payload.operation==='RELEASE'?await this.#releaseOwned(command,record):await this.#applyOwned(command,record);
   record.completion=freezeCopy({kind:'IG01_COMPLETE_OPERATION',...c});
   return await this.#complete(command,record);
  }catch(e){
   const failedPhase=record.state;
   record.failure??=freezeCopy(error(record.view?.command.request_id??command.request_id,e.message));
   record.state='UNCONFIRMED';this.#retire(record);
   if(record.beginConfirmed&&!record.completionAttempted){
    let ref=null;
    if(failedPhase==='STARTING_LOCAL'&&record.bindingQualified&&!record.initialObservation){
     try{ref=await this.#freshInitialObservation(record,freezeCopy({local_state:'PARTIAL_FAILURE',failure:record.failure}));}catch{}
    }
    record.completion=freezeCopy({kind:'IG01_COMPLETE_OPERATION',local_state:'PARTIAL_FAILURE',observation_ref:ref,failure:record.failure});
    try{return await this.#complete(command,record);}catch{}
   }
   return {...structuredClone(record.failure),request_id:command.request_id};
  }
 }
 async #applyOwned(command,record){
   const source=await this.#local.resolveDocumentLocal?.({command,view:record.view,document:this.#document,config:this.#config});
   const binding=source?Object.freeze({source,core:source.core,t:source.t,ledger:source.ledger,document:source.document,
     original:freezeCopy(source.original),resources:freezeCopy(source.resources),initial_id:source.initial_id,claim:source.claim,options:Object.freeze({...source.options})}):null;
   record.binding=binding;
   if(record.epoch!==this.#epoch||!this.#current(command,binding))throw Error('REVALIDATION_REQUIRED');
   // A plain RPC result cannot carry these actual same-realm objects. Only a
   // separately qualified original-owning document-local source may provide them.
   if(!(binding?.core instanceof Ig01MediaReservationProvider)||!(binding?.ledger instanceof ClaimLedger)||binding.document!==this.#document
     ||!same(binding.original,record.view.original)||!UUID.test(binding.initial_id)||typeof binding.claim!=='string'
     ||!binding.claim.startsWith(JSON.stringify([binding.original.owner_binding_id,binding.original.binding_id,'IG-01'])+':'))throw Error('REVALIDATION_REQUIRED');
   const captured=binding.core.source.capture?.(binding.t);
   if(captured&&typeof captured.then==='function'){strict(captured);throw Error('REVALIDATION_REQUIRED');}
   const issued=captured?.issued;
   if(!issued||issued.key!=='a1:operation:'+binding.original.binding_id+':'+command.payload.operation_id||issued.record_kind!=='A1_IG01_CANDIDATE_OPERATION'
     ||!same(issued.original,record.view.original)||!same(raw(issued.command),raw(command))||!same(captured.original,record.view.original)
     ||issued.original_sha256!==record.view.original_sha256||issued.command_sha256!==record.view.command_sha256
     ||!strict(this.#local.verifyBindingSync?.(binding.source,{command,view:record.view,document:this.#document,begin_write_id:record.beginWriteId,begin_view:record.beginView}))||!this.#current(command,binding))throw Error('REVALIDATION_REQUIRED');
   record.state='STARTING_LOCAL';
   record.bindingQualified=true;
   record.root=await startIg01StoriesMedia({core:binding.core,t:binding.t,id:binding.initial_id,original:binding.original,resources:binding.resources,
     document:this.#document,ledger:binding.ledger,claim:binding.claim,options:binding.options??{}});
   if(record.epoch!==this.#epoch||!this.#current(command,binding))throw Error('REVALIDATION_REQUIRED');
   const observation=freezeCopy({local_state:'LISTENER_STARTED',failure:null});
   const ref=await this.#freshInitialObservation(record,observation);
   if(record.epoch!==this.#epoch||!this.#current(command,binding))throw Error('REVALIDATION_REQUIRED');
   return {local_state:'LISTENER_STARTED',observation_ref:ref,failure:null};
 }
 async #freshInitialObservation(record,observation){
  const b=record.binding,key='amvp:ig01-media-initial:'+b.initial_id;
  const before=await b.core.readDuty(b.t,key);
  if(before.observations.length!==0||before.input.purpose!=='IG01_INITIAL_RESOURCES'||!same(before.input.original,record.view.original))throw Error('STORE_UNCONFIRMED');
  record.initialObservation=observation;const expectedHash=await digest(observation);
  // The new observation is produced only AFTER this actual Root returned. An
  // old row is never substituted. A lost write reply may recover this same new
  // original through an authenticated read, not rewrite or backfill it.
  let returned;try{returned=await b.core.recordInitialObservation(b.t,observation);}catch{}
  const row=await b.core.readDuty(b.t,key),entry=row.observations.find(e=>e.sha256===expectedHash);
  if(!same(before.input,row.input)||row.input_sha256!==before.input_sha256||await digest(row.input)!==row.input_sha256
    ||!entry||!same(entry.original,observation)||await digest(entry.original)!==expectedHash||returned&&!same(returned,entry))throw Error('STORE_UNCONFIRMED');
  return freezeCopy({key,sha256:expectedHash});
 }
 async #releaseOwned(command,record){
  const applied=this.#records.get(command.payload.applied_operation_id);
  // No new lease, old initial-observation reuse or session reconstructed from
  // IPC. Cleanup is only the exact previously owned local Session.
  if(!applied?.root||!applied.bindingQualified||!same(applied.view.original.scope,record.view.original.scope)
    ||applied.view.original.profile_sha256!==record.view.original.profile_sha256)return {local_state:'UNCONFIRMED',observation_ref:null,failure:null};
  const context={command,view:record.view,appliedOriginal:applied.view.original,document:this.#document,session:applied.root.session};
  const current=()=>strict(this.#local.verifyCleanupSync?.(context))&&strict(this.#local.cleanupCurrentSync?.(context))
    &&record.epoch===this.#epoch&&this.#current(command,null,{oldDuty:true})&&this.#bindingStable(applied.binding);
  if(!current())return {local_state:'UNCONFIRMED',observation_ref:null,failure:null};
  this.#retire(applied); // Only original owned resources; no new session or lease.
  if(!current())return {local_state:'UNCONFIRMED',observation_ref:null,failure:null};
  record.releaseObservation=freezeCopy(applied.root.session.release());
  const failure=record.releaseObservation.restored===true?null:freezeCopy(error(record.view.command.request_id,'CLEANUP_REQUIRED'));
  const observation=freezeCopy({local_state:failure?'PARTIAL_FAILURE':'RELEASE_OBSERVED',failure,result:record.releaseObservation});
  record.cleanupObservation=observation;
  let ref=null;
  try{ref=await this.#storeCleanupObservation(command,record,applied,observation,current);}catch{}
  // No producer/grant/readback is success. Keep the exact local partial ERROR
  // even if its protected observation cannot yet be confirmed. Never rerun release.
  return {local_state:failure?'PARTIAL_FAILURE':ref?'RELEASE_OBSERVED':'UNCONFIRMED',observation_ref:ref,failure};
 }
 async #storeCleanupObservation(command,record,applied,observation,current){
  if(!current())throw Error('REVALIDATION_REQUIRED');
  const expectedHash=await digest(observation),appliedHash=await digest(applied.view.original),releaseHash=await digest(record.view.original);
  if(!current())throw Error('REVALIDATION_REQUIRED');
  const check=async view=>{
   if(view.view!=='IG01_CLEANUP_OBSERVATION'||view.operation_id!==command.payload.operation_id
    ||view.applied_operation_id!==command.payload.applied_operation_id||view.applied_original_sha256!==appliedHash
    ||view.release_original_sha256!==releaseHash||view.observation_ref.key!=='amvp:ig01-media-cleanup:'+record.view.original.binding_id+':'+command.payload.operation_id
    ||view.observation_ref.sha256!==expectedHash||!same(view.observation,observation)||await digest(view.observation)!==expectedHash
    ||!current())throw Error('INVALID_CURRENT_RESPONSE');
   return freezeCopy(view.observation_ref);
  };
  try{return await check(await this.rpc(command,'COMMIT',{write_id:crypto.randomUUID(),change:{kind:'IG01_CLEANUP_OBSERVATION',observation}},{oldDuty:true}));}
  catch{
   // Recover only the same already-produced original, never retry its effects or
   // replace it with an initial observation, new operation, or inferred success.
   return check(await this.rpc(command,'READ',{selector:'IG01_CLEANUP'},{oldDuty:true}));
  }
 }

 #journal(command){return this.rpc(command,'READ',{selector:'IG01_CONTROL'},{oldDuty:true});}
 #expected(record){const c=record.completion,o=record.view.original,m=record.view.command;
  return c.failure??{request_id:m.request_id,status:'OK',data:{protocol_version:VERSION,candidate_revision:'IG01_A1_DRAFT_1',family:'CONTROL',operation_id:o.operation_id,
   operation:m.payload.operation,scope:o.scope,generation:o.generation,result_state:'UNCONFIRMED',local_state:c.local_state,cleanup_pending:true,effect_verified:false,release_verified:false,observation_ref:c.observation_ref},error:null};}
 #reply(journal,record,command){
  if(journal.view!=='IG01_CONTROL_JOURNAL'||journal.phase!=='COMPLETED'||!journal.first_response)throw Error(journal.phase==='RESULT_EVICTED'?'OPERATION_RESULT_EVICTED':'STORE_UNCONFIRMED');
  const response=journal.first_response,o=record.view.original;
  if(!valid(response,'ig01_candidate_control_response')||response.request_id!==record.view.command.request_id
    ||response.status==='OK'&&(response.data.operation_id!==o.operation_id||response.data.operation!==command.payload.operation||!same(response.data.scope,o.scope)||response.data.generation!==o.generation)
    ||record.completion&&!same(response,this.#expected(record)))throw Error('INVALID_CURRENT_RESPONSE');
  record.first_response=freezeCopy(response);record.state='COMPLETED';
  return {...structuredClone(response),request_id:command.request_id};
 }
 async #complete(command,record){
  record.completionAttempted=true;record.state='COMPLETE_PENDING';
  const oldDuty=command.payload.operation==='RELEASE'||['PARTIAL_FAILURE','UNCONFIRMED'].includes(record.completion.local_state);
  try{return this.#reply(await this.rpc(command,'COMMIT',{write_id:crypto.randomUUID(),change:record.completion},{oldDuty}),record,command);}
  catch(e){try{return this.#reply(await this.#journal(command),record,command);}catch{throw e;}}
 }
 #retire(record){if(record.bindingQualified){try{record.binding.core.retire(record.binding.t);}catch{}}try{record.root?.session.stop();}catch{}}
 invalidate(){this.#closed=true;this.#epoch++;for(const record of this.#records.values())this.#retire(record);}
 dispose(){this.invalidate();if(this.#records.size)throw Error('CLEANUP_REQUIRED');}
 snapshot(){return freezeCopy({local_only:true,native_verified:false,retired:this.#closed,pending:this.#pending,
   cleanup_pending:this.#records.size>0,records:[...this.#records].map(([operation_id,r])=>({operation_id,state:r.state,local_root_bound:!!r.root,cleanup_pending:true}))});}
}
