// DRAFT_NOT_ADOPTED: isolated test receiver only. No policy/ACK/RELEASE authority.
import {observeIdentity} from './identity-observer.mjs';
import {connectIdentity} from './identity-connection.mjs';
import {digest,same} from './contract.mjs';
export function createContentIdentity(receiver){
 const document=receiver.document,config=receiver.config;let connection=null,binding=null,receipt=null,setupCleanup=null,used=false,unobservable=null,terminal=false,arming=false,cleanupState=null,cleanupAttempts=0,stopCleanupRequested=false;
 const matches=q=>q&&q.registration_id===config.registration_id&&q.registration_epoch===config.registration_epoch&&q.channel_credential===config.channel_credential&&same(q.scope,config.scope);
 const auth=q=>{if(!matches(q)||binding&&q.nonce!==binding.nonce)throw Error('IDENTITY_OBSERVATION_SCOPE_MISMATCH');};
 const projection=()=>{
  if(!receipt)return {status:used&&!unobservable?'PENDING':'UNOBSERVABLE',reason:unobservable??(used?'NO_STOP_RESULT':'BASELINE_NOT_ARMED'),nonce:binding?.nonce??null,baselineEvidenceId:binding?.baselineEvidenceId??null,cleanupPending:!!setupCleanup,authorityGranted:false};
  const r=receipt.result,first=r?.events?.find(e=>['BASELINE_OBJECT_VISIBLE','NONBASELINE_OBJECT_VISIBLE','MIXED'].includes(e.classification));
  return {status:receipt.status==='STOPPED_AT_SUPPLIED_FIRST_EXPOSURE'&&first?'COMPUTED_DOM_CANDIDATE':'UNOBSERVABLE',authorityGranted:false,
   nonce:binding.nonce,baselineEvidenceId:binding.baselineEvidenceId,cleanupPending:cleanupState?.cleanupPending??receipt.cleanupPending===true,initialCleanupPending:receipt.cleanupPending===true,cleanupAttempts,
   observation:r?{token:r.token,incomplete:r.incomplete,baselineCount:r.baselineCount,
    first:first?{n:first.n,kind:first.kind,wall:first.wall,mono:first.mono,classification:first.classification,oldCount:first.old.length,unseenCount:first.unseen.length,
      old:first.old.slice(0,8),unseen:first.unseen.slice(0,8),detailsTruncated:first.old.length>8||first.unseen.length>8}:null,
    limits:r.limits}:null};
 };
 async function arm(q){auth(q);if(terminal)return {status:'UNOBSERVABLE',reason:'TERMINATED_BEFORE_ARM',authorityGranted:false};if(used||arming)return {status:'ALREADY_USED',authorityGranted:false};arming=true;
 try{
  const response=receiver.identityApplyResponse;
  if(receiver.inactive||receiver.disposed||receiver.p1Attested!==true||!receiver.registered||!response||response.status!=='OK'||response.data.operation!=='APPLY'||
    response.data.operation_id!==q.operation_id||receiver.lastApply?.operation_id!==q.operation_id||!['APPLIED','COVERED'].includes(response.data.result_state)||
    q.baselineKind!=='ROOT_VERIFIED_STORED_APPLY'||typeof q.nonce!=='string'||!q.nonce||q.responseHash!==await digest(response))return {status:'UNOBSERVABLE',reason:'BASELINE_POLICY_PROOF_UNAVAILABLE',authorityGranted:false};
  if(terminal||receiver.inactive||receiver.disposed||receiver.identityApplyResponse!==response)return {status:'UNOBSERVABLE',reason:'BASELINE_CHANGED',authorityGranted:false};
  used=true;binding=Object.freeze({nonce:q.nonce,baselineEvidenceId:await digest({scope:config.scope,registration_epoch:config.registration_epoch,operation_id:q.operation_id,responseHash:q.responseHash,nonce:q.nonce})});
  if(terminal||receiver.inactive||receiver.disposed||receiver.identityApplyResponse!==response||!['APPLIED','COVERED'].includes(receiver.outcome().result_state)){unobservable='BASELINE_CHANGED';return projection();}
  let handle;
  try{connection=connectIdentity({document,observeIdentity:d=>(handle=observeIdentity(d)),subscribeFirstExposure:(d,notify)=>handle.subscribeFirstExposure(d,notify),
    confirmBaseline:d=>({document:d,restricted:true,evidenceId:binding.baselineEvidenceId}),
    saveOnce:async value=>{receipt=JSON.parse(JSON.stringify(value));}});
   return {status:'ARMED',nonce:binding.nonce,baselineEvidenceId:binding.baselineEvidenceId,authorityGranted:false};
  }catch(e){unobservable='OBSERVER_SETUP_FAILED';setupCleanup=typeof e?.retryCleanup==='function'?e.retryCleanup:null;return projection();}
 }finally{arming=false;}
 }
 async function take(q){auth(q);if(q.terminal===true){terminal=true;unobservable??='SCOPE_STOP';if(connection&&!receipt)await connection.stop({document,kind:'SCOPE_STOP'});}return projection();}
 function retry(){if(cleanupAttempts>=2)return cleanupState??{cleanupPending:!!setupCleanup,authorityGranted:false};cleanupAttempts++;try{const result=setupCleanup?setupCleanup():connection?connection.retryCleanup():{cleanupPending:false};if(result?.cleanupPending===false)setupCleanup=null;cleanupState={cleanupPending:result?.cleanupPending!==false,authorityGranted:false};}catch{cleanupState={cleanupPending:true,authorityGranted:false};}return cleanupState;}
 function stop(){terminal=true;unobservable??='SCOPE_STOP';if(stopCleanupRequested)return;stopCleanupRequested=true;if(connection&&!receipt)connection.stop({document,kind:'SCOPE_STOP'}).then(retry,()=>{});else retry();}
 function cleanup(q){auth(q);return retry();}
 return Object.freeze({arm,take,stop,cleanup});
}
