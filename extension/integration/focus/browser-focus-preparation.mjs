import {canonical,digest} from '../../a1/contract.mjs';
import {replayCompletedFocusEnd} from './completed-end-replay.mjs';
import {A1Store} from '../../member-a1/store.mjs';
import {IG04ProviderStore} from '../../src/ig04-provider-store.js';

const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const positive = value => Number.isSafeInteger(value) && value > 0;
const equal = (a, b) => canonical(a) === canonical(b);
const actions = new Set(['START', 'PAUSE', 'RESUME', 'END']);
const requireProof = (value, code) => { if (value !== true) throw Error(code); };
const writerKey = 'focus:prepared-writer';

export function createInstalledFocusPreparationSource({loadOwner,ownerFence,openDb,readApproval,clock,
  reserveExpiredRelease,observeBeforeExpiredRelease,publishSignedRelease}) {
  async function ownerContext(owner) {
    const fence=ownerFence();
    const status=await loadOwner();
    const current=()=>fence?.pending===false&&ownerFence()===fence;
    requireProof(current()&&status?.phase==='LINKED'&&status.account_only===true&&
      !status.error&&!status.recovery_pending&&status.owner_user_id===owner.owner_user_id&&
      status.executor_id===owner.executor_id,'FOCUS_CURRENT_UNCONFIRMED');
    return {status,current};
  }

  async function writerContext(owner) {
    const {status,current}=await ownerContext(owner);
    const ownerKey='MEMBER:'+owner.owner_user_id;
    const db=await openDb({owner_key:ownerKey,executor_id:owner.executor_id,authority:status.server_url});
    const storage=new A1Store(db);
    await storage.atomic((tx,done,reject)=>{
      const metadata=tx.objectStore('metadata'),read=metadata.getAll();
      read.onsuccess=()=>{
        try {
          const rows=read.result;
          const fence=rows.find(row=>row.key==='a1:owner-fence');
          requireProof(current()&&
            (!fence||fence.owner_context===ownerKey&&fence.transitioning===false),
            'FOCUS_OWNER_FENCE_CHANGED');
          const finish=()=>{
            if(!fence)metadata.add({key:'a1:owner-fence',owner_context:ownerKey,
              epoch:crypto.randomUUID(),transitioning:false});
            done(null);
          };
          const previous=rows.find(row=>row.key==='current');
          if(!previous){finish();return;}
          const aggregate=rows.find(row=>row.key==='a1:aggregate:'+previous.session_id);
          const session=tx.objectStore('sessions').get([ownerKey,previous.session_id]);
          session.onsuccess=()=>{
            try {
              requireProof(current()&&previous.owner_key===ownerKey&&
                ['ENDED','START_FAILED'].includes(session.result?.status)&&
                aggregate?.session_status===session.result.status&&aggregate.cleanup_pending===false&&
                aggregate.time?.open_interval_id===null,'FOCUS_OWNER_FENCE_CHANGED');
              metadata.delete('current');
              finish();
            }catch(error){reject(error);}
          };
        }catch(error){reject(error);}
      };
    });
    const sourceStore=new IG04ProviderStore(storage,{guard:(action,args,rows)=>{
      const fence=rows.find(row=>row.key==='a1:owner-fence');
      return current()&&fence?.owner_context===ownerKey&&fence.transitioning===false&&
        !rows.some(row=>row.key==='current')&&
        ['focus-prepare-writer','focus-issued-capture','lookup','transition'].includes(action);
    }});
    return {sourceStore,current,clock};
  }

  async function expiredRecoveryObligation(owner) {
    const {status,current}=await ownerContext(owner);
    const db=await openDb({owner_key:'MEMBER:'+owner.owner_user_id,
      executor_id:owner.executor_id,authority:status.server_url});
    const expired=await findExpiredFocusReservation(db,owner);
    if(expired?.session_id!==owner.session_id)return null;
    requireProof(current(),'FOCUS_RELEASE_UNCONFIRMED');
    const release=await reserveExpiredRelease(owner,current);
    requireProof(current()&&release.session_id===owner.session_id&&release.executor_id===owner.executor_id,
      'FOCUS_RELEASE_UNCONFIRMED');
    const observationClock=await clock();
    const scope={session_id:release.session_id,executor_id:release.executor_id,
      owner_binding_id:release.owner_binding_id,owner_epoch:release.owner_epoch,
      focus_generation:release.focus_generation,writer_fence_id:release.writer_fence_id,
      writer_fence_generation:release.focus_generation,obligation_id:release.obligation_id,
      recovery_operation_id:release.recovery_operation_id,observation_id:crypto.randomUUID(),
      observation_seq:1,...observationClock};
    const matches=rows=>{
      const writer=rows.find(row=>row.key===writerKey);
      const preparation=rows.find(row=>row.key==='focus:server-preparation:'+owner.session_id);
      return current()&&writer?.session_id===scope.session_id&&writer.executor_id===scope.executor_id&&
        writer.owner_binding_id===scope.owner_binding_id&&writer.owner_epoch===scope.owner_epoch&&
        writer.generation===scope.focus_generation&&writer.fence===scope.writer_fence_id&&
        preparation?.generation===scope.focus_generation&&preparation.fence===scope.writer_fence_id&&
        preparation.receipt===release.issued.capability_receipt_id&&preparation.digest===release.frozen_sha256&&
        Date.parse(preparation.expiresAt)<=Date.now();
    };
    const verified=await db.transaction('readonly',(tx,done)=>{
      const read=tx.objectStore('metadata').getAll();
      read.onsuccess=()=>done(matches(read.result));
    });
    requireProof(verified,'FOCUS_RELEASE_UNCONFIRMED');
    return {db,scope,isCurrent:current,
      guard:(_owner,_result,_observation,rows)=>matches(rows),
      verifyReceipt:(_owner,_result,_receipt,rows)=>matches(rows),
      async observeBefore() {
        return current()&&await observeBeforeExpiredRelease(owner,release,current)===true&&current();
      },
      async publish(pending) {
        return current()&&await publishSignedRelease(owner, release, pending, current)===true&&current();
      }};
  }

  return Object.freeze({
    ...(typeof reserveExpiredRelease==='function'&&typeof observeBeforeExpiredRelease==='function'&&
        typeof publishSignedRelease==='function'
      ? {expiredRecoveryObligation}:{}),
    async selection(owner) {
      const {current}=await ownerContext(owner);
      return readApproval(owner,current);
    },
    writerContext,
    async replayCompletedEnd(owner, withReleased, publish) {
      const {status, current} = await ownerContext(owner);
      const identity = {owner_key:'MEMBER:' + owner.owner_user_id, executor_id:owner.executor_id, authority:status.server_url};
      const db = await openDb(identity);
      const eligible = await db.transaction('readonly', (tx, done) => {
        const store = tx.objectStore('metadata');
        const run = store.get('candidate:coordinated-focus:' + owner.session_id);
        run.onsuccess = () => {
          if (run.result?.state?.state !== 'ENDED') { done(false); return; }
          const outbox = store.get('focus:recovery-outbox:' + owner.session_id);
          const currentRun = store.get('current');
          currentRun.onsuccess = () => done(!outbox.result && !currentRun.result);
        };
      });
      if (!eligible) return false;
      const approval = await readApproval(owner, current);
      if (approval?.owner_user_id !== owner.owner_user_id) return false;
      return replayCompletedFocusEnd({db, owner, selection:approval.selection, current, now:Date.now, withReleased, publish});
    },
    async release(lease,operation) {
      const context=lease.capture(lease.trusted);
      requireProof(lease.isCurrent(lease.trusted,context)&&context.frozen.focus_ref.session_id===operation.session_id,
        'FOCUS_RELEASE_UNCONFIRMED');
      await lease.sourceStore.transition(context.authority_id,context.authority_token,null,{revoke:true});
      return true;
    }
  });
}

