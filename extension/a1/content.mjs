import {REPLAY} from './replay-history.mjs';
import {createContentIdentity} from './trial-identity-content.mjs';
import {bootstrapRejectedFields,bootstrapSchemaIdentity} from './contract.mjs';
import {SEG,segmentBody} from './segmented-plan.candidate.mjs';
import {VERSION,valid,same,digest,effectConfirmed,releaseConfirmed,workerSender,fail} from './contract.mjs';
import {error,instant,coverageConfirmed} from './domain.mjs';
import {respondProbe} from './p1.mjs';
import {A1Client} from './client.mjs';
import {ShortsEffectLifecycle} from './shorts-effect-lifecycle.mjs';
import {featureEntry} from '../content/entry.mjs';
import {shortsTargets} from '../content/shorts.mjs';
export class A1Content {
 constructor(config,runtime,document,{client=new A1Client(runtime,config),effect=new ShortsEffectLifecycle(document,{preserveOnFailure:true}),identityTrial=false}={}){
  if(!valid(config,'bootstrap'))throw new Error('INVALID_SCHEMA',{cause:{rejected_fields:bootstrapRejectedFields(config),schema_sha256:bootstrapSchemaIdentity()}});this.config=structuredClone(config);this.runtime=runtime;this.document=document;this.client=client;this.effect=effect;this.tail=Promise.resolve();this.inactive=false;this.disposed=false;this.registered=false;this.lastApply=null;this.pending=0;this.fingerprints=new Map();this.fingerprintSequences=new Map();if(identityTrial===true)this.identityObservation=createContentIdentity(this);
 }
 // GENERAL coverage must measure the GENERAL ShortsControl.apply target set.
 // YouTube retains its old ytd-shorts subtree after leaving the viewer. The
 // SHORTS outcome separately verifies viewers/media when the route is Shorts.
 coverage(){try{const elements=[...shortsTargets(this.document,{includeViewers:false})];return {route_kind:'GENERAL',candidate_count:elements.length,hidden_candidate_count:elements.filter(x=>this.document.defaultView.getComputedStyle(x).display==='none').length,inert_candidate_count:elements.filter(x=>x.inert===true).length,observer_ready:this.effect.running===true&&!!this.effect.observer,scan_completed_without_error:!this.effect.scanning&&!this.effect.queuedScans,error_count:this.effect.errors??0};}catch{return {route_kind:'GENERAL',candidate_count:0,hidden_candidate_count:0,inert_candidate_count:0,observer_ready:false,scan_completed_without_error:false,error_count:1};}}
 outcome(){const effect=this.effect.evidence();if(effect.route_kind==='SHORTS')return {result_state:effectConfirmed(effect)?'APPLIED':'UNCONFIRMED',effect_evidence:effect,coverage_evidence:null};const coverage=this.coverage();return {result_state:coverageConfirmed(coverage)?coverage.candidate_count?'COVERED':'NOT_APPLICABLE':'UNCONFIRMED',effect_evidence:null,coverage_evidence:coverage};}
 scope(m){const p=m.payload,c=this.config;if(!same(p.scope,c.scope)||m.owner_context!==c.scope.owner_context)fail('SCOPE_MISMATCH');if(p.operation==='APPLY'&&(!same(p.projection,c.projection)||p.cleanup_authorization_id!==c.cleanup_authorization_id||p.rule_id!==c.rule_id))fail('SCOPE_MISMATCH');if(p.operation==='RELEASE'&&(p.applied_binding_id!==c.scope.binding_id||p.cleanup_authorization_id!==c.cleanup_authorization_id))fail('SCOPE_MISMATCH');if(this.inactive&&!(p.operation==='APPLY'&&p.retained_effect_ref&&this.config.retained_effect_contract==='NR_RETAINED_EFFECT_1'&&this.retainedHold===true)&&p.operation!=='RELEASE'&&p.query_mode!=='RECOVERY_DIAGNOSTIC')fail('INACTIVE_SCOPE');}
 async handle(m,s){if(m?.type==='D06_A1_RETAIN_HOLD'){if(this.config.retained_effect_contract!=='NR_RETAINED_EFFECT_1'||!workerSender(s,this.runtime)||!same(m.payload?.scope,this.config.scope)||!this.registered)return {status:'REJECTED'};this.retainedHold=true;this.inactive=true;this.cancelQueryGate();this.document.defaultView.clearInterval(this.heartbeat);this.heartbeat=null;this.effect.stopEpoch();await this.tail;await this.effect.pending;return {status:'RETAINED',scope:structuredClone(this.config.scope)};}if(m?.type==='D06_A1_QUERY_ABORTED'){const n=this.negativeQueryAck;if(workerSender(s,this.runtime)&&n&&m.request_id===n.request&&m.payload?.operation_id===n.operation&&same(m.payload.scope,this.config.scope)&&this.effect.epoch===n.epoch){this.negativeQueryAck=null;this.effect.stopEpoch();return {status:'ABORTED'};}const g=this.queryScanGate;if(workerSender(s,this.runtime)&&g&&m.request_id===g.request&&m.payload?.operation_id===g.operation&&same(m.payload.scope,this.config.scope)){this.cancelQueryGate();return {status:'ABORTED'};}return {status:'REJECTED'};}if(m?.type==='D06_A1_QUERY_VERIFIED')return this.acknowledgeQuery(m,s);if(!valid(m,'control_request'))return error(m?.request_id??crypto.randomUUID(),'INVALID_SCHEMA');if(!workerSender(s,this.runtime))return error(m.request_id,'UNAUTHORIZED_SENDER');
  const cleanup=m.payload.operation==='RELEASE';if(this.pending>=(cleanup?40:32))return error(m.request_id,'STORE_CAPACITY');this.pending++;
  const work=this.tail.then(()=>this.perform(m));this.tail=work.catch(()=>{});try{return await work;}catch(e){return error(m.request_id,e.message);}finally{this.pending--;}
 }
 async acknowledgeQuery(m,s){
  const g=this.queryScanGate,p=m?.payload;
  if(!workerSender(s,this.runtime)||!g||!p||Object.keys(m).sort().join(',')!=='payload,request_id,type'||Object.keys(p).sort().join(',')!=='dp,operation_id,response_sha256,scope'||m.request_id!==g.request||p.operation_id!==g.operation||!same(p.scope,this.config.scope)||this.inactive||this.disposed||this.effect.epoch!==g.epoch)return {status:'REJECTED'};
  if(g.unbegunDom===true&&(!g.domAtBegin||!same(g.domAtBegin,this.client.domCapability)||p.dp?.transition_id!==g.domAtBegin.transition_id||p.dp?.deadline_at!==g.domAtBegin.deadline_at))return {status:'REJECTED'};const pending=g.unbegunDom===true||g.response?.data?.result_state==='SCAN_PENDING';if(pending?(!p.dp||Object.keys(p.dp).sort().join(',')!=='deadline_at,generation,transition_id'||!Number.isSafeInteger(p.dp.deadline_at)||!Number.isSafeInteger(p.dp.generation)||p.dp.generation<1||typeof p.dp.transition_id!=='string'||Date.now()>=p.dp.deadline_at):p.dp!==null)return {status:'REJECTED'};const hash=await digest(g.response);if(this.queryScanGate!==g||this.inactive||this.disposed||this.effect.epoch!==g.epoch||hash!==p.response_sha256||pending&&Date.now()>=p.dp.deadline_at)return {status:'REJECTED'};
  clearTimeout(g.timer);this.queryScanGate=null;this.queryResumePlan=g.unbegunDom===true||g.response.data?.result_state==='SCAN_PENDING';if(g.unbegunDom===true){this.negativeQueryAck={request:g.request,operation:g.operation,epoch:g.epoch};this.effect.refresh();}g.release();return {status:'VERIFIED',request_id:g.request,operation_id:g.operation,response_sha256:hash,dp:structuredClone(p.dp)};
 }
 cancelQueryGate(){const g=this.queryScanGate;this.queryScanGate=null;if(g){clearTimeout(g.timer);this.effect.stopEpoch();g.release();}}
 async perform(m){
  this.negativeQueryAck=null;
  if(m.payload.operation==='RELEASE'){this.identityObservation?.stop();this.cancelQueryGate();}
  if(m.payload.operation!=='QUERY'||typeof this.effect.holdScans!=='function')return this.performControl(m);
  if(this.queryScanGate)fail('STORE_UNCONFIRMED');
  const g={request:m.request_id,operation:m.payload.operation_id,epoch:this.effect.epoch,started:Date.now(),release:this.effect.holdScans(),response:null};this.queryScanGate=g;
  try{for(let pending;this.effect.running&&(pending=this.effect.pending);){await pending;if(pending===this.effect.pending)break;}const r=await this.performControl(m);if(this.queryScanGate!==g||this.effect.epoch!==g.epoch)fail('INACTIVE_SCOPE');g.response=structuredClone(r);return r;}catch(e){if(g.beginFailure===e&&e.message==='REVALIDATION_REQUIRED'&&this.queryScanGate===g&&this.effect.epoch===g.epoch&&!this.inactive&&!this.disposed){g.unbegunDom=true;g.domAtBegin=structuredClone(this.client.domCapability);g.response=error(m.request_id,'REVALIDATION_REQUIRED');const deadline=Math.min(g.started+5000,g.domAtBegin?.deadline_at??g.started);g.timer=setTimeout(()=>{if(this.queryScanGate===g)this.cancelQueryGate();},Math.max(0,deadline-Date.now()));return structuredClone(g.response);}this.cancelQueryGate();throw e;}
 }
 async performControl(m){this.scope(m);const p=m.payload;if(p.operation==='RELEASE')this.client.cleanupOperations.add(p.operation_id);if(this.config.replay_contract===REPLAY){const floor=this.client.replayWindow?.operation_floor??0;for(const [id,seq]of this.fingerprintSequences)if(seq<=floor){this.fingerprintSequences.delete(id);this.fingerprints.delete(id);}}const original=structuredClone(m);delete original.request_id;const fp=await digest(original),old=this.fingerprints.get(p.operation_id);if(old&&old!==fp)return error(m.request_id,'OPERATION_CONFLICT');if(!old&&this.fingerprints.size>=288)return error(m.request_id,'STORE_CAPACITY');this.fingerprints.set(p.operation_id,fp);if(this.config.replay_contract===REPLAY&&p.operation_sequence!==undefined)this.fingerprintSequences.set(p.operation_id,p.operation_sequence);
  if(old){let stored;try{stored=await this.client.read('OPERATION',p.operation_id);}catch(e){if(e.message!=='STORE_UNCONFIRMED')throw e;}
   if(stored?.phase==='RESULT_EVICTED')return error(m.request_id,'OPERATION_RESULT_EVICTED');if(stored?.first_response)return {...structuredClone(stored.first_response),request_id:m.request_id};if(['IN_FLIGHT','IN_DOUBT'].includes(stored?.phase))return error(m.request_id,'STORE_UNCONFIRMED');
   // No result does not authorize effects. BEGIN below must atomically prove
   // the original operation is still ISSUED; IN_FLIGHT/IN_DOUBT cannot restart.
  }
  const retainedHref=this.document.location.href,retainedEpoch=this.effect.epoch;
  // Only the current serialized, sender/schema/scope-checked retained APPLY
  // owns this pre-BEGIN SUMMARY wait. This is not a grant or a stored result.
  const retainedRead=p.operation==='APPLY'&&p.retained_effect_ref&&this.config.retained_effect_contract==='NR_RETAINED_EFFECT_1'&&this.retainedHold===true?Object.freeze({command:m,request:m.request_id,operation:p.operation_id,ref:p.retained_effect_ref,config:this.config,scope:structuredClone(this.config.scope),registration:this.config.registration_id,registrationEpoch:this.config.registration_epoch,credential:this.config.channel_credential,epoch:retainedEpoch,href:retainedHref}):null;
  let summary;if(retainedRead)this.retainedSummaryRead=retainedRead;
  try{summary=await this.client.read();}finally{if(this.retainedSummaryRead===retainedRead)this.retainedSummaryRead=null;}
  const retained=p.operation==='APPLY'&&p.retained_effect_ref&&this.config.retained_effect_contract==='NR_RETAINED_EFFECT_1'&&this.retainedHold===true;if(p.retained_effect_ref&&(!retained||summary.retained_effect_ref!==p.retained_effect_ref||summary.lifecycle!=='ACTIVE'||summary.readiness!=='READY'))fail('UNAUTHORIZED_SENDER');if(retained){if(this.disposed||this.effect.epoch!==retainedEpoch||this.document.location.href!==retainedHref)fail('REVALIDATION_REQUIRED');this.rebindRetainedRoute?.(retainedHref);this.inactive=false;}
  if(this.config.ledger_discovery){const h=summary.segmented_ledger;if(!h||!valid(h,'segmented_header')||this.config.ledger_discovery.capacity_ref!==await digest({contract:'R18_LEDGER_DISCOVERY_1',binding_id:this.config.scope.binding_id,registration_epoch:this.config.registration_epoch,budget:h.budget}))fail('SCOPE_MISMATCH');if(this.segmentedBudget&&!same(this.segmentedBudget,h.budget))fail('GENERATION_CHANGED');this.segmentedBudget=structuredClone(h.budget);this.effect.segmentedCandidate={budget:{entries:h.budget.entries}};}
  try{await this.client.commit({kind:'BEGIN_OPERATION',operation_id:p.operation_id});}catch(e){if(e.message!=='OPERATION_CONFLICT'){if(p.operation==='QUERY'&&e.message==='REVALIDATION_REQUIRED'&&this.queryScanGate?.operation===p.operation_id&&this.queryScanGate.request===m.request_id)this.queryScanGate.beginFailure=e;throw e;}const stored=await this.client.read('OPERATION',p.operation_id);if(stored.phase==='RESULT_EVICTED')return error(m.request_id,'OPERATION_RESULT_EVICTED');if(stored.first_response)return {...structuredClone(stored.first_response),request_id:m.request_id};return error(m.request_id,'STORE_UNCONFIRMED');}
  const data={protocol_version:VERSION,family:'CONTROL',operation_id:p.operation_id,operation:p.operation,scope:structuredClone(this.config.scope),result_state:'ADAPTER_READY',effect_evidence:null,coverage_evidence:null,release_evidence:null,observed_at:instant()};
  let response;
  try{
   if(p.operation==='QUERY'){
    // A QUERY must not freeze a provisional scan result while its durable
    // ledger/DOM work is still in flight. No effect is authorized here; the
    // original BEGIN, native guards and Root dispatch deadline remain.
    for(let pending;this.effect.running&&(pending=this.effect.pending);){await pending;if(pending===this.effect.pending)break;}
    if(this.effect.running&&this.effect.deferredRefresh)data.result_state='SCAN_PENDING';else if(this.effect.running)Object.assign(data,this.outcome());else if(this.registered)data.result_state='UNCONFIRMED';
   }else if(p.operation==='APPLY'){
    if(this.registered&&!retained||this.inactive)fail('CLEANUP_REQUIRED');this.registered=true;this.lastApply=p;
    // Pin this APPLY context now; a later QUERY/END cannot relabel its scan failure.
    const scanRefs=Object.freeze({owner:p.scope.owner_context,executor:p.scope.executor_id,session:p.scope.session_id,snapshot:p.scope.snapshot_ref.policy_snapshot_id,binding:p.scope.binding_id,document:p.scope.document_id,operation:p.operation_id,request:m.request_id});
    this.effect.onScanFailure=failure=>{
     // Diagnostic delivery cannot delay the existing negative state notification.
     void this.reportScanFailure(failure,scanRefs);
     if(failure.code==='STORE_CAPACITY'&&this.lastApply===p&&!this.disposed)return this.invalidate('EFFECT_FAILURE');
    };
    if(this.config.ledger_discovery&&!same(this.effect.acknowledgedScope,this.config.scope)){this.effect.acknowledgedScope=structuredClone(this.config.scope);this.effect.acknowledgedPlan=new Set();this.effect.acknowledgedSelection=[];}
    let confirmedLedger=null;const result=await this.effect.start(async ledger=>{
     if(!this.queryResumePlan&&confirmedLedger!==null&&same(ledger,confirmedLedger))return;let extra={},expectedStoredSelection=null;if(this.config.ledger_discovery){await this.client.read();const h=this.client.segmentedLedger;if(!h||h.contract!==SEG||!same(h.budget,this.segmentedBudget))fail('SCOPE_MISMATCH');const selection=await digest(ledger),known=same(this.effect.acknowledgedScope,this.config.scope)&&ledger.every(e=>this.effect.acknowledgedPlan?.has(e.node_id)&&same(this.effect.plans?.get(e.node_id),e)),reuse=h.seq>0&&(h.selection_hash===selection||known);expectedStoredSelection=reuse?h.selection_hash:selection;extra={segmented_contract:SEG,previous_head:h.head,selection_hash:selection,next_head:reuse?h.head:await digest(segmentBody(this.config.scope,p.operation_id,h.seq,h.head,ledger))};}
     const view=await this.client.commit({kind:'LEDGER_PLAN',operation_id:p.operation_id,entries:ledger,...extra});if(this.config.ledger_discovery&&(!view.segmented_ledger||view.segmented_ledger.head!==extra.next_head||view.segmented_ledger.selection_hash!==expectedStoredSelection))fail('INVALID_CURRENT_RESPONSE');const expectedHash=this.config.ledger_discovery?await digest({current:ledger,head:extra.next_head}):await digest(ledger);if(view.dom_cap&&(view.dom_cap.plan_hash!==expectedHash||Date.now()>=view.dom_cap.deadline_at))fail('UNAUTHORIZED_SENDER');
     if(this.config.ledger_discovery){const fresh=await this.client.read();if(!fresh.segmented_ledger||fresh.segmented_ledger.head!==extra.next_head||fresh.segmented_ledger.selection_hash!==expectedStoredSelection||fresh.lifecycle!=='ACTIVE'&&!fresh.dom_cap)fail('INACTIVE_SCOPE');if(view.dom_cap&&(!same(fresh.dom_cap,view.dom_cap)||Date.now()>=view.dom_cap.deadline_at))fail('GENERATION_CHANGED');}
     confirmedLedger=structuredClone(ledger);this.queryResumePlan=false;
     // Query evidence is fresh; the observer never produces Feature access Events.
    });Object.assign(data,this.outcome());if(result.result_state==='TIMED_OUT')data.result_state='TIMED_OUT';if(result.result_state==='APPLY_FAILED')data.result_state='FAILED';
   }else{
    if(this.config.ledger_discovery){const debt=await this.client.read('LEDGER');if(!valid(debt,'segmented_ledger_view')||!same(debt.header,summary.segmented_ledger))fail('INVALID_CURRENT_RESPONSE');const entries=debt.segments.flatMap(s=>s.entries);if(entries.length!==debt.header.entries||!this.effect.restorationMatchesCandidate(entries))fail('CLEANUP_REQUIRED');}
    this.inactive=true;this.document.defaultView.clearInterval(this.heartbeat);this.heartbeat=null;const e=await this.effect.release();data.release_evidence=e;data.result_state=releaseConfirmed(e)?'RELEASED':'RELEASE_FAILED';
   }
   data.observed_at=instant();response={request_id:m.request_id,status:'OK',data,error:null};if(!valid(response,'control_ok'))fail('INVALID_CURRENT_RESPONSE');
  }catch(e){this.inactive=true;this.document.defaultView.clearInterval(this.heartbeat);this.heartbeat=null;this.effect.stopEpoch();/* Failed QUERY/APPLY or result persistence does not authorize RELEASE. Preserve owned changes and report failure to Root. */response=error(m.request_id,e.message);}
  if(p.operation==='APPLY'){
   try{const completionView=await this.client.read();if(completionView.lifecycle==='INACTIVE')fail('REVALIDATION_REQUIRED');}
   catch(e){
    this.inactive=true;this.document.defaultView.clearInterval(this.heartbeat);this.heartbeat=null;this.effect.stopEpoch();
    const readFailure=error(m.request_id,e.message);
    // Preserve the first effect failure; a later read never grants success or RELEASE.
    this.completionFailure={primary:response.status==='ERROR'?response.error.code:readFailure.error.code,secondary:response.status==='ERROR'?readFailure.error.code:null};
    if(response.status==='OK')response=readFailure;
   }
  }
  try{await this.client.commit({kind:'COMPLETE_OPERATION',operation_id:p.operation_id,response});}catch(e){this.inactive=true;this.document.defaultView.clearInterval(this.heartbeat);this.heartbeat=null;this.effect.stopEpoch();/* Result persistence remains unconfirmed; retain the selected first failure separately. */if(response.status==='ERROR'){this.completionFailure={primary:response.error.code,secondary:this.completionFailure?.secondary??null,commit:error(m.request_id,e.message).error.code};}throw e;}
  if(this.identityObservation&&p.operation==='APPLY'&&response.status==='OK'&&!this.inactive)this.identityApplyResponse=Object.freeze(structuredClone(response));
  if(p.operation==='APPLY'&&response.status==='OK'&&!this.inactive&&this.effect.refresh){if(retained)this.retainedHold=false;let confirmedOutcome=response.status==='OK'?{result_state:response.data.result_state,effect_evidence:response.data.effect_evidence,coverage_evidence:response.data.coverage_evidence}:null;let confirmedDomCapability=null;this.checkpoint=async(force=false)=>{if(this.queryScanGate)return;if(this.inactive||this.effect.scanning||this.effect.queuedScans)return;if(!this.effect.running){await this.invalidate('STORE_UNCONFIRMED');return;}const o=this.outcome();const cap=this.client.domCapability,needsDomConfirmation=!!cap&&!same(cap,confirmedDomCapability);if(cap&&!needsDomConfirmation)return;
     const effect = o.effect_evidence;
     if (needsDomConfirmation && Date.now() < cap.deadline_at && o.result_state === 'UNCONFIRMED' &&
         valid(effect, 'effect') && effect.route_kind === 'SHORTS' &&
         effect.media_count === 0 && effect.paused_media_count === 0 &&
         effect.hidden_viewer_count === effect.viewer_count && effect.inert_viewer_count === effect.viewer_count &&
         effect.observer_ready && effect.scan_completed_without_error && effect.error_count === 0) return;
     if(!force&&!needsDomConfirmation&&same(o,confirmedOutcome))return;try{await this.client.commit({kind:needsDomConfirmation?'DOM_CONFIRM':'CHECKPOINT',...(needsDomConfirmation?{dom_cap:cap}:{}),operation_id:p.operation_id,round_id:p.round_id,effect_evidence:o.effect_evidence,coverage_evidence:o.coverage_evidence,observed_at:instant()});confirmedOutcome=structuredClone(o);if(needsDomConfirmation)confirmedDomCapability=structuredClone(cap);}catch(error){if(this.p1Attested===true&&error?.message==='INACTIVE_SCOPE'&&error.cause?.source==='ROOT_SUMMARY'){this.inactive=true;this.document.defaultView.clearInterval(this.heartbeat);this.heartbeat=null;this.effect.stopEpoch();return;}console.error('FOCURVE_EFFECT_CHECKPOINT_FAILED',/^[A-Z_]{1,64}$/.test(error?.message??'')?error.message:'UNCONFIRMED');await this.invalidate('STORE_UNCONFIRMED');this.effect.stopEpoch();/* Failure grants no release authority; retain owned changes. */}};this.effect.onSettled=force=>this.checkpoint(force===true);this.heartbeat=this.document.defaultView.setInterval(()=>this.effect.requestCheckpoint(),30000);}
  return response;
 }
 sameURLRetainedReplace(event,registeredHref){
  const g=this.retainedSummaryRead,c=this.config,nav=this.document.defaultView.navigation;
  if(!g||this.disposed||this.retainedHold!==true||c.retained_effect_contract!=='NR_RETAINED_EFFECT_1'||g.config!==c||g.epoch!==this.effect.epoch||g.href!==registeredHref||g.registration!==c.registration_id||g.registrationEpoch!==c.registration_epoch||g.credential!==c.channel_credential||!same(g.scope,c.scope))return false;
  const m=g.command,p=m.payload;
  if(m.request_id!==g.request||p.operation!=='APPLY'||p.operation_id!==g.operation||p.retained_effect_ref!==g.ref||m.owner_context!==c.scope.owner_context||!same(p.scope,g.scope))return false;
  // Select only a trusted Navigation API no-URL state replacement. Different
  // URL/receiver/epoch, push/traverse/popstate/hash/pagehide still invalidate.
  return event?.isTrusted===true&&event.type==='currententrychange'&&event.currentTarget===nav&&event.navigationType==='replace'&&event.from?.url===registeredHref&&nav?.currentEntry?.url===registeredHref&&this.document.location.href===registeredHref;
 }
 async reportScanFailure(failure,refs){
  // Reuse the existing Console collection path. No wire/storage/effect mutation.
  try{const entries=Object.entries(refs).filter(([,v])=>typeof v==='string'&&v.length>0&&v.length<=128);if(entries.length!==8)return;
   const pairs=await Promise.all(entries.map(async([k,v])=>[k,Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('FOCURVE_SHORTS_REF_1:'+k+':'+v))),x=>x.toString(16).padStart(2,'0')).join('')]));
   console.error('FOCURVE_EFFECT_SCAN_FAILED',JSON.stringify({...failure,context_status:'BOUND',refs:Object.fromEntries(pairs)}));
  }catch{} // A diagnostic sink never changes the selected failure or cleanup debt.
 }
 async invalidate(reason='PAGEHIDE'){this.identityObservation?.stop();this.cancelQueryGate();this.inactive=true;this.document.defaultView.clearInterval(this.heartbeat);this.effect.stopEpoch();
  // An attested P1 receiver has no ordinary storage authority after native URL
  // transition. Suspend locally, retaining all owned changes and durable data;
  // only Root's original scoped RELEASE/ACK may discharge restoration.
  if(this.p1Attested===true&&['ROUTE_CHANGED','PAGEHIDE'].includes(reason))return;
  try{await this.client.commit({kind:'INVALIDATE',reason});}catch{/* Core native invalidation preserves obligations if this response is lost. */}}
 dispose(){if(this.effect.control.changes.size)fail('CLEANUP_REQUIRED');this.identityObservation?.stop();this.disposed=true;this.document.defaultView.clearInterval(this.heartbeat);this.effect.stopEpoch();this.removeListeners?.();}
}
export function installA1(config,chrome,document,{identityTrial=false}={}){
 if(globalThis!==globalThis.top||document.location.protocol!=='https:'||!['youtube.com','www.youtube.com'].includes(document.location.hostname))fail('UNSUPPORTED_POLICY');
 if(!valid(config,'bootstrap'))throw new Error('INVALID_SCHEMA',{cause:{rejected_fields:bootstrapRejectedFields(config),schema_sha256:bootstrapSchemaIdentity()}});
 const old=globalThis.__focurveA1Content;if(old){if(!old.canReplace())fail('CLEANUP_REQUIRED');old.dispose();}
 const instance=new A1Content(config,chrome.runtime,document,{identityTrial}),listener=(m,s,reply)=>{if(m?.type==='D06_P1_PROBE'){respondProbe(m,s,chrome.runtime,instance.config).then(result=>{if(result?.status==='ATTESTED')instance.p1Attested=true;reply(result);},()=>reply({status:'REJECTED'}));return true;}if(!['D06_A1_CONTROL','D06_A1_QUERY_VERIFIED','D06_A1_QUERY_ABORTED','D06_A1_RETAIN_HOLD'].includes(m?.type))return;instance.handle(m,s).then(reply);return true;};chrome.runtime.onMessage.addListener(listener);
 let registeredHref=document.location.href;const routeClock=document.defaultView.performance;
 let registeredAt=routeClock?.now?.();const registeredOrigin=routeClock?.timeOrigin;instance.rebindRetainedRoute=expected=>{if(document.location.href!==expected)fail('REVALIDATION_REQUIRED');registeredHref=expected;registeredAt=routeClock?.now?.();};
 const registeredDocument=instance.config.scope.document_id,registeredInstance=instance.config.scope.content_instance_id;
 const predatesReceiver=e=>{
  // A browser event created before this attested receiver's registration belongs
  // to the outgoing local epoch, even if delivery was delayed until after APPLY.
  // This is negative event selection, never a grant or a same-URL exemption.
  try{const now=routeClock?.now?.();
  return e?.isTrusted===true&&['popstate','hashchange','currententrychange'].includes(e.type)&&
   Number.isFinite(registeredOrigin)&&routeClock.timeOrigin===registeredOrigin&&
   Number.isFinite(registeredAt)&&registeredAt>0&&Number.isFinite(now)&&now>=registeredAt&&
   Number.isFinite(e.timeStamp)&&e.timeStamp>=0&&e.timeStamp<registeredAt&&
   document.location.href===registeredHref&&!instance.inactive&&!instance.disposed&&
   instance.config.scope.document_id===registeredDocument&&instance.config.scope.content_instance_id===registeredInstance;}catch{return false;}
 };
 const pagehide=()=>instance.invalidate('PAGEHIDE'),route=e=>{
  if(predatesReceiver(e))return;
  // YouTube can finish the already registered navigation after bootstrap.
  // This notification grants no authority; actual/native navigation still invalidates.
  if(e?.type==='yt-navigate-finish'&&document.location.href===registeredHref)return;
  // Replacing only history state has no new URL/scope. Keep the existing
  // observer alive; DOM changes still use the ordinary ledger/checkpoint path.
  // Actual URL changes, traverse/push, pagehide, inactive epochs remain fenced.
  if(e?.type==='currententrychange'&&e.navigationType==='replace'&&e.from?.url===registeredHref&&document.location.href===registeredHref&&(!instance.inactive&&instance.effect.running||instance.sameURLRetainedReplace(e,registeredHref)))return;
  instance.invalidate('ROUTE_CHANGED');
 };document.defaultView.addEventListener('pagehide',pagehide);
 for(const name of ['popstate','hashchange','yt-navigate-finish'])document.defaultView.addEventListener(name,route);
 document.defaultView.navigation?.addEventListener('currententrychange',route);
 instance.removeListeners=()=>{chrome.runtime.onMessage.removeListener(listener);document.defaultView.removeEventListener('pagehide',pagehide);for(const name of ['popstate','hashchange','yt-navigate-finish'])document.defaultView.removeEventListener(name,route);document.defaultView.navigation?.removeEventListener('currententrychange',route);};
 // No receiver, bootstrap, private channel credential, runtime or ledger escapes this closure.
 const facade=Object.freeze({...(identityTrial===true?{identityObservation:instance.identityObservation}:{}),instance:config.scope.content_instance_id,canReplace:()=>instance.inactive&&instance.effect.control.changes.size===0,invalidate:()=>instance.invalidate(),dispose:()=>instance.dispose()});
 Object.defineProperty(globalThis,'__focurveA1Content',{value:facade,writable:false,configurable:true});return config.scope.content_instance_id;
}
