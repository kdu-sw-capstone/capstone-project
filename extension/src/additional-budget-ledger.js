import {canonical,digest} from '../a1/contract.mjs';
import {calculateConservativeBudget} from './additional-conservative-budget.js';

const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const nat=v=>Number.isSafeInteger(v)&&v>=0;
const utc=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(Date.parse(v)).toISOString()===v;
const fail=code=>{throw Error(code);};
const equal=(a,b)=>canonical(a)===canonical(b);
const scopeFields=['owner_binding_id','executor_id','policy_id','policy_version','day_start_at','day_end_at','timezone','timezone_version','enforcement_day_chain_id'];
function validateScope(s){
 if(!s||Object.keys(s).length!==scopeFields.length||scopeFields.some(k=>!Object.hasOwn(s,k))||['owner_binding_id','executor_id','policy_id','enforcement_day_chain_id'].some(k=>!uuid(s[k]))||!nat(s.policy_version)||!s.policy_version||!nat(s.timezone_version)||!s.timezone_version||!utc(s.day_start_at)||!utc(s.day_end_at)||s.day_start_at>=s.day_end_at||typeof s.timezone!=='string')fail('INVALID_BUDGET_SCOPE');
 try{new Intl.DateTimeFormat('en',{timeZone:s.timezone});}catch{fail('INVALID_BUDGET_SCOPE');}
}
function sum(a,b){const n=BigInt(a)+BigInt(b);if(n>BigInt(Number.MAX_SAFE_INTEGER))fail('BUDGET_AMOUNT_OVERFLOW');return Number(n);}

/** Protected local C05 ledger using the existing A1Store transaction.
 * source is an UNSUPPLIED private composition contract, not a member token:
 * capture(scope), async verify(kind, original, scope, capture), sync isCurrent(capture).
 * Opening verification must prove carry/debit nonoverlap AND its exact stream
 * frontier/genesis; an empty lookup or DailyUsage snapshot alone is insufficient.
 * Segment verification must prove the existing ClockedUsageSegment schema,
 * original producer/anchor, interval/day allocation and COMPLETE policy
 * attribution, including proof when this policy does not match the interval.
 * No clock, opening proof, gap resolution, effect/ALLOW or usage ACK is created.
 */