/** Open the writer only under an existing owner fence in the protected store. */
export async function acquireExistingFocusWriter({
  owner,issued,sourceStore,current,clock,action,operationId,endAuthorization
}) {
  owner=structuredClone(owner);
  issued=structuredClone(issued);
  const expiresAt=Date.parse(issued?.expires_at);
  const recovering=Number.isFinite(expiresAt)&&expiresAt<=Date.now();
  const grant=structuredClone(endAuthorization);
  const end=grant?.issued, command=end?.command;
  const deadline=recovering?Date.parse(end?.execute_before):expiresAt;
  // Reopening an expired writer requires a fresh authenticated END for this
  // exact generation. Its deadline never becomes a new preparation deadline.
  if(recovering)requireProof(action==='END'&&uuid(operationId)&&command?.action==='END'&&
    command.operation_id===operationId&&end.stream==='FOCUS_CONTROL'&&
    end.schema_version==='AMVP_FOCUS_CONTROL_1'&&end.executor_id===issued.executor_id&&
    end.owner_binding_id===issued.owner_binding_id&&end.owner_epoch===issued.owner_epoch&&
    end.capability_receipt_id===issued.capability_receipt_id&&grant.generation===issued.generation&&
    positive(command.expected_version)&&grant.currentVersion===command.expected_version+1&&
    deadline>Date.now(),'FOCUS_END_AUTHORIZATION_UNCONFIRMED');
  const db=sourceStore?.store?.db;
  requireProof(typeof db?.transaction==='function'&&typeof sourceStore?.atomic==='function'&&
    typeof sourceStore?.authority==='function'&&typeof current==='function'&&typeof clock==='function'&&
    issued?.session_id===owner.session_id&&issued.executor_id===owner.executor_id&&
    positive(issued.generation)&&positive(issued.owner_epoch)&&uuid(issued.owner_binding_id)&&
    uuid(issued.capability_receipt_id)&&deadline>Date.now()&&current()===true,
    'FOCUS_PREPARATION_UNCONFIRMED');
  const frozen=JSON.parse(issued.frozen_json);
  requireProof(frozen?.focus_ref?.session_id===owner.session_id&&
    await digest(frozen)===issued.frozen_sha256&&current()===true,'FOCUS_PREPARATION_CHANGED');
  if(recovering)requireProof(equal(frozen,grant.frozen)&&equal(command.focus_ref,frozen.focus_ref)&&
    command.attachment_id===(frozen.attachment?.attachment_id??null)&&command.duration_minutes===null,
    'FOCUS_END_AUTHORIZATION_UNCONFIRMED');
  const authorityId='focus:'+owner.session_id;
  const authorityKey='ig04:provider:authority:'+authorityId;
  const ownerKey='MEMBER:'+owner.owner_user_id;
  const binding={executor_id:issued.executor_id,owner_binding_id:issued.owner_binding_id,
    owner_epoch:issued.owner_epoch,capability_receipt_id:issued.capability_receipt_id,
    generation:issued.generation,frozen_sha256:issued.frozen_sha256};
  const record=await sourceStore.atomic('focus-prepare-writer',{authorityId,binding},(rows,metadata)=>{
    const fence=rows.find(row=>row.key==='a1:owner-fence');
    const previous=rows.find(row=>row.key===authorityKey);
    requireProof(current()===true&&fence?.owner_context===ownerKey&&uuid(fence.epoch)&&
      fence.transitioning===false,'FOCUS_OWNER_FENCE_CHANGED');
    if(recovering)requireProof(!!previous,'FOCUS_END_AUTHORIZATION_UNCONFIRMED');
    if(previous){
      requireProof(previous.active===true&&previous.owner===ownerKey&&previous.ownerFence===fence.epoch&&
        equal(previous.binding,binding),'FOCUS_PREPARATION_CHANGED');
      return previous;
    }
    requireProof(!rows.some(row=>row.key===writerKey),'FOCUS_PREPARATION_CHANGED');
    const row={key:authorityKey,owner:ownerKey,ownerFence:fence.epoch,binding,active:true,
      token:{lifetime_ref:crypto.randomUUID(),revision:1}};
    metadata.add(row);
    return row;
  });
  requireProof(current()===true,'FOCUS_PREPARATION_CHANGED');
  const trusted=Object.freeze({});
  const context={...binding,owner_key:ownerKey,revision:record.token.revision,fence:record.ownerFence,
    request_lifetime:record.token.lifetime_ref,authority_id:authorityId,authority_token:record.token,frozen};
  const isCurrent=(token,captured)=>token===trusted&&equal(captured,context)&&
    deadline>Date.now()&&current()===true;
  const localGuard=(token,captured,rows)=>{
    if(!isCurrent(token,captured))return false;
    try {
      return equal(sourceStore.authority(rows,authorityId,record.token),record);
    }catch{return false;}
  };
  return Object.freeze({trusted,sourceStore,capture:token=>token===trusted?structuredClone(context):null,
    ...(recovering?{endOperationId:operationId}:{}),
    isCurrent,localGuard,authorize:async(token,captured,input)=>isCurrent(token,captured)&&
      (!recovering||input?.kind==='STATUS'&&input.session_id===owner.session_id||
        ['CONTROL','EXECUTE'].includes(input?.kind)&&equal(input.envelope,end)),
    clock:async(token,captured)=>{
      requireProof(isCurrent(token,captured),'FOCUS_CURRENT_UNCONFIRMED');
      return clock();
    }});
}

