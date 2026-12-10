import {DraftClockCandidateIssuer} from '../src/additional-clock-candidate-issuer.js';
import {digest, same} from './contract.mjs';
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const PREFIX='member:schedule-deadline:';
const ALARM='focurve-member-fixed-end:';
const terminal=s=>['ENDED','START_FAILED','INTERRUPTED'].includes(s);
const fail=code=>{throw Error(code);};
const utc=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(Date.parse(v)).toISOString()===v;
function validatePlan(p){
 if(!p||Object.keys(p).sort().join(',')!=='command_id,occurrence_id,schedule_id,schedule_version,scheduled_end_at,scheduled_start_at,session_id'
   ||['command_id','occurrence_id','schedule_id','session_id'].some(k=>typeof p[k]!=='string'||!UUID.test(p[k]))
   ||!Number.isSafeInteger(p.schedule_version)||p.schedule_version<1||!utc(p.scheduled_start_at)||!utc(p.scheduled_end_at))fail('INVALID_SCHEDULE_DEADLINE');
 const length=Date.parse(p.scheduled_end_at)-Date.parse(p.scheduled_start_at);
 if(length<60000||length>180*60000||length%60000!==0)fail('INVALID_SCHEDULE_DEADLINE');
}
/** Opt-in internal service for an ALREADY admitted session. Does not start a
 * session or grant PR46 readiness. Production admission/clock verification and
 * Worker alarm wiring and authenticated supply remain required before activation.
 */
