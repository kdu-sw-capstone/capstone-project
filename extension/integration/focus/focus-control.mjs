import {canonical,digest} from '../../a1/contract.mjs';
import {p1Utf8Sha256} from '../../src/ig04-p1-server-source.js';
import schema from '../../../contracts/additional-mvp/rc1/schema.json' with {type:'json'};
const clone=structuredClone,same=(a,b)=>canonical(a)===canonical(b),need=(x,c)=>{if(!x)throw Error(c);};
const id=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const pos=x=>Number.isSafeInteger(x)&&x>0,nonnegative=x=>Number.isSafeInteger(x)&&x>=0;
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(y=>Object.hasOwn(x,y));
const strict=x=>{if(x&&typeof x.then==='function')Promise.resolve(x).catch(()=>{});return x===true;};
const key=sid=>'candidate:coordinated-focus:'+sid;
const authorityScope=c=>({owner_binding_id:c.owner_binding_id,executor_id:c.executor_id,
 owner_epoch:c.owner_epoch,capability_receipt_id:c.capability_receipt_id,generation:c.generation,fence:c.fence});
function ref(r){need(exact(r,schema.$defs.FocusRef.required)&&id(r.session_id)&&id(r.snapshot_id)
 &&['1.1','1.2','1.3'].includes(r.snapshot_format)&&/^[a-f0-9]{64}$/.test(r.snapshot_sha256)&&pos(r.desired_revision),'FOCUS_REF_INVALID');}
function state(s){need(exact(s,schema.$defs.FocusState.required)&&id(s.operation_id)&&schema.$defs.FocusState.properties.state.enum.includes(s.state)
 &&nonnegative(s.confirmed_ms)&&nonnegative(s.remaining_ms)&&s.runtime_policy_unchanged===true
 &&(s.last_error_code===null||typeof s.last_error_code==='string'&&s.last_error_code.length<=80),'FOCUS_STATE_INVALID');ref(s.focus_ref);}
function command(e){need(exact(e,schema.$defs.FocusControl.required)&&e.stream==='FOCUS_CONTROL'&&e.schema_version==='AMVP_FOCUS_CONTROL_1'
 &&id(e.request_id)&&id(e.owner_binding_id)&&id(e.executor_id)&&id(e.capability_receipt_id)&&pos(e.owner_epoch),'FOCUS_CONTROL_INVALID');
 const c=e.command;need(exact(c,schema.$defs.FocusCommand.required)&&id(c.operation_id)&&['START','PAUSE','RESUME','END'].includes(c.action)&&pos(c.expected_version)
 &&(c.attachment_id===null||id(c.attachment_id))&&(c.action==='START'?pos(c.duration_minutes)&&c.duration_minutes<=180:c.duration_minutes===null),'FOCUS_COMMAND_INVALID');ref(c.focus_ref);
 need(typeof e.execute_before==='string'&&new Date(Date.parse(e.execute_before)).toISOString()===e.execute_before,'FOCUS_DEADLINE_INVALID');}
/** Existing C01/RC2 coordinated focus state machine, isolated opt-in only.
 * Never changes legacy A1 Session/D06, starts Worker/HTTP/DNR, or reports a fake
 * receipt. Authoritative admission/clock/focus-only executor/effect checks and
 * current/local owner guards must be provided; absent providers deny.
 * pause/resume changes ONLY focus scope; runtime/quota protection stays owned
 * by the external coordinated executor and verifier, never releaseOwner(all).
 */