export async function recoverPreparedFocus(owner, obligation, writer, confirm) {
  const {db,scope,guard,isCurrent,publish,verifyReceipt,observeBefore}=obligation;
  requireProof(scope?.session_id===owner.session_id&&scope.executor_id===owner.executor_id&&
    [guard,isCurrent,publish,verifyReceipt,writer?.recoverExpiredFocus,confirm].every(fn=>typeof fn==='function'),
    'FOCUS_RELEASE_UNCONFIRMED');
  let pending=await readStagedExpiredFocusRecovery(db,owner,guard);
  if(!pending){
    const planKey='focus:dnr-plan:'+owner.session_id;
    const plan=await db.transaction('readonly',(tx,done)=>{
      const read=tx.objectStore('metadata').get(planKey);
      read.onsuccess=()=>done(read.result??null);
    });
    requireProof(plan?.generation===scope.focus_generation&&plan.fence===scope.writer_fence_id&&
      plan.focus_ref?.session_id===owner.session_id&&Array.isArray(plan.rules)&&isCurrent()===true,
      'FOCUS_RELEASE_UNCONFIRMED');
    if(observeBefore)requireProof(await observeBefore()===true&&isCurrent()===true,
      'FOCUS_RELEASE_UNCONFIRMED');
    const evidence=await writer.recoverExpiredFocus(scope,plan.rules,send=>db.transaction('readonly',(tx,done)=>{
      const read=tx.objectStore('metadata').getAll();
      read.onsuccess=()=>{
        try {
          const rows=read.result;
          const reservation=rows.find(row=>row.key===writerKey);
          const preparation=rows.find(row=>row.key==='focus:server-preparation:'+owner.session_id);
          requireProof(isCurrent()===true&&equal(rows.find(row=>row.key===planKey)??null,plan)&&
            reservation?.session_id===owner.session_id&&reservation.executor_id===scope.executor_id&&
            reservation.owner_binding_id===scope.owner_binding_id&&reservation.owner_epoch===scope.owner_epoch&&
            reservation.generation===scope.focus_generation&&reservation.fence===scope.writer_fence_id&&
            preparation?.generation===reservation.generation&&preparation.fence===reservation.fence&&
            Date.parse(preparation.expiresAt)<=Date.now()&&
            guard(owner,null,scope,structuredClone(rows))===true,'FOCUS_RELEASE_UNCONFIRMED');
          done(send());
        } catch {
          tx.abort();
        }
      };
    }));
    pending=await stageExpiredFocusRecovery(db,owner,evidence,guard);
  }
  const result=JSON.parse(pending.result);
  requireProof(result.recovery_operation_id===scope.recovery_operation_id&&
    result.obligation_id===scope.obligation_id&&isCurrent()===true,'FOCUS_RELEASE_UNCONFIRMED');
  requireProof(await publish(pending)===true&&isCurrent()===true,'FOCUS_RELEASE_UNCONFIRMED');
  const receipt=await confirm(result,isCurrent);
  return {db,result,receipt,staged:pending,guard:verifyReceipt};
}

