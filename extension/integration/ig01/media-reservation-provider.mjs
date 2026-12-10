import {digest} from '../../a1/contract.mjs';
import {IG04ProviderStore} from '../../src/ig04-provider-store.js';
import {freezeCopy,canonical} from '../../content/local-evidence.mjs';
const need=(v,c)=>{if(!v)throw Error(c);},same=(a,b)=>canonical(a)===canonical(b);
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
const strict=v=>{if(v&&typeof v.then==='function')Promise.resolve(v).catch(()=>{});return v===true;};
/** Core-owned private provider for the selected IG01 Media connection API.
 * Actual registered original/native/current/before-effect qualification is
 * REQUIRED and unsupplied by default. No issuer, clock, IPC or cleanup grant.
 * The IG04-named class supplies only its atomic persistence seam, not authority.
 * Synchronous verifiers consume private postcommit records, never receipt flags.
 */
export class Ig01MediaReservationProvider {
 #roots=new Map();#dispatches=new Map();#retired=new Set();#observed=new Map();
 observed(t,input){return this.#observed.get(t)?.has(canonical(input))===true;}
 constructor({store,source={}}={}){need(store instanceof IG04ProviderStore,'IG01_MEDIA_STORE_REQUIRED');this.store=store;this.source=source;}
 capture(t,original){const c=freezeCopy(this.source.capture?.(t));need(c?.issued?.key&&same(c.original,original),'IG01_MEDIA_ORIGINAL_REQUIRED');this.check(t,c);return c;}
 check(t,c,pair=null){need(!this.#retired.has(t)&&same(this.source.capture?.(t),c)&&strict(this.source.isCurrentSync?.(t,c,pair?.session,pair?.document))&&same(this.source.capture?.(t),c)&&!this.#retired.has(t),'IG01_MEDIA_CURRENT_UNCONFIRMED');}
 root(t){const r=this.#roots.get(t);need(r&&!r.retired,'IG01_MEDIA_INITIAL_UNAVAILABLE');this.check(t,r.c,r.pair);return r;}
 current(t,original,session,document,{effect=false}={}){try{const r=this.root(t);need(r.pair?.session===session&&r.pair?.document===document&&same(original,r.c.original),'IG01_MEDIA_PAIR_CHANGED');
  if(effect)need(strict(this.source.beforeEffectSync?.(t,r.c,session,document)),'IG01_MEDIA_EFFECT_UNQUALIFIED');this.check(t,r.c,r.pair);need(!r.retired&&this.#roots.get(t)===r,'IG01_MEDIA_CURRENT_UNCONFIRMED');return true;
 }catch{return false;}}
 atomic(action,t,c,key,work,{observation=false,pair=null,signal=null}={}){return this.store.atomic('ig01Media:'+action,{key,original:c.original,purpose:key.startsWith('amvp:ig01-media-initial:')?'IG01_INITIAL_RESOURCES':'IG01_DYNAMIC_MEDIA_PAUSE'},(rows,md)=>{
  if(!observation){this.check(t,c,pair);need(!signal?.aborted,'IG01_MEDIA_CANCELLED');need(rows.some(r=>same(r,c.issued)),'IG01_MEDIA_ISSUED_CHANGED');}
  return work(rows.find(r=>r.key===key)??null,rows,md);
 });}
 receipt(row){return freezeCopy({contract:'IG01_PRIVATE_MEDIA_COMMIT_1',key:row.key,purpose:row.input.purpose,input_sha256:row.input_sha256,authority:false});}
 async prepareInitial(t,id,original,resources){need(uuid(id),'IG01_MEDIA_INITIAL_ID');const c=this.capture(t,original),input=freezeCopy({purpose:'IG01_INITIAL_RESOURCES',original,issued:c.issued,resources});
  need(await this.source.verifyOriginal?.(t,c,input)===true,'IG01_MEDIA_ORIGINAL_UNVERIFIED');this.check(t,c);const input_sha256=await digest(input);this.check(t,c);
  const key='amvp:ig01-media-initial:'+id,result=await this.atomic('initialPrepare',t,c,key,(old,_rows,md)=>{
   if(old){need(same(old.input,input)&&old.input_sha256===input_sha256,'IG01_MEDIA_INITIAL_CONFLICT');return {row:old,created:false};}
   need(!_rows.some(row=>row.key?.startsWith('amvp:ig01-media-initial:')&&same(row.input?.original,original)&&same(row.input?.issued,c.issued)),'IG01_MEDIA_INITIAL_ALREADY_RESERVED');
   const row={key,input,input_sha256,phase:'INITIAL_DISPATCHING',cleanup_pending:true,observations:[]};md.add(row);return {row,created:true};
  });this.check(t,c);
  const prior=this.#roots.get(t);
  // New realm/provider cannot know whether a prior initial receipt installed resources.
  need(result.created||prior?.key===key&&!prior.retired,'IG01_MEDIA_INITIAL_OUTCOME_UNCONFIRMED');
  need(!prior||prior.key===key&&same(prior.c,c),'IG01_MEDIA_INITIAL_CONFLICT');
  const receipt=this.receipt(result.row);if(!prior)this.#roots.set(t,{key,c,input,receipt,pair:null,initialConsumed:false,initialAdmitted:false,retired:false});return receipt;
 }
 bindSession(t,session,document){const r=this.root(t);need(!r.pair&&session&&document,'IG01_MEDIA_PAIR_CHANGED');r.pair={session,document};this.check(t,r.c,r.pair);}
 retire(t){this.#retired.add(t);const r=this.#roots.get(t);if(r)r.retired=true;}
 provider(t){const owner=this;return {
  isCurrentSync:(o,s,d)=>owner.current(t,o,s,d),beforeEffectSync:(o,s,d)=>owner.current(t,o,s,d,{effect:true}),
  verifyInitialCommitSync(o,receipt,s,d){if(!owner.current(t,o,s,d,{effect:true}))return false;const r=owner.#roots.get(t);if(r.initialConsumed||!same(receipt,r.receipt))return false;r.initialConsumed=true;r.initialAdmitted=true;return true;},
  reservePause:(input,options)=>owner.reservePause(t,input,options),commitPauseDispatch:(input,receipt,options)=>owner.commitPauseDispatch(t,input,receipt,options),
  verifyPauseDispatchSync:(input,receipt,dispatch)=>owner.verifyPauseDispatchSync(t,input,receipt,dispatch),recordPauseObservation:(input,observation)=>owner.recordPauseObservation(t,input,observation)
 };}
 input(t,value){const r=this.root(t),input=freezeCopy(value);need(r.pair&&r.initialAdmitted&&same(input.original,r.c.original)&&input.purpose==='IG01_DYNAMIC_MEDIA_PAUSE'&&uuid(input.instance_id)&&uuid(input.plan?.local_plan_id)&&typeof input.plan.claim==='string'
  &&input.plan.desired_effect==='PAUSE_ONLY'&&uuid(input.plan.baseline?.baseline_ref)&&['paused','muted','autoplay'].every(k=>typeof input.plan.baseline[k]==='boolean'&&typeof input.plan.attempt?.[k]==='boolean'),'IG01_MEDIA_INPUT_INVALID');
  need(this.current(t,input.original,r.pair.session,r.pair.document,{effect:true}),'IG01_MEDIA_CURRENT_UNCONFIRMED');need(!this.observed(t,input),'IG01_MEDIA_OBSERVATION_ALREADY_STARTED');return {r,input};}
 async pauseKey(r,input){return 'amvp:ig01-media-pause:'+await digest([r.key,input.instance_id,input.plan.local_plan_id]);}
 async reservePause(t,value,{signal}={}){const {r,input}=this.input(t,value);need(await this.source.verifyPause?.(t,r.c,input,r.pair)===true,'IG01_MEDIA_PLAN_UNVERIFIED');this.input(t,input);
  const key=await this.pauseKey(r,input),input_sha256=await digest(input);this.input(t,input);need(!signal?.aborted,'IG01_MEDIA_CANCELLED');
  const row=await this.atomic('reservePause',t,r.c,key,(old,_rows,md)=>{
   need(!this.observed(t,input),'IG01_MEDIA_OBSERVATION_ALREADY_STARTED');
   const initial=_rows.find(row=>row.key===r.key);need(initial&&same(initial.input,r.input)&&(!initial.instance_id||initial.instance_id===input.instance_id),'IG01_MEDIA_INSTANCE_CHANGED');
   if(!initial.instance_id){initial.instance_id=input.instance_id;md.put(initial);}
   if(old){need(same(old.input,input)&&old.input_sha256===input_sha256,'IG01_MEDIA_PLAN_CONFLICT');return old;}
   const row={key,initial_key:r.key,input,input_sha256,phase:'PREPARED',cleanup_pending:true,observations:[]};md.add(row);return row;
  },{pair:r.pair,signal});this.input(t,input);need(!signal?.aborted,'IG01_MEDIA_CANCELLED');return this.receipt(row);
 }
 async commitPauseDispatch(t,value,receipt,{signal}={}){const {r,input}=this.input(t,value),key=await this.pauseKey(r,input),input_sha256=await digest(input);this.input(t,input);
  const row=await this.atomic('commitPauseDispatch',t,r.c,key,(row,_rows,md)=>{
   need(!this.observed(t,input),'IG01_MEDIA_OBSERVATION_ALREADY_STARTED');
   need(row&&same(row.input,input)&&row.input_sha256===input_sha256&&same(receipt,this.receipt(row))&&row.phase==='PREPARED','IG01_MEDIA_DISPATCH_REPLAY_OR_CONFLICT');
   row.phase='DISPATCHING';row.dispatch={contract:'IG01_PRIVATE_MEDIA_DISPATCH_1',key,input_sha256:row.input_sha256,authority:false};md.put(row);return row;
  },{pair:r.pair,signal});this.input(t,input);need(!signal?.aborted,'IG01_MEDIA_CANCELLED');
  this.#dispatches.set(key,{t,input,receipt:freezeCopy(receipt),dispatch:freezeCopy(row.dispatch),signal,consumed:false});return freezeCopy(row.dispatch);
 }
 verifyPauseDispatchSync(t,input,receipt,dispatch){try{const {r}=this.input(t,input);need(this.current(t,input.original,r.pair.session,r.pair.document,{effect:true}),'IG01_MEDIA_CURRENT_UNCONFIRMED');
  const saved=this.#dispatches.get(dispatch?.key);need(!this.observed(t,input)&&saved&&saved.t===t&&!saved.consumed&&!saved.signal?.aborted&&same(saved.input,input)&&same(saved.receipt,receipt)&&same(saved.dispatch,dispatch),'IG01_MEDIA_DISPATCH_UNVERIFIED');saved.consumed=true;return true;
 }catch{return false;}}
 async observe(t,r,key,input,observation){const value=freezeCopy(observation),sha256=await digest(value);return this.atomic('recordPauseObservation',t,r.c,key,(row,_rows,md)=>{
  need(row&&same(row.input,input),'IG01_MEDIA_OBSERVATION_UNAVAILABLE');const old=row.observations[0];if(old){need(old.sha256===sha256&&same(old.original,value),'IG01_MEDIA_OBSERVATION_CONFLICT');return old;}
  const entry={original:value,sha256,report_status:'UNMAPPED_LOCAL_ONLY'};row.observations.push(entry);row.phase='OBSERVED_UNVERIFIED';md.put(row);return entry;
 },{observation:true,pair:r.pair});}
 async recordPauseObservation(t,value,observation){const r=this.#roots.get(t);need(r,'IG01_MEDIA_INITIAL_UNAVAILABLE');const input=freezeCopy(value);need(same(input.original,r.c.original),'IG01_MEDIA_OBSERVATION_SCOPE');
  let closed=this.#observed.get(t);if(!closed){closed=new Set();this.#observed.set(t,closed);}closed.add(canonical(input));
  // Even a pending/lost observation means this dispatch may no longer be consumed.
  for(const [key,saved]of this.#dispatches)if(saved.t===t&&same(saved.input,input))this.#dispatches.delete(key);
  const key=await this.pauseKey(r,input);return this.observe(t,r,key,input,observation);}
 async recordInitialObservation(t,observation){const r=this.#roots.get(t);need(r,'IG01_MEDIA_INITIAL_UNAVAILABLE');r.initialConsumed=true;if(!r.initialAdmitted)this.retire(t);return this.observe(t,r,r.key,r.input,observation);}
 async readDuty(t,key){const r=this.#roots.get(t);need(r,'IG01_MEDIA_INITIAL_UNAVAILABLE');return this.atomic('readDuty',t,r.c,key,(row)=>{need(row&&(row.key===r.key||row.initial_key===r.key),'IG01_MEDIA_DUTY_UNAVAILABLE');return row;},{observation:true,pair:r.pair});}
 // Recovery lookup does not create a root, bind a Session or refill sync caches.
 async readStoredDuty(t,original,key){const c=this.capture(t,original);need(typeof key==='string'&&key.startsWith('amvp:ig01-media-'),'IG01_MEDIA_DUTY_UNAVAILABLE');
  need(await this.source.verifyOriginal?.(t,c,{purpose:'IG01_DUTY_READ',key,original})===true,'IG01_MEDIA_ORIGINAL_UNVERIFIED');this.check(t,c);
  const saved=await this.atomic('readDuty',t,c,key,(row,rows)=>{const initial=row?.initial_key?rows.find(r=>r.key===row.initial_key):row;
   need(row&&row.key===key&&initial?.key?.startsWith('amvp:ig01-media-initial:')&&uuid(initial.key.slice('amvp:ig01-media-initial:'.length))
    &&initial.input.purpose==='IG01_INITIAL_RESOURCES'&&same(initial.input.original,c.original)&&same(initial.input.issued,c.issued)
    &&same(row.input.original,c.original)&&same(row.input.original,initial.input.original),'IG01_MEDIA_DUTY_UNAVAILABLE');
   need(row.key===initial.key?!row.initial_key:row.initial_key===initial.key&&row.input.purpose==='IG01_DYNAMIC_MEDIA_PAUSE'&&row.key.startsWith('amvp:ig01-media-pause:')&&uuid(row.input.instance_id)&&uuid(row.input.plan?.local_plan_id),'IG01_MEDIA_DUTY_UNAVAILABLE');return {row,initial};
  });this.check(t,c);const {row,initial}=saved;
  need(await digest(row.input)===row.input_sha256&&await digest(initial.input)===initial.input_sha256,'IG01_MEDIA_ORIGINAL_HASH_MISMATCH');this.check(t,c);
  if(row.key!==initial.key)need(row.key===await this.pauseKey({key:initial.key},row.input),'IG01_MEDIA_DUTY_KEY_MISMATCH');this.check(t,c);return freezeCopy(row);
 }
}