export class AdditionalBudgetLedger {
 /** DRAFT_NOT_ADOPTED explicit composition entry, never auto-started. No
  * default source/clock/proof/operation. A result is published only after the
  * supplied source is restored and the existing current budget read succeeds.
  */
 static async fromSuppliedOpening(options){
  const {store,scope,packet,validator,qualifiedInput,currentInput,now,proofOperation,openingOperation,capacity}=options??{};
  if(!store||!scope||!packet||!validator||typeof now!=='function'||qualifiedInput==null||currentInput==null
   ||!uuid(proofOperation)||!uuid(openingOperation))fail('BUDGET_OPENING_COMPOSITION_REQUIRED');
  const selectedScope=structuredClone(scope),supplied=structuredClone(packet);
  if(!equal(supplied.scope,selectedScope))fail('BUDGET_SCOPE_MISMATCH');
  const source=new ProtectedOpeningSource({store,validator,now});
  const ledger=new AdditionalBudgetLedger({store,scope:selectedScope,source,capacity});
  await source.register(proofOperation,supplied,qualifiedInput);
  await source.restore(supplied.record_id,selectedScope,qualifiedInput,currentInput);
  // register/restore already require exact canonical packet/original validation.
  // Reuse the original values; never derive genesis/frontier/carry or raw time.
  await ledger.supplyOpening(openingOperation,JSON.parse(supplied.opening_original));
  const budget=await ledger.read();
  return Object.freeze({ledger,budget:Object.freeze(budget)});
 }
 constructor({store,scope,source=null,capacity=4096}){
  validateScope(scope);if(typeof store?.atomic!=='function'||typeof store?.read!=='function'||!Number.isSafeInteger(capacity)||capacity<1)fail('INVALID_BUDGET_STORAGE');
  this.store=store;this.scope=Object.freeze(structuredClone(scope));this.source=source;this.capacity=capacity;
  const {owner_binding_id,executor_id,policy_id,day_start_at,day_end_at,enforcement_day_chain_id}=scope;
  this.key=digest({owner_binding_id,executor_id,policy_id,day_start_at,day_end_at,enforcement_day_chain_id}).then(h=>'amvp:budget-ledger:'+h);
 }
 current(c){
  if(this.source!==c.source)fail('BUDGET_SOURCE_NOT_CURRENT');
  const value=c.source.isCurrent(c.context);
  if(value&&typeof value.then==='function')Promise.resolve(value).catch(()=>{});
  if(value!==true)fail('BUDGET_SOURCE_NOT_CURRENT');
 }
 async admission(kind,original){
  if(typeof this.source?.capture!=='function'||typeof this.source?.verify!=='function'||typeof this.source?.isCurrent!=='function')fail('BUDGET_SOURCE_UNAVAILABLE');
  const source=this.source,c={source,context:source.capture(this.scope)};
  if(c.context&&typeof c.context.then==='function')Promise.resolve(c.context).catch(()=>{});
  if(!c.context||typeof c.context!=='object'||typeof c.context.then==='function')fail('BUDGET_SOURCE_NOT_CURRENT');this.current(c);
  if(await source.verify(kind,structuredClone(original),this.scope,c.context)!==true)fail('BUDGET_ORIGINAL_UNVERIFIED');this.current(c);return c;
 }
 budget(state){
  let debitMs=state.opening.budget.debitMs,provisionalMs=state.opening.budget.provisionalMs;
  for(const s of state.segments)if(s.policy_attributions.some(p=>p.policy_id===this.scope.policy_id)){debitMs=sum(debitMs,s.confirmed_ms);provisionalMs=sum(provisionalMs,s.uncertain_ms);}
  const value=calculateConservativeBudget({...state.opening.budget,debitMs,provisionalMs});
  return {...value,scope:structuredClone(this.scope),opening_id:state.opening.opening_id,carryDebitMs:state.opening.carryDebitMs,debitMs,provisionalMs,recordCount:state.segments.length};
 }
 async snapshot(){
  const state=await this.store.read(await this.key);if(!state)return null;
  const {content_sha256,...payload}=state;
  if(state.version!==1||!nat(state.revision)||!state.revision||!equal(state.scope,this.scope)||!Array.isArray(state.segments)||state.segments.length>this.capacity||await digest(payload)!==content_sha256)fail('INVALID_BUDGET_LEDGER');
  this.budget(state);return state;
 }
 async seal(state){const {content_sha256,...payload}=state;return {...payload,content_sha256:await digest(payload)};}
 async commit(before,next,c,segment=null){
  const key=await this.key;this.current(c);const changed=!equal(before,next);
  const result=await this.store.atomic((tx,done,reject)=>{
   const md=tx.objectStore('metadata'),q=md.getAll();q.onsuccess=()=>{try{
    const rows=q.result,current=rows.find(r=>r.key===key)??null;
    if(!equal(current,before))fail('BUDGET_LEDGER_CONFLICT');
    const openingKey='amvp:budget-opening:'+next.opening.opening_id,openingIndex=rows.find(r=>r.key===openingKey);
    if(before?(!openingIndex||!equal(openingIndex.original,next.opening)):!!openingIndex)fail('BUDGET_OPENING_INDEX_CONFLICT');
    const originalPrefix='amvp:budget-original:'+this.scope.executor_id+':';
    for(const original of next.segments){
     const index=rows.find(r=>r.key===originalPrefix+original.segment_id);
     if(index?!equal(index.original,original):original.segment_id!==segment?.segment_id)fail('INVALID_BUDGET_ORIGINAL_INDEX');
    }
    if(segment){
     // ClockedUsageSegment sequence and monotonic overlap are executor-global,
     // as in the existing Server receiver; an owner transfer cannot reset them.
     const prefix=originalPrefix;
     const originals=rows.filter(r=>typeof r.key==='string'&&r.key.startsWith(prefix));
     for(const r of originals){const s=r.original;
      if(s.segment_id===segment.segment_id){if(!equal(s,segment))fail('BUDGET_SEGMENT_CONFLICT');continue;}
      if(s.collector_epoch===segment.collector_epoch&&s.local_usage_seq===segment.local_usage_seq)fail('BUDGET_SEQUENCE_REUSE');
      if(s.clock.boot_id===segment.clock.boot_id&&s.clock.mono_start_ms<segment.clock.mono_end_ms&&s.clock.mono_end_ms>segment.clock.mono_start_ms)fail('BUDGET_INTERVAL_OVERLAP');
     }
     const existing=originals.find(r=>r.original.segment_id===segment.segment_id);
     if(!existing&&originals.length>=this.capacity)fail('BUDGET_CAPACITY_EXHAUSTED');
     // No awaits between the final current check, immutable original and ledger writes.
     this.current(c);if(!existing)md.put({key:prefix+segment.segment_id,original:segment});
    }else this.current(c);
    const result=this.budget(next);if(!before)md.put({key:openingKey,original:next.opening});if(changed)md.put(next);done(result);
   }catch(error){reject(error);}};
  });
  // A committed original/debit survives retirement; its stale result is not usable.
  this.current(c);return result;
 }
 async initialize(input){
  const opening=structuredClone(input),c=await this.admission('opening',opening);
  if(!opening||Object.keys(opening).sort().join(',')!=='budget,carryDebitMs,frontier,opening_id,scope'||!equal(opening.scope,this.scope)||!uuid(opening.opening_id)||!nat(opening.carryDebitMs))fail('INVALID_BUDGET_OPENING');
  calculateConservativeBudget(opening.budget);
  if(opening.carryDebitMs>opening.budget.debitMs)fail('INVALID_BUDGET_OPENING');
  const f=opening.frontier;if(!f||Object.keys(f).sort().join(',')!=='collector_epoch,local_usage_seq,previous_segment_sha256'||!uuid(f.collector_epoch)||!nat(f.local_usage_seq)||(f.local_usage_seq===0?f.previous_segment_sha256!==null:!hash(f.previous_segment_sha256)))fail('INVALID_BUDGET_FRONTIER');
  const before=await this.snapshot();
  if(before){if(!equal(before.opening,opening))fail('BUDGET_OPENING_CONFLICT');return this.commit(before,before,c);}
  const next=await this.seal({key:await this.key,version:1,revision:1,scope:this.scope,opening,segments:[]});
  return this.commit(null,next,c);
 }
 /** DRAFT_NOT_ADOPTED opening handoff only. Values/proof must be supplied;
  * no genesis, carry, frontier, clock or approval is inferred or generated.
  * The immutable operation and phase are separate from ledger admission.
  * A failed/lost reply preserves exact originals for the same operation retry.
  */
 async supplyOpening(operation,input){
  if(!uuid(operation))fail('INVALID_BUDGET_OPENING_SUPPLY');
  const opening=structuredClone(input),c=await this.admission('opening',opening);
  if(!opening||!uuid(opening.opening_id)||!equal(opening.scope,this.scope))fail('INVALID_BUDGET_OPENING_SUPPLY');
  const key='amvp:budget-opening-supply:'+operation,indexKey='amvp:budget-opening-supply-original:'+operation;
  const ledgerKey=await this.key,original=canonical(opening),originalHash=await digest(opening);
  const base={key,version:1,operation_id:operation,scope:structuredClone(this.scope),opening_id:opening.opening_id,opening_original:original,opening_sha256:originalHash,ledger_key:ledgerKey};
  const indexBody={key:indexKey,version:1,original:base},index={...indexBody,content_sha256:await digest(indexBody)};
  const stagedBody={...base,phase:'STAGED'},staged={...stagedBody,content_sha256:await digest(stagedBody)};
  const linkedBody={...base,phase:'LINKED'},linked={...linkedBody,content_sha256:await digest(linkedBody)};
  const prior=await this.store.read(key),priorIndex=await this.store.read(indexKey);this.current(c);
  if(!!prior!==!!priorIndex)fail('INVALID_BUDGET_OPENING_SUPPLY');
  if(prior){
   const {content_sha256,phase,...recordBase}=prior,{content_sha256:indexHash,...oldIndex}=priorIndex;
   if(await digest({...recordBase,phase})!==content_sha256||!['STAGED','LINKED'].includes(phase)||await digest(oldIndex)!==indexHash
     ||!equal(oldIndex.original,recordBase))fail('INVALID_BUDGET_OPENING_SUPPLY');
   if(!equal(recordBase,base)||!equal(priorIndex,index))fail('BUDGET_OPENING_SUPPLY_CONFLICT');
  }
  this.current(c);
  const stagedRecord=await this.store.atomic((tx,done,reject)=>{
   const md=tx.objectStore('metadata'),found={};let pending=2;
   for(const k of [key,indexKey]){const q=md.get(k);q.onsuccess=()=>{found[k]=q.result??null;if(--pending)return;try{
    if(!equal(found[key],prior)||!equal(found[indexKey],priorIndex))fail('BUDGET_OPENING_SUPPLY_CONFLICT');
    this.current(c);if(!prior){md.put(index);md.put(staged);}done(prior??staged);
   }catch(error){reject(error);}};}
  });
  this.current(c);
  // Existing consumer owns validation, actual ledger/index atomicity and carry
  // arithmetic. Neither STAGED nor LINKED is a new source-verification state.
  await this.initialize(opening);this.current(c);
  const state=await this.snapshot();this.current(c);
  if(!state||!equal(state.opening,opening))fail('BUDGET_OPENING_CONFLICT');
  await this.commit(state,state,c); // exact existing original/index readback
  const result=await this.store.atomic((tx,done,reject)=>{
   const md=tx.objectStore('metadata'),keys=[key,indexKey,ledgerKey,'amvp:budget-opening:'+opening.opening_id],found={};let pending=keys.length;
   for(const k of keys){const q=md.get(k);q.onsuccess=()=>{found[k]=q.result??null;if(--pending)return;try{
    if(!equal(found[key],stagedRecord)&&!equal(found[key],linked))fail('BUDGET_OPENING_SUPPLY_CONFLICT');
    if(!equal(found[indexKey],index))fail('INVALID_BUDGET_OPENING_SUPPLY');
    if(!equal(found[ledgerKey],state))fail('BUDGET_LEDGER_CONFLICT');
    if(!equal(found[keys[3]]?.original,opening))fail('BUDGET_OPENING_INDEX_CONFLICT');
    this.current(c);const budget=this.budget(state);if(!equal(found[key],linked))md.put(linked);done(budget);
   }catch(error){reject(error);}};}
  });
  this.current(c);return result;
 }
 async append(input){
  const s=structuredClone(input),c=await this.admission('segment',s),before=await this.snapshot();if(!before)fail('BUDGET_OPENING_REQUIRED');
  const {payload_sha256,...payload}=s??{};
  if(!uuid(s?.segment_id)||!hash(payload_sha256)||await digest(payload)!==payload_sha256||!nat(s.confirmed_ms)||!nat(s.uncertain_ms)||!uuid(s.collector_epoch)||!nat(s.local_usage_seq)||!s.local_usage_seq)fail('INVALID_BUDGET_SEGMENT');
  for(const k of ['owner_binding_id','executor_id','day_start_at','day_end_at','timezone','timezone_version','enforcement_day_chain_id'])if(s[k]!==this.scope[k])fail('BUDGET_SCOPE_MISMATCH');
  if(!Array.isArray(s.policy_attributions))fail('BUDGET_POLICY_MISMATCH');
  const policies=s.policy_attributions.filter(p=>p.policy_id===this.scope.policy_id);if(policies.length>1||policies.length===1&&policies[0].policy_version!==this.scope.policy_version)fail('BUDGET_POLICY_MISMATCH');
  const clock=s.clock;
  if(!clock||clock.quality!=='TRUSTED'||typeof clock.boot_id!=='string'||!clock.boot_id||clock.boot_id.length>100||!nat(clock.mono_start_ms)||!nat(clock.mono_end_ms)||!nat(clock.anchor_mono_ms)||!utc(clock.anchor_utc)||clock.mono_start_ms>=clock.mono_end_ms||BigInt(s.confirmed_ms)+BigInt(s.uncertain_ms)!==BigInt(clock.mono_end_ms)-BigInt(clock.mono_start_ms)||!utc(s.start_at)||!utc(s.end_at)||s.start_at>=s.end_at||s.start_at<this.scope.day_start_at||s.end_at>this.scope.day_end_at||BigInt(Date.parse(s.start_at))!==BigInt(Date.parse(clock.anchor_utc))+BigInt(clock.mono_start_ms)-BigInt(clock.anchor_mono_ms)||BigInt(Date.parse(s.end_at))!==BigInt(Date.parse(clock.anchor_utc))+BigInt(clock.mono_end_ms)-BigInt(clock.anchor_mono_ms))fail('INVALID_BUDGET_INTERVAL');
  const duplicate=before.segments.find(x=>x.segment_id===s.segment_id);
  if(duplicate){if(!equal(duplicate,s))fail('BUDGET_SEGMENT_CONFLICT');return this.commit(before,before,c);}
  const last=before.segments.at(-1),frontier=before.opening.frontier;
  if(s.collector_epoch!==frontier.collector_epoch||s.local_usage_seq!==(last?.local_usage_seq??frontier.local_usage_seq)+1||s.previous_segment_sha256!==(last?.payload_sha256??frontier.previous_segment_sha256))fail('BUDGET_FRONTIER_MISMATCH');
  if(before.segments.length>=this.capacity)fail('BUDGET_CAPACITY_EXHAUSTED');
  const next=await this.seal({...before,revision:sum(before.revision,1),segments:[...before.segments,s]});this.budget(next);
  return this.commit(before,next,c,s);
 }
 async read(){const c=await this.admission('read',null),s=await this.snapshot();if(!s)fail('BUDGET_OPENING_REQUIRED');return this.commit(s,s,c);}
}

