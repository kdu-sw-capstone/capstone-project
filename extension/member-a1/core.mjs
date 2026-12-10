import {shortsDocumentRules,shortsDocumentTarget} from './shorts-document-gate.mjs';
import {DomRoot,DP} from './dom.mjs';
import {VERSION,valid,same,fail,digest,preflight,ref,releaseConfirmed} from './contract.mjs';
import {id,instant,aggregate,binding,control,proof,invalidateAggregate,closeInterval,error,saveSession} from './domain.mjs';
import {P1,P1Native,rawHash,validP1} from './p1.mjs';
import {A1Store} from './store.mjs';
import {ScheduleDeadline} from './schedule-deadline.mjs';
import {D1Lifecycle,capacityProfile} from './d1.mjs';
import {A1Registry} from './registry.mjs';
const workerDnrWriter=globalThis.FocurveBrowserDnrCoverage?.bind('member-a1');
// Diagnostic labels only: keep the original Error/cause and every execution guard.
const labelWait=(error,stage,phase,started,finished)=>{try{if(error&&typeof error==='object'&&!error.diagnostic_wait)Object.defineProperty(error,'diagnostic_wait',{value:Object.freeze({stage,phase,started,finished})});}catch{}return error;};
const terminal=s=>['ENDED','START_FAILED','INTERRUPTED'].includes(s),bump=x=>x===Number.MAX_SAFE_INTEGER?x:x+1;
export class A1Core {
 constructor(env,{shortsDocumentGate=false,documentRetirement=false,nd01=false,dp01=false,nr01=false,d1b5=false,p1=false,isolatedTrial=false,limitedProduct11=false,segmentedStorageProfile=false,now=Date.now,mono=()=>performance.now()}={}){
  if(segmentedStorageProfile&&!(p1&&d1b5&&dp01))fail('UNSUPPORTED_POLICY');
  if(dp01&&(!nr01||!p1||!d1b5))fail('UNSUPPORTED_POLICY');if(nd01&&(!nr01||!p1||!d1b5))fail('UNSUPPORTED_POLICY');this.shortsDocumentGate=shortsDocumentGate;this.documentRetirement=documentRetirement;this.nd01=nd01;this.dp01=dp01;this.nr01=nr01;this.env=env;this.chrome=env.chrome;this.now=now;this.mono=mono;this.boot=id();this.limitedProduct11=limitedProduct11;this.enabled=isolatedTrial||limitedProduct11;this.tail=Promise.resolve();this.clock=null;this.watchReady=false;this.nativeReadyDocs=new Map();
  this.store=new A1Store(env.db,{hostPolicy:env.policy,browserSiteTiming:env.browserSiteTiming===true,isolatedTrial:!limitedProduct11,limitedProduct11,verifyNative:a=>this.verifyNative(a),segmentedStorageProfile});this.registry=new A1Registry(this.store,this.chrome,{onChange:()=>this.requestCheck()});this.p1=p1?new P1Native(this):null;this.store.p1=p1;this.registry.p1=this.p1;this.d1b5=d1b5;this.store.d1b5=d1b5;if(d1b5&&!p1)fail('UNSUPPORTED_POLICY');this.d1=d1b5?new D1Lifecycle(this):null;this.dom=dp01?new DomRoot(this):null;this.registry.dom=this.dom;this.ready=this.initialize();
 }
 serial(f){const p=this.tail.then(f);this.tail=p.catch(()=>{});return p;}
 // Ephemeral first-failure evidence only. Never grants authority or changes the
 // persisted protocol; no raw errors, identifiers, URLs, or credentials escape.
 captureFirstFailure(error,bundle=null){
  try{
   const session=bundle?.state?.session,a=bundle?.a;
   if(this.firstFailureDiagnostic&&(!session||this.firstFailureContext?.session_id===session.session_id))return;
   const boundaries=['cleanupInactiveOnce','cleanupInactive','nativeCleanupHandoff','reconcile','release','bootstrap','prepare','initialize','tick','navigation','dispatch','verifyNative'];
   const causeCodes=['INACTIVE_SCOPE','CLEANUP_REQUIRED','STORE_UNCONFIRMED','STORE_CAS_CONFLICT','UNAUTHORIZED_SENDER','SCOPE_MISMATCH','GENERATION_CHANGED','REVALIDATION_REQUIRED','OWNER_MISMATCH','INVALID_TRANSITION_STATE'];
   const chain=[];let item=error;for(let n=0;n<3&&item;n++,item=item.cause){const frames=[...String(item.stack??'').matchAll(/\bat (?:async )?A1Core\.([A-Za-z]+)\b/g)].map(x=>x[1]).filter(x=>boundaries.includes(x));chain.push(Object.freeze({code:causeCodes.includes(item.message)?item.message:'OTHER',boundaries:Object.freeze([...new Set(frames)].slice(0,6))}));}
   Object.defineProperty(this,'firstFailureBoundary',{value:Object.freeze(chain),enumerable:true,configurable:true});
   const codes=['BFCACHE','RESPONSE_UNCONFIRMED','TAB_REMOVED','INACTIVE_SCOPE','MEMBER_COMMAND_REJECTED','UNSUPPORTED_POLICY','REVALIDATION_REQUIRED','CLEANUP_CAPACITY','CLEANUP_REQUIRED','STORE_UNCONFIRMED','OWNER_MISMATCH','GENERATION_CHANGED','INVALID_EFFECT_EVIDENCE','RUNNING_GATE_DENIED','INVALID_CURRENT_RESPONSE','SCOPE_MISMATCH','INVALID_TRANSITION_STATE','STORE_CAPACITY'];
   const stages=['NATIVE_CENSUS','ROOT_NATIVE_CENSUS','DNR_REGEX','COMMAND_CONTRACT','NATIVE_TRANSITION_GUARD','DOCUMENT_RETIREMENT_GUARD','CORE_INVALIDATE','P1_NATIVE_POSTCHECK'];
   const wait=error?.diagnostic_wait,waitStages=['CONTENT_RESPONSE_WAIT','REPORT_PUBLICATION_WAIT'],waitStage=waitStages.includes(wait?.stage)?wait.stage:null;
   const fields=['native_url_sha256','native_frame','document_lifecycle','frame_id','protocol','hostname','isRegexSupported','native_transition_contract','dom_transition_contract','document_transition_contract','transition_version','profile_epoch','deadline_at','started_at','last_seen_at','worker_boot','serialized_bytes','prior_document_present','replacement_document_missing','replacement_document_identity','replacement_frame_type','replacement_error'];
   const code=codes.includes(error?.message)?error.message:'UNCLASSIFIED_FAILURE',cause=error?.cause;
   const rejected=Array.isArray(cause?.rejected_fields)?[...new Set(cause.rejected_fields.filter(x=>fields.includes(x)))]:[];
   const phase=cause?.transition_phase??wait?.phase;
   const diagnostic=Object.freeze({version:'MEMBER_LOCAL_DIAGNOSTIC_1',code,stage:stages.includes(cause?.stage)?cause.stage:waitStage??'UNCLASSIFIED_STAGE',rejected_fields:Object.freeze(rejected),...(waitStage?{wait_stage:waitStage,...(Number.isSafeInteger(wait.started)&&Number.isSafeInteger(wait.finished)?{wait_started_at:wait.started,wait_finished_at:wait.finished}:{})}:{}),...(['VERIFYING','FRESH_ATTEST','FRESH_APPLY','SERVER_WAIT','CONFIRMED','FAILED'].includes(phase)?{transition_phase:phase}:{}),authority_granted:false});
   Object.defineProperty(this,'firstFailureDiagnostic',{value:diagnostic,enumerable:true,configurable:true});
   Object.defineProperty(this,'firstFailureContext',{value:session&&a?Object.freeze({session_id:session.session_id,owner_key:session.owner_key,executor_id:session.executor_id,request_id:session.start_request_id,generation:a.generation,transition_id:a.native_transition?.transition_id??null,at_epoch_ms:this.now()}):null,configurable:true});
  }catch{} // Diagnostics must not replace the original error or rollback.
 }
 requestCheck({immediate=false}={}){
  this.checkDirty=true;this.checkUrgent ||= immediate;
  if(this.uiPending||this.checkPending)return;
  if(this.checkTimer){if(!this.checkUrgent||this.checkTimerUrgent)return;clearTimeout(this.checkTimer);this.checkTimer=null;}
  this.checkTimerUrgent=!!this.checkUrgent;
  this.checkTimer=setTimeout(()=>{
   this.checkTimer=null;this.checkTimerUrgent=false;if(this.uiPending)return;this.checkPending=true;this.checkDirty=false;this.checkUrgent=false;
   this.tick().catch(()=>{}).finally(()=>{this.checkPending=false;if(this.checkDirty)this.requestCheck();});
  },this.checkUrgent?0:50);
 }
 async initialize(){
  const flag=await this.store.read('a1:trial');this.enabled ||= flag?.enabled===true;
  const marker=await this.chrome.storage.session.get('focurve_member_a1_profile');this.newProfile=!marker.focurve_member_a1_profile;this.profile=marker.focurve_member_a1_profile??id();await this.chrome.storage.session.set({focurve_member_a1_profile:this.profile});
  if(!this.enabled)return;
  const state=await this.env.db.load();if(!state||state.execution_contract!==VERSION||terminal(state.session.status))return;
  const storedAggregate=await this.store.read('a1:aggregate:'+state.session.session_id);if(storedAggregate?.document_transition_contract&&!this.nd01)fail('UNSUPPORTED_POLICY');if(storedAggregate?.dom_transition_contract&&!this.dp01)fail('UNSUPPORTED_POLICY');if(storedAggregate?.native_transition_contract&&!this.nr01)fail('UNSUPPORTED_POLICY');const mode=await this.store.read('start:'+state.session.start_request_id);if(mode?.native_binding_mode===P1&&!this.p1)fail('UNSUPPORTED_POLICY');capacityProfile([mode].filter(Boolean),await this.store.read('a1:aggregate:'+state.session.session_id),this.d1b5);
  this.snapshot=structuredClone(state.session.snapshot);
  const basicHold=await this.basicFocusHold({a:storedAggregate});
  let bootWait=null;
  if(this.nr01&&storedAggregate?.native_transition_contract==='NR01_1'&&storedAggregate.session_status==='RUNNING'&&!storedAggregate.nr_first_failure&&marker.focurve_member_a1_profile&&this.now()>=Date.parse(storedAggregate.time.last_trusted_at)&&this.now()-Date.parse(storedAggregate.time.last_trusted_at)<=30000){
   const rows=await this.registry.rows(),live=rows.filter(b=>b.record_kind==='A1_BINDING'&&b.scope.session_id===storedAggregate.session_id&&b.resolution==='NONE'),refs=[];let ok=live.length<=5&&!rows.some(o=>o.record_kind==='A1_OPERATION'&&o.command?.payload?.scope?.session_id===storedAggregate.session_id&&['IN_FLIGHT','IN_DOUBT'].includes(o.phase));
   for(const b of live){const pr=rows.find(x=>x.key==='a1:p1:NATIVE_BINDING_PROOF:'+b.scope.binding_id);if(!proof(b)||!pr||pr.phase!=='ATTESTED'||pr.scope_sha256!==await digest(b.scope)||pr.credential_sha256!==await rawHash(b.channel_credential)||pr.profile!==this.profile||pr.owner_context!==storedAggregate.owner_context||pr.executor_id!==storedAggregate.executor_id||pr.session_id!==storedAggregate.session_id||pr.content_instance!==b.scope.content_instance_id||pr.fence_epoch!==(rows.find(x=>x.key==='a1:owner-fence')?.epoch)||pr.registration_epoch!==b.registration_epoch)ok=false;else refs.push({binding_id:b.scope.binding_id,scope_sha256:pr.scope_sha256,proof_version:pr.record_version});}
   const deadline=Math.min(this.now()+5000,Date.parse(storedAggregate.time.last_trusted_at)+30000);if(ok&&deadline>this.now())bootWait={version:'NR01_1',transition_id:id(),phase:'VERIFYING',anchor_generation:bump(storedAggregate.generation),started_at:this.now(),deadline_at:deadline,last_seen_at:this.now(),boot:this.boot,profile:this.profile,old:refs,first_failure:null};
  }
  await this.updateBundle({state,a:await this.store.read('a1:aggregate:'+state.session.session_id),ownerFenceEpoch:(await this.store.read('a1:owner-fence'))?.epoch},({a,state:latest,rows,tx})=>{
   this.previousProfile=a.profile_epoch;a.boot_epoch=this.boot;a.profile_epoch=this.profile;for(const b of rows.filter(r=>r.record_kind==='A1_BINDING'&&r.scope.session_id===a.session_id&&r.resolution==='NONE')){b.ordinary_authority='INACTIVE';b.apply_closed=true;b.native_lifecycle='UNCONFIRMED';b.record_version=id();tx.objectStore('metadata').put(b);}
   for(const l of rows.filter(r=>r.record_kind==='CLEANUP_LEASE'&&r.session_id===a.session_id&&r.phase!=='COMPLETED')){l.phase='EXPIRED';l.record_version=id();tx.objectStore('metadata').put(l);}
   for(const o of rows.filter(r=>r.record_kind==='A1_OPERATION'&&r.phase==='IN_FLIGHT')){o.phase='IN_DOUBT';tx.objectStore('metadata').put(o);}
   if(basicHold){a.record_version=id();tx.objectStore('metadata').put(a);}else if(bootWait){for(const r of bootWait.old){const pr=rows.find(x=>x.key==='a1:p1:NATIVE_BINDING_PROOF:'+r.binding_id);if(pr?.record_version!==r.proof_version)fail('GENERATION_CHANGED');}closeInterval(a,latest.session,latest.journal,tx);a.generation=bootWait.anchor_generation;a.native_transition=bootWait;a.session_status='NATIVE_VERIFYING';a.phase='REVALIDATING';a.intent='RECOVER';a.commit_fence=null;a.time.clock_quality='UNCONFIRMED';a.record_version=id();latest.session.status='NATIVE_VERIFYING';saveSession(tx,latest.session,latest.journal);tx.objectStore('metadata').put(a);}else{invalidateAggregate(a,latest.session,latest.journal,tx,marker.focurve_member_a1_profile?'WORKER_RECREATED':'PROCESS_STATE_LOST');}return a;
  });if(bootWait&&this.env.onNativeWait){try{await this.waitNativePublication((await this.bundle()).a,()=>this.env.onNativeWait());}catch(e){this.captureFirstFailure(e,await this.bundle().catch(()=>null));await this.markUnknown(e.message==='REVALIDATION_REQUIRED'?e.message:'STORE_UNCONFIRMED');throw e;}}
 }
 async enableTrial(){await this.ready;const owner=await this.env.owner();await this.env.guardStart(async()=>{const s=await this.env.db.load();if(s&&!terminal(s.session.status))fail('SESSION_ACTIVE');await this.store.atomic((tx,done)=>{tx.objectStore('metadata').put({key:'a1:trial',enabled:true});done(null);});await this.chrome.storage.local.set({focurve_a1_trial_ui:true});this.enabled=true;await this.fence(owner);});return true;}
 async fence(owner){return this.store.atomic((tx,done,reject)=>{const md=tx.objectStore('metadata'),q=md.get('a1:owner-fence');q.onsuccess=()=>{try{const existing=q.result;if(existing){if(existing.owner_context!==owner.owner_key||existing.transitioning)fail('OWNER_MISMATCH');done(existing.epoch);return;}const epoch=id();md.add({key:'a1:owner-fence',owner_context:owner.owner_key,epoch,transitioning:false});done(epoch);}catch(e){reject(e);}};});}
 async beforeAuthWrite(){if(!this.enabled)return;const state=await this.env.db.load();if(state&&!terminal(state.session.status))fail('GUEST_SESSION_ACTIVE');const owner=await this.env.owner();await this.store.atomic((tx,done)=>{tx.objectStore('metadata').put({key:'a1:owner-fence',owner_context:owner.owner_key,epoch:id(),transitioning:true});done(null);});}
 async afterAuthWrite(record){if(!this.enabled)return;const owner=await this.env.owner();await this.store.atomic((tx,done)=>{tx.objectStore('metadata').put({key:'a1:owner-fence',owner_context:['UNREGISTERED','REGISTERED'].includes(record.phase)?owner.owner_key:'MEMBER_OR_TRANSITION',epoch:id(),transitioning:!['UNREGISTERED','REGISTERED'].includes(record.phase)});done(null);});}
 async bundle(options={}){const bundle=await this.store.bundle(options);if(!bundle)return null;const owner=await this.env.owner();if(owner.owner_key!==bundle.a.owner_context||owner.installation_id!==bundle.a.executor_id||!same(await ref(bundle.state.session.snapshot),bundle.a.snapshot_ref))fail('OWNER_MISMATCH');return bundle;}
 // State writers read the complete current tuple inside the same transaction.
 // A bundle is an expected-version token, never the Session/Journal put source.
 updateBundle(expected,work,{endIntent=false,domFinalize=false}={}){
  return this.store.atomic((tx,done,reject)=>{
   const all=tx.objectStore('metadata').getAll();all.onsuccess=()=>{
    const rows=all.result,a=rows.find(r=>r.key==='a1:aggregate:'+expected.state.session.session_id),fence=rows.find(r=>r.key==='a1:owner-fence'),current=rows.find(r=>r.key==='current');
    try{
     if(!a||!valid(a,'aggregate')||!current||current.execution_contract!==VERSION||current.session_id!==a.session_id||current.owner_key!==a.owner_context)fail('INVALID_TRANSITION_STATE');
     if(a.owner_context!==expected.state.session.owner_key||a.executor_id!==expected.state.session.executor_id||!same(a.snapshot_ref,expected.a.snapshot_ref)||!fence||fence.owner_context!==a.owner_context||fence.transitioning||fence.epoch!==expected.ownerFenceEpoch)fail('OWNER_MISMATCH');
     const sq=tx.objectStore('sessions').get([a.owner_context,a.session_id]),jq=tx.objectStore('journal').get([a.owner_context,a.session_id]);let session,journal,loaded=0;
     const finish=()=>{if(++loaded!==2)return;try{
      if(!session||!journal||session.execution_contract!==VERSION||session.executor_id!==a.executor_id||!same(session.snapshot,expected.state.session.snapshot)||session.status!==a.session_status||journal.revision!==a.desired_revision||journal.revision!==a.local_links.journal_revision||journal.action_seq!==a.local_links.journal_action_seq)fail('INVALID_TRANSITION_STATE');
      if(terminal(a.session_status)){done(structuredClone(a));return;}
      // Explicit END derives its intent from this latest tuple; it does not replay
      // an old outcome. All observation writers require the original exact CAS.
      if(!endIntent&&(a.record_version!==expected.a.record_version||a.generation!==expected.a.generation||a.session_revision!==expected.a.session_revision||a.desired_revision!==expected.a.desired_revision||journal.revision!==expected.state.journal.revision||journal.action_seq!==expected.state.journal.action_seq)){
       // A concurrent Ledger/DOM confirmation may replace only the observed
       // version within this same live transition. Abort before any writes;
       // tick's bounded replan must obtain fresh native and grant evidence.
       if(domFinalize&&a.record_version!==expected.a.record_version&&a.intent!=='END'&&a.intent===expected.a.intent&&a.generation===expected.a.generation&&a.session_revision===expected.a.session_revision&&a.desired_revision===expected.a.desired_revision&&journal.revision===expected.state.journal.revision&&journal.action_seq===expected.state.journal.action_seq&&a.dom_transition_contract==='DP01_1'&&!a.nr_first_failure&&a.session_status==='EFFECT_VERIFYING'&&a.effect_transition?.phase==='VERIFYING'&&expected.a.effect_transition?.phase==='VERIFYING'&&a.effect_transition.transition_id===expected.a.effect_transition.transition_id&&a.effect_transition.anchor_generation===expected.a.effect_transition.anchor_generation)fail('STALE_AGGREGATE');
       fail('GENERATION_CHANGED');
      }
      const result=work({a,state:{execution_contract:VERSION,session,journal},rows,tx});if(a.native_transition&&new TextEncoder().encode(JSON.stringify(a.native_transition)).length>8192)fail('STORE_CAPACITY');done(structuredClone(result));
     }catch(e){reject(e);}};
     sq.onsuccess=()=>{session=sq.result;finish();};jq.onsuccess=()=>{journal=jq.result;finish();};
    }catch(e){reject(e);}
   };
  });
 }
 async denyUnconfirmedNative(reason,tab,frames,snapshot){
  const top=(frames??[]).find(f=>f.frameId===0),observation={origin:'ROOT_CHROME_CENSUS',reason,observed_at:instant(),tab_id:tab.id,tab_status:tab.status??null,pending_url_present:!!tab.pendingUrl,tab_url_sha256:typeof tab.url==='string'?await rawHash(tab.url):null,pending_url_sha256:typeof tab.pendingUrl==='string'?await rawHash(tab.pendingUrl):null,frame:top?{frame_id:top.frameId,document_id:top.documentId??null,lifecycle:top.documentLifecycle??null,url_sha256:typeof top.url==='string'?await rawHash(top.url):null}:null,snapshot_ref:await ref(snapshot),authority_granted:false};
  this.firstNativeRevalidation??=structuredClone(observation);this.lastNativeRevalidation=structuredClone(observation);
  throw new Error('REVALIDATION_REQUIRED',{cause:{stage:'ROOT_NATIVE_CENSUS',native_observation:observation}});
 }
 nativeDocumentReady(d){
  // Root-owned webNavigation DOMContentLoaded observation, never a Content
  // message. Keep only bounded, boot-local document identities; no authority.
  if(d?.frameId!==0||!Number.isInteger(d.tabId)||typeof d.documentId!=='string'||!d.documentId||d.documentId.length>128||d.tabId<0||d.documentLifecycle!=='active'||typeof d.url!=='string'||d.url.length>8192)return;
  let u;try{u=new URL(d.url);}catch{return;}if(u.protocol!=='https:'||!['youtube.com','www.youtube.com'].includes(u.hostname))return;
  const key=d.tabId+':'+d.documentId;this.nativeReadyDocs.delete(key);this.nativeReadyDocs.set(key,{url:d.url,boot:this.boot});while(this.nativeReadyDocs.size>32)this.nativeReadyDocs.delete(this.nativeReadyDocs.keys().next().value);this.requestCheck();
 }
 nativeDocumentReadyFor(t,f){const seen=this.nativeReadyDocs?.get(t.id+':'+f.documentId);return !t.pendingUrl&&seen?.boot===this.boot&&seen.url===f.url&&t.url===f.url;}
 async census(snapshot,{identityOnly=false}={}){const view=[],required=[];for(const t of await this.chrome.tabs.query({})){if(!Number.isInteger(t.id))continue;let frames;try{frames=await this.chrome.webNavigation.getAllFrames({tabId:t.id});}catch{if(this.env.policy.select(snapshot.sites,t.pendingUrl||t.url)?.feature_policies.some(f=>f.enabled))return this.denyUnconfirmedNative('NATIVE_API_ERROR',t,null,snapshot);continue;}
   const pendingSite=this.env.policy.select(snapshot.sites,t.pendingUrl||t.url);if(pendingSite?.access_policy!=='BLOCK'&&pendingSite?.feature_policies.some(p=>p.enabled)&&!t.discarded&&(!(frames??[]).some(f=>f.frameId===0&&f.documentId)||t.pendingUrl))return this.denyUnconfirmedNative(t.pendingUrl?'PENDING_URL':'MISSING_TOP_DOCUMENT',t,frames,snapshot);
   for(const f of frames??[]){if(!f.documentId)continue;const site=this.env.policy.select(snapshot.sites,f.url);if(!site?.feature_policies.some(p=>p.enabled)||site.access_policy==='BLOCK')continue;const u=new URL(f.url);
    if(!['active','cached'].includes(f.documentLifecycle)||f.frameId!==0||u.protocol!=='https:'||!['youtube.com','www.youtube.com'].includes(u.hostname)){const rejected_fields=[];if(!['active','cached'].includes(f.documentLifecycle))rejected_fields.push('document_lifecycle');if(f.frameId!==0)rejected_fields.push('frame_id');if(u.protocol!=='https:')rejected_fields.push('protocol');if(!['youtube.com','www.youtube.com'].includes(u.hostname))rejected_fields.push('hostname');throw new Error('UNSUPPORTED_POLICY',{cause:{stage:'NATIVE_CENSUS',rejected_fields,matched_policy_host:site.canonical_host,access_policy:site.access_policy,frame_id:f.frameId,protocol:u.protocol,hostname:u.hostname,document_lifecycle:f.documentLifecycle}});}
    // Cached identity observations must satisfy the same static document support guards.
    if(f.documentLifecycle==='cached'){view.push({tabId:t.id,documentId:f.documentId,url:f.url,lifecycle:'cached'});continue;}
    // A committed document can normalize its URL while loading. Require either
    // native COMPLETE or exact boot-local Root DOMContentLoaded identity+URL.
    // Late images must not delay ready document policy; pending/changed URLs
    // remain unconfirmed. Existing P1/native/CAS guards still fence injection.
    if(t.status==='loading'&&!this.nativeDocumentReadyFor(t,f)&&!identityOnly)return this.denyUnconfirmedNative('LOADING',t,frames,snapshot);
    const item={tabId:t.id,frameId:0,documentId:f.documentId,url:f.url,lifecycle:'active',site_id:site.site_id};view.push(item);required.push({...item,site});
   }
  }view.sort((a,b)=>a.tabId-b.tabId||a.documentId.localeCompare(b.documentId));return {view,required,hash:await digest(view)};}
 async dnrVerified(state){const actual=await this.chrome.declarativeNetRequest.getSessionRules();return state.journal.rules.every(r=>actual.some(x=>same(x,r)));}
 async verifyNative(a){const state=await this.env.db.load();if(!state||state.session.session_id!==a.session_id||!this.watchReady||!this.snapshot||!same(await ref(state.session.snapshot),a.snapshot_ref))return false;preflight(state.session.snapshot,this.env.policy,{browserSiteTiming:this.env.browserSiteTiming===true});const c=await this.census(state.session.snapshot),dnr=await this.dnrVerified(state)&&await digest(state.journal.rules)===a.commit_fence?.dnr_rules_sha256;if(!dnr)return false;if(c.hash!==a.commit_fence?.native_view_sha256&&this.nrEnabled(a)){const b=await this.bundle(),live=b?.bindings.filter(x=>x.resolution==='NONE')??[];if(b?.a.session_id===a.session_id&&b.a.owner_context===a.owner_context&&a.r0.length===live.length&&c.view.length===live.length&&live.every(x=>a.r0.includes(x.scope.binding_id)&&c.view.some(v=>v.tabId===x.scope.tab_id&&v.documentId===x.scope.document_id&&v.lifecycle==='active')))throw new Error('REVALIDATION_REQUIRED',{cause:{native_observation:{origin:'ROOT_CHROME_COMMIT_CENSUS',reason:'SAME_DOCUMENT_NATIVE_VIEW_CHANGED',observed_at:new Date(this.now()).toISOString(),authority_granted:false}}});if(this.nd01&&b?.a.document_transition_contract==='ND01_1'&&a.r0.length===live.length&&c.view.length>live.length&&c.view.length<=5&&c.view.every(v=>v.lifecycle==='active')&&live.every(x=>a.r0.includes(x.scope.binding_id)&&c.view.some(v=>v.tabId===x.scope.tab_id&&v.documentId===x.scope.document_id))&&!c.view.some(v=>live.some(x=>x.scope.tab_id===v.tabId&&x.scope.document_id!==v.documentId))&&await digest(c.view.filter(v=>live.some(x=>x.scope.tab_id===v.tabId&&x.scope.document_id===v.documentId)))===a.commit_fence.native_view_sha256)throw new Error('REVALIDATION_REQUIRED',{cause:{native_observation:{origin:'ROOT_CHROME_COMMIT_CENSUS',reason:'DOCUMENT_ADDITION_CANDIDATE',observed_at:new Date(this.now()).toISOString(),authority_granted:false}}});}return c.hash===a.commit_fence?.native_view_sha256;}
 async domQuerySupersededBeforeBegin(b,a,m){
  // Negative-only deferral: a QUERY issued before a committed DOM plan may
  // reach Content after ordinary authority was fenced. No BEGIN, replay,
  // effect, capability or successful response is created by this path.
  if(m.payload.operation!=='QUERY'||!this.p1||!this.dom||a.session_status!=='RUNNING'||a.intent==='END')return false;
  const current=await this.bundle();
  if(!current||!this.dom.pending(current.a)||current.a.session_status!=='EFFECT_VERIFYING'||current.a.nr_first_failure||current.a.session_id!==a.session_id||current.a.owner_context!==a.owner_context||current.a.executor_id!==a.executor_id||current.a.desired_revision!==a.desired_revision||current.a.generation!==a.generation+1||!same(current.a.snapshot_ref,a.snapshot_ref)||current.ownerFenceEpoch!==await this.fence(await this.env.owner()))return false;
  this.dom.check(current.a);
  const live=current.bindings.find(x=>x.key===b.key),g=live&&this.dom.grant(current.a,live);
  if(!live||!g||live.resolution!=='NONE'||live.ordinary_authority!=='INACTIVE'||live.apply_closed||!same(live.scope,b.scope)||g.phase!=='OPEN'||g.generation!==current.a.generation||g.fence!==current.ownerFenceEpoch)return false;
  const rows=await this.registry.rows(),p=rows.find(x=>x.key==='a1:p1:NATIVE_BINDING_PROOF:'+b.scope.binding_id),op=rows.find(x=>x.key==='a1:operation:'+b.scope.binding_id+':'+m.payload.operation_id),plan=rows.find(x=>x.key==='a1:receipt:'+b.scope.binding_id+':'+g.plan_write_id),apply=rows.find(x=>x.key==='a1:operation:'+b.scope.binding_id+':'+g.operation_id);
  const original=structuredClone(m);delete original.request_id;
  if(!p||!validP1(p)||p.phase!=='ATTESTED'||p.creation_boot!==this.boot||p.profile!==this.profile||p.fence_epoch!==current.ownerFenceEpoch||p.owner_context!==a.owner_context||p.session_id!==a.session_id||p.executor_id!==a.executor_id||p.scope_sha256!==await digest(b.scope)||g.scope_hash!==p.scope_sha256||g.credential_hash!==p.credential_sha256||g.proof_version!==p.record_version||g.native_hash!==p.native_url_sha256||!op||op.phase!=='ISSUED'||op.first_response||!same(op.command,m)||op.fingerprint!==await digest(original)||!plan?.first_response||plan.phase!=='COMPLETED'||!apply||apply.phase!=='COMPLETED'||apply.command.payload.operation!=='APPLY'||apply.fingerprint!==g.operation_fingerprint)return false;
  if(!await this.dnrVerified(current.state))return false;
  const native=await this.p1.frame(live),after=await this.bundle();this.dom.check(current.a);
  return native.url_sha256===g.native_hash&&after?.a.record_version===current.a.record_version&&after.ownerFenceEpoch===current.ownerFenceEpoch;
 }
 async obsoleteQueryBeforeBegin(b,a,m){
  // No QUERY replay and no success evidence: only a durable, never-begun read
  // may yield to the existing bounded native revalidation contract.
  if(m.payload.operation!=='QUERY'||!this.p1||!this.nrEnabled(a))return false;
  const current=await this.bundle(),op=await this.store.read('a1:operation:'+b.scope.binding_id+':'+m.payload.operation_id);
  if(!current||current.a.session_status!=='RUNNING'||current.a.intent==='END'||current.a.nr_first_failure||current.a.session_id!==a.session_id||current.a.owner_context!==a.owner_context||current.a.executor_id!==a.executor_id||current.a.generation!==a.generation||current.a.desired_revision!==a.desired_revision||!same(current.a.snapshot_ref,a.snapshot_ref)||!op||op.phase!=='ISSUED'||op.first_response)return false;
  const original=structuredClone(m);delete original.request_id;if(op.fingerprint!==await digest(original))return false;
  const live=current.bindings.find(x=>x.scope.binding_id===b.scope.binding_id),pr=await this.store.read('a1:p1:NATIVE_BINDING_PROOF:'+b.scope.binding_id);
  if(!live||live.resolution!=='NONE'||!same(live.scope,b.scope)||!pr||pr.phase!=='ATTESTED'||pr.creation_boot!==this.boot||pr.profile!==this.profile)return false;
  const native=await this.p1.frame(live);if(native.url_sha256===pr.native_url_sha256)return false;
  return this.nrNativeTransition(live,native);
 }
 async interruptedApplyCompleted(b,a,m,response){
  if(m.payload.operation!=='APPLY'||response?.status!=='ERROR'||response.error.code!=='REVALIDATION_REQUIRED')return false;
  const current=await this.bundle();if(!current||!this.nrPending(current.a)||current.a.intent==='END'||current.a.nr_first_failure||current.a.owner_context!==a.owner_context||current.a.executor_id!==a.executor_id||!same(current.a.snapshot_ref,a.snapshot_ref))return false;
  this.nrCheck(current.a);const op=await this.store.read('a1:operation:'+b.scope.binding_id+':'+m.payload.operation_id);
  if(!op||op.phase!=='COMPLETED'||!same(op.first_response,response)||!same(op.command,m))return false;
  const proof=await this.store.read('a1:p1:NATIVE_BINDING_PROOF:'+b.scope.binding_id),native=await this.p1.frame(b);
  if(!proof||proof.creation_boot!==this.boot||native.url_sha256===proof.native_url_sha256)return false;
  return this.nrNativeTransition(b,native);
 }
 // A refused APPLY is not success and is never resent. Only exact, durable
 // never-BEGIN + verified RELEASE or an empty pre-effect scope can yield here.
 // A pre-effect scope is closed before returning; its debt is never discharged.
 async applySupersededBeforeBegin(b,a,m){
  this.lastApplyDenialObservation={kind:'OBSERVED_AFTER_REFUSAL',operation:m.payload.operation,originalStatus:a.session_status,originalPending:!!this.nrPending(a)};if(!this.p1||m.payload.operation!=='APPLY'||!this.nrPending(a))return false;
  const current=await this.bundle();if(current){const live=current.bindings.find(x=>x.key===b.key);Object.assign(this.lastApplyDenialObservation,{currentStatus:current.a.session_status,currentPending:!!this.nrPending(current.a),sameGeneration:current.a.generation===a.generation,sameTransition:current.a.native_transition?.transition_id===a.native_transition?.transition_id,sameDeadline:current.a.native_transition?.deadline_at===a.native_transition?.deadline_at,firstFailurePresent:!!current.a.nr_first_failure,bindingResolution:live?.resolution,authority:live?.ordinary_authority,ledgerEmpty:live?.ledger.length===0,cleanupPending:live?.cleanup_pending});}if(!current||current.a.session_status!=='NATIVE_VERIFYING'||!this.nrPending(current.a)||current.a.intent==='END'||current.a.nr_first_failure||current.a.session_id!==a.session_id||current.a.owner_context!==a.owner_context||current.a.executor_id!==a.executor_id||current.a.desired_revision!==a.desired_revision||!same(current.a.snapshot_ref,a.snapshot_ref)||current.a.native_transition.transition_id!==a.native_transition.transition_id||current.a.native_transition.deadline_at!==a.native_transition.deadline_at||current.a.generation<a.generation)return false;
  this.nrCheck(current.a);if(!await this.dnrVerified(current.state))return false;
  const original=structuredClone(m);delete original.request_id;const fingerprint=await digest(original);
  const checked=await this.registry.update(rows=>{const live=rows.find(x=>x.key===b.key),aggregate=rows.find(x=>x.key===current.a.key),fence=rows.find(x=>x.key==='a1:owner-fence'),op=rows.find(x=>x.record_kind==='A1_OPERATION'&&x.binding_id===b.scope.binding_id&&x.operation_id===m.payload.operation_id),pr=rows.find(x=>x.key==='a1:p1:NATIVE_BINDING_PROOF:'+b.scope.binding_id);
   return !!(aggregate?.record_version===current.a.record_version&&fence?.epoch===current.ownerFenceEpoch&&!fence.transitioning&&fence.owner_context===a.owner_context&&live&&same(live.scope,b.scope)&&(live.resolution==='RELEASE_VERIFIED'&&live.ordinary_authority==='REVOKED'&&live.apply_closed&&releaseConfirmed(live.release_evidence)||live.resolution==='NONE'&&live.readiness==='READY'&&live.ordinary_authority==='ACTIVE'&&!live.cleanup_pending&&!live.ledger.length&&live.control_seq===0&&!live.current_effect&&!live.current_coverage)&&op?.phase==='ISSUED'&&!op.first_response&&op.fingerprint===fingerprint&&pr?.phase==='ATTESTED'&&pr.creation_boot===this.boot&&pr.profile===this.profile&&!rows.some(x=>x.record_kind==='A1_OPERATION'&&x.binding_id===b.scope.binding_id&&(['IN_FLIGHT','IN_DOUBT'].includes(x.phase)||x.command?.payload?.operation==='APPLY'&&x.phase==='COMPLETED'))&&!this.p1.live.has('apply:'+m.payload.operation_id));});
  this.nrCheck(current.a);if(!checked)return false;const live=current.bindings.find(x=>x.key===b.key);if(live?.resolution==='NONE'){const fresh=await this.bundle();if(fresh?.a.record_version!==current.a.record_version||fresh.ownerFenceEpoch!==current.ownerFenceEpoch)return false;if(!await this.nrReplan(fresh))return false;}return true;
 }
 // A request may consume only the remaining time of its existing NR fence.
 // Explicit END/cleanup outside NR keeps the original request timeout.
 nativeResponseBudget(a){if(this.nrPending(a)&&a.intent!=='END'){this.nrCheck(a);return {milliseconds:Math.min(5000,a.native_transition.deadline_at-this.now()),native:true};}return {milliseconds:5000,native:false};}
 nativeResponseTimeout(a,budget){return budget.native?Error('REVALIDATION_REQUIRED',{cause:{stage:'NATIVE_TRANSITION_GUARD',rejected_fields:['deadline_at'],transition_phase:a.native_transition.phase}}):Error('STORE_UNCONFIRMED');}
 async dispatch(b,a,m){const apply=m.payload.operation==='APPLY';if(apply)this.nrCheck(a);if(apply){await this.env.assertApply?.();this.nrCheck(a);}await this.registry.issue(b,m);if(apply)this.nrCheck(a);const waitStarted=this.now(),responseBudget=this.nativeResponseBudget(a);let response,timer;try{response=await Promise.race([this.chrome.tabs.sendMessage(b.scope.tab_id,m,{documentId:b.scope.document_id}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(this.nativeResponseTimeout(a,responseBudget)),responseBudget.milliseconds);})]);}catch(e){throw labelWait(e,'CONTENT_RESPONSE_WAIT',a.native_transition?.phase,waitStarted,this.now());}finally{clearTimeout(timer);}if(responseBudget.native)this.nrCheck(a);if(!valid(response,response?.status==='OK'?'control_ok':'error')||response.request_id!==m.request_id)fail('INVALID_CURRENT_RESPONSE');if(response.status==='ERROR'){if(response.error.code==='INACTIVE_SCOPE'&&await this.applySupersededBeforeBegin(b,a,m))throw new Error('REVALIDATION_REQUIRED',{cause:{native_observation:{origin:'ROOT_DURABLE_OPERATION_CHECK',reason:'APPLY_SUPERSEDED_BEFORE_BEGIN',observed_at:new Date(this.now()).toISOString(),authority_granted:false}}});if(await this.interruptedApplyCompleted(b,a,m,response)){this.requestCheck();return null;}if(response.error.code==='UNAUTHORIZED_SENDER'&&await this.domQuerySupersededBeforeBegin(b,a,m)){this.requestCheck();return null;}if(response.error.code==='UNAUTHORIZED_SENDER'&&await this.obsoleteQueryBeforeBegin(b,a,m)){this.requestCheck();return null;}fail(response.error.code);}if(response.data.operation_id!==m.payload.operation_id||!same(response.data.scope,b.scope))fail('SCOPE_MISMATCH');const recorded=await this.store.read('a1:operation:'+b.scope.binding_id+':'+m.payload.operation_id);if(!recorded?.first_response||!same(recorded.first_response,response))fail('STORE_UNCONFIRMED');return response;}
 async segmentedDebtCandidate(bindingId){await this.ready;const bundle=await this.bundle(),b=bundle?.bindings.find(b=>b.scope.binding_id===bindingId);if(!b)fail('SCOPE_MISMATCH');return this.registry.readSegmentedCandidate(b,{ownerFenceEpoch:bundle.ownerFenceEpoch});}
 async release(b,a,cleanup,ownerFenceEpoch,selectedOperationId=null){
  if(b.segmented_ledger)await this.registry.readSegmentedCandidate(b,{ownerFenceEpoch});
  // Internal explicit recovery only; automatic callers never select among
  // legacy pending commands. No public message or storage capability is added.
  const p1Proof=this.p1&&await this.store.read('a1:p1:NATIVE_BINDING_PROOF:'+b.scope.binding_id);
  const op=await this.registry.issue(b,control(b,a,'RELEASE',p1Proof?true:cleanup),{reuseCleanup:true,ownerFenceEpoch,selectedOperationId,aggregateRecordVersion:a.record_version});
  const original=structuredClone(op.command);delete original.request_id;
  if(await digest(original)!==op.fingerprint)fail('OPERATION_CONFLICT');
  if(['IN_FLIGHT','IN_DOUBT'].includes(op.phase))fail('STORE_UNCONFIRMED');
  if(op.phase==='RESULT_EVICTED')fail('OPERATION_RESULT_EVICTED');
  if(op.phase==='COMPLETED'){
   const r=op.first_response;
   if(!r)fail('OPERATION_RESULT_EVICTED');
   if(r.status==='ERROR')fail(r.error.code);
   if(!valid(r,'control_ok')||r.request_id!==op.command.request_id||!same(r.data.scope,b.scope)||r.data.operation_id!==op.operation_id||r.data.operation!=='RELEASE'||r.data.result_state!=='RELEASED'||!releaseConfirmed(r.data.release_evidence))fail('STORE_UNCONFIRMED');
   return r;
  }
  if(op.phase!=='ISSUED')fail('STORE_UNCONFIRMED');
  if(p1Proof){if(this.d1&&b.ordinary_authority!=='ACTIVE')await this.p1.attest(await this.store.read(b.key),{revalidate:true});await this.p1.lease(await this.store.read(b.key),op);}
  return this.dispatch(b,a,structuredClone(op.command));
 }
 async receiverDigest(){this.receiverHash??=rawHash(await (await fetch(this.chrome.runtime.getURL('member-a1/content.bundle.js'))).text());return this.receiverHash;}
 async bootstrap(b){
  await this.chrome.scripting.executeScript({injectImmediately:true,target:{tabId:b.scope.tab_id,documentIds:[b.scope.document_id]},files:['member-a1/content.bundle.js']});
  const config={...(b.segmented_ledger?{segmented_ledger:structuredClone(b.segmented_ledger)}:{}),bootstrap_kind:'WORKER_NATIVE_INJECTION',protocol_version:VERSION,scope:b.scope,registration_id:b.registration_id,registration_epoch:b.registration_epoch,channel_credential:b.channel_credential,projection:b.projection,rule_id:'feature:'+b.scope.snapshot_ref.policy_snapshot_id+':'+b.projection.site_id+':YOUTUBE_SHORTS',cleanup_authorization_id:b.cleanup_authorization_id};
  const results=await this.chrome.scripting.executeScript({injectImmediately:true,target:{tabId:b.scope.tab_id,documentIds:[b.scope.document_id]},func:c=>globalThis.__focurveMemberA1Content?.instance===c.scope.content_instance_id?c.scope.content_instance_id:globalThis.__focurveMemberA1Install(c),args:[config]});if(results.length!==1||results[0].documentId!==b.scope.document_id||results[0].result!==b.scope.content_instance_id)fail('SCOPE_MISMATCH');if(this.p1){const proof=await this.store.read('a1:p1:NATIVE_BINDING_PROOF:'+b.scope.binding_id);if(proof)await this.p1.attest(b,{revalidate:proof.phase==='ATTESTED'});}return this.registry.ready(b);
 }
 async prepare(a,item){let b=binding(a,item,item.site);
  try{a=await this.store.reserve(b,a.record_version,await this.fence(await this.env.owner()));}catch(e){
   // A failed reservation transaction has made no native effect or durable binding.
   // Replan once from the current tuple, never replay the stale CAS or credential.
   if(['INACTIVE_SCOPE','STALE_AGGREGATE'].includes(e.message)){const fresh=await this.bundle();if(fresh&&this.dom?.pending(fresh.a)&&fresh.a.session_id===a.session_id&&fresh.a.owner_context===a.owner_context&&fresh.a.executor_id===a.executor_id&&same(fresh.a.snapshot_ref,a.snapshot_ref)&&fresh.ownerFenceEpoch===await this.fence(await this.env.owner())&&(!a.commit_fence||a.commit_fence.owner_fence_epoch===fresh.ownerFenceEpoch)){this.dom.check(fresh.a);this.requestCheck();return null;}}if(e.message!=='STALE_AGGREGATE')throw e;
   const fresh=await this.bundle();
   if(!fresh||fresh.a.intent==='END'||terminal(fresh.a.session_status))fail('END_WINS');
   if(fresh.a.session_id!==a.session_id||fresh.a.owner_context!==a.owner_context||fresh.a.executor_id!==a.executor_id||fresh.a.desired_revision!==a.desired_revision||!same(fresh.a.snapshot_ref,a.snapshot_ref))fail('STALE_AGGREGATE');
   const native=(await this.census(fresh.state.session.snapshot)).required.find(f=>f.tabId===item.tabId&&f.documentId===item.documentId&&f.url===item.url&&f.lifecycle===item.lifecycle&&same(f.site,item.site));
   if(!native)fail('REVALIDATION_REQUIRED');
   b=binding(fresh.a,native,native.site);a=await this.store.reserve(b,fresh.a.record_version,fresh.ownerFenceEpoch);
  }
  b=await this.bootstrap(b);const latest=(await this.bundle()).a;if(latest.intent!=='END'&&b.ordinary_authority==='ACTIVE')await this.dispatch(b,latest,control(b,latest,'QUERY'));return b;
 }
 start(){throw Error('MEMBER_COMMAND_REQUIRED');}
 startCommand(command,{schedulePlan=null}={}){schedulePlan=structuredClone(schedulePlan);return this.serial(async()=>{try{await this.ready;if(command.native_transition_contract!==undefined&&(command.native_transition_contract!=='NR01_1'||!this.nr01))throw new Error('UNSUPPORTED_POLICY',{cause:{stage:'COMMAND_CONTRACT',rejected_fields:['native_transition_contract']}});
  // Reject unsupported transition contracts before authorization or owner-fence writes.
  if(command.dom_transition_contract!==undefined){if(command.dom_transition_contract!==DP||!this.dp01||command.native_transition_contract!=='NR01_1')throw new Error('UNSUPPORTED_POLICY',{cause:{stage:'COMMAND_CONTRACT',rejected_fields:['dom_transition_contract']}});}
  if(command.document_transition_contract!==undefined){if(command.document_transition_contract!=='ND01_1'||!this.nd01||command.native_transition_contract!=='NR01_1')throw new Error('UNSUPPORTED_POLICY',{cause:{stage:'COMMAND_CONTRACT',rejected_fields:['document_transition_contract']}});}
  const auth=await this.env.authorize(command);const owner=await this.env.owner();
  if(!auth||auth.owner_key!==owner.owner_key||auth.executor_id!==owner.installation_id)fail('OWNER_MISMATCH');
  const minutes=command.duration_minutes,requestId=command.command_id,snapshot=structuredClone(command.snapshot);
  preflight(snapshot,this.env.policy,{limitedProduct11:true,browserSiteTiming:this.env.browserSiteTiming===true});
  if(command.type!=='APPLY_POLICY'||snapshot.executor_id!==owner.installation_id||'MEMBER:'+snapshot.owner_user_id!==owner.owner_key||Date.parse(command.execute_before)<=this.now())fail('MEMBER_ADMISSION_REJECTED');
  if(auth.sessionSource==='SCHEDULE'){if(!schedulePlan||schedulePlan.session_id!==command.session_id||schedulePlan.command_id!==requestId||schedulePlan.scheduled_end_at!==auth.plannedEndAt)fail('SCHEDULE_PLAN_UNCONFIRMED');}else if(schedulePlan)fail('SCHEDULE_PLAN_UNCONFIRMED');
  const replay=await this.env.db.byRequest(requestId);if(replay){if(replay.session.session_id!==command.session_id||!same(replay.session.snapshot,snapshot))fail('OPERATION_CONFLICT');const start=await this.store.read('start:'+requestId);if(!same(start?.schedule_plan??null,schedulePlan))fail('SCHEDULE_PLAN_UNCONFIRMED');return this.reconcile();}
  this.snapshot=structuredClone(snapshot);
   const epoch=await this.fence(owner),session={owner_key:owner.owner_key,session_id:command.session_id,executor_id:owner.installation_id,start_request_id:requestId,interval_id:id(),duration_minutes:minutes,last_local_seq:0,last_access_seq:0,status:'STARTING',started_at:null,ended_at:null,expires_at:null,active_duration_ms:0,overrun_ms:0,record_status:'PENDING',snapshot,last_error_code:null,execution_contract:VERSION};session.member_admission=structuredClone(auth.admission);const journal={owner_key:owner.owner_key,session_id:session.session_id,revision:command.desired_revision,action_seq:1,desired:'APPLIED',observed:'UNCONFIRMED',rules:this.env.policy.rules(snapshot.sites,await this.chrome.declarativeNetRequest.getSessionRules(),site=>this.chrome.runtime.getURL('blocked/blocked.html')+'?host='+encodeURIComponent(site.canonical_host)+'&session='+encodeURIComponent(session.session_id),100000,snapshot.format_version==='1.1')};if(this.shortsDocumentGate)journal.rules.push(...shortsDocumentRules(snapshot,this.env.policy,[...await this.chrome.declarativeNetRequest.getSessionRules(),...journal.rules],this.shortsGateUrl(session)));let a=aggregate(session,await ref(snapshot),{boot:this.boot,profile:this.profile});if(this.nr01&&command.native_transition_contract==='NR01_1')a.native_transition_contract='NR01_1';if(command.dom_transition_contract!==undefined){a.dom_transition_contract=DP;}if(command.document_transition_contract!==undefined){a.document_transition_contract='ND01_1';}if(this.d1b5)a.cleanup_budget={operation_capacity:160,write_capacity:320};a.desired_revision=command.desired_revision;a.local_links.journal_revision=command.desired_revision;a.owned_dnr_rule_ids=journal.rules.map(r=>r.id);await this.store.begin({session,journal},a,{ownerFenceEpoch:epoch,schedulePlan});this.registry.firstRejection=null;this.registry.firstRejectionSessionId=null;this.registry.firstRejectionEnrichment=null;this.firstFailureRefsTask=null;this.firstFailureRefsPersistence='NOT_STARTED';
   try{if(schedulePlan){const deadline=new ScheduleDeadline(this,{verifyScheduledAdmission:this.env.verifyScheduledAdmission});const armed=await deadline.armAdmitted(schedulePlan);if(armed.state!=='WAITING')return (await this.bundle()).state;await this.scheduledApplyGate(await this.bundle());}
   for(const r of journal.rules)if(!(await this.chrome.declarativeNetRequest.isRegexSupported({regex:r.condition.regexFilter,isCaseSensitive:false})).isSupported)throw new Error('UNSUPPORTED_POLICY',{cause:{stage:'DNR_REGEX',rejected_fields:['isRegexSupported'],rule_id:r.id}});if(journal.rules.length)await this.guardedDnrUpdate({session,journal},{addRules:journal.rules},true);await this.divert({session,journal});return await this.reconcile();}
   catch(e){
    this.captureFirstFailure(e,await this.bundle().catch(()=>null));
    const code=typeof e?.message==='string'&&e.message?e.message:'RESPONSE_UNCONFIRMED';
    // Preserve the original APPLY rejection even if storing uncertainty fails.
    try{await this.markUnknown(code,'START_APPLY_FAILED');}catch{}
    try{
     await this.endIntent(session.session_id,'SYSTEM_START_FAILURE');
     // Cleanup still requires the existing confirmed END; uncertain END stays
     // unresolved for recovery rather than being treated as release authority.
     try{await this.finish();}catch{}
    }catch{}
    throw e;
   }
  }catch(e){this.captureFirstFailure(e,await this.bundle().catch(()=>null));throw e;}});}
 shortsGateUrl(session){return this.chrome.runtime.getURL('blocked/shorts.html')+'?session='+encodeURIComponent(session.session_id);}
 async divert(state){for(const tab of await this.chrome.tabs.query({})){const address=tab.pendingUrl||tab.url,site=this.env.policy.select(state.session.snapshot.sites,address),shorts=this.shortsDocumentGate?shortsDocumentTarget(state.session.snapshot,this.env.policy,address,this.shortsGateUrl(state.session)):null;if(site?.access_policy!=='BLOCK'&&!shorts)continue;const url=shorts??this.chrome.runtime.getURL('blocked/blocked.html')+'?host='+encodeURIComponent(site.canonical_host)+'&session='+encodeURIComponent(state.session.session_id);await this.dispatchScheduledEffect(state,()=>this.chrome.tabs.update(tab.id,{url}));let seen=false;for(let i=0;i<30;i++){const t=(await this.chrome.tabs.query({})).find(x=>x.id===tab.id);if(!t||t.url===url){seen=true;break;}await new Promise(r=>setTimeout(r,100));}if(!seen)fail('REVALIDATION_REQUIRED');}}
 // One bounded observation row in the existing metadata store. No execution
 // authority, session mutation, backfill, authentication or recovery is added.
 async persistRejectionEnrichment(bundle,record){
  const initial=record.diagnostic.storage_rejection,registry=this.registry;if(!initial||initial.context_status!=='PARTIAL'||registry.firstRejectionSessionId!==record.session_id)return;
  const token={},context=this.firstFailureContext;this.firstFailureRefsTask=token;const status=value=>{if(this.firstFailureRefsTask===token&&this.firstFailureContext===context&&this.registry.firstRejectionSessionId===record.session_id)this.firstFailureRefsPersistence=value;};
  status('PENDING');try{await registry.firstRejectionEnrichment;const current=registry.firstRejection;
  if(!current||current.context_status!=='BOUND'||current.rejection_sequence!==initial.rejection_sequence||current.captured_at!==initial.captured_at||registry.firstRejectionSessionId!==record.session_id){status('NO_NEW_COMMIT_ACK');return false;}
  const fixed=r=>Object.fromEntries(Object.entries(r).filter(([key])=>!['refs','context_status'].includes(key)));if(!same(fixed(initial),fixed(current))||Object.entries(initial.refs??{}).some(([key,value])=>current.refs?.[key]!==value)){status('NO_NEW_COMMIT_ACK');return false;}
  const hash=await digest(record),sidecar={key:'member:first-failure-refs:'+record.session_id,contract:'FIRST_FAILURE_REFS_1',session_id:record.session_id,owner_key:record.owner_key,executor_id:record.executor_id,first_failure_sha256:hash,rejection:structuredClone(current),authority_granted:false};
  if(new TextEncoder().encode(JSON.stringify(sidecar)).length>4096){status('NO_NEW_COMMIT_ACK');return false;}
  const ack=await this.store.atomic((tx,done,reject)=>{const md=tx.objectStore('metadata'),q=md.getAll();q.onsuccess=()=>{try{const rows=q.result,first=rows.find(r=>r.key===record.key),fence=rows.find(r=>r.key==='a1:owner-fence'),live=rows.find(r=>r.key==='current'),aggregate=rows.find(r=>r.key==='a1:aggregate:'+record.session_id);if(rows.some(r=>r.key===sidecar.key)){done(false);return;}if(!same(first,record)||!fence||fence.transitioning||fence.owner_context!==record.owner_key||fence.epoch!==bundle.ownerFenceEpoch||live?.session_id!==record.session_id||live.owner_key!==record.owner_key||aggregate?.session_id!==record.session_id||aggregate.owner_context!==record.owner_key||aggregate.executor_id!==record.executor_id){done(false);return;}const rq=tx.objectStore('sessions').get([record.owner_key,record.session_id]);rq.onsuccess=()=>{try{const session=rq.result;if(!session||session.session_id!==record.session_id||session.owner_key!==record.owner_key||session.executor_id!==record.executor_id||session.start_request_id!==record.request_id){done(false);return;}md.add(sidecar);done(true);}catch(e){reject(e);}};}catch(e){reject(e);}};});
  status(ack===true?'COMMIT_ACKNOWLEDGED':'NO_NEW_COMMIT_ACK');return ack;
  }catch(e){status('UNCONFIRMED');throw e;}
 }
 async persistFirstFailure(bundle){
  const c=this.firstFailureContext,d=this.firstFailureDiagnostic,s=bundle.state.session;
  const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
  if(!c||!d||c.session_id!==s.session_id||c.owner_key!==s.owner_key||c.executor_id!==s.executor_id||c.request_id!==s.start_request_id||!uuid(c.session_id)||!uuid(c.executor_id)||!uuid(c.request_id)||!Number.isSafeInteger(c.at_epoch_ms)||!Number.isSafeInteger(c.generation))return;
  const rejection=this.registry.firstRejectionSessionId===s.session_id?this.registry.firstRejection:null;
  const diagnostic=structuredClone(d);if(rejection&&new TextEncoder().encode(JSON.stringify(rejection)).length<=2048)diagnostic.storage_rejection=structuredClone(rejection);
  const record={key:'member:first-failure:'+s.session_id,contract:'MEMBER_FIRST_FAILURE_1',...c,diagnostic,authority_granted:false};
  if(new TextEncoder().encode(JSON.stringify(record)).length>4096)return;
  const acknowledged=await this.store.atomic((tx,done,reject)=>{const md=tx.objectStore('metadata'),q=md.getAll();q.onsuccess=()=>{try{
   const rows=q.result,a=rows.find(r=>r.key==='a1:aggregate:'+s.session_id),current=rows.find(r=>r.key==='current'),fence=rows.find(r=>r.key==='a1:owner-fence');
   if(rows.some(r=>r.key===record.key)){done(false);return;}
   if(!a||a.session_status==='UNKNOWN'||a.nr_first_failure){done(false);return;}
   if(!current||current.session_id!==s.session_id||current.owner_key!==s.owner_key||a.owner_context!==s.owner_key||a.executor_id!==s.executor_id||a.record_version!==bundle.a.record_version||!same(a.snapshot_ref,bundle.a.snapshot_ref)||!fence||fence.owner_context!==s.owner_key||fence.transitioning||fence.epoch!==bundle.ownerFenceEpoch)fail('OWNER_MISMATCH');
   const rq=tx.objectStore('sessions').get([s.owner_key,s.session_id]);rq.onsuccess=()=>{try{const stored=rq.result;if(!stored||stored.executor_id!==s.executor_id||stored.start_request_id!==record.request_id)fail('OWNER_MISMATCH');md.add(record);done(true);}catch(e){reject(e);}};
  }catch(e){reject(e);}};});
  if(acknowledged===true){void this.persistRejectionEnrichment(bundle,record).catch(()=>{});}return acknowledged;
 }
 // A live failure observation is recorded before its UNKNOWN write. This is
 // not a permission to backfill an already UNKNOWN or ENDING session.
 async recordFirstFailureBeforeUnknown(bundle,error){
  if(!bundle||bundle.a.intent==='END'||bundle.a.session_status==='UNKNOWN'||bundle.a.nr_first_failure)return;
  this.captureFirstFailure(error,bundle);
  const context=this.firstFailureContext;this.firstFailurePersistence='PENDING';
  try{Promise.resolve(this.persistFirstFailure(bundle)).then(acknowledged=>{if(this.firstFailureContext===context)this.firstFailurePersistence=acknowledged===true?'COMMIT_ACKNOWLEDGED':'NO_NEW_COMMIT_ACK';},()=>{if(this.firstFailureContext===context)this.firstFailurePersistence='UNCONFIRMED';});}
  catch{this.firstFailurePersistence='UNCONFIRMED';} // Preserve the safety transition and original error.
 }
 async markUnknown(code,cause='RESPONSE_UNCONFIRMED',relatedCode=null,expected=null){const bundle=await this.bundle();if(expected&&(!bundle||bundle.a.session_id!==expected.a.session_id||bundle.a.owner_context!==expected.a.owner_context||bundle.a.executor_id!==expected.a.executor_id||bundle.state.session.start_request_id!==expected.state.session.start_request_id||bundle.ownerFenceEpoch!==expected.ownerFenceEpoch||!same(bundle.a.snapshot_ref,expected.a.snapshot_ref)))fail('GENERATION_CHANGED');if(!bundle)return;await this.recordFirstFailureBeforeUnknown(bundle,Error(code));return this.updateBundle(bundle,({a,state,tx})=>{const diagnostic=code.replace(/[^A-Z_]/g,'_');const related=typeof relatedCode==='string'&&/^[A-Z][A-Z_]{0,63}$/.test(relatedCode)?relatedCode:null;a.diagnostic_codes=[...new Set([...a.diagnostic_codes,...(related?[related]:[]),diagnostic])].slice(-32);state.session.last_error_code=diagnostic;invalidateAggregate(a,state.session,state.journal,tx,cause);return a;});}
 async reachable(b){try{return (await this.chrome.webNavigation.getAllFrames({tabId:b.scope.tab_id}))?.some(f=>f.frameId===0&&f.documentId===b.scope.document_id&&f.documentLifecycle==='active');}catch{return false;}}
 async guardedDnrUpdate(suppliedState,suppliedRequest,applying=false){
  const state=structuredClone(suppliedState),request=structuredClone(suppliedRequest);
  if(workerDnrWriter&&this.env.dnrWriter!==workerDnrWriter)fail('DNR_WRITER_BINDING_CONFLICT');
  const purposeRelevant=applying||(request.addRules?.length??0)>0,purposeGate=purposeRelevant?this.env.focusPurposeGate:null;
  if(purposeRelevant&&(state.session.member_admission?.focus_purpose_ref||purposeGate)&&typeof this.env.dnrWriter!=='function')fail('FOCUS_PURPOSE_WRITER_REQUIRED');
  // Isolated source consumers retain their existing adapter. The shipped Worker
  // supplies dnrWriter before Member A1 is constructed (tested in the bundle).
  if(typeof this.env.dnrWriter!=='function'){if(applying)return this.dispatchScheduledEffect(state,()=>this.chrome.declarativeNetRequest.updateSessionRules(request));return this.chrome.declarativeNetRequest.updateSessionRules(request);}
  const observed=await this.bundle({includeBindings:false});
  if(!observed||observed.a.session_id!==state.session.session_id||observed.a.owner_context!==state.session.owner_key||observed.a.executor_id!==state.session.executor_id||!same(observed.state.session.snapshot,state.session.snapshot)||!same(observed.state.journal.rules,state.journal.rules))fail('OWNER_MISMATCH');
  const scheduleRow=applying?await this.scheduledApplyGate(observed):null;
  return this.env.dnrWriter(request,async send=>{
   const actual=await this.chrome.declarativeNetRequest.getSessionRules();
   for(const r of request.addRules??[]){if(!state.journal.rules.some(x=>same(x,r))||actual.some(x=>x.id===r.id&&!same(x,r)))fail('OWNER_MISMATCH');}
   for(const id of request.removeRuleIds??[]){const expected=state.journal.rules.find(r=>r.id===id);if(!expected||actual.some(x=>x.id===id&&!same(x,expected)))fail('OWNER_MISMATCH');}
   // A pre-lock bundle/fence is not current Member authority. Re-read identity
   // while holding the DNR lock; a synchronous auth-write token fences the IDB
   // await that follows. Removal-only cleanup keeps its original exact scope.
   const adding=(request.addRules?.length??0)>0;
   const authority=adding?this.env.dnrAuthorityState?.():null;
   if(adding){
    if(authority?.pending)fail('OWNER_MISMATCH');
    const owner=await this.env.owner();
    if(owner.owner_key!==state.session.owner_key||owner.installation_id!==state.session.executor_id)fail('OWNER_MISMATCH');
   }
   let reason;
   try{return await this.env.db.transaction('readonly',(tx,done)=>{
    const md=tx.objectStore('metadata'),keys=['current','a1:aggregate:'+state.session.session_id,'a1:owner-fence',...(applying?['start:'+state.session.start_request_id,'member:schedule-deadline:'+state.session.session_id]:[]),...(purposeRelevant?['member:focus-purpose:'+state.session.session_id]:[])],rows={};let pending=keys.length+2;
    const reject=e=>{reason=e;tx.abort();};
    const finish=()=>{if(--pending)return;try{
     const a=rows[keys[1]],f=rows['a1:owner-fence'],c=rows.current;
     if(!a||!c||c.execution_contract!==VERSION||!f||f.transitioning||f.epoch!==observed.ownerFenceEpoch||f.owner_context!==state.session.owner_key||c.owner_key!==state.session.owner_key||c.session_id!==state.session.session_id||!same(a,observed.a)||!same(rows.session,observed.state.session)||!same(rows.journal,observed.state.journal))fail('GENERATION_CHANGED');
     if(applying){
      this.nrCheck(a);this.dom?.check(a);
      if(scheduleRow&&!same(scheduleRow,rows['member:schedule-deadline:'+state.session.session_id]))fail('GENERATION_CHANGED');
      this.assertScheduledRow({a,state:{session:rows.session},ownerFenceEpoch:f.epoch},rows['start:'+state.session.start_request_id],rows['member:schedule-deadline:'+state.session.session_id]);
      if(a.intent==='END'||terminal(a.session_status)||rows.journal.desired!=='APPLIED')fail('END_WINS');
      if(!rows.session.started_at){const expiry=Date.parse(rows.session.member_admission?.command?.execute_before);if(!Number.isFinite(expiry)||this.now()>=expiry)fail('MEMBER_ADMISSION_REJECTED');}
     }
     if(adding&&typeof this.env.dnrAuthorityState==='function'&&(authority?.pending||this.env.dnrAuthorityState()!==authority))fail('OWNER_MISMATCH');
     if(purposeRelevant){
      const record=rows['member:focus-purpose:'+state.session.session_id],ref=rows.session.member_admission?.focus_purpose_ref;
      if(record||ref||purposeGate){
       if(!record||!ref||!purposeGate||this.env.focusPurposeGate!==purposeGate||purposeGate.session_id!==rows.session.session_id||record.released||record.retired||record.cancelled||!same(ref,purposeGate.reference)||record.original_sha256!==ref.original_sha256||record.command_sha256!==ref.command_sha256||record.original.original_id!==ref.original_id||!same(record.original,purposeGate.original))fail('FOCUS_PURPOSE_NOT_CURRENT');
       if(a.intent==='END'||terminal(a.session_status)||rows.journal.desired!=='APPLIED')fail('END_WINS');
       if(!rows.session.started_at){const expiry=Date.parse(record.original.execute_before);if(!Number.isFinite(expiry)||this.now()>=expiry)fail('MEMBER_ADMISSION_REJECTED');}
       // Local cancellation token and protected record share the last synchronous
       // dispatch boundary. This does not attest instantaneous remote revocation.
       const live=purposeGate.isCurrent();if(live&&typeof live.then==='function')Promise.resolve(live).catch(()=>{});
       if(live!==true||this.env.focusPurposeGate!==purposeGate)fail('FOCUS_PURPOSE_NOT_CURRENT');
      }
     }
     // Linearize dispatch inside the same readonly snapshot as current/END/fence.
     // send boxes its Promise, so neither this transaction nor owner END waits for Chrome.
     done(send());
    }catch(e){reject(e);}};
    for(const key of keys){const q=md.get(key);q.onsuccess=()=>{rows[key]=q.result;finish();};}
    for(const [name,store] of [['session','sessions'],['journal','journal']]){const q=tx.objectStore(store).get([state.session.owner_key,state.session.session_id]);q.onsuccess=()=>{rows[name]=q.result;finish();};}
   });}catch(e){throw reason??e;}
  });
 }
 async setOwnedFocusRulePresence(state, present) {
  const rules=state.journal.rules;
  if(!rules.length)return;
  const dnr=this.chrome.declarativeNetRequest;
  const actual=await dnr.getSessionRules();
  const installed=new Map(actual.map(rule=>[rule.id,rule]));
  for(const rule of rules){
   const found=installed.get(rule.id);
   if(found&&!same(found,rule))fail('OWNER_MISMATCH');
  }
  if(present){
   const missing=rules.filter(rule=>!installed.has(rule.id));
   if(missing.length)await this.guardedDnrUpdate(state,{addRules:missing},true);
  }else{
   await this.guardedDnrUpdate(state,{removeRuleIds:rules.map(rule=>rule.id)});
  }
  await this.verifyOwnedFocusRulePresence(state,present);
 }
 async verifyOwnedFocusRulePresence(state,present){
  const observed=new Map((await this.chrome.declarativeNetRequest.getSessionRules()).map(rule=>[rule.id,rule]));
  const rules=state.journal.rules;
  if(rules.some(rule=>present?!same(observed.get(rule.id),rule):observed.has(rule.id)))fail('STORE_UNCONFIRMED');
 }
 async releaseDnr(state){return this.setOwnedFocusRulePresence(state,false);}
 async suspend(cause='RUNTIME_APPLY_FAILED'){const b=await this.bundle();if(!b||b.a.intent==='END')return;await this.releaseDnr(b.state);await this.updateBundle(b,({a,state,rows,tx})=>{for(const row of rows.filter(r=>r.record_kind==='A1_BINDING'&&r.scope.session_id===a.session_id&&r.resolution==='NONE')){row.ordinary_authority='INACTIVE';row.apply_closed=true;row.record_version=id();tx.objectStore('metadata').put(row);}invalidateAggregate(a,state.session,state.journal,tx,cause);return a;});}
 async cleanupInactive(bundle,priorityTab=null){
  // Navigation and scheduled checks join the same original cleanup operation.
  // Joining is not a second RELEASE dispatch or a failed-operation retry.
  if(this.cleanupFlight)return this.cleanupFlight;
  const work=this.cleanupInactiveOnce(bundle,priorityTab);this.cleanupFlight=work;
  try{return await work;}finally{if(this.cleanupFlight===work)this.cleanupFlight=null;}
 }
 async nativeCleanupHandoff(bundle,b){
  if(!this.d1||!this.nrEnabled(bundle.a))return false;const fresh=await this.bundle();
  if(!fresh||fresh.a.session_id!==bundle.a.session_id||fresh.a.owner_context!==bundle.a.owner_context||fresh.a.executor_id!==bundle.a.executor_id||fresh.ownerFenceEpoch!==bundle.ownerFenceEpoch||!same(fresh.a.snapshot_ref,bundle.a.snapshot_ref)||fresh.a.desired_revision!==bundle.a.desired_revision||!['RUNNING','NATIVE_VERIFYING'].includes(fresh.a.session_status)||fresh.a.intent==='END'||fresh.a.nr_first_failure)return false;
  this.nrCheck(fresh.a);const current=fresh.bindings.find(x=>same(x.scope,b.scope));
  if(current?.resolution==='GONE_NATIVE'){await this.d1.verifyResolved(fresh);return true;}
  if(current?.resolution==='NONE'&&!this.d1.replacementPending()){
   const retired=await this.d1.committedReplacement(fresh,current);if(retired){await this.d1.verifyResolved(retired);return true;}
  }
  if(current?.resolution==='NONE'&&this.d1.replacementPending()&&this.nrPending(fresh.a)&&fresh.a.session_status==='NATIVE_VERIFYING'){
   if(!await this.dnrVerified(fresh.state))fail('REVALIDATION_REQUIRED');this.nrCheck(fresh.a);
   throw new Error('REVALIDATION_REQUIRED',{cause:{native_observation:{origin:'ROOT_CHROME_RETIREMENT',reason:'DOCUMENT_RETIREMENT_PENDING',observed_at:new Date(this.now()).toISOString(),authority_granted:false}}});
  }return false;
 }
 async cleanupInactiveOnce(bundle,priorityTab=null){for(let b of bundle.bindings.filter(r=>r.resolution==='NONE'&&r.ordinary_authority!=='ACTIVE').sort((a,b)=>Number(b.scope.tab_id===priorityTab)-Number(a.scope.tab_id===priorityTab)||Number(a.readiness==='PROVISIONAL')-Number(b.readiness==='PROVISIONAL'))){const current=await this.store.read(b.key);if(current&&same(current.scope,b.scope)&&current.resolution==='RELEASE_VERIFIED'&&releaseConfirmed(current.release_evidence))continue;if(!await this.reachable(b)){if(await this.nativeCleanupHandoff(bundle,b))continue;fail('CLEANUP_REQUIRED');}try{if(b.readiness==='PROVISIONAL')b=await this.bootstrap(b);const latest=await this.bundle();await this.release(b,latest.a,true,latest.ownerFenceEpoch);}catch(e){throw new Error('CLEANUP_REQUIRED',{cause:e});}}}
 async prepareNativeIdentity(bundle){
  // Only pre-attest a committed exact native identity inside an already open
  // NR window. QUERY/registration grants no applied effect or RUNNING proof.
  if(!this.nrPending(bundle.a)||bundle.a.intent==='END'||this.nrReportPending||!['VERIFYING','FRESH_ATTEST'].includes(bundle.a.native_transition.phase))return;
  this.nrCheck(bundle.a);const c=await this.census(bundle.state.session.snapshot,{identityOnly:true}),capacity=capacityProfile(await this.registry.rows(),bundle.a,this.d1b5);if(c.required.length>(capacity?.max_documents??4))fail('CLEANUP_CAPACITY');
  this.ndCensusCheck(bundle,c);await this.nrStage('FRESH_ATTEST');
  for(const item of c.required){const fresh=await this.bundle();if(fresh.a.intent==='END')return;this.nrCheck(fresh.a);
   if(!fresh.bindings.some(b=>b.resolution==='NONE'&&b.ordinary_authority==='ACTIVE'&&b.readiness==='READY'&&b.scope.tab_id===item.tabId&&b.scope.document_id===item.documentId))await this.prepare(fresh.a,item);
   this.nrCheck((await this.bundle()).a);
  }
 }
 // Final dispatch uses the existing readonly-snapshot pattern of guardedDnrUpdate.
 // No await may separate final END/fence/deadline checks from the effect call.
 async dispatchScheduledEffect(state,send){
  const observed=await this.bundle({includeBindings:false});
  if(!observed||observed.a.session_id!==state.session.session_id||observed.a.owner_context!==state.session.owner_key||observed.a.executor_id!==state.session.executor_id||!same(observed.state.session.snapshot,state.session.snapshot)||!same(observed.state.journal.rules,state.journal.rules))fail('OWNER_MISMATCH');
  const deadline=await this.scheduledApplyGate(observed),authority=this.env.dnrAuthorityState?.();
  if(authority?.pending)fail('OWNER_MISMATCH');
  const owner=await this.env.owner();
  if(owner.owner_key!==state.session.owner_key||owner.installation_id!==state.session.executor_id)fail('OWNER_MISMATCH');
  let reason,rejected=false;
  try{const dispatched=await this.env.db.transaction('readonly',(tx,done)=>{
   const md=tx.objectStore('metadata'),keys=['current','a1:aggregate:'+state.session.session_id,'a1:owner-fence','start:'+state.session.start_request_id,'member:schedule-deadline:'+state.session.session_id],rows={};let pending=keys.length+2;
   const reject=e=>{rejected=true;reason=e;tx.abort();};
   const finish=()=>{if(--pending)return;try{
    const a=rows[keys[1]],f=rows[keys[2]],current=rows.current;
    if(!a||!f||!current||current.execution_contract!==VERSION||current.owner_key!==state.session.owner_key||current.session_id!==state.session.session_id||f.transitioning||f.epoch!==observed.ownerFenceEpoch||f.owner_context!==state.session.owner_key||!same(a,observed.a)||!same(rows.session,observed.state.session)||!same(rows.journal,observed.state.journal))fail('GENERATION_CHANGED');
    this.nrCheck(a);this.dom?.check(a);
    if(a.intent==='END'||terminal(a.session_status)||rows.journal.desired!=='APPLIED')fail('END_WINS');
    if(!rows.session.started_at){const expiry=Date.parse(rows.session.member_admission?.command?.execute_before);if(!Number.isFinite(expiry)||this.now()>=expiry)fail('MEMBER_ADMISSION_REJECTED');}
    if(deadline&&!same(deadline,rows[keys[4]]))fail('GENERATION_CHANGED');
    this.assertScheduledRow({a,state:{session:rows.session},ownerFenceEpoch:f.epoch},rows[keys[3]],rows[keys[4]]);
    if(typeof this.env.dnrAuthorityState==='function'&&(authority?.pending||this.env.dnrAuthorityState()!==authority))fail('OWNER_MISMATCH');
    // Box the Promise: invoke inside the snapshot, await completion outside it.
    const result=Promise.resolve(send());
    // Observe an immediate rejection while the readonly transaction completes;
    // await the original Promise below without replacing its rejection value.
    void result.catch(()=>{});done({result});
   }catch(e){reject(e);}};
   for(const key of keys){const q=md.get(key);q.onsuccess=()=>{rows[key]=q.result;finish();};}
   for(const name of ['session','journal']){const q=tx.objectStore(name==='session'?'sessions':'journal').get([state.session.owner_key,state.session.session_id]);q.onsuccess=()=>{rows[name]=q.result;finish();};}
  });return await dispatched.result;}catch(e){throw rejected?reason:e;}
 }
 async scheduledApplyGate(bundle){
  const start=await this.store.read('start:'+bundle.state.session.start_request_id);
  if(!start?.schedule_plan)return;
  const row=await new ScheduleDeadline(this).read(bundle.a.session_id);
  this.assertScheduledRow(bundle,start,row);return row;
 }
 assertScheduledRow(bundle,start,row){
  if(!start?.schedule_plan)return;
  if(!row||!same(row.plan,start.schedule_plan))fail('SCHEDULE_DEADLINE_NOT_FOUND');
  new ScheduleDeadline(this).scope(bundle,row);
  if(bundle.a.intent==='END'||terminal(bundle.a.session_status))fail('END_WINS');
  if(!bundle.state.session.started_at){const expiry=Date.parse(bundle.state.session.member_admission?.command?.execute_before);if(!Number.isFinite(expiry)||this.now()>=expiry)fail('MEMBER_ADMISSION_REJECTED');}
  const wall=this.now(),mono=this.mono();
  // Last awaited protected read has completed. Do not re-anchor or fabricate a proof.
  this.scheduledTimeLeft(row,wall,mono);
 }
 scheduledTimeLeft(row,wall,mono){
  if(!Number.isFinite(wall)||!Number.isFinite(mono)||mono<row.anchor_mono)fail('SCHEDULE_CLOCK_UNCONFIRMED');
  const remaining=Date.parse(row.plan.scheduled_end_at)-row.anchor_wall-(mono-row.anchor_mono);
  if(!Number.isFinite(remaining))fail('SCHEDULE_CLOCK_UNCONFIRMED');
  if(row.phase!=='ARMED'||remaining<=0)fail('SCHEDULE_DEADLINE_EXPIRED');
  return Math.ceil(remaining);
 }
 recordRunningTime(time,at,wall,monotonic,scheduleRow){
  const remaining=scheduleRow
   ?this.scheduledTimeLeft(scheduleRow,wall,monotonic)
   :Math.max(0,time.target_ms-time.confirmed_run_ms);
  time.last_trusted_at=at;
  time.clock_quality='VERIFIED';
  time.active_duration_ms=Math.min(time.target_ms,time.confirmed_run_ms);
  time.overrun_ms=Math.max(0,time.confirmed_run_ms-time.target_ms);
  time.remaining_ms=remaining;
  time.planned_end_at=scheduleRow?.plan.scheduled_end_at??new Date(wall+remaining).toISOString();
 }
 async basicFocusRecord(bundle){
  if(!bundle?.a)return null;
  const hold=await this.store.read('member:basic-focus-hold:'+bundle.a.session_id);
  if(!hold)return null;
  if(hold.owner_key!==bundle.a.owner_context||hold.executor_id!==bundle.a.executor_id||
    hold.policy_snapshot_id!==bundle.a.snapshot_ref.policy_snapshot_id||
    !['PAUSING','PAUSED','RESUMING','RUNNING'].includes(hold.phase))fail('OWNER_MISMATCH');
  return hold;
 }
 async basicFocusHold(bundle){
  if(!bundle?.a||bundle.a.intent==='END'||terminal(bundle.a.session_status))return null;
  const record=await this.basicFocusRecord(bundle);
  return record?.phase==='RUNNING'?null:record;
 }
 async freezeBasicFocus(command){
  const bundle=await this.bundle();
  if(!bundle||bundle.a.session_status!=='RUNNING'||bundle.a.intent==='END'||
    command?.type!=='PAUSE_FOCUS'||command.session_id!==bundle.a.session_id||
    command.executor_id!==bundle.a.executor_id||
    command.policy_snapshot_id!==bundle.a.snapshot_ref.policy_snapshot_id||
    !Number.isFinite(Date.parse(command.execute_before))||Date.parse(command.execute_before)<=this.now())
   fail('INVALID_TRANSITION');
  const key='member:basic-focus-hold:'+bundle.a.session_id;
  await this.updateBundle(bundle,({a,state,rows,tx})=>{
   const previous=rows.find(row=>row.key===key);
   if(previous&&previous.phase!=='RUNNING'){
    if(previous.command_id!==command.command_id)fail('OPERATION_CONFLICT');
    return a;
   }
   closeInterval(a,state.session,state.journal,tx);
   a.commit_fence=null;
   a.record_version=id();
   state.session.planned_end_at=null;
   tx.objectStore('metadata').put({
    key,owner_key:a.owner_context,executor_id:a.executor_id,policy_snapshot_id:a.snapshot_ref.policy_snapshot_id,
    command_id:command.command_id,phase:'PAUSING',revision:command.desired_revision,remaining_ms:a.time.remaining_ms
   });
   tx.objectStore('metadata').put(a);
   saveSession(tx,state.session,state.journal);
   return a;
  });
  this.clock=null;
  const frozen=await this.bundle();
  if((await this.basicFocusHold(frozen))?.command_id!==command.command_id)fail('STORE_UNCONFIRMED');
  await this.setOwnedFocusRulePresence(frozen.state,false);
  return frozen.state;
 }
 async restoreBasicFocus(command){
  const bundle=await this.bundle();
  const hold=await this.basicFocusHold(bundle);
  if(!hold||!['PAUSED','RESUMING'].includes(hold.phase)||command?.type!=='RESUME_FOCUS'||
    command.session_id!==bundle.a.session_id||command.executor_id!==bundle.a.executor_id||
    command.policy_snapshot_id!==bundle.a.snapshot_ref.policy_snapshot_id||
    !Number.isFinite(Date.parse(command.execute_before))||Date.parse(command.execute_before)<=this.now()||
    !(hold.remaining_ms>0))fail('INVALID_TRANSITION');
  if(hold.phase==='RESUMING'&&hold.resume_command_id!==command.command_id)fail('OPERATION_CONFLICT');
  await this.updateBundle(bundle,({a,rows,tx})=>{
   const current=rows.find(row=>row.key===hold.key);
   if(!same(current,hold)||a.intent==='END')fail('GENERATION_CHANGED');
   tx.objectStore('metadata').put({...hold,phase:'RESUMING',resume_command_id:command.command_id,report_id:null});
   return a;
  });
  const pending=await this.bundle();
  if((await this.basicFocusHold(pending))?.resume_command_id!==command.command_id)fail('STORE_UNCONFIRMED');
  // Keep the timer frozen during the rule write and until the Server acknowledges it.
  await this.setOwnedFocusRulePresence(pending.state,true);
  return pending.state;
 }
 async confirmBasicFocusTransition(hold,pending,confirmed){
  const bundle=await this.bundle(), resumed=confirmed.execution_status==='RUNNING';
  if(!Number.isSafeInteger(confirmed.remaining_ms)||confirmed.remaining_ms!==bundle?.a.time.remaining_ms||
    confirmed.desired_revision!==pending.body.desired_revision+1||
    (resumed&&!Number.isFinite(Date.parse(confirmed.planned_end_at))))fail('FOCUS_TRANSITION_UNCONFIRMED');
  await this.updateBundle(bundle,({a,state,rows,tx})=>{
   const outbox='member:outbox:'+pending.body.report_id;
   if(a.intent==='END'||!same(rows.find(row=>row.key===hold.key),hold)||!same(rows.find(row=>row.key===outbox),pending))fail('GENERATION_CHANGED');
   const metadata=tx.objectStore('metadata');
   metadata.put({...hold,phase:resumed?'RUNNING':'PAUSED',revision:confirmed.desired_revision,remaining_ms:confirmed.remaining_ms});
   metadata.put({...pending,acked:true});
   if(resumed){
    a.time.last_trusted_at=null;
    a.time.planned_end_at=confirmed.planned_end_at;
    a.record_version=id();
    state.session.planned_end_at=confirmed.planned_end_at;
    metadata.put(a);
    saveSession(tx,state.session,state.journal);
   }
   return a;
  });
 }
 async reconcile(){await this.ready;let bundle=await this.bundle();if(!bundle||terminal(bundle.state.session.status))return bundle?.state??null;if(bundle.a.intent==='END')return this.finish();if(await this.basicFocusHold(bundle))return bundle.state;
 await this.scheduledApplyGate(bundle);
  if(this.dom?.pending(bundle.a)){if(!await this.dom.finish(bundle))return bundle.state;bundle=await this.bundle();}if(this.nrEnabled(bundle.a)&&(bundle.a.nr_first_failure||bundle.a.native_transition?.phase==='FAILED'))return bundle.state;this.nrCheck(bundle.a);if(this.d1?.replacementPending())return bundle.state;if(this.nrPending(bundle.a)&&this.nrReportPending)return bundle.state;
  const owner=await this.env.owner();await this.fence(owner);this.snapshot=structuredClone(bundle.state.session.snapshot);preflight(this.snapshot,this.env.policy,{browserSiteTiming:this.env.browserSiteTiming===true});
  // Deny impossible fresh coverage before consuming any original cleanup budget.
  // END is handled above; old owner reservations are still checked atomically in reserve.
  const capacity=capacityProfile(await this.registry.rows(),bundle.a,this.d1b5);let initialCensus;try{initialCensus=await this.census(this.snapshot);}catch(e){if(e.message==='REVALIDATION_REQUIRED'){const fresh=await this.bundle();if(this.d1?.replacementPending()&&fresh?.a.session_id===bundle.a.session_id&&fresh.a.owner_context===bundle.a.owner_context&&fresh.a.executor_id===bundle.a.executor_id&&fresh.ownerFenceEpoch===bundle.ownerFenceEpoch&&same(fresh.a.snapshot_ref,bundle.a.snapshot_ref)&&fresh.a.desired_revision===bundle.a.desired_revision&&fresh.a.session_status==='NATIVE_VERIFYING'&&this.nrPending(fresh.a)&&fresh.a.intent!=='END'&&!fresh.a.nr_first_failure){this.nrCheck(fresh.a);if(!await this.dnrVerified(fresh.state))fail('REVALIDATION_REQUIRED');this.nrCheck(fresh.a);return fresh.state;}await this.cleanupInactive(bundle);if(e.cause?.native_observation?.reason==='LOADING')await this.prepareNativeIdentity(await this.bundle());}throw e;}if(initialCensus.required.length>(capacity?.max_documents??4))fail('CLEANUP_CAPACITY');
  if(await this.ndBegin(bundle,initialCensus))return this.env.db.load();if(this.p1)bundle=await this.p1.transitions(bundle);bundle=await this.bundle();if(this.d1?.replacementPending()){this.nrCheck(bundle.a);return bundle.state;}if(this.dom?.pending(bundle.a)){this.dom.check(bundle.a);this.requestCheck();return bundle.state;}await this.cleanupInactive(bundle);bundle=await this.bundle();const census=await this.census(this.snapshot);
  if(await this.ndBegin(bundle,census))return this.env.db.load();
  const restartDeadline=Date.parse(bundle.state.session.planned_end_at);
  const restartCommand=bundle.state.session.member_admission?.command;
  const elapsedSiteDeadline=this.env.browserSiteTiming===true&&Number.isFinite(restartDeadline)&&this.now()>=restartDeadline;
  // Chrome did not observe any time while it was closed. Release a restored
  // site-only session at its saved deadline without reopening its interval.
  if(elapsedSiteDeadline&&bundle.a.session_status==='UNKNOWN'&&bundle.a.intent==='RECOVER'&&
    ['PROCESS_STATE_LOST','WORKER_RECREATED'].includes(bundle.a.cause)&&bundle.a.no_target===true&&
    bundle.bindings.length===0&&bundle.state.session.started_at&&restartCommand?.type==='APPLY_POLICY'&&
    !restartCommand.native_transition_contract&&!restartCommand.dom_transition_contract&&!restartCommand.document_transition_contract){
   await this.endIntent(bundle.a.session_id,'TIME_LIMIT');
   return this.finish();
  }
  if(!await this.dnrVerified(bundle.state)){
   if(bundle.a.session_status!=='UNKNOWN'||elapsedSiteDeadline)fail('REVALIDATION_REQUIRED');
   // Recovery may run in a new worker or after the account credential changed.
   await this.env.assertApply?.();
   await this.setOwnedFocusRulePresence(bundle.state,true);
   await this.divert(bundle.state);
  }
  // Old/cached bindings remain cleanup obligations; absence is not GONE.
  const gone=bundle.bindings.filter(b=>b.resolution==='NONE'&&b.ordinary_authority==='ACTIVE'&&!census.required.some(f=>f.documentId===b.scope.document_id&&f.tabId===b.scope.tab_id));
  if(gone.length){await this.invalidate('DOCUMENT_REPLACED',null);fail('CLEANUP_REQUIRED');}
  this.ndCensusCheck(bundle,census);await this.nrStage('FRESH_ATTEST');
  for(const item of census.required){bundle=await this.bundle();if(!bundle.bindings.some(b=>b.resolution==='NONE'&&b.ordinary_authority==='ACTIVE'&&b.scope.document_id===item.documentId&&b.scope.tab_id===item.tabId)){if(this.dom?.pending(bundle.a)){this.dom.check(bundle.a);this.requestCheck();return bundle.state;}if(!await this.prepare(bundle.a,item))return this.env.db.load();}}
  bundle=await this.bundle();if(bundle.a.intent==='END')return this.finish();if(await this.basicFocusHold(bundle))return bundle.state;if(this.dom?.pending(bundle.a)){this.dom.check(bundle.a);this.requestCheck();return bundle.state;}const required=census.required.map(f=>bundle.bindings.find(b=>b.resolution==='NONE'&&b.ordinary_authority==='ACTIVE'&&b.scope.document_id===f.documentId&&b.scope.tab_id===f.tabId));
  if(required.some(b=>!b))fail('GENERATION_CHANGED');
  // Native census can await while END commits outside the execution queue.
  // Observe its durable intent atomically; no APPLY bookkeeping is written after END.
  const endWon=await this.registry.update((rows,tx)=>{const a=rows.find(r=>r.key===bundle.a.key);if(a.intent==='END')return true;a.r0=required.map(b=>b.scope.binding_id);a.no_target=required.length===0;tx.objectStore('metadata').put(a);return false;});
  if(endWon)return this.finish();
  await this.nrStage('FRESH_APPLY');
  for(let b of required){const current=await this.store.read(b.key),a=(await this.bundle()).a,nativeSeen=this.registry.proofs.get(current.scope.binding_id);if(this.dom?.pending(a)){this.dom.check(a);this.requestCheck();return this.env.db.load();}if(a.session_status==='RUNNING'&&proof(current)&&current.evidence_generation===a.generation&&nativeSeen&&Date.now()-nativeSeen.at<=35000)continue;const response=await this.dispatch(current,a,control(current,a,current.cleanup_pending?'QUERY':'APPLY'));if(response===null)return this.env.db.load();const afterDispatch=await this.bundle();if(this.nrPending(afterDispatch.a)&&afterDispatch.a.generation!==a.generation){this.requestCheck();return this.env.db.load();}if(!['APPLIED','COVERED','NOT_APPLICABLE'].includes(response.data.result_state)){await this.markUnknown('INVALID_EFFECT_EVIDENCE','RUNTIME_APPLY_FAILED');fail('INVALID_EFFECT_EVIDENCE');}if(this.dom?.pending(afterDispatch.a)||this.dom?.active(afterDispatch.a)&&afterDispatch.a.generation!==a.generation){this.dom.check(afterDispatch.a);this.requestCheck();return this.env.db.load();}}
  bundle=await this.bundle();if(bundle.a.intent==='END')return this.finish();if(await this.basicFocusHold(bundle))return bundle.state;if(this.dom?.pending(bundle.a)){this.dom.check(bundle.a);this.requestCheck();return bundle.state;}const fresh=await this.census(this.snapshot);if(fresh.hash!==census.hash){if(await this.ndBegin(bundle,fresh))return this.env.db.load();if(await this.nrCensusTransition(census,fresh,bundle))return this.env.db.load();await this.markUnknown('GENERATION_CHANGED');fail('GENERATION_CHANGED');}
  if(!bundle.a.r0.every(bid=>{const b=bundle.bindings.find(x=>x.scope.binding_id===bid);return b&&proof(b)&&b.evidence_generation===bundle.a.generation;})){await this.markUnknown('RUNNING_GATE_DENIED');fail('RUNNING_GATE_DENIED');}
  const ownerFenceEpoch=await this.fence(owner);
  const scheduleRow=await this.scheduledApplyGate(bundle);
  const old=structuredClone(bundle.a),a=bundle.a,state=bundle.state,wall=this.now(),monotonic=this.mono();
  if(this.clock&&Math.abs((wall-this.clock.wall)-(monotonic-this.clock.mono))>2000){await this.markUnknown('REVALIDATION_REQUIRED');this.clock=null;fail('REVALIDATION_REQUIRED');}
  const at=new Date(wall).toISOString();let interval=null,event=null;
  this.nrCheck(a);if(a.session_status==='RUNNING'&&a.time.last_trusted_at){const delta=wall-Date.parse(a.time.last_trusted_at);if(delta<0||delta>30000){await this.markUnknown('REVALIDATION_REQUIRED');fail('REVALIDATION_REQUIRED');}a.time.confirmed_run_ms+=delta;}
  this.recordRunningTime(a.time,at,wall,monotonic,scheduleRow);
  if(!a.time.open_interval_id){const iid=id();a.time.open_interval_id=iid;a.local_links.interval_ids.push(iid);interval={owner_key:a.owner_context,session_id:a.session_id,interval_id:iid,kind:'RUN',start_at:at,end_at:null,duration_ms:null,quality:'CONFIRMED'};if(!state.session.started_at){state.session.started_at=at;state.session.last_local_seq++;event=this.event(state.session,'SESSION_STARTED');a.local_links.first_started_event_id=event.event_id;}}
  if(this.nrPending(a)){a.native_transition.phase='CONFIRMED';a.native_transition.last_seen_at=wall;}if(a.effect_transition?.phase==='READY'){this.dom.check(a);a.effect_transition.phase='CONFIRMED';}a.phase='RUNNING';a.session_status='RUNNING';a.cause='NONE';a.record_version=id();a.session_revision=bump(a.session_revision);a.commit_fence={commit_id:id(),expected_record_version:a.record_version,expected_session_revision:a.session_revision,expected_generation:a.generation,owner_fence_epoch:ownerFenceEpoch,native_view_sha256:fresh.hash,dnr_rules_sha256:await digest(state.journal.rules),checked_at:at,route_guard_ready:this.watchReady,policy_preflight_verified:true,dnr_verified:true,prepared_commit_recheck_verified:true};a.local_links.record_status=a.local_links.record_status==='PENDING'?'PARTIAL':a.local_links.record_status;
  state.session.status='RUNNING';state.session.last_confirmed_at=at;state.session.planned_end_at=a.time.planned_end_at;state.session.active_duration_ms=a.time.active_duration_ms;state.session.overrun_ms=a.time.overrun_ms;state.journal.observed='APPLIED';
  const publishing=(a.native_transition?.phase==='CONFIRMED'&&old.native_transition?.phase!=='CONFIRMED'&&this.env.onNativeConfirmed)||(a.effect_transition?.phase==='CONFIRMED'&&old.effect_transition?.phase!=='CONFIRMED'&&this.env.onEffectConfirmed)||(old.session_status==='STARTING'&&this.env.onInitialConfirmed);
  let fence=null,confirmed=false;if(publishing){let release;fence={promise:new Promise(resolve=>{release=resolve;}),deadline_at:Math.min(wall+5000,...(old.native_transition&&old.native_transition.phase!=='CONFIRMED'?[old.native_transition.deadline_at]:[]),...(old.effect_transition?.phase==='READY'?[old.effect_transition.deadline_at]:[])),release:result=>release(result)};this.runningConfirmationPending=fence;}
  try{
  await this.store.commitBundle({aggregate:a,session:state.session,journal:state.journal,interval,event,expectedRecordVersion:old.record_version,expectedRevision:old.session_revision,expectedGeneration:old.generation,ownerFenceEpoch:a.commit_fence.owner_fence_epoch});
  if(!await this.verifyNative(a)){const current=await this.bundle(),observed=await this.census(this.snapshot);if(await this.ndBegin(current,observed))return this.env.db.load();if(await this.nrCensusTransition(fresh,observed,current))return this.env.db.load();await this.markUnknown('GENERATION_CHANGED');fail('GENERATION_CHANGED');}if(a.native_transition?.phase==='CONFIRMED'&&old.native_transition?.phase!=='CONFIRMED'&&this.env.onNativeConfirmed)await this.waitNativePublication(old,()=>this.env.onNativeConfirmed());if(a.effect_transition?.phase==='CONFIRMED'&&old.effect_transition?.phase!=='CONFIRMED'&&this.env.onEffectConfirmed)await this.env.onEffectConfirmed();if(old.session_status==='STARTING'&&this.env.onInitialConfirmed)await this.env.onInitialConfirmed();if(fence&&this.nrPending(old))this.nrCheck(old);this.clock={wall,mono:monotonic};await this.chrome.alarms.create('focurve-member-a1-check',{when:wall+5000});if(a.time.remaining_ms===0){await this.endIntent(a.session_id,'TIME_LIMIT');return this.finish();}confirmed=true;return this.env.db.load();
  }finally{if(fence){fence.release(confirmed);if(this.runningConfirmationPending===fence)this.runningConfirmationPending=null;}}
 }
 // Network delivery cannot keep the Core queue waiting past the same NR fence.
 // A late callback may acknowledge its immutable Outbox row, but cannot resume
 // this reconcile or erase the first UNKNOWN failure after this wait rejects.
 async waitNativePublication(a,publish){
  this.nrCheck(a);const waitStarted=this.now(),remaining=a.native_transition.deadline_at-waitStarted;let timer;
  try{
   await Promise.race([Promise.resolve().then(publish),new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(new Error('REVALIDATION_REQUIRED',{cause:{stage:'NATIVE_TRANSITION_GUARD',rejected_fields:['deadline_at'],transition_phase:a.native_transition.phase}})),remaining);
   })]);
   this.nrCheck(a);
  }catch(e){throw labelWait(e,'REPORT_PUBLICATION_WAIT',a.native_transition.phase,waitStarted,this.now());}finally{clearTimeout(timer);}
 }
 async waitRunningConfirmation(){const fence=this.runningConfirmationPending;if(!fence)return;const remaining=fence.deadline_at-this.now();if(remaining<=0)fail('REVALIDATION_REQUIRED');let timer;try{const ok=await Promise.race([fence.promise,new Promise(resolve=>{timer=setTimeout(()=>resolve(false),remaining);})]);if(!ok||this.now()>=fence.deadline_at)fail('REVALIDATION_REQUIRED');}finally{clearTimeout(timer);}}
 event(s,type){const eid=id();return {owner_key:s.owner_key,event_id:eid,session_id:s.session_id,ack:false,payload:{schema_version:'1.1',event_id:eid,executor_id:s.executor_id,session_id:s.session_id,policy_snapshot_id:s.snapshot.policy_snapshot_id,event_type:type,occurred_at:type==='SESSION_ENDED'&&s.ended_at?s.ended_at:type==='SESSION_STARTED'&&s.started_at?s.started_at:instant(),local_seq:s.last_local_seq,payload:{}}};}
 async verifiedEndTime(bundle) {
  const {a,state}=bundle;
  const anchor=this.clock;
  const last=Date.parse(a.time.last_trusted_at);
  if(a.session_status!=='RUNNING'||a.phase!=='RUNNING'||a.intent==='END'||!a.commit_fence||
     a.time.clock_quality!=='VERIFIED'||!a.time.open_interval_id||!anchor||last!==anchor.wall||
     state.journal.desired!=='APPLIED'||state.journal.observed!=='APPLIED'||this.d1?.replacementPending())return null;
  const wall=this.now(), mono=this.mono(), delta=wall-last, elapsed=mono-anchor.mono;
  if(!Number.isFinite(delta)||!Number.isFinite(elapsed)||delta<=0||delta>30000||
     elapsed<0||Math.abs(delta-elapsed)>2000||wall>Date.parse(a.time.planned_end_at))return null;

  // Only observe the current generation. END must still release if Chrome stalls.
  let timer;
  try {
   const verified=await Promise.race([this.verifyNative(a),
    new Promise(resolve=>{timer=setTimeout(()=>resolve(false),500);})]);
   return verified&&this.clock===anchor&&!this.d1?.replacementPending()?wall:null;
  } catch {
   return null;
  } finally {clearTimeout(timer);}
 }

 async endIntent(sessionId,origin='USER_END'){const releaseTransition=this.p1?.holdTransition();try{const bundle=await this.bundle();if(!bundle||bundle.a.session_id!==sessionId)fail('SESSION_NOT_FOUND');const endAt=origin==='USER_END'?await this.verifiedEndTime(bundle):null;return await this.updateBundle(bundle,({a,state,tx,rows})=>{if(origin==='USER_END'&&state.session.status==='STARTING')fail('INVALID_TRANSITION');if(terminal(a.session_status)||a.intent==='END'&&(a.end_origin===origin||a.end_origin==='USER_END'))return a;if(endAt!==null&&same(a,bundle.a)&&same(state.journal,bundle.state.journal)&&
    a.r0.every(bid=>{
     const binding=bundle.bindings.find(b=>b.scope.binding_id===bid);
     const current=rows.find(b=>b.key===binding?.key);
     const seen=this.registry.proofs.get(bid);
     const age=seen?Date.now()-seen.at:NaN;
     return current&&same(current,binding)&&proof(current)&&current.evidence_generation===a.generation&&age>=0&&age<=35000;
    })){
   a.time.confirmed_run_ms+=endAt-Date.parse(a.time.last_trusted_at);
   a.time.last_trusted_at=new Date(endAt).toISOString();
  }
  closeInterval(a,state.session,state.journal,tx);a.intent='END';if(a.effect_transition&&['VERIFYING','READY'].includes(a.effect_transition.phase))a.effect_transition.phase='CANCELLED';if(origin==='USER_END'||!a.end_origin)a.end_origin=origin;a.phase='ENDING';a.session_status='ENDING';a.cause=origin==='USER_END'?'USER_END':origin==='TIME_LIMIT'?'TIME_LIMIT':'START_APPLY_FAILED';a.commit_fence=null;a.generation=bump(a.generation);a.session_revision=bump(a.session_revision);a.desired_revision=bump(a.desired_revision);a.record_version=id();a.cleanup_pending=true;state.session.status='ENDING';state.journal.desired='RELEASED';state.journal.revision=a.desired_revision;state.journal.action_seq=bump(state.journal.action_seq);a.local_links.journal_revision=a.desired_revision;a.local_links.journal_action_seq=state.journal.action_seq;tx.objectStore('metadata').put(a);saveSession(tx,state.session,state.journal);return a;},{endIntent:true});}finally{try{await this.p1?.refreshExecuting(null);}finally{releaseTransition?.();}}}
 end(sessionId){return this.endIntent(sessionId).then(()=>this.serial(()=>this.finish()));}
 async finish(){let bundle=await this.bundle();if(!bundle)return null;const state=bundle.state;if(terminal(state.session.status))return state;
  const actual=await this.chrome.declarativeNetRequest.getSessionRules();for(const r of state.journal.rules){const found=actual.find(x=>x.id===r.id);if(found&&!same(found,r))fail('OWNER_MISMATCH');}if(state.journal.rules.length)await this.guardedDnrUpdate(state,{removeRuleIds:state.journal.rules.map(x=>x.id)});if((await this.chrome.declarativeNetRequest.getSessionRules()).some(x=>state.journal.rules.some(r=>r.id===x.id)))fail('REVALIDATION_REQUIRED');
  for(let b of bundle.bindings.filter(x=>x.resolution==='NONE').sort((a,b)=>Number(a.readiness==='PROVISIONAL')-Number(b.readiness==='PROVISIONAL'))){if(!await this.reachable(b)){const restored=await this.env.db.load(),original=state.session;if(!restored?.session||restored.session.owner_key!==original.owner_key||restored.session.session_id!==original.session_id||restored.session.executor_id!==original.executor_id||restored.session.start_request_id!==original.start_request_id||!same(restored.session.snapshot,original.snapshot))fail('GENERATION_CHANGED');return restored;}try{if(b.readiness==='PROVISIONAL')b=await this.bootstrap(b);const latest=await this.bundle();await this.release(b,latest.a,b.ordinary_authority!=='ACTIVE'||b.control_seq===Number.MAX_SAFE_INTEGER,latest.ownerFenceEpoch);}catch(e){
   this.captureFirstFailure(e,bundle);
   const code=typeof e?.message==='string'&&e.message?e.message:'RESPONSE_UNCONFIRMED';
   // Failed release remains unresolved. Preserve the first rejection if storing
   // or reading uncertainty fails; never manufacture a terminal release result.
   try{await this.markUnknown(code,'RESPONSE_UNCONFIRMED',null,bundle);const restored=await this.env.db.load(),original=bundle.state.session;if(!restored?.session||restored.session.owner_key!==original.owner_key||restored.session.session_id!==original.session_id||restored.session.executor_id!==original.executor_id||restored.session.start_request_id!==original.start_request_id||!same(restored.session.snapshot,original.snapshot))throw e;return restored;}catch{throw e;}
  }}
  bundle=await this.bundle();if(bundle.bindings.some(b=>b.cleanup_pending||b.resolution==='NONE'))fail('CLEANUP_REQUIRED');if(this.d1)await this.d1.verifyResolved(bundle);const old=structuredClone(bundle.a),a=bundle.a,s=bundle.state.session,j=bundle.state.journal,at=instant();a.cleanup_pending=false;a.phase=a.end_origin==='SYSTEM_START_FAILURE'&&!s.started_at?'START_FAILED':'ENDED';a.session_status=a.phase;a.time.open_interval_id=null;a.time.planned_end_at=null;a.commit_fence=null;a.record_version=id();s.status=a.session_status;s.ended_at??=at;s.policy_released_at=at;s.expires_at=new Date(Date.parse(s.ended_at)+30*86400000).toISOString();s.record_status='PARTIAL';a.local_links.expires_at=s.expires_at;a.local_links.record_status='PARTIAL';j.observed='RELEASED';s.last_local_seq++;const event=this.event(s,'SESSION_ENDED');await this.store.commitBundle({aggregate:a,session:s,journal:j,event,expectedRecordVersion:old.record_version,expectedRevision:old.session_revision,expectedGeneration:old.generation,ownerFenceEpoch:await this.fence(await this.env.owner())});await this.chrome.alarms.clear('focurve-member-a1-check');const restored=await this.env.db.load();if(!restored?.session||restored.session.owner_key!==s.owner_key||restored.session.session_id!==s.session_id||restored.session.executor_id!==s.executor_id||restored.session.start_request_id!==s.start_request_id||!same(restored.session.snapshot,s.snapshot))fail('GENERATION_CHANGED');return restored;
 }
 async invalidate(cause,tabId=null,documentId=null,selection=null,failure=null){if(this.d1&&cause==='TAB_REMOVED')fail('UNAUTHORIZED_SENDER');const releaseTransition=this.p1?.holdTransition();try{await this.ready;const bundle=await this.bundle();if(!bundle||terminal(bundle.state.session.status))return;if(selection&&bundle.a.session_id!==selection.session)fail('GENERATION_CHANGED');const targets=bundle.bindings.filter(b=>b.resolution==='NONE'&&(!selection||selection.bindingIds.includes(b.scope.binding_id))&&(tabId===null||b.scope.tab_id===tabId));if(tabId===null||targets.length)await this.recordFirstFailureBeforeUnknown(bundle,failure??Error(cause,{cause:{stage:'CORE_INVALIDATE',rejected_fields:[]}}));await this.updateBundle(bundle,({a,state,rows,tx})=>{if(selection&&a.session_id!==selection.session)fail('GENERATION_CHANGED');const affected=rows.filter(x=>x.record_kind==='A1_BINDING'&&x.scope.session_id===a.session_id&&x.resolution==='NONE'&&(!selection||selection.bindingIds.includes(x.scope.binding_id))&&(tabId===null||x.scope.tab_id===tabId));if(tabId!==null&&affected.length===0)return a;for(const b of affected){b.ordinary_authority='INACTIVE';b.apply_closed=true;b.native_lifecycle='UNCONFIRMED';if(cause==='TAB_REMOVED'){b.resolution='GONE_NATIVE';b.native_resolution_event='TAB_REMOVED';b.native_lifecycle='GONE';b.cleanup_pending=false;}b.record_version=id();tx.objectStore('metadata').put(b);}a.generation=bump(a.generation);invalidateAggregate(a,state.session,state.journal,tx,cause==='BFCACHE'?'BFCACHE':'RESPONSE_UNCONFIRMED');return a;});this.clock=null;this.requestCheck();}finally{try{await this.p1?.refreshExecuting(tabId);}finally{releaseTransition?.();}}}
 async unchangedHistory(d,seen){
  // Native HISTORY carries no Content route epoch. Even an equal URL cannot
  // certify that the receiver still owns its observer after a route event.
  // A QUERY reply is only a past observation; use the existing bounded NR
  // RELEASE/new-Binding/APPLY path instead of retaining old authority.
  return false;
 }
 async nrRejectUncertain(b){
  const rows=await this.registry.rows();if(rows.some(o=>o.record_kind==='A1_OPERATION'&&o.command?.payload?.scope?.session_id===b.a.session_id&&['IN_FLIGHT','IN_DOUBT'].includes(o.phase))){await this.markUnknown('STORE_UNCONFIRMED');fail('STORE_UNCONFIRMED');}
 }
 async nrReplan(b){
  if(!this.nrPending(b.a)||b.a.intent==='END')return false;await this.nrRejectUncertain(b);this.nrCheck(b.a);
  let refreshedSet=null;
  if(b.a.native_transition.transition_kind==='DOCUMENT_ADDITION'){
   const first=await this.census(b.state.session.snapshot,{identityOnly:true}),second=await this.census(b.state.session.snapshot,{identityOnly:true}),prior=b.a.native_transition.document_set.documents;
   if(first.hash!==second.hash||first.view.length!==prior.length||first.view.some(v=>v.lifecycle!=='active'||!prior.some(p=>p.tab_id===v.tabId&&p.document_id===v.documentId)))fail('REVALIDATION_REQUIRED');
   const documents=[];for(const v of first.view)documents.push({tab_id:v.tabId,document_id:v.documentId,url_sha256:await rawHash(v.url)});
   refreshedSet={...b.a.native_transition.document_set,after_sha256:first.hash,documents};
  }
  if(b.bindings.some(x=>x.resolution==='NONE'&&x.ordinary_authority==='ACTIVE')){const release=this.p1.holdTransition();try{await this.updateBundle(b,({a,rows,tx})=>{for(const x of rows.filter(x=>x.record_kind==='A1_BINDING'&&x.scope.session_id===a.session_id&&x.resolution==='NONE'&&x.ordinary_authority==='ACTIVE')){x.ordinary_authority='INACTIVE';x.apply_closed=true;x.native_lifecycle='UNCONFIRMED';x.record_version=id();tx.objectStore('metadata').put(x);}a.generation=bump(a.generation);a.commit_fence=null;a.native_transition.phase='VERIFYING';if(refreshedSet)a.native_transition.document_set=refreshedSet;a.native_transition.last_seen_at=this.now();a.record_version=id();tx.objectStore('metadata').put(a);return a;});}finally{try{await this.p1.refreshExecuting();}finally{release();}}}
  this.clock=null;this.requestCheck();return true;
 }
 async nrNativeTransition(binding,native){
  const b=await this.bundle();if(!b||!this.nrEnabled(b.a)||binding.scope.session_id!==b.a.session_id||native.frameId!==0||native.documentId!==binding.scope.document_id||native.documentLifecycle!=='active')return false;
  if(this.nrPending(b.a))return this.nrReplan(b);return this.nrBegin(b,{tabId:binding.scope.tab_id,documentId:native.documentId});
 }
 async nrCensusTransition(before,after,bundle){
  if(!this.nrEnabled(bundle.a)||bundle.a.intent==='END'||bundle.a.session_status==='UNKNOWN')return false;
  // Two Root browser reads, never a Content claim. A replaced/cached/missing
  // document cannot acquire this bounded, negative-authority transition.
  const identity=c=>c.view.map(x=>({tabId:x.tabId,documentId:x.documentId,lifecycle:x.lifecycle}));
  if(before.hash===after.hash||!await this.dnrVerified(bundle.state)||!before.view.length||before.view.some(x=>x.lifecycle!=='active')||after.view.some(x=>x.lifecycle!=='active')||!same(identity(before),identity(after)))return false;
  if(this.nrPending(bundle.a))return this.nrReplan(bundle);return this.nrBegin(bundle);
 }

 async ndBegin(bundle,observed,firstSeen=this.now()){
  const a=bundle.a;if(!this.nd01||a.document_transition_contract!=='ND01_1'||a.session_status!=='RUNNING'||a.intent==='END'||a.nr_first_failure||!a.commit_fence)return false;
  const live=bundle.bindings.filter(b=>b.resolution==='NONE'),ids=new Set(live.map(b=>b.scope.tab_id+':'+b.scope.document_id));
  if(!live.length&&(!a.no_target||a.r0.length!==0)||live.some(b=>!proof(b)||b.evidence_generation!==a.generation)||observed.view.some(v=>v.lifecycle!=='active'))return false;
  const existing=observed.view.filter(v=>ids.has(v.tabId+':'+v.documentId)),added=observed.view.filter(v=>!ids.has(v.tabId+':'+v.documentId));
  if(!added.length||existing.length!==live.length||added.some(v=>live.some(b=>b.scope.tab_id===v.tabId))||await digest(existing)!==a.commit_fence.native_view_sha256)return false;
  const second=await this.census(bundle.state.session.snapshot);if(second.hash!==observed.hash||!await this.dnrVerified(bundle.state))fail('REVALIDATION_REQUIRED');
  const docs=[];for(const v of second.view)docs.push({tab_id:v.tabId,document_id:v.documentId,url_sha256:await rawHash(v.url)});
  return this.nrBegin(bundle,{timeStamp:firstSeen},{before_sha256:a.commit_fence.native_view_sha256,after_sha256:second.hash,documents:docs});
 }
 ndCensusCheck(bundle,census){const n=bundle.a.native_transition;if(!this.nrPending(bundle.a)||n?.transition_kind!=='DOCUMENT_ADDITION')return;
  if(bundle.a.document_transition_contract!=='ND01_1'||n.document_set.after_sha256!==census.hash)fail('REVALIDATION_REQUIRED');
  if(n.old.some(ref=>{const b=bundle.bindings.find(x=>x.scope.binding_id===ref.binding_id);return !b||!['RELEASE_VERIFIED','GONE_NATIVE'].includes(b.resolution);}))fail('CLEANUP_REQUIRED');
 }
 nrEnabled(a){return a?.native_transition_contract==='NR01_1';}
 nrPending(a){return this.nrEnabled(a)&&a.native_transition&&a.native_transition.phase!=='CONFIRMED'&&a.native_transition.phase!=='FAILED';}
 nrCheck(a){const n=a.native_transition;if(!n)return;
  // Diagnostic-only fields describe the same fail-closed guards. They never
  // extend a deadline, renew authority, or serialize raw native/auth data.
  const reject=(code,rejected_fields)=>{throw new Error(code,{cause:{stage:'NATIVE_TRANSITION_GUARD',rejected_fields,transition_phase:n.phase}});};
  const invalid=[];if(n.version!=='NR01_1')invalid.push('transition_version');if(n.profile!==this.profile)invalid.push('profile_epoch');if(n.deadline_at<=n.started_at||n.deadline_at-n.started_at>5000)invalid.push('deadline_at','started_at');if(invalid.length)reject('INVALID_TRANSITION_STATE',invalid);
  if(new TextEncoder().encode(JSON.stringify(n)).length>8192)reject('STORE_CAPACITY',['serialized_bytes']);
  if(this.nrPending(a)){const now=this.now(),fields=[];if(now>=n.deadline_at)fields.push('deadline_at');if(now<n.last_seen_at)fields.push('last_seen_at');if(n.boot!==this.boot)fields.push('worker_boot');if(fields.length)reject('REVALIDATION_REQUIRED',fields);}
 }
 async nrBegin(bundle,event=null,documentSet=null){
  if(!this.nrEnabled(bundle.a)||!this.p1)return false;if(documentSet&&(!this.nd01||bundle.a.document_transition_contract!=='ND01_1'))fail('UNSUPPORTED_POLICY');
  if(bundle.a.intent==='END')return false;
  if(bundle.a.nr_first_failure||bundle.a.session_status==='UNKNOWN'||bundle.a.native_transition?.phase==='FAILED')return false;
  await this.nrRejectUncertain(bundle);if(this.nrPending(bundle.a)){this.nrCheck(bundle.a);this.requestCheck();return true;}
  const dpTransition=this.dom?.active(bundle.a)===true;if(dpTransition)this.dom.check(bundle.a);if(!['RUNNING',...(dpTransition?['EFFECT_VERIFYING']:[])].includes(bundle.a.session_status)||bundle.a.cleanup_pending||bundle.bindings.some(b=>b.resolution==='NONE'&&!proof(b)&&!(dpTransition&&this.dom.grant(bundle.a,b)&&b.ordinary_authority==='INACTIVE')))return false;if(dpTransition&&this.env.onEffectWait)await this.env.onEffectWait();
  const owner=await this.env.owner(),fence=await this.fence(owner);if(fence!==bundle.ownerFenceEpoch)fail('OWNER_MISMATCH');
  const live=bundle.bindings.filter(b=>b.resolution==='NONE');if(live.length>5)fail('STORE_CAPACITY');
  const refs=[];for(const b of live){const p=await this.store.read('a1:p1:NATIVE_BINDING_PROOF:'+b.scope.binding_id);if(!p||!validP1(p)||p.phase!=='ATTESTED'||p.profile!==this.profile||p.executor_id!==bundle.a.executor_id||p.tab_id!==b.scope.tab_id||p.frame_id!==0||p.document_id!==b.scope.document_id||p.scope_sha256!==await digest(b.scope)||p.credential_sha256!==await rawHash(b.channel_credential)||p.fence_epoch!==fence||p.session_id!==bundle.a.session_id||p.owner_context!==bundle.a.owner_context||p.registration_epoch!==b.registration_epoch||p.content_instance!==b.scope.content_instance_id)fail('UNAUTHORIZED_SENDER');refs.push({binding_id:b.scope.binding_id,scope_sha256:p.scope_sha256,proof_version:p.record_version});}
  if(event?.documentId){const old=live.find(b=>b.scope.tab_id===event.tabId);if(old&&old.scope.document_id!==event.documentId)return false;}
  const now=this.now(),started=Number.isFinite(event?.timeStamp)?Math.min(now,Math.floor(event.timeStamp)):now,deadline=Math.min(started+5000,Date.parse(bundle.a.time.last_trusted_at)+30000);if(!Number.isFinite(deadline)||deadline<=now||started<0){await this.markUnknown('REVALIDATION_REQUIRED');fail('REVALIDATION_REQUIRED');}
  const release=this.p1.holdTransition();this.nrReportPending=!!this.env.onNativeWait;try{await this.updateBundle(bundle,({a,state,rows,tx})=>{
   for(const r of refs){const p=rows.find(x=>x.key==='a1:p1:NATIVE_BINDING_PROOF:'+r.binding_id);if(p?.record_version!==r.proof_version)fail('GENERATION_CHANGED');}
   if(dpTransition)a.effect_transition.phase='CANCELLED';closeInterval(a,state.session,state.journal,tx);for(const b of rows.filter(b=>b.record_kind==='A1_BINDING'&&b.scope.session_id===a.session_id&&b.resolution==='NONE')){b.ordinary_authority='INACTIVE';b.apply_closed=true;b.native_lifecycle='UNCONFIRMED';b.record_version=id();tx.objectStore('metadata').put(b);}
   a.generation=bump(a.generation);a.session_status='NATIVE_VERIFYING';a.phase='REVALIDATING';a.intent='RECOVER';a.commit_fence=null;a.time.clock_quality='UNCONFIRMED';a.native_transition={version:'NR01_1',transition_id:id(),phase:'VERIFYING',anchor_generation:a.generation,started_at:started,deadline_at:deadline,last_seen_at:now,boot:this.boot,profile:this.profile,old:refs,first_failure:null,...(documentSet?{transition_kind:'DOCUMENT_ADDITION',document_set:documentSet}:{})};a.record_version=id();state.session.status='NATIVE_VERIFYING';saveSession(tx,state.session,state.journal);tx.objectStore('metadata').put(a);return a;
  });this.clock=null;}catch(e){this.nrReportPending=false;throw e;}finally{release();}
  try{if(this.env.onNativeWait)await this.waitNativePublication((await this.bundle()).a,()=>this.env.onNativeWait());}catch(e){this.captureFirstFailure(e,await this.bundle().catch(()=>null));await this.markUnknown(e.message==='REVALIDATION_REQUIRED'?e.message:'STORE_UNCONFIRMED');throw e;}finally{this.nrReportPending=false;this.requestCheck({immediate:true});}return true;
 }
 async nrStage(phase){const b=await this.bundle();if(!this.nrPending(b?.a))return;this.nrCheck(b.a);await this.updateBundle(b,({a,tx})=>{a.native_transition.phase=phase;a.native_transition.last_seen_at=this.now();a.record_version=id();tx.objectStore('metadata').put(a);return a;});}

 async navigation(d,{sameUrlHistory=false,historyCurrent=null}={}){
  if(d.frameId!==0)return;await this.ready;const seen=await this.bundle();if(!seen||terminal(seen.state.session.status))return;
  if(sameUrlHistory&&historyCurrent&&!historyCurrent())return;
  const bindingIds=seen.bindings.filter(b=>b.resolution==='NONE'&&b.scope.tab_id===d.tabId).map(b=>b.scope.binding_id);
  if(!bindingIds.length)return;
  if(sameUrlHistory&&this.shortsDocumentGate){const target=shortsDocumentTarget(seen.state.session.snapshot,this.env.policy,d.url,this.shortsGateUrl(seen.state.session));if(target){const current=await this.chrome.webNavigation.getFrame({tabId:d.tabId,frameId:0,documentId:d.documentId});if(current?.documentId===d.documentId&&current.documentLifecycle==='active'&&current.url===d.url){if(!this.documentRetirement||!await this.d1.beforeNavigation(seen,d,{withinNative:this.nrPending(seen.a)}))fail('REVALIDATION_REQUIRED');const tab=await this.chrome.tabs.get(d.tabId);const alreadyGate=value=>{try{const u=new URL(value),g=new URL(target);return u.protocol===g.protocol&&u.host===g.host&&u.pathname===g.pathname&&u.searchParams.getAll('session').length===1&&u.searchParams.get('session')===seen.a.session_id;}catch{return false;}};if(alreadyGate(tab.url)||alreadyGate(tab.pendingUrl))return;const live=await this.chrome.webNavigation.getFrame({tabId:d.tabId,frameId:0,documentId:d.documentId});if(!live||live.documentId!==d.documentId||live.documentLifecycle!=='active'||live.url!==d.url){this.requestCheck();return;}await this.chrome.tabs.update(d.tabId,{url:target});return;}}}
  if(sameUrlHistory&&await this.unchangedHistory(d,seen)){this.requestCheck();return;}
  if(sameUrlHistory&&this.nrEnabled(seen.a)&&await this.nrBegin(seen,d))return;
  if(!sameUrlHistory&&this.documentRetirement&&await this.d1.beforeNavigation(seen,d,{withinNative:this.nrPending(seen.a)}))return;
  if(!sameUrlHistory&&this.nrEnabled(seen.a)&&seen.a.session_status==='RUNNING'&&!seen.a.nr_first_failure){
   // onBeforeNavigate is not evidence that the old document is gone/cached.
   // Revoke ordinary authority, then require the original scoped RELEASE ACK
   // while that exact document is still reachable. No missing-frame discharge.
   try{
    if(await this.nrBegin(seen,{timeStamp:d.timeStamp})){
     const pending=await this.bundle();this.nrCheck(pending.a);await this.cleanupInactive(pending,d.tabId);this.nrCheck((await this.bundle()).a);this.requestCheck();return;
    }
   }catch(e){this.captureFirstFailure(e,await this.bundle().catch(()=>null));await this.markUnknown(e.message);throw e;}
  }
  if(!sameUrlHistory&&this.nrPending(seen.a)){this.nrCheck(seen.a);this.requestCheck();return;}

  return this.invalidate('BFCACHE',d.tabId,d.documentId,{session:seen.a.session_id,bindingIds});
 }
 tick(onStart=null){return this.serial(async()=>{onStart?.();await this.ready;if(!this.enabled)return null;const original=await this.bundle();try{if(await this.basicFocusHold(original))return original.state;await this.expire();for(let attempt=0;;attempt++){try{return await this.reconcile();}catch(e){
   // Only a confirmed, aborted aggregate CAS can be replanned; unknown writes are never replayed.
   if(e?.message!=='STALE_AGGREGATE'||attempt>=2||!original)throw e;
   const current=await this.bundle();if(!current||current.a.session_id!==original.a.session_id||current.a.owner_context!==original.a.owner_context||current.a.executor_id!==original.a.executor_id||!same(current.a.snapshot_ref,original.a.snapshot_ref))throw e;
   // Reconcile reads new state, checks owner/native fences, and preserves END priority.
  }}}catch(e){const current=await this.bundle().catch(()=>null);if(e?.message==='REVALIDATION_REQUIRED'&&e?.cause?.native_observation&&current&&this.nrEnabled(current.a)){try{if(this.nrPending(current.a)){this.nrCheck(current.a);this.requestCheck();return current.state;}if(e.cause.native_observation.reason==='DOCUMENT_ADDITION_CANDIDATE'){if(await this.ndBegin(current,await this.census(current.state.session.snapshot),Date.parse(e.cause.native_observation.observed_at)))return (await this.bundle()).state;fail('REVALIDATION_REQUIRED');}if(await this.nrBegin(current)){return (await this.bundle()).state;}}catch(denied){e=denied;}}this.captureFirstFailure(e,await this.bundle().catch(()=>null));
   const code=typeof e?.message==='string'&&e.message?e.message:'RESPONSE_UNCONFIRMED';
   // Notification/storage failure must not replace the original rejection or
   // prevent the separate existing suspension attempt from retaining duties.
   try{await this.markUnknown(code,'RESPONSE_UNCONFIRMED',e?.cause?.message);}catch{}
   try{await this.suspend(e?.message==='REVALIDATION_REQUIRED'?'RESPONSE_UNCONFIRMED':'RUNTIME_APPLY_FAILED');}catch{}
   throw e;}});}
 state(){return this.tick();}
 uiState(){
  // Share only an unstarted check with no intervening serial mutation. Never
  // reuse a running/completed result as evidence of current UI authority.
  const prior=this.uiPending;if(prior&&!prior.started&&prior.tail===this.tail)return prior.promise;
  const pending={started:false},promise=this.uiStateOnce(()=>{pending.started=true;});
  pending.promise=promise;pending.tail=this.tail;this.uiPending=pending;
  const clear=()=>{if(this.uiPending===pending){this.uiPending=null;if(this.checkDirty)this.requestCheck();}};promise.then(clear,clear);return promise;
 }
 async uiStateOnce(onStart){
  try{return await this.tick(onStart);}catch(failure){
   // UI can report an already durable UNKNOWN/ENDING state, never infer RUNNING
   // or restoration from a failed recovery. Native tick callers still throw.
   try{const owner=await this.env.owner(),observed=await this.env.db.transaction('readonly',(tx,done)=>{
    const all=tx.objectStore('metadata').getAll();all.onsuccess=()=>{const rows=all.result,p=rows.find(x=>x.key==='current'),a=rows.find(x=>x.key==='a1:aggregate:'+p?.session_id),f=rows.find(x=>x.key==='a1:owner-fence');
     if(!p||p.execution_contract!==VERSION||p.owner_key!==owner.owner_key||!valid(a,'aggregate')||a.owner_context!==owner.owner_key||a.executor_id!==owner.installation_id||a.boot_epoch!==this.boot||!f||f.owner_context!==owner.owner_key||f.transitioning||typeof f.epoch!=='string'||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(f.epoch)){done(null);return;}
     const sq=tx.objectStore('sessions').get([p.owner_key,p.session_id]);sq.onsuccess=()=>{const s=sq.result,jq=tx.objectStore('journal').get([p.owner_key,p.session_id]);jq.onsuccess=()=>{const j=jq.result;if(!s||!j||s.execution_contract!==VERSION||s.owner_key!==owner.owner_key||s.executor_id!==owner.installation_id||s.session_id!==a.session_id||s.status!==a.session_status||!['UNKNOWN','ENDING'].includes(s.status)||!valid(s.snapshot,'member_snapshot')||j.revision!==a.desired_revision||j.revision!==a.local_links.journal_revision||j.action_seq!==a.local_links.journal_action_seq||a.commit_fence!==null||s.status==='UNKNOWN'&&a.time.clock_quality!=='UNCONFIRMED'||s.status==='ENDING'&&(a.intent!=='END'||j.desired!=='RELEASED')){done(null);return;}done({state:{execution_contract:VERSION,session:s,journal:j},a});};};
    };
   });if(!observed||!same(await ref(observed.state.session.snapshot),observed.a.snapshot_ref))throw failure;
    console.error('FOCURVE_MEMBER_A1_STATE_RECOVERY_UNCONFIRMED',JSON.stringify({code:/^[A-Z_]{1,64}$/.test(failure.message)?failure.message:'EXECUTION_UNCONFIRMED',reported_status:observed.state.session.status}));return observed.state;
   }catch{throw failure;}
  }
 }
 async profileStartup(){await this.ready;if(!this.enabled||!this.newProfile||!this.previousProfile||this.previousProfile===this.profile)return;if(this.d1b5)fail('REVALIDATION_REQUIRED');const currentIds=new Set();for(const tab of await this.chrome.tabs.query({})){const frames=await this.chrome.webNavigation.getAllFrames({tabId:tab.id});for(const f of frames??[])if(f.documentId)currentIds.add(f.documentId);}const bundle=await this.bundle();if(!bundle||terminal(bundle.state.session.status))return;
  await this.updateBundle(bundle,({a,state,rows,tx})=>{for(const b of rows.filter(r=>r.record_kind==='A1_BINDING'&&r.scope.session_id===a.session_id&&r.resolution==='NONE')){if(currentIds.has(b.scope.document_id))fail('REVALIDATION_REQUIRED');b.ordinary_authority='REVOKED';b.native_lifecycle='GONE';b.resolution='GONE_NATIVE';b.native_resolution_event='PROFILE_RESTART_VERIFIED';b.cleanup_pending=false;b.record_version=id();tx.objectStore('metadata').put(b);}invalidateAggregate(a,state.session,state.journal,tx,'PROFILE_STARTUP');return a;});
  this.requestCheck();
 }
 async expire(){const owner=await this.env.owner(),now=this.now();return this.store.atomic((tx,done,reject)=>{const md=tx.objectStore('metadata'),all=md.getAll();all.onsuccess=()=>{
   const rows=all.result,q=tx.objectStore('sessions').openCursor();q.onsuccess=()=>{const c=q.result;if(!c){done(null);return;}const s=c.value,a=rows.find(r=>r.key==='a1:aggregate:'+s.session_id);const bindings=rows.filter(r=>r.record_kind==='A1_BINDING'&&r.scope.session_id===s.session_id);
    const knownP1=r=>validP1(r)&&r.session_id===s.session_id&&r.owner_context===s.owner_key&&r.executor_id===s.executor_id&&bindings.some(b=>b.scope.binding_id===r.binding_id)&&!(r.record_kind==='CLEANUP_LEASE'&&r.phase!=='COMPLETED');
    const unknown=rows.some(r=>r.session_id===s.session_id&&(r.owner_context===s.owner_key||r.owner_key===s.owner_key)&&!['A1_AGGREGATE'].includes(r.record_kind)&&!knownP1(r)&&r.key!=='current'&&!r.key?.startsWith('start:'));
    if(s.execution_contract!==VERSION||s.owner_key!==owner.owner_key||!terminal(s.status)||!a||a.cleanup_pending||unknown||bindings.some(b=>b.cleanup_pending||b.resolution==='NONE')||!s.ended_at||now<Date.parse(s.ended_at)+30*86400000){c.continue();return;}
    const bids=new Set(bindings.map(b=>b.scope.binding_id));c.delete();tx.objectStore('journal').delete([s.owner_key,s.session_id]);
    for(const r of rows)if(r.key===a.key||r.key==='start:'+s.start_request_id||r.key==='current'&&r.owner_key===s.owner_key&&r.session_id===s.session_id||r.record_kind==='A1_BINDING'&&bids.has(r.scope.binding_id)||['A1_OPERATION','A1_WRITE_RECEIPT'].includes(r.record_kind)&&bids.has(r.binding_id)||knownP1(r))md.delete(r.key);
    for(const name of ['events','intervals','outbox']){const child=tx.objectStore(name).openCursor();child.onsuccess=()=>{const r=child.result;if(r){if(r.value.owner_key===s.owner_key&&r.value.session_id===s.session_id)r.delete();r.continue();}};}c.continue();
   };
  };});}
 async observe(stage,details){const state=await this.env.db.load(),owner=await this.env.owner();if(state?.execution_contract!==VERSION)return null;try{return stage==='before'?await this.env.access.begin(state,details):stage==='error'?await this.env.access.fail(details):await this.env.access.commit(owner,details);}catch(e){await this.markUnknown('STORE_UNCONFIRMED','STORE_UNCONFIRMED');throw e;}}
}
