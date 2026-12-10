import {canonical,digest} from '../a1/contract.mjs';
import {AdditionalObservationJournal} from './additional-observation-journal.js';
const copy=structuredClone,same=(a,b)=>canonical(a)===canonical(b),need=(v,c)=>{if(!v)throw Error(c);};
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
const finite=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=Number.MAX_SAFE_INTEGER;
const realms=new WeakMap();
const rawRef=s=>({key:s.key,epoch:s.epoch,cursor:copy(s.cursor),context:copy(s.context)});
/** DRAFT/NOT_ADOPTED Core raw candidate producer per policy-time clauses103-104.
 * Local clock object identity is only a candidate monotonic lifetime, NEVER
 * authenticated boot provenance. Clock/UTC samples remain untrusted observations.
 * No calibration, trusted anchor, registration/HTTP, usage, day/carry, resolution
 * or collector-start authority is produced. Private registration proposal only.
 */
export class DraftClockCandidateIssuer {
 constructor({draft=false,journal,store,capture=()=>null,isCurrent=()=>false,clock=globalThis.performance,wall=()=>Date.now()}={}){
  need(draft===true&&journal instanceof AdditionalObservationJournal&&store?.db===journal.db&&typeof store?.atomic==='function','DRAFT_CLOCK_DEPENDENCIES');
  need(clock&&typeof clock==='object'&&typeof clock.now==='function'&&typeof wall==='function','DRAFT_CLOCK_OBSERVER_REQUIRED');
  if(!realms.has(clock))realms.set(clock,{id:crypto.randomUUID(),boots:new Map()});
  this.realm=realms.get(clock);Object.assign(this,{journal,store,capture,isCurrent,clock,wall});
 }
 current(t,c){const v=this.isCurrent(t,copy(c));if(v&&typeof v.then==='function')Promise.resolve(v).catch(()=>{});need(v===true&&same(this.capture(t),c),'CLOCK_CANDIDATE_CURRENT_UNCONFIRMED');}
 context(t){const c=copy(this.capture(t));need(c&&uuid(c.owner_binding_id)&&uuid(c.executor_id)&&typeof c.owner_key==='string'&&c.owner_key.length>0&&typeof c.owner_fence_epoch==='string'&&c.owner_fence_epoch&&typeof c.lifetime_ref==='string'&&c.lifetime_ref,'CLOCK_CANDIDATE_SCOPE_UNAVAILABLE');this.current(t,c);return c;}
 key(requestId){need(uuid(requestId),'CLOCK_CANDIDATE_REQUEST_INVALID');return 'amvp:draft-clock-candidate:'+requestId;}
 atomic(t,c,work){return this.store.atomic((tx,done,reject)=>{
  const md=tx.objectStore('metadata'),q=md.getAll();q.onsuccess=()=>{try{this.current(t,c);const fence=q.result.find(r=>r.key==='a1:owner-fence');need(fence&&!fence.transitioning&&fence.owner_context===c.owner_key&&fence.epoch===c.owner_fence_epoch,'CLOCK_CANDIDATE_OWNER_FENCE');done(copy(work(q.result,md)));}catch(e){reject(e);}};
 });}
 identity(row,c){need(row&&same(row.source,c)&&row.realm_id===this.realm.id,'CLOCK_CANDIDATE_SCOPE_OR_REALM_CHANGED');}
 origin(){const n=this.clock.timeOrigin;need(finite(n),'CLOCK_ORIGIN_UNOBSERVED');return n;}
 async original(t,c,row){
  this.identity(row,c);need(row.phase==='RECORDED'&&row.original&&await digest(row.original)===row.original_sha256,'CLOCK_CANDIDATE_ORIGINAL_UNAVAILABLE');
  const o=row.original,i=row.intent;
  need(i&&row.key===this.key(i.request_id)&&o.contract==='DRAFT_CLOCK_CANDIDATE_1'&&o.request_id===i.request_id&&o.owner_binding_id===c.owner_binding_id&&o.executor_id===c.executor_id&&same(o.proposed_identity,{boot_id:i.boot_id,clock_epoch:i.clock_epoch,anchor_id:i.anchor_id})&&same(o.predecessor,i.predecessor)&&o.quality==='UNKNOWN'&&o.restart_verified===false&&o.calibrated===false,'CLOCK_CANDIDATE_ORIGINAL_BINDING');
  need(this.origin()===row.intent.origin_observed,'CLOCK_CANDIDATE_REALM_RETIRED');this.current(t,c);return copy(row);
 }
 async issue(t,requestId){
  const c=this.context(t),key=this.key(requestId);let row=await this.atomic(t,c,rows=>rows.find(r=>r.key===key)??null);this.current(t,c);
  if(row){this.identity(row,c);if(row.phase==='RECORDED')return this.original(t,c,row);need(row.phase==='INTENT','CLOCK_CANDIDATE_SAMPLE_UNCONFIRMED');}
  if(!row){
   const raw=await this.journal.recover();this.current(t,c);const predecessor=rawRef(raw),origin=this.origin();
   let boot=this.realm.boots.get(c.executor_id);
   if(!boot||boot.origin!==origin){boot={origin,boot_id:crypto.randomUUID(),clock_epoch:crypto.randomUUID()};this.realm.boots.set(c.executor_id,boot);}
   const intent={request_id:requestId,boot_id:boot.boot_id,clock_epoch:boot.clock_epoch,anchor_id:crypto.randomUUID(),origin_observed:origin,predecessor};
   row=await this.atomic(t,c,(rows,md)=>{
    const existing=rows.find(r=>r.key===key);if(existing){this.identity(existing,c);return existing;}
    const current=rows.find(r=>r.key===raw.key);
    need(current?same(rawRef(current),predecessor):predecessor.epoch===0&&predecessor.cursor===null&&predecessor.context===null,'CLOCK_RAW_FRONTIER_CHANGED');
    const bootKey='amvp:draft-clock-boot:'+boot.boot_id,bootOriginal={key:bootKey,executor_id:c.executor_id,realm_id:this.realm.id,origin_observed:origin,boot_id:boot.boot_id,quality:'UNKNOWN'};
    const oldBoot=rows.find(r=>r.key===bootKey);need(!oldBoot||same(oldBoot,bootOriginal),'CLOCK_BOOT_ORIGINAL_CONFLICT');if(!oldBoot)md.add(bootOriginal);
    const saved={key,source:c,realm_id:this.realm.id,phase:'INTENT',intent,original:null,original_sha256:null};md.add(saved);return saved;
   });this.current(t,c);
  }
  if(row.phase==='RECORDED')return this.original(t,c,row);
  const started=await this.atomic(t,c,(rows,md)=>{
   const live=rows.find(r=>r.key===key);this.identity(live,c);need(live.phase==='INTENT'&&same(live.intent,row.intent),'CLOCK_CANDIDATE_SAMPLE_UNCONFIRMED');
   const raw=rows.find(r=>r.key===live.intent.predecessor.key),expected=live.intent.predecessor;need(raw?same(rawRef(raw),expected):expected.epoch===0&&expected.cursor===null&&expected.context===null,'CLOCK_RAW_FRONTIER_CHANGED');
   live.phase='SAMPLING';md.put(live);return live;
  });this.current(t,c);
  // No await among raw bracket reads. No rounding or calibrated point is chosen.
  const originBefore=this.origin(),before=this.clock.now(),wall=this.wall(),after=this.clock.now(),originAfter=this.origin();
  need(finite(before)&&finite(after)&&Number.isSafeInteger(wall),'CLOCK_RAW_SAMPLE_INVALID');
  const observedWall=new Date(wall).toISOString(),anomalies=[];
  if(after<before)anomalies.push('MONOTONIC_REVERSED');if(originBefore!==originAfter||originBefore!==started.intent.origin_observed)anomalies.push('ORIGIN_CHANGED');
  const original={contract:'DRAFT_CLOCK_CANDIDATE_1',request_id:requestId,owner_binding_id:c.owner_binding_id,executor_id:c.executor_id,
   proposed_identity:{boot_id:started.intent.boot_id,clock_epoch:started.intent.clock_epoch,anchor_id:started.intent.anchor_id},
   observations:{origin_before_ms:originBefore,mono_before_ms:before,observed_wall_utc:observedWall,mono_after_ms:after,origin_after_ms:originAfter},
   predecessor:copy(started.intent.predecessor),anomalies,quality:'UNKNOWN',restart_verified:false,calibrated:false};
  const hash=await digest(original);this.current(t,c);
  row=await this.atomic(t,c,(rows,md)=>{
   const live=rows.find(r=>r.key===key);this.identity(live,c);need(live.phase==='SAMPLING'&&same(live.intent,started.intent),'CLOCK_CANDIDATE_CONFLICT');
   const raw=rows.find(r=>r.key===live.intent.predecessor.key),expected=live.intent.predecessor;need(raw?same(rawRef(raw),expected):expected.epoch===0&&expected.cursor===null&&expected.context===null,'CLOCK_RAW_FRONTIER_CHANGED');
   live.phase='RECORDED';live.original=original;live.original_sha256=hash;md.put(live);return live;
  });return this.original(t,c,row);
 }
 // DRAFT durable request only. Never authorizes transport or registration.
 async stageRegistration(t,requestId){
  const c=this.context(t),input=await this.prepareRegistration(t,requestId);this.current(t,c);
  const key='amvp:draft-clock-registration:'+requestId;
  const expected={key,phase:'PENDING',source:c,realm_id:this.realm.id,input};
  const result=await this.atomic(t,c,(rows,md)=>{
   const original=rows.find(r=>r.key===this.key(requestId));this.identity(original,c);
   need(original.phase==='RECORDED'&&same(original.original,input.original)&&original.original_sha256===input.source_sha256,'CLOCK_REGISTRATION_ORIGINAL_CHANGED');
   const existing=rows.find(r=>r.key===key);
   need(!existing||same(existing,expected),'CLOCK_REGISTRATION_REQUEST_CONFLICT');
   if(!existing)md.add(expected);return existing??expected;
  });this.current(t,c);need(this.origin()===input.original.observations.origin_after_ms,'CLOCK_CANDIDATE_REALM_RETIRED');return copy(result);
 }
 async prepareRegistration(t,requestId){
  const c=this.context(t),key=this.key(requestId),row=await this.atomic(t,c,rows=>rows.find(r=>r.key===key));this.current(t,c);const saved=await this.original(t,c,row);
  const raw=await this.journal.recover();this.current(t,c);const previous=saved.original.predecessor;
  if(previous.cursor)need(raw.captures.some(r=>r.seq===previous.cursor.seq&&r.hash===previous.cursor.hash),'CLOCK_PREDECESSOR_ORIGINAL_MISSING');
  need(!previous.context||previous.context.ownerBindingId===c.owner_binding_id&&previous.context.executorId===c.executor_id,'CLOCK_OWNER_TRANSFER_NOT_ADOPTED');
  need(saved.original.anomalies.length===0,'CLOCK_ANOMALOUS_CANDIDATE_HOLD');
  const result={contract:'DRAFT_CLOCK_REGISTRATION_INPUT_1',request_id:requestId,original:copy(saved.original),source_sha256:saved.original_sha256,requested_verification_state:'PENDING',ready_for_registration:false,
   qualification:{calibration_profile_ref:null,approved_tolerance_ms:null,anchor_utc:null,anchor_mono_ms:null,proof_sha256:null,restart_proof_ref:null,day_allocation_ref:null}};
  // This is NOT an amvp_clock_anchors SQL row: required proof/calibrated fields
  // remain absent/null for the future authorized validator, never self-certified.
  this.current(t,c);need(this.origin()===saved.intent.origin_observed,'CLOCK_CANDIDATE_REALM_RETIRED');return copy(result);
 }
 // DRAFT local consumer only: no new statement, transport, current-head DTO,
 // metadata mutation or admission grant. Source must independently authenticate
 // signer/profile/calibration, authoritative current head and Core boot mapping.
 async readRegistration(t,requestId,{source,coreBoot}={}){
  need(uuid(coreBoot),'CLOCK_REGISTRATION_CORE_BINDING_REQUIRED');
  need(source&&['capture','lookup','verify','isCurrent'].every(k=>typeof source[k]==='function'),'CLOCK_REGISTRATION_SOURCE_UNAVAILABLE');
  const methods={capture:source.capture,lookup:source.lookup,verify:source.verify,isCurrent:source.isCurrent};
  const c=this.context(t),input=await this.prepareRegistration(t,requestId);this.current(t,c);
  const key='amvp:draft-clock-registration:'+requestId,expected={key,phase:'PENDING',source:c,realm_id:this.realm.id,input};
  const pending=await this.atomic(t,c,rows=>{const saved=rows.find(r=>r.key===key);need(saved&&same(saved,expected),'CLOCK_REGISTRATION_PENDING_CHANGED');return saved;});
  const binding={request_id:requestId,core_boot_id:coreBoot,realm_id:this.realm.id,source:copy(c),pending:copy(pending)};
  const context=methods.capture.call(source,copy(binding));
  if(context&&typeof context.then==='function')Promise.resolve(context).catch(()=>{});
  need(context&&typeof context==='object'&&typeof context.then!=='function','CLOCK_REGISTRATION_SOURCE_UNAVAILABLE');
  const current=()=>{
   this.current(t,c);need(this.origin()===input.original.observations.origin_after_ms,'CLOCK_CANDIDATE_REALM_RETIRED');
   need(Object.keys(methods).every(k=>source[k]===methods[k]),'CLOCK_REGISTRATION_SOURCE_NOT_CURRENT');
   const live=methods.isCurrent.call(source,context);if(live&&typeof live.then==='function')Promise.resolve(live).catch(()=>{});
   need(live===true,'CLOCK_REGISTRATION_SOURCE_NOT_CURRENT');
  };
  current();const record=copy(await methods.lookup.call(source,requestId,context));current();
  need(record&&Object.keys(record).sort().join(',')==='original,pendingSha256,proofSha256,requestId,revision,signature,state'
   &&record.requestId===requestId&&record.state==='VERIFIED'&&Number.isSafeInteger(record.revision)&&record.revision>=1
   &&typeof record.original==='string'&&typeof record.signature==='string'&&record.signature.length>0
   &&typeof record.proofSha256==='string'&&/^[a-f0-9]{64}$/.test(record.proofSha256),'CLOCK_REGISTRATION_ORIGINAL_BINDING');
  const original=JSON.parse(record.original),pendingHash=await digest(pending);current();
  need(canonical(original)===record.original&&original.format==='FOCURVE_CLOCK_CALIBRATION_DRAFT_1'&&original.action==='REGISTER'
   &&record.pendingSha256===pendingHash&&original.pending_sha256===pendingHash&&original.request_id===requestId
   &&original.source_sha256===input.source_sha256&&original.owner_binding_id===c.owner_binding_id&&original.executor_id===c.executor_id
   &&same({boot_id:original.boot_id,clock_epoch:original.clock_epoch,anchor_id:original.anchor_id},input.original.proposed_identity),
   'CLOCK_REGISTRATION_ORIGINAL_BINDING');
  need(await digest({original,signature:record.signature})===record.proofSha256,'CLOCK_REGISTRATION_ORIGINAL_BINDING');current();
  need(await methods.verify.call(source,copy(record),copy(binding),context)===true,'CLOCK_REGISTRATION_UNVERIFIED');current();
  await this.atomic(t,c,rows=>{
   current();need(same(rows.find(r=>r.key===key),pending),'CLOCK_REGISTRATION_PENDING_CHANGED');
   const saved=rows.find(r=>r.key===this.key(requestId));this.identity(saved,c);
   need(saved.phase==='RECORDED'&&saved.original_sha256===input.source_sha256&&same(saved.original,input.original),'CLOCK_REGISTRATION_ORIGINAL_CHANGED');
   return null;
  });
  current();return copy(record);
 }
}