export async function readStagedExpiredFocusRecovery(db, owner, guard) {
  const pending=await db.transaction('readonly',(tx,done)=>{
    const read=tx.objectStore('metadata').get('focus:recovery-outbox:'+owner.session_id);
    read.onsuccess=()=>done(read.result??null);
  });
  return pending?stageExpiredFocusRecovery(db,owner,pending,guard):null;
}

// Keep the exact readback bytes until the same operation is projected.
export async function stageExpiredFocusRecovery(db, owner, evidence, guard) {
  const observation=JSON.parse(evidence.observation);
  const result=JSON.parse(evidence.result);
  const fields=['session_id','executor_id','owner_binding_id','owner_epoch','focus_generation',
    'obligation_id','recovery_operation_id','observed_at'];
  requireProof(typeof guard==='function'&&result.kind==='FOCUS_SESSION_RELEASE_CONFIRMED'&&
    result.session_id===owner.session_id&&result.executor_id===owner.executor_id&&
    uuid(result.recovery_operation_id)&&uuid(observation.observation_id)&&
    fields.every(key=>result[key]===observation[key])&&
    result.release_observation_ref?.observation_id===observation.observation_id&&
    canonical(observation)===evidence.observation&&canonical(result)===evidence.result&&
    result.release_observation_ref.canonical_sha256===await digest(observation),'FOCUS_RELEASE_UNCONFIRMED');
  const pending={key:'focus:recovery-outbox:'+owner.session_id,
    observation:evidence.observation,result:evidence.result};
  let failure;
  return db.transaction('readwrite',(tx,done)=>{
    const metadata=tx.objectStore('metadata'),read=metadata.getAll();
    read.onsuccess=()=>{
      try {
        const rows=read.result;
        const writer=rows.find(row=>row.key===writerKey);
        const preparation=rows.find(row=>row.key==='focus:server-preparation:'+owner.session_id);
        const prior=rows.find(row=>row.key===pending.key);
        requireProof(writer?.session_id===result.session_id&&writer.executor_id===result.executor_id&&
          writer.owner_binding_id===result.owner_binding_id&&writer.owner_epoch===result.owner_epoch&&
          writer.generation===result.focus_generation&&writer.fence===observation.writer_fence_id&&
          preparation?.generation===writer.generation&&preparation.fence===writer.fence&&
          Date.parse(preparation.expiresAt)<=Date.parse(result.observed_at)&&
          guard(owner,result,observation,structuredClone(rows))===true&&(!prior||equal(prior,pending)),
          'FOCUS_RELEASE_UNCONFIRMED');
        if(!prior)metadata.add(pending);
        done(structuredClone(pending));
      } catch(error) {
        failure=error;
        tx.abort();
      }
    };
  }).catch(error=>{throw failure??error;});
}

