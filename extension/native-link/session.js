/* Product lifecycle UI only. Never sends a focus START/END or exposes a tool. */
'use strict';
addEventListener('DOMContentLoaded',()=>{
 const $=id=>document.getElementById(id),start=$('open-user-session'),stop=$('stop-user-session'),status=$('session-status'),link=$('session-dashboard'),popup=$('session-popup');
 const c=globalThis.FOCURVE_NATIVE_LINK_CONFIG;
 if(c?.userSessionEnabled!==true)return;
 $('user-session-section').hidden=false;
 start.hidden=false;let port,launchId,finished=false,pending=false,failed=false;
 let fenceRecorded=false;
 function unavailable(text){
  failed=true;start.disabled=true;stop.disabled=true;link.hidden=true;popup.hidden=true;status.textContent=text;
  // Invalidate only this launch's UI admission. Preserve session/auth/DNR data,
  // the original READY evidence on disk, and any newer launch's admission.
  if(!fenceRecorded&&/^[a-f0-9]{32}$/.test(launchId??'')&&globalThis.navigator?.locks){
   fenceRecorded=true;const lostLaunch=launchId;
   void navigator.locks.request('focurve-user-installation-admission',async()=>{
    const key='focurve_installation_ready_launch',before=await chrome.storage.local.get(key);
    if(before[key]!==lostLaunch)return;
    await chrome.storage.local.set({[key]:null,focurve_installation_channel_failure:{
     contract:'FOCURVE_CHANNEL_FAILURE_1',launchId:lostLaunch,previouslyReady:before[key],
     reason:'PRODUCT_CHANNEL_UNCONFIRMED',atUTC:new Date().toISOString()}});
   }).catch(()=>{/* UI remains failed; a failed fence write never confirms stop. */});
  }
 }
 if(c.contract!=='FOCURVE_NATIVE_LINK_CONFIG_1'||!Number.isFinite(Date.parse(c.notAfterUTC))||Date.now()+900000>=Date.parse(c.notAfterUTC)){
  start.disabled=true;status.textContent='정상 사용 승인 시간이 없거나 안전하게 종료할 시간이 부족합니다. 서비스를 시작하지 않았습니다.';
 }
 // A tab-scoped native port cannot survive closing the owning document.
 // Warn on accidental navigation; never turn a page close into STOP or END.
 addEventListener('beforeunload',event=>{
  if(!globalThis.FOCURVE_PRODUCT_LIFECYCLE_ACTIVE||finished)return;
  event.preventDefault();event.returnValue='';
 });
 const env={chrome,indexedDB,crypto,location,deployment:globalThis.FOCURVE_DEPLOYMENT,context:globalThis.FOCURVE_SAFETY_CONTEXT,core:R2LocalSafety,productLifecycle:true};
 const member=R2LocalSafety.create(env),guest=FocurveGuestSafety.create(env);

 // Isolated HOLD-only additive negative evidence; never CLEAR or lifecycle authority.
 function validNRTiming(t,session,transition,until){try{
 const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===[...k].sort().join(','),uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v),stamp=v=>Number.isSafeInteger(v)&&v>=0;
 if(!exact(t,['contract','session_id','transition_id','started_at','deadline_at','documents','operations','incomplete'])||t.contract!=='NR_PREPARATION_TIMING_1'||!uuid(t.session_id)||!uuid(t.transition_id)||t.session_id!==session||t.transition_id!==transition||!stamp(t.started_at)||t.started_at>until||!stamp(t.deadline_at)||t.deadline_at<=t.started_at||t.deadline_at-t.started_at>5000||typeof t.incomplete!=='boolean'||!Array.isArray(t.documents)||t.documents.length>5||!Array.isArray(t.operations)||t.operations.length>10)return false;
 const codes=[null,'REVALIDATION_REQUIRED','STORE_UNCONFIRMED','UNAUTHORIZED_SENDER','SCOPE_MISMATCH','OWNER_MISMATCH','GENERATION_CHANGED','INVALID_EFFECT_EVIDENCE','INVALID_CURRENT_RESPONSE','CLEANUP_REQUIRED','INACTIVE_SCOPE','STALE_AGGREGATE','END_WINS','OTHER'];
 for(const [rows,fields,times] of [[t.documents,['document_id','binding_id','prepare_at','reserve_at','reserved_at','bootstrap_at','bootstrapped_at','finished_at','code'],['prepare_at','reserve_at','reserved_at','bootstrap_at','bootstrapped_at','finished_at']],[t.operations,['document_id','binding_id','operation_id','request_id','operation','issue_at','issued_at','send_at','response_at','rejected_at','code'],['issue_at','issued_at','send_at','response_at','rejected_at']]])for(const r of rows){
  if(!exact(r,fields)||typeof r.document_id!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(r.document_id)||!uuid(r.binding_id)||!codes.includes(r.code))return false;
  if(Object.hasOwn(r,'operation_id')&&(!uuid(r.operation_id)||!uuid(r.request_id)||!['QUERY','APPLY'].includes(r.operation)))return false;
  let last=t.started_at;for(const key of times){const value=r[key];if(value===null)continue;if(!stamp(value)||value<last||value>until)return false;last=value;}
 }
 return new TextEncoder().encode(JSON.stringify(t)).length<=4096;
 }catch{return false;}}


 function validGuardContext(v,until){try{
  const fields=['stage','predicate','observed_at','generation','dp_phase','dp_started_at','dp_deadline_at','dp_boot_current','dp_profile_current','nr_phase','same_document','native_url_changed','authority_granted'],predicates={DOM_TRANSITION_GUARD:['DP_BOOT','DP_PROFILE','DP_DEADLINE','DP_WINDOW','DP_PRIOR_FAILURE'],DOM_NATIVE_REVALIDATION:['SAME_DOCUMENT_URL_CHANGE'],NATIVE_TRANSITION_GUARD:['NR_DEADLINE','NR_CLOCK','NR_BOOT','NR_ADMISSION_WINDOW','NR_RESPONSE_DEADLINE'],CORE_CLOCK_DRIFT:['CLOCK_DRIFT'],CORE_LAST_TRUSTED:['LAST_TRUSTED_AGE']};
  return !!v&&typeof v==='object'&&!Array.isArray(v)&&Object.values(Object.getOwnPropertyDescriptors(v)).every(d=>Object.hasOwn(d,'value'))&&Object.keys(v).sort().join(',')===fields.sort().join(',')&&Object.hasOwn(predicates,v.stage)&&predicates[v.stage].includes(v.predicate)&&Number.isSafeInteger(v.observed_at)&&v.observed_at>=0&&v.observed_at<=until&&Number.isSafeInteger(v.generation)&&v.generation>0&&[null,'VERIFYING','READY','CONFIRMED','CANCELLED','OTHER'].includes(v.dp_phase)&&['dp_started_at','dp_deadline_at'].every(k=>v[k]===null||Number.isSafeInteger(v[k])&&v[k]>=0)&&['dp_boot_current','dp_profile_current','same_document','native_url_changed'].every(k=>v[k]===null||typeof v[k]==='boolean')&&[null,'VERIFYING','FRESH_ATTEST','FRESH_APPLY','SERVER_WAIT','CONFIRMED','FAILED','OTHER'].includes(v.nr_phase)&&v.authority_granted===false&&new TextEncoder().encode(JSON.stringify(v)).length<=768;
 }catch{return false;}}
 function validFailureExecutionProjection(e,until){try{
  const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===[...k].sort().join(','),hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v),stamp=v=>Number.isSafeInteger(v)&&v>=0&&v<=until;
 const validDeferContext=v=>exact(v,['branch','dom_phase','dom_started_at','dom_deadline_at','dom_boot_current','dom_profile_current','nr_pending','nr_first_failure'])&&['NO_PENDING_TRANSITION','DOM_CHECK_REJECTED'].includes(v.branch)&&[null,'VERIFYING','READY','CONFIRMED','CANCELLED','OTHER'].includes(v.dom_phase)&&['dom_started_at','dom_deadline_at'].every(k=>v[k]===null||Number.isSafeInteger(v[k])&&v[k]>=0)&&['dom_boot_current','dom_profile_current'].every(k=>v[k]===null||typeof v[k]==='boolean')&&typeof v.nr_pending==='boolean'&&typeof v.nr_first_failure==='boolean';
 const validBootstrapContext=v=>exact(v,['transport','schema_sha256','rejected_fields'])&&['VALIDATION','RETURN_ERROR','PROMISE_REJECTION','RESULT_MISSING'].includes(v.transport)&&(v.schema_sha256===null||typeof v.schema_sha256==='string'&&/^[a-f0-9]{64}$/.test(v.schema_sha256))&&Array.isArray(v.rejected_fields)&&v.rejected_fields.length<=12&&new Set(v.rejected_fields).size===v.rejected_fields.length&&v.rejected_fields.every(k=>["bootstrap_kind","protocol_version","scope","registration_id","registration_epoch","channel_credential","projection","rule_id","cleanup_authorization_id","segmented_ledger","$object","$extra"].includes(k));
  if(!exact(e,['contract','hashScheme','errorCode','boundary','atEpochMs','expectedGeneration','actualGeneration','domTransitionSHA256','actualDomTransitionSHA256','changedFields','operations',...(Object.hasOwn(e,'deferContext')?['deferContext']:[]),...(Object.hasOwn(e,'bootstrapContext')?['bootstrapContext']:[])])||Object.hasOwn(e,'bootstrapContext')&&(!validBootstrapContext(e.bootstrapContext)||e.boundary!=='BOOTSTRAP_INSTANCE_MATCH')||Object.hasOwn(e,'deferContext')&&(!validDeferContext(e.deferContext)||e.boundary!=='CORE_QUERY_DEFER')||e.contract!=='FAILURE_EXECUTION_PROJECTION_1'||e.hashScheme!=='FOCURVE_SHORTS_REF_1'||!['OTHER','UNAUTHORIZED_SENDER','SCOPE_MISMATCH','OWNER_MISMATCH','GENERATION_CHANGED','REVALIDATION_REQUIRED','STORE_UNCONFIRMED','STORE_CAS_CONFLICT','INVALID_CURRENT_RESPONSE','INVALID_EFFECT_EVIDENCE','INACTIVE_SCOPE','CLEANUP_REQUIRED','END_WINS'].includes(e.errorCode)||!['BOOTSTRAP_RESULT_COUNT','BOOTSTRAP_DOCUMENT_MATCH','BOOTSTRAP_INSTANCE_MATCH','DISPATCH_ISSUE','DISPATCH_SEND','DISPATCH_VALIDATE','DOM_FINISH_CAS','DOM_FINISH_GUARD','CORE_AGGREGATE_CAS','CORE_REQUIRED_BINDING','CORE_NATIVE_PROOF','CORE_CENSUS_COMPARE','CORE_VERIFY_NATIVE','CORE_QUERY_DEFER'].includes(e.boundary)||!stamp(e.atEpochMs)||!Number.isSafeInteger(e.expectedGeneration)||e.expectedGeneration<1||e.actualGeneration!==null&&(!Number.isSafeInteger(e.actualGeneration)||e.actualGeneration<1)||e.domTransitionSHA256!==null&&!hash(e.domTransitionSHA256)||e.actualDomTransitionSHA256!==null&&!hash(e.actualDomTransitionSHA256)||!Array.isArray(e.changedFields)||e.changedFields.length>4||e.changedFields.some(k=>!['record_version','generation','session_revision','desired_revision'].includes(k))||!Array.isArray(e.operations)||e.operations.length>5)return false;
  for(const o of e.operations)if(!exact(o,['nrOperationIndex','documentSHA256','bindingSHA256','operationSHA256','controlRequestSHA256','operation','result','verifiedAt','planVersion','currentPlanVersion'])||o.nrOperationIndex!==null&&(!Number.isSafeInteger(o.nrOperationIndex)||o.nrOperationIndex<1||o.nrOperationIndex>10)||!hash(o.documentSHA256)||!hash(o.bindingSHA256)||o.operationSHA256!==null&&!hash(o.operationSHA256)||o.controlRequestSHA256!==null&&!hash(o.controlRequestSHA256)||!['QUERY','APPLY','RELEASE'].includes(o.operation)||![null,'APPLIED','COVERED','NOT_APPLICABLE','RELEASED','UNCONFIRMED'].includes(o.result)||(o.verifiedAt===null)!==(o.result===null)||o.verifiedAt!==null&&!stamp(o.verifiedAt)||['planVersion','currentPlanVersion'].some(k=>o[k]!==null&&(!Number.isSafeInteger(o[k])||o[k]<1)))return false;
  return new TextEncoder().encode(JSON.stringify(e)).length<=3072;
 }catch{return false;}}
 function holdProjection(result){try{
  // Snapshot only selected data properties. Accessors/toJSON/functions never
  // participate in validation or serialization; reject optional evidence instead.
  let nodes=0;
  const dataOnly=(value,depth=0)=>{
   if(++nodes>512||depth>8)throw Error('OPTIONAL_PROJECTION_REJECTED');
   if(value===null||['string','number','boolean'].includes(typeof value))return value;
   if(typeof value!=='object')throw Error('OPTIONAL_PROJECTION_REJECTED');
   const descriptors=Object.getOwnPropertyDescriptors(value),keys=Object.keys(descriptors).filter(k=>k!=='length'||!Array.isArray(value));
   if(keys.length>64||keys.some(k=>!Object.hasOwn(descriptors[k],'value')))throw Error('OPTIONAL_PROJECTION_REJECTED');
   if(Array.isArray(value)){
    if(value.length>64||keys.some((k,i)=>k!==String(i)))throw Error('OPTIONAL_PROJECTION_REJECTED');
    return keys.map(k=>dataOnly(descriptors[k].value,depth+1));
   }
   const copy=Object.create(null);for(const key of keys)copy[key]=dataOnly(descriptors[key].value,depth+1);return copy;
  };
  const selected=Object.create(null),top=Object.getOwnPropertyDescriptors(result);
  for(const key of ['contract','gate','identity','coverage','firstFailure']){
   if(!top[key]||!Object.hasOwn(top[key],'value'))return null;
   if(key!=='firstFailure'){selected[key]=dataOnly(top[key].value);continue;}
   const descriptors=Object.getOwnPropertyDescriptors(top[key].value),base=Object.create(null);
   for(const name of Object.keys(descriptors)){if(['nrTiming','nrTimingStatus','failureExecution','failureExecutionStatus','guardContext','guardContextStatus'].includes(name))continue;if(!Object.hasOwn(descriptors[name],'value'))return null;base[name]=dataOnly(descriptors[name].value);}
   if(descriptors.guardContext){try{if(!Object.hasOwn(descriptors.guardContext,'value'))throw Error('OPTIONAL_GUARD');base.guardContext=dataOnly(descriptors.guardContext.value);}catch{base.guardContextStatus='INVALID_OPTIONAL_GUARD';}}
   if(!base.guardContextStatus&&descriptors.guardContextStatus){try{if(!Object.hasOwn(descriptors.guardContextStatus,'value'))throw Error('OPTIONAL_GUARD');base.guardContextStatus=dataOnly(descriptors.guardContextStatus.value);}catch{base.guardContextStatus='INVALID_OPTIONAL_GUARD';}}
   if(descriptors.nrTiming){try{if(!Object.hasOwn(descriptors.nrTiming,'value'))throw Error('OPTIONAL_TIMING');base.nrTiming=dataOnly(descriptors.nrTiming.value);}catch{base.nrTimingStatus='INVALID_OPTIONAL_TIMING';}}
   if(!base.nrTimingStatus&&descriptors.nrTimingStatus){try{if(!Object.hasOwn(descriptors.nrTimingStatus,'value'))throw Error('OPTIONAL_TIMING');base.nrTimingStatus=dataOnly(descriptors.nrTimingStatus.value);}catch{base.nrTimingStatus='INVALID_OPTIONAL_TIMING';}}
   if(descriptors.failureExecution){try{if(!Object.hasOwn(descriptors.failureExecution,'value'))throw Error('OPTIONAL_EXECUTION');base.failureExecution=dataOnly(descriptors.failureExecution.value);}catch{base.failureExecutionStatus='INVALID';}}
   if(descriptors.failureExecutionStatus){try{if(!Object.hasOwn(descriptors.failureExecutionStatus,'value'))throw Error('OPTIONAL_EXECUTION');if(!base.failureExecutionStatus)base.failureExecutionStatus=dataOnly(descriptors.failureExecutionStatus.value);}catch{delete base.failureExecution;base.failureExecutionStatus='INVALID';}}
   selected[key]=base;
  }
  result=selected;
  if(!result||!['R3_LOCAL_SAFETY_2','R4_GUEST_LOCAL_SAFETY_1'].includes(result.contract)||!['CLEAR_LOCAL_ONLY','BLOCKED','UNKNOWN'].includes(result.gate))return null;
  const ident=result.identity,cov=result.coverage,first=result.firstFailure;
  const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===[...keys].sort().join(',');
  if(!exact(ident,['document','deployment','installation','profile'])||Object.values(ident).some(v=>v!==true)||!exact(cov,['requiredDatabases','observedDatabases','schemaVersion','doubleReadStable','atomicAcrossDatabases']))return null;
  const required=result.contract==='R4_GUEST_LOCAL_SAFETY_1'?3:5;
  if(cov.requiredDatabases!==required||!Number.isSafeInteger(cov.observedDatabases)||cov.observedDatabases<required||cov.observedDatabases>128||cov.schemaVersion!==1||cov.doubleReadStable!==true||cov.atomicAcrossDatabases!==false)return null;
  const requiredKeys=['status','sessionId','requestId','generation','transitionId','observedAtEpochMs','code','stage','rejectedFields','authorityGranted','historicalEvidenceReconstructed'],optional=['storageRejection','storageRejectionJoin','waitStage','waitStartedAt','waitFinishedAt','transitionPhase','nrTiming','nrTimingStatus','failureExecution','failureExecutionStatus','guardContext','guardContextStatus'];
  if(!first||first.status!=='STORED_FIRST_FAILURE'||requiredKeys.some(k=>!Object.hasOwn(first,k))||Object.keys(first).some(k=>![...requiredKeys,...optional].includes(k)))return null;
  const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v),integer=v=>Number.isSafeInteger(v)&&v>=0;
  if(!uuid(first.sessionId)||!uuid(first.requestId)||first.transitionId!==null&&!uuid(first.transitionId)||!integer(first.generation)||first.generation<1||!integer(first.observedAtEpochMs)||first.observedAtEpochMs>Date.now()||first.authorityGranted!==false||first.historicalEvidenceReconstructed!==false)return null;
  if(!["BFCACHE", "RESPONSE_UNCONFIRMED", "TAB_REMOVED", "INACTIVE_SCOPE", "MEMBER_COMMAND_REJECTED", "UNSUPPORTED_POLICY", "REVALIDATION_REQUIRED", "CLEANUP_CAPACITY", "CLEANUP_REQUIRED", "STORE_UNCONFIRMED", "OWNER_MISMATCH", "GENERATION_CHANGED", "INVALID_EFFECT_EVIDENCE", "RUNNING_GATE_DENIED", "INVALID_CURRENT_RESPONSE", "SCOPE_MISMATCH", "INVALID_TRANSITION_STATE", "STORE_CAPACITY", "UNCLASSIFIED_FAILURE"].includes(first.code)||!["NATIVE_CENSUS", "ROOT_NATIVE_CENSUS", "DNR_REGEX", "COMMAND_CONTRACT", "CORE_CLOCK_DRIFT","CORE_LAST_TRUSTED","DOM_TRANSITION_GUARD","NATIVE_TRANSITION_GUARD", "DOCUMENT_RETIREMENT_GUARD", "CORE_INVALIDATE", "P1_NATIVE_POSTCHECK", "REGISTRY_INVALIDATE", "CONTENT_RESPONSE_WAIT", "REPORT_PUBLICATION_WAIT", "UNCLASSIFIED_STAGE"].includes(first.stage)||!Array.isArray(first.rejectedFields)||first.rejectedFields.length>["native_url_sha256", "native_frame", "document_lifecycle", "frame_id", "protocol", "hostname", "isRegexSupported", "native_transition_contract", "dom_transition_contract", "document_transition_contract", "transition_version", "profile_epoch", "deadline_at", "started_at", "last_seen_at", "worker_boot", "serialized_bytes", "prior_document_present", "replacement_document_missing", "replacement_document_identity", "replacement_frame_type", "replacement_error"].length||first.rejectedFields.some(k=>!["native_url_sha256", "native_frame", "document_lifecycle", "frame_id", "protocol", "hostname", "isRegexSupported", "native_transition_contract", "dom_transition_contract", "document_transition_contract", "transition_version", "profile_epoch", "deadline_at", "started_at", "last_seen_at", "worker_boot", "serialized_bytes", "prior_document_present", "replacement_document_missing", "replacement_document_identity", "replacement_frame_type", "replacement_error"].includes(k)))return null;
  const projected=Object.fromEntries([...requiredKeys,...optional].filter(k=>Object.hasOwn(first,k)).map(k=>[k,first[k]]));
  for(const k of ['waitStartedAt','waitFinishedAt'])if(Object.hasOwn(projected,k)&&(!integer(projected[k])||projected[k]>Date.now()))return null;
  for(const [k,values] of [['waitStage',['CONTENT_RESPONSE_WAIT','REPORT_PUBLICATION_WAIT']],['transitionPhase',['VERIFYING','FRESH_ATTEST','FRESH_APPLY','SERVER_WAIT','CONFIRMED','FAILED']],['storageRejectionJoin',['ORIGINAL_ONLY','VERIFIED_IMMUTABLE_SIDECAR','INVALID']]])if(Object.hasOwn(projected,k)&&!values.includes(projected[k]))return null;
  if(projected.storageRejection){
   const r=projected.storageRejection;if(!exact(r,['captured_at','rejection_sequence','code','stage','checks','expected_record_kind','action','change','refs','hash_scheme','installation_identity','restoration_obligation','context_status']))return null;
   if(!['UNAUTHORIZED_SENDER','SCOPE_MISMATCH','OWNER_MISMATCH'].includes(r.code)||!["REGISTRY_NATIVE_SENDER", "REGISTRY_NATIVE_DOCUMENT", "REGISTRY_NATIVE_SCOPE", "P1_ADMISSION_PROOF", "P1_ADMISSION_SENDER", "P1_ATOMIC_GUARD", "P1_NATIVE_FRAME", "P1_NATIVE_SCOPE", "P1_RECORD_GUARD", "P1_ROUTE_HANDOFF", "REGISTRY_UNCLASSIFIED"].includes(r.stage)||![null,'NATIVE_BINDING_PROOF','CLEANUP_LEASE','NATIVE_BOOT_REVALIDATION'].includes(r.expected_record_kind)||!['READ','COMMIT'].includes(r.action)||![null,'BEGIN_OPERATION','LEDGER_PLAN','COMPLETE_OPERATION','DOM_CONFIRM','CHECKPOINT','INVALIDATE'].includes(r.change))return null;
   if(r.hash_scheme!=='SHA256_CONTRACT_CANONICAL_VALUE_V1'||r.installation_identity!=='UNKNOWN_EXTERNAL_MANIFEST_REQUIRED'||r.restoration_obligation!=='UNKNOWN'||!['PARTIAL','BOUND'].includes(r.context_status)||!integer(r.rejection_sequence)||r.rejection_sequence<1||typeof r.captured_at!=='string'||!Number.isFinite(Date.parse(r.captured_at))||Date.parse(r.captured_at)<0||Date.parse(r.captured_at)>Date.now())return null;
   if(!r.checks||typeof r.checks!=='object'||Array.isArray(r.checks)||Object.keys(r.checks).length>["lifecycle", "sender_url_equals_current", "lifecycle_equals_current", "scope_tab", "scope_document", "record_present", "record_kind_matches", "record_schema_valid", "native_document_found", "native_lifecycle_active", "https", "supported_host", "scope_host", "proof_attested", "extension_id", "tab_id", "top_frame", "document_id", "lifecycle_active", "sender_origin", "native_origin", "sender_url_comparison_performed", "sender_url_equals_registered", "receiver_bundle_comparison_performed", "receiver_bundle_matches", "current_capability", "guard_1", "guard_2", "guard_3", "guard_4", "guard_5", "guard_6", "guard_7", "guard_8"].length||Object.entries(r.checks).some(([k,v])=>!["lifecycle", "sender_url_equals_current", "lifecycle_equals_current", "scope_tab", "scope_document", "record_present", "record_kind_matches", "record_schema_valid", "native_document_found", "native_lifecycle_active", "https", "supported_host", "scope_host", "proof_attested", "extension_id", "tab_id", "top_frame", "document_id", "lifecycle_active", "sender_origin", "native_origin", "sender_url_comparison_performed", "sender_url_equals_registered", "receiver_bundle_comparison_performed", "receiver_bundle_matches", "current_capability", "guard_1", "guard_2", "guard_3", "guard_4", "guard_5", "guard_6", "guard_7", "guard_8"].includes(k)||typeof v!=='boolean')||!r.refs||typeof r.refs!=='object'||Array.isArray(r.refs)||Object.entries(r.refs).some(([k,v])=>!['session','document','request','binding','operation'].includes(k)||typeof v!=='string'||!/^[a-f0-9]{64}$/.test(v)))return null;
   if(new TextEncoder().encode(JSON.stringify(r)).length>2048)return null;
  }
  if(Object.hasOwn(projected,'guardContext')&&!validGuardContext(projected.guardContext,projected.observedAtEpochMs)){delete projected.guardContext;projected.guardContextStatus='INVALID_OPTIONAL_GUARD';}
  if(projected.guardContextStatus!==undefined&&!['CAPTURED','INVALID_OPTIONAL_GUARD'].includes(projected.guardContextStatus)){delete projected.guardContext;projected.guardContextStatus='INVALID_OPTIONAL_GUARD';}
  if(projected.guardContextStatus==='CAPTURED'&&!projected.guardContext)projected.guardContextStatus='INVALID_OPTIONAL_GUARD';
  if(projected.nrTiming&&!validNRTiming(projected.nrTiming,projected.sessionId,projected.transitionId,projected.observedAtEpochMs)){delete projected.nrTiming;projected.nrTimingStatus='INVALID_OPTIONAL_TIMING';}
  if(projected.nrTimingStatus!==undefined&&!['CAPTURED','INCOMPLETE','OMITTED_SIZE_LIMIT','INVALID_OPTIONAL_TIMING'].includes(projected.nrTimingStatus)){delete projected.nrTiming;delete projected.nrTimingStatus;}
  const value={contract:result.contract,gate:result.gate,identity:{...ident},coverage:{...cov},firstFailure:projected};
  if(projected.failureExecution&&!validFailureExecutionProjection(projected.failureExecution,projected.observedAtEpochMs)){delete projected.failureExecution;projected.failureExecutionStatus='INVALID';}
  if(projected.failureExecutionStatus==='VERIFIED_IMMUTABLE_SIDECAR'&&!projected.failureExecution)projected.failureExecutionStatus='INVALID';
  if(projected.failureExecutionStatus!==undefined&&!['VERIFIED_IMMUTABLE_SIDECAR','INVALID','OMITTED_SIZE_LIMIT'].includes(projected.failureExecutionStatus)){delete projected.failureExecution;projected.failureExecutionStatus='INVALID';}
  let raw=JSON.stringify(value);if(new TextEncoder().encode(raw).length>6144&&projected.failureExecution){delete projected.failureExecution;projected.failureExecutionStatus='OMITTED_SIZE_LIMIT';raw=JSON.stringify(value);}if(new TextEncoder().encode(raw).length>6144&&projected.nrTiming){delete projected.nrTiming;projected.nrTimingStatus='OMITTED_SIZE_LIMIT';raw=JSON.stringify(value);}return new TextEncoder().encode(raw).length<=6144?JSON.parse(raw):null;
 }catch{return null;}}

 async function observe(diagnostic){
  diagnostic.stage='LOCAL_SNAPSHOT_BEFORE';
  const before=await chrome.storage.local.get(['focurve_member_auth','focurve_user_ui_hold']);
  if(before.focurve_user_ui_hold){
   // Optional evidence cannot replace or delay beyond the existing reader budget
   // the original HOLD rejection. Never attach an observation from another request.
   try{
    const readStarted=Date.now(),monoStarted=performance.now(),end=Math.min(readStarted+23000,Date.parse(c.notAfterUTC));
    const within=()=>Date.now()>=readStarted&&Date.now()<end&&performance.now()>=monoStarted&&performance.now()-monoStarted<23000;
    if(within()){
     const result=await (before.focurve_member_auth?.phase==='LINKED'?member:guest).observe();
     const after=await chrome.storage.local.get(['focurve_member_auth','focurve_user_ui_hold']);
     if(within()&&JSON.stringify(before.focurve_member_auth)===JSON.stringify(after.focurve_member_auth)&&JSON.stringify(before.focurve_user_ui_hold)===JSON.stringify(after.focurve_user_ui_hold)){
      const observation=holdProjection(result);
      if(observation&&within()){diagnostic.holdReadonly=observation;diagnostic.holdReadStarted=readStarted;diagnostic.holdMonoStarted=monoStarted;}
     }
    }
   }catch{/* Optional collection failure preserves PRODUCT_LOCAL_HOLD. */}
   throw Error('PRODUCT_LOCAL_HOLD');
  }
  diagnostic.stage='LOCAL_SAFETY_READER';
  const result=await (before.focurve_member_auth?.phase==='LINKED'?member:guest).observe();
  diagnostic.stage='LOCAL_SNAPSHOT_AFTER';
  const after=await chrome.storage.local.get(['focurve_member_auth','focurve_user_ui_hold']);
  if(after.focurve_user_ui_hold||JSON.stringify(before.focurve_member_auth)!==JSON.stringify(after.focurve_member_auth))throw Error('PRODUCT_AUTH_CHANGED');
  return result;
 }
 start.addEventListener('click',event=>{
  if(!event.isTrusted||failed||finished||globalThis.FOCURVE_PRODUCT_LIFECYCLE_ACTIVE)return;
  if(c.contract!=='FOCURVE_NATIVE_LINK_CONFIG_1'||c.extensionId!==chrome.runtime.id||!/^[a-f0-9]{32}$/.test(c.installationId??'')||c.host!=='com.focurve.install_'+c.installationId||!Number.isFinite(Date.parse(c.notAfterUTC))||Date.now()+900000>=Date.parse(c.notAfterUTC)){
   status.textContent='승인된 실행 시간이 부족하거나 설치 연결이 일치하지 않습니다. 시작하지 않았습니다.';return;
  }
  globalThis.FOCURVE_PRODUCT_LIFECYCLE_ACTIVE=true;start.disabled=true;
  status.textContent='서비스와 현재 안전 상태를 확인하고 있습니다. 이 창을 열어 두세요.';
  port=chrome.runtime.connectNative(c.host);
  port.onMessage.addListener(async message=>{
   if(failed||finished)return;
   const diagnostic={stage:'MESSAGE_ADMISSION'};
   try{
    if(message?.contract!=='FOCURVE_RUNTIME_PROBE_1')throw Error('PRODUCT_MESSAGE_REJECTED');
    if(message.operation==='REJECTED'&&message.code==='PRODUCT_OPERATION_ALREADY_ACTIVE'&&!launchId){
     finished=true;globalThis.FOCURVE_PRODUCT_LIFECYCLE_ACTIVE=false;
     status.textContent='다른 서비스 제어 창에서 이미 실행 중입니다. 이 창에서는 시작하지 않았습니다. 기존 제어 창을 사용하세요.';port.disconnect();return;
    }
    if(message.operation==='SESSION_READY'){
     const r=message.result,deadline=Date.parse(r?.launchDeadlineUTC);
     if(launchId||r?.origin!==globalThis.FOCURVE_DEPLOYMENT?.origin||!/^[a-f0-9]{32}$/.test(r?.launchId??'')||!Number.isFinite(deadline)||deadline>Date.parse(c.notAfterUTC)||deadline<=Date.now()||r.automaticSTART_END!==false)throw Error('PRODUCT_READY_UNCONFIRMED');
     launchId=r.launchId;stop.hidden=false;stop.disabled=false;link.href=r.origin+'/';link.hidden=false;popup.hidden=false;
     status.textContent='서비스가 준비됐습니다. 아래 ‘집중 팝업을 새 탭으로 열기’를 누르세요. 이 제어 탭의 주소를 바꾸거나 새로고침·닫기 하지 마세요.';return;
    }
    if(message.operation==='STOPPING'){
     if(!launchId||message.installationId!==c.installationId||message.extensionId!==c.extensionId||message.launchId!==launchId||!['USER_REQUEST','DEADLINE_RESERVE'].includes(message.reason))throw Error('PRODUCT_STOP_SCOPE_UNCONFIRMED');
     stop.disabled=true;link.hidden=true;popup.hidden=true;
     status.textContent='정상 종료 요청을 접수했습니다. 현재 안전 상태와 서비스 종료를 확인하고 있습니다. 완료 안내가 나올 때까지 이 창을 닫지 마세요.';return;
    }
    if(message.operation==='COMPLETE'){
     if(message.result?.state!=='USER_SESSION_STOPPED'||message.result?.normalShutdowns!==1||message.result?.servicesRunning!==false||message.result?.focusAdmission!=='CLOSED')throw Error('PRODUCT_STOP_UNCONFIRMED');
     finished=true;stop.disabled=true;link.hidden=true;popup.hidden=true;globalThis.FOCURVE_PRODUCT_LIFECYCLE_ACTIVE=false;
     status.textContent='현재 안전 상태를 확인하고 서비스를 정상 종료했습니다. 데이터는 보존했습니다.';port.disconnect();return;
    }
    if(message.operation==='FAILED'){
     unavailable('현재 상태를 보존하고 중단했습니다. 서비스 종료 여부는 확인할 수 없습니다. 재시작·집중 시작·종료를 반복하지 마세요.');port.disconnect();return;
    }
    if(pending||message.installationId!==c.installationId||message.extensionId!==c.extensionId||!/^[a-f0-9]{32}$/.test(message.nonce??''))throw Error('PRODUCT_SCOPE_UNCONFIRMED');
    pending=true;let result;
    if(message.operation==='CHECK_LOCAL')result=await observe(diagnostic);
    else if(['PREPARE_CLOSED','OPEN_PREPARED','QUIESCE'].includes(message.operation)){
     const reply=await chrome.runtime.sendMessage({type:'PRODUCT_RUNTIME_FENCE',operation:message.operation,scope:message.payload});
     if(reply?.ok!==true)throw Error('PRODUCT_FENCE_UNCONFIRMED');result=reply.result;
    }else throw Error('PRODUCT_OPERATION_REJECTED');
    if(failed||finished)return;
    port.postMessage({contract:message.contract,nonce:message.nonce,installationId:c.installationId,extensionId:c.extensionId,ok:true,result});pending=false;
   }catch(error){
    if(failed||finished)return;
    // Isolated HOLD-only additive evidence candidate; rejection and fence authority remain unchanged.
    try{const codes=['PRODUCT_LOCAL_HOLD','PRODUCT_AUTH_CHANGED','PRODUCT_MESSAGE_REJECTED','PRODUCT_READY_UNCONFIRMED','PRODUCT_STOP_SCOPE_UNCONFIRMED','PRODUCT_STOP_UNCONFIRMED','PRODUCT_SCOPE_UNCONFIRMED','PRODUCT_FENCE_UNCONFIRMED','PRODUCT_OPERATION_REJECTED'];const messageCode=error?.message;console.error('FOCURVE_PRODUCT_LOCAL_REJECTED',JSON.stringify({contract:'FOCURVE_PRODUCT_LOCAL_DIAGNOSTIC_1',at_epoch_ms:Date.now(),code:codes.includes(messageCode)?messageCode:'PRODUCT_LOCAL_UNCONFIRMED',stage:diagnostic.stage}));}catch{}

    unavailable('결과를 확인하지 못해 중단했습니다. 서비스 종료 여부는 확인할 수 없습니다. 재실행하지 마세요.');
    try{if(message.operation==='CHECK_LOCAL'&&diagnostic.holdReadonly&&Date.now()>=diagnostic.holdReadStarted&&Date.now()<Math.min(diagnostic.holdReadStarted+23000,Date.parse(c.notAfterUTC))&&performance.now()>=diagnostic.holdMonoStarted&&performance.now()-diagnostic.holdMonoStarted<23000)port.postMessage({contract:'FOCURVE_RUNTIME_PROBE_1',nonce:message.nonce,installationId:c.installationId,extensionId:c.extensionId,ok:false,readonlyCaptureKind:'HOLD_READONLY_FIRST_FAILURE_1',readonlyFirstFailure:diagnostic.holdReadonly});else port.postMessage({contract:'FOCURVE_RUNTIME_PROBE_1',ok:false});}catch{}
   }
  });
  port.onDisconnect.addListener(()=>{void chrome.runtime.lastError;if(!finished&&!failed)unavailable('제품 연결이 끊겼습니다. 서비스 종료 여부는 확인할 수 없습니다. 현재 기록과 창을 보존하고 재실행하지 마세요.');});
  port.postMessage({contract:'FOCURVE_RUNTIME_PROBE_1',operation:'OPEN_USER_SESSION',installationId:c.installationId,extensionId:c.extensionId});
 });
 stop.addEventListener('click',event=>{
  if(!event.isTrusted||failed||finished||stop.disabled||!port||!launchId)return;
  stop.disabled=true;status.textContent='정상 종료를 요청했습니다. 완료 안내가 나올 때까지 이 창을 닫지 마세요. 집중 중이거나 미해소 의무가 있으면 종료하지 않고 보존합니다.';
  port.postMessage({contract:'FOCURVE_RUNTIME_PROBE_1',operation:'STOP_USER_SESSION',installationId:c.installationId,extensionId:c.extensionId,launchId});
 });
 addEventListener('pagehide',()=>{member.cancel();guest.cancel();},{once:true});
});