/** DRAFT_NOT_ADOPTED opening-only protected source candidate. No production
 * validator/qualified input/current-head witness or clock is supplied here.
 * Storage/hash/proof-field presence never establishes genesis/carry/clock truth.
 * Uses existing A1Store metadata; no new DB/schema/bundle or effect capability.
 */
export class ProtectedOpeningSource {
 #active=null;#contexts=new WeakMap();
 constructor({store,validator,now}){
  if(typeof store?.read!=='function'||typeof store?.atomic!=='function'||typeof now!=='function'
   ||['capture','verify','isCurrent','isHeadCurrent'].some(k=>typeof validator?.[k]!=='function'))fail('OPENING_PROOF_PROVIDER_REQUIRED');
  this.store=store;this.validator=validator;this.now=now;
 }
 _strict(value){if(value&&typeof value.then==='function')Promise.resolve(value).catch(()=>{});return value===true;}
 _context(scope,input){
  if(input===null||input===undefined)fail('OPENING_PROOF_QUALIFICATION_REQUIRED');
  validateScope(scope);const validator=this.validator,store=this.store,now=this.now,context=validator.capture(structuredClone(scope),input);
  if(context&&typeof context.then==='function')Promise.resolve(context).catch(()=>{});
  if(!context||typeof context!=='object'||typeof context.then==='function')fail('OPENING_PROOF_NOT_CURRENT');
  const c={validator,store,now,context};this._current(c);return c;
 }
 _current(c,packet=null){
  if(this.validator!==c.validator||this.store!==c.store||this.now!==c.now||!this._strict(c.validator.isCurrent(c.context)))fail('OPENING_PROOF_NOT_CURRENT');
  if(packet){const time=c.now();if(!nat(time)||time<Date.parse(packet.not_before)||time>=Date.parse(packet.expires_at))fail('OPENING_PROOF_EXPIRED');}
 }
 _headCurrent(c,head,input){this._current(c);if(input===null||input===undefined||!this._strict(c.validator.isHeadCurrent(structuredClone(head),c.context,input)))fail('OPENING_PROOF_HEAD_NOT_CURRENT');}
 _reference(value){
  if(!value||Object.keys(value).sort().join(',')!=='original,sha256'||typeof value.original!=='string'||!hash(value.sha256))fail('INVALID_OPENING_PROOF');
  let parsed;try{parsed=JSON.parse(value.original);}catch{fail('INVALID_OPENING_PROOF');}
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||canonical(parsed)!==value.original)return fail('INVALID_OPENING_PROOF');
  return parsed;
 }
 async _packet(input){
  const p=structuredClone(input);
  if(!p||Object.keys(p).sort().join(',')!=='expires_at,not_before,opening_original,opening_sha256,proofs,record_id,scope'
   ||!uuid(p.record_id)||!utc(p.not_before)||!utc(p.expires_at)||p.not_before>=p.expires_at||typeof p.opening_original!=='string'||!hash(p.opening_sha256))fail('INVALID_OPENING_PROOF');
  validateScope(p.scope);let o;try{o=JSON.parse(p.opening_original);}catch{fail('INVALID_OPENING_PROOF');}
  if(!o||canonical(o)!==p.opening_original||await digest(o)!==p.opening_sha256||!equal(o.scope,p.scope)||!uuid(o.opening_id)
   ||Object.keys(o).sort().join(',')!=='budget,carryDebitMs,frontier,opening_id,scope'||!nat(o.carryDebitMs)||o.carryDebitMs>o.budget?.debitMs)fail('INVALID_OPENING_PROOF');
  calculateConservativeBudget(o.budget);const f=o.frontier;
  if(!f||Object.keys(f).sort().join(',')!=='collector_epoch,local_usage_seq,previous_segment_sha256'||!uuid(f.collector_epoch)||!nat(f.local_usage_seq)||(f.local_usage_seq===0?f.previous_segment_sha256!==null:!hash(f.previous_segment_sha256)))fail('INVALID_OPENING_PROOF');
  const proofs=p.proofs;
  if(!proofs||Object.keys(proofs).sort().join(',')!=='carry_completeness,genesis,nonoverlap,owner_day_clock,previous_frontier'
    ||(proofs.genesis===null)===(proofs.previous_frontier===null))fail('INVALID_OPENING_PROOF');
  for(const proof of Object.values(proofs)){if(proof===null)continue;const parsed=this._reference(proof);if(await digest(parsed)!==proof.sha256)fail('INVALID_OPENING_PROOF');}
  for(const k of ['carry_completeness','nonoverlap','owner_day_clock'])if(!proofs[k])fail('INVALID_OPENING_PROOF');
  return p;
 }
 async _sealed(body){return {...body,content_sha256:await digest(body)};}
 async _checked(row){if(!row)fail('OPENING_PROOF_ABSENT');const {content_sha256,...body}=row;if(!hash(content_sha256)||await digest(body)!==content_sha256)fail('INVALID_OPENING_PROOF_RECORD');return body;}
 async _load(id,store){
  if(!uuid(id))fail('INVALID_OPENING_PROOF');const record=await store.read('amvp:opening-proof:'+id),head=await store.read('amvp:opening-proof-head:'+id);
  const r=await this._checked(record),h=await this._checked(head);
  if(r.key!=='amvp:opening-proof:'+id||r.version!==1||r.record_id!==id||!uuid(r.registration_operation)||typeof r.original!=='string'||!hash(r.original_sha256)
   ||h.key!=='amvp:opening-proof-head:'+id||h.version!==1||h.record_id!==id||!['ACTIVE','REVOKED'].includes(h.status)||![1,2].includes(h.revision)||!uuid(h.operation_id)||h.record_sha256!==r.original_sha256)fail('INVALID_OPENING_PROOF_RECORD');
  let packet;try{packet=JSON.parse(r.original);}catch{fail('INVALID_OPENING_PROOF_RECORD');}packet=await this._packet(packet);
  if(canonical(packet)!==r.original||await digest(packet)!==r.original_sha256||packet.record_id!==id)fail('INVALID_OPENING_PROOF_RECORD');
  const event=await store.read('amvp:opening-proof-event:'+h.operation_id),registration=await store.read('amvp:opening-proof-event:'+r.registration_operation);
  const e=await this._checked(event),first=await this._checked(registration);
  const firstRequest={operation_id:r.registration_operation,action:'REGISTER',record_id:id,record_sha256:r.original_sha256,expected_revision:0,reason:null};
  if(first.key!=='amvp:opening-proof-event:'+r.registration_operation||first.version!==1||!equal(first.request,firstRequest)
   ||e.key!=='amvp:opening-proof-event:'+h.operation_id||e.version!==1||h.event_sha256!==event.content_sha256
   ||e.request.operation_id!==h.operation_id||e.request.record_id!==id||e.request.record_sha256!==r.original_sha256
   ||(h.revision===1?(!equal(e,first)||h.status!=='ACTIVE'):(e.request.action!=='REVOKE'||e.request.expected_revision!==1||h.status!=='REVOKED'||typeof e.request.reason!=='string'||!e.request.reason.trim())))fail('INVALID_OPENING_PROOF_RECORD');
  return {record,head,event,registration,packet};
 }
 async _write(expected,writes,c,packet,head){
  this._current(c,packet);return c.store.atomic((tx,done,reject)=>{
   const md=tx.objectStore('metadata'),found={};const keys=Object.keys(expected);let pending=keys.length;
   for(const key of keys){const q=md.get(key);q.onsuccess=()=>{found[key]=q.result??null;if(--pending)return;try{
    if(keys.some(k=>!equal(found[k],expected[k])))fail('OPENING_PROOF_CAS_CONFLICT');
    this._current(c,packet);this.#active=null;for(const row of writes)md.put(row);done(head);
   }catch(error){reject(error);}};}
  });
 }
 async register(operation,input,qualifiedInput){
  if(!uuid(operation))fail('INVALID_OPENING_PROOF');const packet=await this._packet(input),c=this._context(packet.scope,qualifiedInput);this._current(c,packet);
  const original=canonical(packet),sha256=await digest(packet),request={operation_id:operation,action:'REGISTER',record_id:packet.record_id,record_sha256:sha256,expected_revision:0,reason:null};
  if(await c.validator.verify('REGISTER',structuredClone({packet,request}),structuredClone(packet.scope),c.context)!==true)fail('OPENING_PROOF_UNVERIFIED');this._current(c,packet);
  const record=await this._sealed({key:'amvp:opening-proof:'+packet.record_id,version:1,record_id:packet.record_id,registration_operation:operation,original,original_sha256:sha256});
  const event=await this._sealed({key:'amvp:opening-proof-event:'+operation,version:1,request});
  const head=await this._sealed({key:'amvp:opening-proof-head:'+packet.record_id,version:1,record_id:packet.record_id,revision:1,status:'ACTIVE',operation_id:operation,record_sha256:sha256,event_sha256:event.content_sha256});
  const keys=[record.key,event.key,head.key],prior=Object.fromEntries(await Promise.all(keys.map(async key=>[key,await c.store.read(key)??null])));this._current(c,packet);
  if(prior[event.key]){if(!equal(prior[event.key],event)||!equal(prior[record.key],record))fail('OPENING_PROOF_CONFLICT');const view=await this._load(packet.record_id,c.store);this._current(c,packet);return structuredClone(view.head);}
  if(keys.some(k=>prior[k]!==null))fail('OPENING_PROOF_CONFLICT');
  await this._write(prior,[record,event,head],c,packet,head);
  const view=await this._load(packet.record_id,c.store);this._current(c,packet);if(!equal(view.record,record)||!equal(view.head,head))fail('OPENING_PROOF_READBACK_CONFLICT');return structuredClone(head);
 }
 async revoke(operation,id,expectedRevision,reason,qualifiedInput){
  if(!uuid(operation)||expectedRevision!==1||typeof reason!=='string'||!reason.trim()||reason.length>512)fail('INVALID_OPENING_PROOF');
  const store=this.store,view=await this._load(id,store),c=this._context(view.packet.scope,qualifiedInput);if(store!==c.store)fail('OPENING_PROOF_NOT_CURRENT');
  const request={operation_id:operation,action:'REVOKE',record_id:id,record_sha256:view.record.original_sha256,expected_revision:expectedRevision,reason};
  if(await c.validator.verify('REVOKE',structuredClone({packet:view.packet,request}),structuredClone(view.packet.scope),c.context)!==true)fail('OPENING_PROOF_UNVERIFIED');this._current(c);
  const event=await this._sealed({key:'amvp:opening-proof-event:'+operation,version:1,request}),prior=await c.store.read(event.key);
  if(prior){if(!equal(prior,event)||view.head.revision!==2||view.head.operation_id!==operation)fail('OPENING_PROOF_CONFLICT');this._current(c);return structuredClone(view.head);}
  if(view.head.revision!==expectedRevision||view.head.status!=='ACTIVE')fail('OPENING_PROOF_CAS_CONFLICT');
  const head=await this._sealed({...Object.fromEntries(Object.entries(view.head).filter(([k])=>k!=='content_sha256')),revision:2,status:'REVOKED',operation_id:operation,event_sha256:event.content_sha256});
  await this._write({[view.record.key]:view.record,[view.registration.key]:view.registration,[view.head.key]:view.head,[event.key]:null},[event,head],c,null,head);
  const after=await this._load(id,c.store);this._current(c);if(!equal(after.head,head))fail('OPENING_PROOF_READBACK_CONFLICT');return structuredClone(head);
 }
 async restore(id,scope,qualifiedInput,currentInput){
  const c=this._context(scope,qualifiedInput),view=await this._load(id,c.store);this._current(c,view.packet);
  if(!equal(view.packet.scope,scope)||view.head.status!=='ACTIVE')fail('OPENING_PROOF_NOT_CURRENT');
  if(await c.validator.verify('CONSUME',structuredClone(view.packet),structuredClone(scope),c.context)!==true)fail('OPENING_PROOF_UNVERIFIED');
  const again=await this._load(id,c.store);this._current(c,view.packet);if(!equal(again,view))fail('OPENING_PROOF_READBACK_CONFLICT');this._headCurrent(c,view.head,currentInput);this._current(c,view.packet);
  this.#active={view,scope:structuredClone(scope),qualifiedInput,currentInput,store:c.store,validator:c.validator,now:c.now};return this;
 }
 capture(scope){
  const a=this.#active;if(!a||!equal(a.scope,scope))return null;
  const token={},c=this._context(scope,a.qualifiedInput);this.#contexts.set(token,{active:a,c});return token;
 }
 isCurrent(token){
  const saved=token&&this.#contexts.get(token);if(!saved||this.#active!==saved.active)return false;
  try{const {active:a,c}=saved;if(this.store!==a.store||this.validator!==a.validator||this.now!==a.now)return false;this._current(c,a.view.packet);this._headCurrent(c,a.view.head,a.currentInput);this._current(c,a.view.packet);return true;}catch{return false;}
 }
 async verify(kind,original,scope,token){
  const saved=token&&this.#contexts.get(token);if(!saved||!this.isCurrent(token)||!['opening','read'].includes(kind))return false;
  const {active:a,c}=saved;if(!equal(scope,a.scope)||(kind==='opening'?canonical(original)!==a.view.packet.opening_original:original!==null))return false;
  const view=await this._load(a.view.packet.record_id,c.store);if(!equal(view,a.view)||!this.isCurrent(token))return false;
  const valid=await c.validator.verify('CONSUME',structuredClone(view.packet),structuredClone(scope),c.context);
  return valid===true&&this.isCurrent(token);
 }
}