export function findExpiredFocusReservation(db, owner, now = Date.now) {
  return db.transaction('readonly',(tx,done)=>{
    const store=tx.objectStore('metadata'), read=store.get(writerKey);
    read.onsuccess=()=>{
      const reservation=read.result;
      if(reservation?.executor_id!==owner.executor_id||!uuid(reservation?.session_id)){done(null);return;}
      const prepared=store.get('focus:server-preparation:'+reservation.session_id);
      prepared.onsuccess=()=>{
        const preparation=prepared.result, at=now();
        const expired=!!preparation&&preparation.generation===reservation.generation&&
          preparation.fence===reservation.fence&&Number.isFinite(at)&&Date.parse(preparation.expiresAt)<=at;
        done(expired?{...owner,session_id:reservation.session_id}:null);
      };
    };
  });
}

/**
 * Installation-side consumer for an independently qualified approval source.
 * The source owns authenticated lookup, writer reservation/recovery and
 * closure. Neither Web wake data nor an ordinary installation login supplies it.
 */
export function createBrowserFocusPreparation({source, now = Date.now} = {}) {
  requireProof([source?.selection, source?.acquire, source?.release].every(fn => typeof fn === 'function'),
    'FOCUS_PREPARATION_SOURCE_UNAVAILABLE');
  const leases = new WeakMap();

  function approved(approval, owner) {
    const selection = approval?.selection;
    const at = now();
    return typeof owner?.owner_user_id === 'string' && /^[1-9]\d*$/.test(owner.owner_user_id) &&
      approval?.owner_user_id === owner.owner_user_id && uuid(owner.executor_id) &&
      selection?.executor_id === owner.executor_id && selection.result === 'SELECTED_VERIFIED' &&
      uuid(selection.owner_binding_id) && uuid(selection.capability_receipt_id) &&
      positive(selection.owner_epoch) && selection.selected?.FOCUS_CONTROL === 'AMVP_FOCUS_CONTROL_1' &&
      Number.isFinite(at) && Date.parse(selection.expires_at) > at;
  }

  async function canStart(owner) {
    return approved(await source.selection(owner), owner);
  }

  async function prepare(owner, action, operationId) {
    requireProof(actions.has(action) && uuid(owner?.session_id), 'FOCUS_REQUEST_INVALID');
    owner = Object.freeze({...owner});
    const expected = structuredClone(await source.selection(owner));
    requireProof(approved(expected, owner), 'FOCUS_CAPABILITY_UNCONFIRMED');
    const acquired = await source.acquire(owner, action, structuredClone(expected), operationId);
    const lease = source.stagedStart ? acquired?.lease : acquired;
    const issued = source.stagedStart ? acquired?.issued : null;
    requireProof([
      lease?.capture, lease?.isCurrent, lease?.authorize, lease?.localGuard, lease?.clock
    ].every(fn => typeof fn === 'function') && lease?.trusted != null && !!lease?.sourceStore,
    'FOCUS_PREPARATION_UNCONFIRMED');

    const context = structuredClone(lease.capture(lease.trusted));
    const selection = expected.selection;
    requireProof(context?.owner_key === 'MEMBER:' + owner.owner_user_id &&
      context.executor_id === owner.executor_id && context.owner_binding_id === selection.owner_binding_id &&
      context.owner_epoch === selection.owner_epoch && context.capability_receipt_id === selection.capability_receipt_id &&
      positive(context.generation) && context.frozen?.focus_ref?.session_id === owner.session_id,
    'FOCUS_PREPARATION_SCOPE_MISMATCH');
    const current = (token, captured) => token === lease.trusted && approved(expected, owner) &&
      equal(captured, context) && equal(lease.capture(token), context) && lease.isCurrent(token, captured) === true;
    const reread = await source.selection(owner);
    requireProof(approved(reread, owner) && equal(reread, expected) && current(lease.trusted, context),
      'FOCUS_PREPARATION_CHANGED');

    let serverPreparation = null;
    let writerReservation = null;
    if (source.stagedStart) {
      const endOnly = action==='END'&&uuid(operationId)&&lease.endOperationId===operationId;
      requireProof(issued?.session_id === owner.session_id && issued.executor_id === context.executor_id &&
        issued.owner_binding_id === context.owner_binding_id && issued.owner_epoch === context.owner_epoch &&
        issued.capability_receipt_id === context.capability_receipt_id && issued.generation === context.generation &&
        (endOnly||Date.parse(issued.expires_at) > now()) && Date.parse(issued.expires_at) <= Date.parse(selection.expires_at) &&
        issued.frozen_json === canonical(context.frozen) &&
        /^[a-f0-9]{64}$/.test(issued.frozen_sha256) && uuid(context.fence),
        'FOCUS_PREPARATION_SCOPE_MISMATCH');
      serverPreparation = {
        key:'focus:server-preparation:'+owner.session_id, generation:context.generation,
        fence:context.fence, receipt:context.capability_receipt_id,
        digest:issued.frozen_sha256, expiresAt:issued.expires_at
      };
      writerReservation = {key:writerKey, session_id:owner.session_id,
        executor_id:context.executor_id, owner_binding_id:context.owner_binding_id,
        owner_epoch:context.owner_epoch, generation:context.generation, fence:context.fence};
      const db = lease.sourceStore.store.db;
      await db.transaction('readwrite', (tx, done) => {
        const metadata = tx.objectStore('metadata'), read = metadata.getAll();
        read.onsuccess = () => {
          try {
            const rows = read.result;
            const previous = rows.find(row => row.key === serverPreparation.key);
            const reserved = rows.find(row => row.key === writerKey);
            requireProof(current(lease.trusted, context) && lease.localGuard(lease.trusted, context, rows) === true &&
              (previous ? equal(previous, serverPreparation) && equal(reserved ?? null, writerReservation) :
                action === 'START' && !reserved) && (!endOnly||!!previous), 'FOCUS_PREPARATION_CHANGED');
            if (!previous) {
              metadata.add(serverPreparation);
              metadata.add(writerReservation);
            }
            done(null);
          } catch {
            tx.abort();
          }
        };
      });
    }

    const prepared = Object.freeze({
      sourceStore: lease.sourceStore, trusted: lease.trusted, capture: token => lease.capture(token), isCurrent: current,
      ...(lease.endOperationId?{endOperationId:lease.endOperationId}:{}),
      authorize: (token, captured, input) => lease.authorize(token, captured, input),
      localGuard: (token, captured, rows) => lease.localGuard(token, captured, rows) === true &&
        (!serverPreparation ||
          (equal(rows.find(row => row.key === serverPreparation.key) ?? null, serverPreparation) &&
           equal(rows.find(row => row.key === writerKey) ?? null, writerReservation))),
      clock: (token, captured) => lease.clock(token, captured)
    });
    leases.set(prepared, {owner, current, context, lease, writerReservation});
    return prepared;
  }

  async function release(prepared, operation) {
    const entry = leases.get(prepared);
    requireProof(!!entry && entry.owner.session_id === operation?.session_id && uuid(operation.operation_id)
      && entry.current(entry.lease.trusted, entry.context), 'FOCUS_RELEASE_UNCONFIRMED');
    const released = await source.release(entry.lease, Object.freeze({...operation}));
    if (released === true && entry.writerReservation) {
      await entry.lease.sourceStore.store.db.transaction('readwrite', (tx, done) => {
        const metadata = tx.objectStore('metadata'), read = metadata.get(writerKey);
        read.onsuccess = () => {
          if (!equal(read.result ?? null, entry.writerReservation)) {
            tx.abort();
            return;
          }
          metadata.delete(writerKey);
          done(null);
        };
      });
    }
    if (released === true) leases.delete(prepared);
    return released === true;
  }

  // This path consumes recovery evidence from the installation's protected
  // source. It never obtains action authority from an expired selection.
  async function recoverExpired(owner) {
    if (typeof source.recoverExpired !== 'function') return false;
    const scope=Object.freeze({...owner});
    requireProof(uuid(scope.session_id)&&uuid(scope.executor_id)&&/^[1-9]\d*$/.test(scope.owner_user_id),
      'FOCUS_RELEASE_UNCONFIRMED');
    const recovered=await source.recoverExpired(scope);
    if (!recovered) return false;
    const {db,guard}=recovered;
    const result=structuredClone(recovered.result);
    const receipt=structuredClone(recovered.receipt);
    const staged=structuredClone(recovered.staged);
    requireProof(typeof db?.transaction==='function'&&typeof guard==='function'&&receipt?.projected===true&&
      result?.kind==='FOCUS_SESSION_RELEASE_CONFIRMED'&&uuid(result.recovery_operation_id)&&
      uuid(result.release_observation_ref?.observation_id)&&
      /^[a-f0-9]{64}$/.test(result.release_observation_ref?.canonical_sha256)&&
      result.session_id===scope.session_id&&result.executor_id===scope.executor_id&&
      receipt.session_id===result.session_id&&receipt.operation_id===result.recovery_operation_id&&
      receipt.generation===result.focus_generation, 'FOCUS_RELEASE_UNCONFIRMED');
    let unconfirmed;
    return db.transaction('readwrite',(tx,done)=>{
      const metadata=tx.objectStore('metadata'),read=metadata.getAll();
      read.onsuccess=()=>{
        try {
          const rows=read.result;
          const writer=rows.find(row=>row.key===writerKey);
          if (!writer) {done(false);return;}
          const preparation=rows.find(row=>row.key==='focus:server-preparation:'+scope.session_id);
          const outbox=rows.find(row=>row.key==='focus:recovery-outbox:'+scope.session_id);
          requireProof(writer.session_id===scope.session_id&&writer.executor_id===scope.executor_id&&
            writer.owner_binding_id===result.owner_binding_id&&writer.owner_epoch===result.owner_epoch&&
            writer.generation===result.focus_generation&&preparation?.generation===writer.generation&&
            preparation.fence===writer.fence&&Date.parse(preparation.expiresAt)<=Date.parse(result.observed_at)&&
            Date.parse(result.observed_at)<=now()&&
            (!staged||(equal(outbox??null,staged)&&staged.result===canonical(result)))&&
            guard(scope,result,receipt,structuredClone(rows))===true,
            'FOCUS_RELEASE_UNCONFIRMED');
          if(staged)metadata.delete(staged.key);
          metadata.delete(writerKey);
          done(true);
        } catch(error) {
          unconfirmed=error;
          tx.abort();
        }
      };
    }).catch(error=>{throw unconfirmed??error;});
  }

  return Object.freeze({canStart, prepare, release, recoverExpired, replayCompletedEnd:source.replayCompletedEnd});
}