export class ScheduleDeadline {
 constructor(core,{verifyScheduledAdmission=()=>false}={}){this.core=core;this.verify=verifyScheduledAdmission;}
 async read(sessionId){
  const row=await this.core.store.read(PREFIX+sessionId);if(!row)return null;
  const {sha256,...payload}=row;
  if(await digest(payload)!==sha256||row.key!==PREFIX+sessionId||row.version!==1
    ||!['ARMED','ENDING','RELEASED'].includes(row.phase)
    ||!Number.isFinite(row.anchor_wall)||!Number.isFinite(row.anchor_mono)||row.anchor_mono<0
    ||typeof row.boot_epoch!=='string'||!UUID.test(row.boot_epoch)
    ||typeof row.owner_fence!=='string'||!UUID.test(row.owner_fence)
    ||typeof row.executor_id!=='string'||!UUID.test(row.executor_id)
    ||typeof row.owner_key!=='string'||!/^MEMBER:[1-9][0-9]*$/.test(row.owner_key)
    ||!Number.isSafeInteger(row.command_revision)||row.command_revision<1)fail('INVALID_SCHEDULE_DEADLINE_RECORD');
  validatePlan(row.plan);return row;
 }
 scope(b,row){
  const s=b?.state?.session,a=b?.a,c=s?.member_admission?.command;
  if(!b||a.session_id!==row.plan.session_id||s.start_request_id!==row.plan.command_id||c?.command_id!==row.plan.command_id
    ||a.owner_context!==row.owner_key||a.executor_id!==row.executor_id||b.ownerFenceEpoch!==row.owner_fence
    ||!same(a.snapshot_ref,row.snapshot_ref)||c.desired_revision!==row.command_revision)fail('STALE_SCHEDULE_SCOPE');
  if(a.boot_epoch!==this.core.boot||row.boot_epoch!==this.core.boot)fail('SCHEDULE_DEADLINE_REVALIDATION_REQUIRED');
 }
 async save(payload,expected,b){
  const row={...payload,sha256:await digest(payload)},c=this.core;
  return c.store.atomic((tx,done,reject)=>{
   const md=tx.objectStore('metadata'),keys=[row.key,'current','a1:aggregate:'+row.plan.session_id,'a1:owner-fence'],found={};let pending=keys.length;
   for(const key of keys){const q=md.get(key);q.onsuccess=()=>{
    found[key]=q.result;if(--pending)return;
    try{
     const current=found.current,a=found['a1:aggregate:'+row.plan.session_id],f=found['a1:owner-fence'];
     if((found[row.key]?.sha256??null)!==expected)fail('SCHEDULE_DEADLINE_CAS_CONFLICT');
     if(current?.session_id!==row.plan.session_id||current.owner_key!==row.owner_key||a?.record_version!==b.a.record_version
       ||a.boot_epoch!==c.boot||f?.epoch!==row.owner_fence||f.owner_context!==row.owner_key||f.transitioning)fail('STALE_SCHEDULE_SCOPE');
     md.put(row);done(row);
    }catch(error){reject(error);}
   };}
  });
 }
 arm(input){const plan=structuredClone(input);return this.core.serial(()=>this.armAdmitted(plan));}
 // Internal: caller already owns Core.serial; retains the same admission verifier.
 async armAdmitted(input){const plan=structuredClone(input);
  validatePlan(plan);await this.core.ready;const b=await this.core.bundle();
  if(!b||terminal(b.a.session_status)||b.a.intent==='END')fail('SCHEDULE_SESSION_NOT_ACTIVE');
  const clock={wall:this.core.now(),mono:this.core.mono(),boot:this.core.boot};
  if(!Number.isFinite(clock.wall)||!Number.isFinite(clock.mono)||clock.mono<0)fail('SCHEDULE_CLOCK_UNCONFIRMED');
  // Private opt-in draft only. Clock registration is necessary input to the
  // separate existing admission verifier, never a substitute for admission7.
  const supplied=this.core.env?.draftScheduledClockRegistration??null;
  let registration=null,issuer,actor,requestId,source;
  const currentSupply=()=>{
   if(supplied&&(this.core.env?.draftScheduledClockRegistration!==supplied||supplied.draft!==true
    ||supplied.issuer!==issuer||supplied.actor!==actor||supplied.requestId!==requestId||supplied.source!==source
    ||issuer.store!==this.core.store||this.core.boot!==clock.boot))fail('SCHEDULE_CLOCK_REGISTRATION_CHANGED');
  };
  if(supplied!==null){
   ({issuer,actor,requestId,source}=supplied);
   if(supplied.draft!==true||!(issuer instanceof DraftClockCandidateIssuer)||issuer.store!==this.core.store)fail('SCHEDULE_CLOCK_REGISTRATION_UNAVAILABLE');
   const local=issuer.context(actor);
   if(local.owner_key!==b.a.owner_context||local.executor_id!==b.a.executor_id||local.owner_fence_epoch!==b.ownerFenceEpoch)fail('SCHEDULE_CLOCK_REGISTRATION_SCOPE');
   registration=await issuer.readRegistration(actor,requestId,{source,coreBoot:clock.boot});currentSupply();
  }
  const admissionContext={session:structuredClone(b.state.session),generation:b.a.generation,clock:structuredClone(clock)};
  if(registration)admissionContext.clock_registration=structuredClone(registration);
  const admission=await this.verify(structuredClone(plan),admissionContext);
  const serverWall=admission===true?clock.wall:admission?.counterpartAt;
  if(!Number.isSafeInteger(serverWall)||serverWall<Date.parse(plan.scheduled_start_at))fail('SCHEDULE_ADMISSION_UNVERIFIED');
  currentSupply();
  const existing=await this.read(plan.session_id);
  if(existing&&!same(existing.plan,plan))fail('SCHEDULE_DEADLINE_CONFLICT');
  const {sha256:_ignored,...prior}=existing??{};
  const row={key:PREFIX+plan.session_id,version:1,plan,owner_key:b.a.owner_context,executor_id:b.a.executor_id,
   owner_fence:b.ownerFenceEpoch,snapshot_ref:structuredClone(b.a.snapshot_ref),command_revision:b.state.session.member_admission.command.desired_revision,
   boot_epoch:this.core.boot,anchor_wall:serverWall,anchor_mono:clock.mono,phase:existing?.phase??'ARMED'};
  this.scope(b,row);
  if(existing){
   // Revalidation may replace a lost boot anchor, never deadline or owner scope.
   if(existing.owner_key!==row.owner_key||existing.executor_id!==row.executor_id||existing.owner_fence!==row.owner_fence
     ||!same(existing.snapshot_ref,row.snapshot_ref)||existing.command_revision!==row.command_revision)fail('STALE_SCHEDULE_SCOPE');
   if(existing.boot_epoch===row.boot_epoch){row.anchor_wall=prior.anchor_wall;row.anchor_mono=prior.anchor_mono;}
  }
  if(!Number.isFinite(row.anchor_wall)||!Number.isFinite(row.anchor_mono)||row.anchor_mono<0)fail('SCHEDULE_CLOCK_UNCONFIRMED');
  if(supplied!==null){
   const latest=await issuer.readRegistration(actor,requestId,{source,coreBoot:clock.boot});currentSupply();
   if(!same(latest,registration))fail('SCHEDULE_CLOCK_REGISTRATION_CHANGED');
  }
  const saved=await this.save(row,existing?.sha256??null,b);currentSupply();return this.enforce(saved);
 }
 // Durable END authorizes only the existing cleanup machinery on a recovered
 // aggregate. Never re-anchor, save/clear this old deadline, or attest release.
 cleanupAfterRestart(sessionId){if(!UUID.test(sessionId))return Promise.reject(Error('INVALID_SCHEDULE_DEADLINE'));return this.core.serial(async()=>{
  const c=this.core;await c.ready;const row=await this.read(sessionId),b=await c.bundle();
  if(!row)fail('SCHEDULE_DEADLINE_NOT_FOUND');
  // Reuse every original identity/fence/plan scope check. Only the old row boot
  // may differ; the aggregate itself must have passed existing Core.initialize.
  try{this.scope(b,row);}catch(error){if(error.message!=='SCHEDULE_DEADLINE_REVALIDATION_REQUIRED')throw error;}
  if(!b||b.a.boot_epoch!==c.boot||row.boot_epoch===c.boot||!['ARMED','ENDING'].includes(row.phase)
    ||b.a.intent!=='END'||b.a.session_status!=='ENDING'||b.state.session.status!=='ENDING'
    ||b.state.journal.desired!=='RELEASED'||b.a.cleanup_pending!==true)fail('SCHEDULE_DEADLINE_REVALIDATION_REQUIRED');
  const authority=c.env.dnrAuthorityState?.();if(authority?.pending)fail('OWNER_MISMATCH');
  let reason;
  try{const dispatched=await c.env.db.transaction('readonly',(tx,done)=>{
   const md=tx.objectStore('metadata'),keys=['current','a1:aggregate:'+sessionId,'a1:owner-fence',row.key],found={};let pending=keys.length+2;
   const finish=()=>{if(--pending)return;try{
    const current=found.current,a=found[keys[1]],f=found[keys[2]];
    if(!current||current.session_id!==sessionId||current.owner_key!==row.owner_key||!a||!same(a,b.a)
      ||!same(found.session,b.state.session)||!same(found.journal,b.state.journal)||!same(found[row.key],row)
      ||!f||f.transitioning||f.epoch!==row.owner_fence||f.owner_context!==row.owner_key)fail('STALE_SCHEDULE_SCOPE');
    if(typeof c.env.dnrAuthorityState==='function'&&(authority?.pending||c.env.dnrAuthorityState()!==authority))fail('OWNER_MISMATCH');
    // Dispatch only existing cleanup while the original snapshot is current.
    // Its own release/fence/CAS/proof checks remain authoritative after awaits.
    const result=Promise.resolve(c.finish());
    // Observe rejection immediately while IDB completes; await the ORIGINAL
    // promise below so its error is still propagated unchanged.
    void result.catch(()=>{});done({result});
   }catch(error){reason=error;tx.abort();}};
   for(const key of keys){const q=md.get(key);q.onsuccess=()=>{found[key]=q.result;finish();};}
   for(const [name,store] of [['session','sessions'],['journal','journal']]){const q=tx.objectStore(store).get([row.owner_key,sessionId]);q.onsuccess=()=>{found[name]=q.result;finish();};}
  });await dispatched.result;}catch(error){throw reason??error;}
  // Cleanup may still be partial. Even actual Core terminal closure does not
  // manufacture the missing schedule-clock proof or an offline report.
  fail('SCHEDULE_DEADLINE_REVALIDATION_REQUIRED');
 });}
 check(sessionId){if(!UUID.test(sessionId))return Promise.reject(Error('INVALID_SCHEDULE_DEADLINE'));return this.core.serial(async()=>{
  await this.core.ready;const row=await this.read(sessionId);if(!row)fail('SCHEDULE_DEADLINE_NOT_FOUND');return this.enforce(row);
 });}
 async enforce(row){
  const c=this.core;let b=await c.bundle();this.scope(b,row);
  const wall=c.now(),mono=c.mono();
  if(!Number.isFinite(wall)||!Number.isFinite(mono)||mono<row.anchor_mono)fail('SCHEDULE_CLOCK_UNCONFIRMED');
  // Admission must verify the captured UTC/mono anchor. Later wall jumps must
  // neither extend nor shorten physical remaining time on that same boot.
  const remaining=Date.parse(row.plan.scheduled_end_at)-row.anchor_wall-(mono-row.anchor_mono);
  if(row.phase==='ARMED'&&remaining>0&&b.a.intent!=='END'&&!terminal(b.a.session_status)){
   // Reuse the protected read/dispatch pattern: a bundle snapshot alone must
   // not authorize an alarm after its owner/fence/deadline was replaced.
   let reason,rejected=false;
   try{
    const dispatched=await c.store.db.transaction('readonly',(tx,done)=>{
     const md=tx.objectStore('metadata'),keys=[row.key,'current','a1:aggregate:'+row.plan.session_id,'a1:owner-fence'],found={};let pending=keys.length;
     for(const key of keys){const q=md.get(key);q.onsuccess=()=>{
      found[key]=q.result;if(--pending)return;
      try{
       const live=found.current,a=found[keys[2]],f=found[keys[3]];
       if(!same(found[row.key],row)||!live||live.session_id!==row.plan.session_id||live.owner_key!==row.owner_key
        ||!a||!same(a,b.a)||!f||f.transitioning||f.epoch!==row.owner_fence||f.owner_context!==row.owner_key)fail('STALE_SCHEDULE_SCOPE');
       if(c.boot!==row.boot_epoch)fail('SCHEDULE_DEADLINE_REVALIDATION_REQUIRED');
       const finalWall=c.now(),finalMono=c.mono();
       if(!Number.isFinite(finalWall)||!Number.isFinite(finalMono)||finalMono<row.anchor_mono)fail('SCHEDULE_CLOCK_UNCONFIRMED');
       const left=Date.parse(row.plan.scheduled_end_at)-row.anchor_wall-(finalMono-row.anchor_mono);
       if(left<=0){done({expired:true});return;}
       const result=Promise.resolve(c.chrome.alarms.create(ALARM+row.plan.session_id,{when:finalWall+left}));
       void result.catch(()=>{});done({result});
      }catch(error){rejected=true;reason=error;tx.abort();}
     };}
    });
    if(!dispatched.expired){await dispatched.result;return {state:'WAITING',fixed_end_at:row.plan.scheduled_end_at};}
   }catch(error){throw rejected?reason:error;}
   // Time elapsed during the final read: preserve ordinary END/cleanup below.

  }
  if(row.phase!=='RELEASED'){
   const {sha256,...payload}=row;
   row=await this.save({...payload,phase:'ENDING'},sha256,b);
   if(!terminal(b.a.session_status)){
    // Consume an already durable END; do not relabel it as a new time-limit intent.
    if(b.a.intent!=='END')await c.endIntent(row.plan.session_id,'TIME_LIMIT');
    b=await c.bundle();this.scope(b,row);
    await c.finish();
   }
   b=await c.bundle();this.scope(b,row);
  }
  if(!terminal(b.a.session_status)||b.a.cleanup_pending||b.state.journal.desired!=='RELEASED'||b.state.journal.observed!=='RELEASED'
    ||b.bindings.some(x=>x.resolution==='NONE'||x.cleanup_pending))fail('SCHEDULE_RELEASE_UNCONFIRMED');
  if(row.phase!=='RELEASED'){const {sha256,...payload}=row;await this.save({...payload,phase:'RELEASED'},sha256,b);}
  await c.chrome.alarms.clear(ALARM+row.plan.session_id);
  return {state:'RELEASED',fixed_end_at:row.plan.scheduled_end_at};
 }
 onAlarm(alarm){const name=alarm?.name;if(typeof name!=='string'||!name.startsWith(ALARM))return Promise.resolve(null);return this.check(name.slice(ALARM.length));}
}