export class FocusControlActor {
 constructor({db,capture=()=>null,isCurrent=()=>false,authorize=async()=>false,localGuard=()=>false,
  clock,execute,verifyEffect=async()=>false,capacity=256}={}){
  need(db&&typeof db.transaction==='function'&&pos(capacity),'FOCUS_DB_REQUIRED');
  Object.assign(this,{db,capture,isCurrent,authorize,localGuard,clock,execute,verifyEffect,capacity});this.stageTail=Promise.resolve();this.effectTail=Promise.resolve();
 }
 current(t,c){need(same(this.capture(t),c)&&strict(this.isCurrent(t,clone(c))),'FOCUS_CURRENT_UNCONFIRMED');}
 context(t){const c=clone(this.capture(t));need(c&&id(c.owner_binding_id)&&id(c.executor_id)&&id(c.capability_receipt_id)&&pos(c.owner_epoch)&&pos(c.generation)
  &&pos(c.revision)&&typeof c.fence==='string'&&typeof c.request_lifetime==='string','FOCUS_AUTHORITY_UNAVAILABLE');this.current(t,c);return c;}
 async auth(t,c,input){need(await this.authorize(t,clone(c),clone(input))===true,'FOCUS_UNAUTHORIZED');this.current(t,c);}
 async sample(t,c,envelope){need(typeof this.clock==='function','FOCUS_CLOCK_UNAVAILABLE');const s=clone(await this.clock(t,clone(c),envelope));this.current(t,c);
  need(s&&id(s.boot_id)&&nonnegative(s.mono_ms)&&typeof s.observed_at==='string'&&new Date(Date.parse(s.observed_at)).toISOString()===s.observed_at,'FOCUS_CLOCK_UNCONFIRMED');return s;}
 async load(sid){return this.db.transaction('readonly',(tx,done)=>{const q=tx.objectStore('metadata').get(key(sid));q.onsuccess=()=>done(q.result??null);});}
 async atomic(t,c,sid,expected,work){let failure;const row=await this.db.transaction('readwrite',(tx,done)=>{const md=tx.objectStore('metadata'),q=md.getAll();q.onsuccess=()=>{try{
  this.current(t,c);need(strict(this.localGuard(t,clone(c),clone(q.result))),'FOCUS_LOCAL_GUARD');this.current(t,c);
  const old=q.result.find(x=>x.key===key(sid))??null;need(same(old,expected),'FOCUS_CAS_CONFLICT');const result=work(clone(old));state(result.state);
  md.put(result);done(clone(result));}catch(e){failure=e;tx.abort();}};}).catch(e=>{throw failure??e;});this.current(t,c);return row;}
 staged(work){const p=this.stageTail.then(work);this.stageTail=p.catch(()=>{});return p;}
 async adoptRunning(t,input){const supplied=clone(input);return this.staged(async()=>{const c=this.context(t),{frozen,state:initial,evidence,server_version}=supplied;
  state(initial);need(initial.state==='RUNNING'&&pos(server_version)&&frozen&&same(frozen.focus_ref,initial.focus_ref)&&typeof frozen.snapshot_raw==='string','FOCUS_BOOTSTRAP_UNCONFIRMED');
  need(await p1Utf8Sha256(frozen.snapshot_raw)===initial.focus_ref.snapshot_sha256,'FOCUS_SNAPSHOT_MISMATCH');this.current(t,c);
  await this.auth(t,c,{kind:'ADOPT_RUNNING',frozen,state:initial,server_version});need(await this.verifyEffect(t,clone(c),{kind:'ADOPT_RUNNING',frozen:clone(frozen)},clone(evidence))===true,'FOCUS_EFFECT_UNCONFIRMED');this.current(t,c);
  const time=await this.sample(t,c),frozen_sha256=await digest(frozen),sid=initial.focus_ref.session_id,old=await this.load(sid);this.current(t,c);need(old===null,'FOCUS_ALREADY_EXISTS');
  return this.atomic(t,c,sid,null,()=>({key:key(sid),local_version:1,scope:authorityScope(c),
    frozen:clone(frozen),frozen_sha256,state:clone(initial),running_anchor:time,unconfirmed_anchors:[],time_unconfirmed:false,desired:'RUN',last_server_version:server_version,operations:[]}));});}
 scope(row,c){need(row&&same(row.scope,authorityScope(c)),'FOCUS_SCOPE_CHANGED');}
 async admitStart(t,c,envelope){
  const cmd=envelope.command,frozen=clone(c.frozen),sid=cmd.focus_ref.session_id;
  need(frozen&&same(frozen.focus_ref,cmd.focus_ref)&&typeof frozen.snapshot_raw==='string'
   &&cmd.attachment_id===(frozen.attachment?.attachment_id??null)&&cmd.expected_version===1
   &&frozen.cadence?.enabled===true&&frozen.cadence.focus_minutes===cmd.duration_minutes,'FOCUS_BOOTSTRAP_UNCONFIRMED');
  const boot={key:key(sid),local_version:1,
   scope:authorityScope(c),
   frozen,frozen_sha256:await digest(frozen),
   state:{operation_id:cmd.operation_id,focus_ref:clone(cmd.focus_ref),state:'STARTING',confirmed_ms:0,remaining_ms:cmd.duration_minutes*60000,
    runtime_policy_unchanged:true,last_error_code:null},
   running_anchor:null,unconfirmed_anchors:[],time_unconfirmed:false,desired:'RUN',last_server_version:cmd.expected_version,
   operations:[{envelope:clone(envelope),status:'PENDING',result:null}]};
  await this.frozenOriginal(t,c,boot);
  const time=await this.sample(t,c,envelope);need(Date.parse(time.observed_at)<Date.parse(envelope.execute_before),'FOCUS_COMMAND_EXPIRED');
  return this.atomic(t,c,sid,null,()=>boot);
 }
 async frozenOriginal(t,c,row){need(await digest(row.frozen)===row.frozen_sha256&&same(row.frozen.focus_ref,row.state.focus_ref),'FOCUS_FROZEN_ORIGINAL_CHANGED');this.current(t,c);
  need(await p1Utf8Sha256(row.frozen.snapshot_raw)===row.frozen.focus_ref.snapshot_sha256,'FOCUS_FROZEN_ORIGINAL_CHANGED');this.current(t,c);}
 async submit(t,supplied){const envelope=clone(supplied);command(envelope);
  need(typeof this.execute==='function','FOCUS_EXECUTOR_UNAVAILABLE');
  const admitted=await this.staged(async()=>{const c=this.context(t),cmd=envelope.command,sid=cmd.focus_ref.session_id;
   need(envelope.owner_binding_id===c.owner_binding_id&&envelope.executor_id===c.executor_id
    &&envelope.owner_epoch===c.owner_epoch&&envelope.capability_receipt_id===c.capability_receipt_id,'FOCUS_COMMAND_SCOPE');
   await this.auth(t,c,{kind:'CONTROL',envelope});const row=await this.load(sid);this.current(t,c);
   if(row===null&&cmd.action==='START')return {c,envelope,row:await this.admitStart(t,c,envelope)};
   this.scope(row,c);await this.frozenOriginal(t,c,row);
   need(same(cmd.focus_ref,row.frozen.focus_ref)&&cmd.attachment_id===(row.frozen.attachment?.attachment_id??null),'FOCUS_FROZEN_MISMATCH');
   const old=row.operations.find(x=>x.envelope.command.operation_id===cmd.operation_id);
   if(old){need(same(old.envelope,envelope),'FOCUS_OPERATION_CONFLICT');if(old.status==='SUPERSEDED')throw Error('FOCUS_SUPERSEDED');need(old.result!==null,'FOCUS_OPERATION_PENDING');return {duplicate:clone(old.result)};}
   need(cmd.expected_version>=row.last_server_version,'FOCUS_ISSUED_VERSION_STALE');need(row.operations.length<this.capacity,'FOCUS_CAPACITY');
   const action=cmd.action;need(action!=='START','FOCUS_ALREADY_EXISTS');
   need(row.desired!=='END'||action==='END','FOCUS_END_PRIORITY');
   // A fresh, authorized END can verify release again after a lost or
   // rejected acknowledgement. Keep the original completion unchanged.
   const priorEnd=row.operations.filter(op=>op.status==='COMPLETED').at(-1);
   const releaseReadback=action==='END'&&row.state.state==='ENDED'&&
     row.desired==='END'&&row.running_anchor===null&&priorEnd?.envelope.command.action==='END'&&
     priorEnd.result?.state==='ENDED'&&same(row.state,priorEnd.result)&&
     same(priorEnd.result,priorEnd.completion?.state)&&priorEnd.completion?.generation===c.generation&&
     priorEnd.completion?.frozen_sha256===row.frozen_sha256&&cmd.expected_version>row.last_server_version;
   need(action==='PAUSE'?row.state.state==='RUNNING':action==='RESUME'?row.state.state==='PAUSED':
     releaseReadback||!['STARTING','ENDED','START_FAILED'].includes(row.state.state),'FOCUS_TRANSITION_INVALID');
   const time=await this.sample(t,c,envelope);need(Date.parse(time.observed_at)<Date.parse(envelope.execute_before),'FOCUS_COMMAND_EXPIRED');
   const saved=await this.atomic(t,c,sid,row,d=>{if(action==='END'){if(['PAUSING','RESUMING','UNKNOWN'].includes(d.state.state)){d.time_unconfirmed=true;if(d.running_anchor)d.unconfirmed_anchors.push(clone(d.running_anchor));d.running_anchor=null;}d.desired='END';for(const op of d.operations)if(op.result===null)op.status='SUPERSEDED';}
    if(releaseReadback)d.time_unconfirmed=true;
    d.local_version++;d.last_server_version=cmd.expected_version;d.state={...d.state,operation_id:cmd.operation_id,state:action==='PAUSE'?'PAUSING':action==='RESUME'?'RESUMING':'ENDING',last_error_code:null};
    d.operations.push({envelope:clone(envelope),status:'PENDING',result:null});return d;});return {c,envelope,row:saved};});
  if(admitted.duplicate)return admitted.duplicate;
  const result=this.effectTail.then(()=>this.perform(t,admitted));this.effectTail=result.catch(()=>{});return result;
 }
 async perform(t,{c,envelope}){const cmd=envelope.command,sid=cmd.focus_ref.session_id;
  try{
   let row=await this.load(sid);this.current(t,c);this.scope(row,c);await this.frozenOriginal(t,c,row);need(row.state.operation_id===cmd.operation_id,'FOCUS_SUPERSEDED');
   await this.auth(t,c,{kind:'EXECUTE',envelope,frozen:row.frozen});const before=await this.sample(t,c,envelope);need(Date.parse(before.observed_at)<Date.parse(envelope.execute_before),'FOCUS_COMMAND_EXPIRED');
   // Serialize only the final durable intent check and synchronous executor
   // invocation with command admission. Never hold this queue awaiting effects:
   // END must still be able to commit while an already invoked effect is pending.
   const launched=await this.staged(async()=>{
    const latest=await this.load(sid);this.current(t,c);this.scope(latest,c);await this.frozenOriginal(t,c,latest);
    need(latest.state.operation_id===cmd.operation_id&&latest.operations.some(op=>op.envelope.command.operation_id===cmd.operation_id&&op.status==='PENDING'),'FOCUS_SUPERSEDED');
    need(latest.desired!=='END'||cmd.action==='END','FOCUS_SUPERSEDED');
    const dispatchClock=await this.sample(t,c,envelope);need(Date.parse(dispatchClock.observed_at)<Date.parse(envelope.execute_before),'FOCUS_COMMAND_EXPIRED');this.current(t,c);
    return {effect:this.execute(t,clone(c),{action:cmd.action,envelope:clone(envelope),frozen:clone(latest.frozen)})};
   });
   const evidence=clone(await launched.effect);this.current(t,c);
   row=await this.load(sid);this.current(t,c);await this.frozenOriginal(t,c,row);need(row.state.operation_id===cmd.operation_id,'FOCUS_SUPERSEDED');
   need(await this.verifyEffect(t,clone(c),{kind:'COMPLETE',action:cmd.action,envelope:clone(envelope),frozen:clone(row.frozen)},clone(evidence))===true,'FOCUS_EFFECT_UNCONFIRMED');this.current(t,c);
   const after=await this.sample(t,c,envelope);need(Date.parse(after.observed_at)<Date.parse(envelope.execute_before),'FOCUS_COMMAND_EXPIRED');
   const evidence_sha256=await digest(evidence);this.current(t,c);
   const saved=await this.atomic(t,c,sid,row,d=>{need(d.state.operation_id===cmd.operation_id,'FOCUS_SUPERSEDED');
    if(d.running_anchor){
     const sameClock=after.boot_id===d.running_anchor.boot_id&&after.mono_ms>=d.running_anchor.mono_ms;
     if(sameClock){
      const delta=after.mono_ms-d.running_anchor.mono_ms;need(Number.isSafeInteger(d.state.confirmed_ms+delta),'FOCUS_TIME_OVERFLOW');d.state.confirmed_ms+=delta;d.state.remaining_ms=Math.max(0,d.state.remaining_ms-delta);
     }else{
      need(cmd.action==='END','FOCUS_CLOCK_REVALIDATION_REQUIRED');
      d.unconfirmed_anchors.push(clone(d.running_anchor));d.time_unconfirmed=true;
     }
    }
    const running=cmd.action==='START'||cmd.action==='RESUME';
    d.running_anchor=running?after:null;d.state.state=running?'RUNNING':cmd.action==='PAUSE'?'PAUSED':'ENDED';d.state.last_error_code=d.time_unconfirmed?'FOCUS_TIME_UNCONFIRMED':null;d.local_version++;
    const op=d.operations.find(x=>x.envelope.command.operation_id===cmd.operation_id);op.status='COMPLETED';op.result=clone(d.state);op.completion={state:clone(d.state),clock:clone(after),generation:c.generation,frozen_sha256:d.frozen_sha256,evidence:clone(evidence),evidence_sha256};return d;});return clone(saved.state);
  }catch(error){
   // No false receipt or report. Preserve pending effect/END obligations. A
   // superseded callback may not downgrade a later durable END or new scope.
   try{const row=await this.load(sid);if(row&&row.state.operation_id===cmd.operation_id&&!row.operations.some(x=>x.envelope.command.operation_id===cmd.operation_id&&x.status==='COMPLETED')&&!['ENDED','START_FAILED'].includes(row.state.state))await this.atomic(t,c,sid,row,d=>{d.local_version++;if(d.running_anchor)d.unconfirmed_anchors.push(clone(d.running_anchor));d.running_anchor=null;d.time_unconfirmed=true;d.state.state='UNKNOWN';d.state.last_error_code='FOCUS_CONTROL_UNCONFIRMED';return d;});}catch{}
   throw error;
  }
 }
 async status(t,sid){const c=this.context(t);await this.auth(t,c,{kind:'STATUS',session_id:sid});const row=await this.load(sid);this.current(t,c);this.scope(row,c);return clone(row);}
}
