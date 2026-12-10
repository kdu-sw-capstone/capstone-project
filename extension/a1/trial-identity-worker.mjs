// DRAFT_NOT_ADOPTED: existing Root-owned scripting+metadata paths, no new transport.
import {proof} from './domain.mjs';
import {digest,same} from './contract.mjs';
export function installIdentityTrial(core){
 const slots=new Map();let pending=null,terminalRequested=false;const diagnostics=[];
 const issue=(code)=>{if(diagnostics.length<32)diagnostics.push(code);};
 async function call(b,method,q){let timer;try{
  const result=await Promise.race([core.chrome.scripting.executeScript({target:{tabId:b.scope.tab_id,documentIds:[b.scope.document_id]},world:'ISOLATED',
   func:async(method,q)=>{const entry=globalThis.__focurveA1Content?.identityObservation;if(!entry||typeof entry[method]!=='function')return {status:'UNOBSERVABLE',reason:'ENTRY_UNAVAILABLE',authorityGranted:false};return entry[method](q);},args:[method,q]}),
   new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('IDENTITY_OBSERVATION_RETURN_UNCONFIRMED')),1500);})]);
  if(!Array.isArray(result)||result.length!==1||result[0].documentId!==b.scope.document_id||Object.hasOwn(result[0],'error'))throw Error('IDENTITY_OBSERVATION_DOCUMENT_MISMATCH');
  return result[0].result;
 }finally{clearTimeout(timer);}}
 async function persist(slot,payload,phase='CAPTURE'){
  if(!payload||payload.authorityGranted!==false||!['COMPUTED_DOM_CANDIDATE','UNOBSERVABLE'].includes(payload.status)||payload.nonce!==slot.request.nonce||payload.baselineEvidenceId!==slot.baselineEvidenceId)throw Error('IDENTITY_OBSERVATION_RESULT_MISMATCH');
  const b=slot.binding,s=b.scope,row={key:'guest:identity-observation:'+s.session_id+':'+s.binding_id+(phase==='CLEANUP'?':cleanup':''),contract:'CONTENT_IDENTITY_OBSERVATION_DRAFT_1',phase,authority_granted:false,
   session_id:s.session_id,owner_key:s.owner_context,executor_id:s.executor_id,binding_id:s.binding_id,document_id:s.document_id,content_instance_id:s.content_instance_id,
   registration_epoch:b.registration_epoch,owner_fence_epoch:slot.fence,baseline_operation_id:slot.request.operation_id,baseline_response_sha256:slot.request.responseHash,payload:structuredClone(payload)};
  if(new TextEncoder().encode(JSON.stringify(row)).length>65536)throw Error('IDENTITY_OBSERVATION_EXPORT_CAPACITY');
  return core.store.atomic((tx,done,reject)=>{const md=tx.objectStore('metadata'),query=md.getAll();query.onsuccess=()=>{try{const rows=query.result,actual=rows.find(x=>x.key===b.key),fence=rows.find(x=>x.key==='a1:owner-fence'),current=rows.find(x=>x.key==='current'),a=rows.find(x=>x.key==='a1:aggregate:'+s.session_id);
   if(!actual||!same(actual.scope,s)||actual.registration_epoch!==b.registration_epoch||actual.channel_credential!==b.channel_credential||!fence||fence.transitioning||fence.epoch!==slot.fence||fence.owner_context!==s.owner_context||current?.session_id!==s.session_id||current.owner_key!==s.owner_context||!a||a.owner_context!==s.owner_context||a.executor_id!==s.executor_id)throw Error('IDENTITY_OBSERVATION_OWNER_CHANGED');
   if(rows.some(x=>x.key===row.key)){done(false);return;}md.add(row);done(true);
  }catch(e){reject(e);}};});
 }
 async function sync(terminal=false){
  let bundle;try{bundle=await core.bundle();}catch{issue('IDENTITY_OBSERVATION_CURRENT_UNCONFIRMED');}if(!bundle||bundle.a.intent==='END'||!['RUNNING','NATIVE_VERIFYING','EFFECT_VERIFYING'].includes(bundle.a.session_status))terminal=true;
  for(const slot of slots.values()){if(slot.persisted&&(!terminal||!slot.needsCleanup||slot.finalCleanupRecorded))continue;try{
   let value=await call(slot.binding,'take',{...slot.request,terminal});if(value?.status==='PENDING')continue;
   if(value?.cleanupPending===true){await call(slot.binding,'cleanup',slot.request);value=await call(slot.binding,'take',{...slot.request,terminal});}
   slot.needsCleanup=value?.cleanupPending!==false;
   if(slot.persisted){if(await persist(slot,value,'CLEANUP'))slot.finalCleanupRecorded=true;}
   else if(await persist(slot,value))slot.persisted=true;
  }catch(e){issue(e.message);}}
  if(!bundle)return;
  if(terminal||bundle.a.session_status!=='RUNNING'||bundle.a.intent==='END')return;
  for(const b of bundle.bindings){if(slots.has(b.scope.binding_id)||!proof(b)||b.evidence_generation!==bundle.a.generation)continue;if(slots.size>=32){issue('IDENTITY_OBSERVATION_SLOT_CAPACITY');break;}
   const verified=core.verifiedApplies?.get(b.scope.binding_id);if(!verified||verified.session!==bundle.a.session_id||!['APPLIED','COVERED'].includes(verified.operation?.result))continue;
   const op=await core.store.read('a1:operation:'+b.scope.binding_id+':'+verified.operation.operation_id);
   if(!op||op.phase!=='COMPLETED'||op.fingerprint!==verified.fingerprint||op.command?.payload?.operation!=='APPLY'||op.first_response?.status!=='OK'||!same(op.first_response.data.scope,b.scope))continue;
   const request={scope:structuredClone(b.scope),registration_id:b.registration_id,registration_epoch:b.registration_epoch,channel_credential:b.channel_credential,
    operation_id:verified.operation.operation_id,responseHash:await digest(op.first_response),baselineKind:'ROOT_VERIFIED_STORED_APPLY',nonce:crypto.randomUUID()};
   if(await core.store.read('guest:identity-observation:'+b.scope.session_id+':'+b.scope.binding_id))continue;
   const slot={binding:structuredClone(b),request,fence:bundle.ownerFenceEpoch,persisted:false,needsCleanup:true,baselineEvidenceId:await digest({scope:b.scope,registration_epoch:b.registration_epoch,operation_id:request.operation_id,responseHash:request.responseHash,nonce:request.nonce})};slots.set(b.scope.binding_id,slot);
   try{const fresh=await core.bundle();if(!fresh||fresh.a.session_id!==bundle.a.session_id||fresh.a.generation!==bundle.a.generation||fresh.ownerFenceEpoch!==slot.fence||fresh.a.session_status!=='RUNNING'||fresh.a.intent==='END')throw Error('IDENTITY_OBSERVATION_BASELINE_CHANGED');
    const current=fresh.bindings.find(x=>x.scope.binding_id===b.scope.binding_id);if(!current||!same(current.scope,b.scope)||current.registration_epoch!==b.registration_epoch||current.channel_credential!==b.channel_credential||!proof(current))throw Error('IDENTITY_OBSERVATION_BASELINE_CHANGED');
    const result=await call(b,'arm',request);if(result?.status!=='ARMED'||result.nonce!==request.nonce||result.baselineEvidenceId!==slot.baselineEvidenceId)throw Error('IDENTITY_OBSERVATION_BASELINE_UNOBSERVABLE');
   }catch(e){issue(e.message);}
  }
 }
 const tick=core.tick.bind(core);core.tick=(...args)=>{const result=tick(...args);result.then(()=>schedule(false),()=>schedule(true));return result;};
 function schedule(terminal){terminalRequested ||= terminal===true;if(pending)return pending;const work=async()=>{do{const stop=terminalRequested;terminalRequested=false;await sync(stop);}while(terminalRequested);};pending=work().catch(e=>issue(e.message)).finally(()=>{pending=null;});return pending;}
 return Object.freeze({sync:schedule,diagnostics:()=>[...diagnostics]});
}
