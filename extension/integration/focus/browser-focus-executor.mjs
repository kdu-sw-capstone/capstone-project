import {canonical, digest} from '../../a1/contract.mjs';
import {FocusControlActor} from './focus-control.mjs';
import {FocusRuntimeProvider} from './focus-runtime-provider.mjs';

const same = (a, b) => canonical(a) === canonical(b);
const requireProof = (value, code) => { if (value !== true) throw Error(code); };

// Called by the trusted START bootstrap, once it has acquired the exclusive
// coordinated writer. The admission, owner fence and clock originate there.
export function createBrowserFocusExecutor({
  sourceStore, trusted, capture, isCurrent, authorize, localGuard, clock, client,
  chromeApi, writer, coverage, policy, verifyAlways, endClock
}) {
  const db = sourceStore?.store?.db;
  requireProof(typeof db?.transaction === 'function' && trusted != null &&
    [capture, isCurrent, authorize, localGuard, clock, client?.credentials, client?.request,
      chromeApi?.runtime?.getURL, writer?.observeFocusWrite, coverage?.isCurrent,
      policy?.rules, policy?.validateSnapshot].every(method => typeof method === 'function'),
    'FOCUS_BOOTSTRAP_UNCONFIRMED');
  const write = writer.observeFocusWrite;
  const extensionId = chromeApi.runtime.id;
  const blockedUrl = chromeApi.runtime.getURL('blocked/blocked.html');
  requireProof(/^[a-p]{32}$/.test(extensionId) &&
    blockedUrl === 'chrome-extension://' + extensionId + '/blocked/blocked.html',
    'FOCUS_EXTENSION_UNCONFIRMED');

  function current(token, context) {
    return token === trusted && writer.observeFocusWrite === write &&
      coverage.isCurrent() === true && chromeApi.runtime.id === extensionId &&
      isCurrent(token, context) === true;
  }

  function frozenRules(context, frozen) {
    requireProof(frozen.attachment === null && same(frozen, context.frozen),
      'FOCUS_SITE_ONLY_REQUIRED');
    const ref = frozen.focus_ref;
    const snapshot = JSON.parse(frozen.snapshot_raw);
    requireProof(['1.1', '1.2', '1.3'].includes(ref.snapshot_format) &&
      snapshot.format_version === ref.snapshot_format &&
      snapshot.policy_snapshot_id === ref.snapshot_id && snapshot.owner_user_id !== null &&
      context.owner_key === 'MEMBER:' + snapshot.owner_user_id &&
      snapshot.executor_id === context.executor_id, 'FOCUS_SNAPSHOT_MISMATCH');
    policy.validateSnapshot(snapshot, true);
    // This range is deterministic for the frozen snapshot. The shared writer
    // checks for collisions under the installation-wide lock before dispatch.
    return policy.rules(snapshot.sites, [], site => blockedUrl +
      '?host=' + encodeURIComponent(site.canonical_host) + '&session=' +
      encodeURIComponent(ref.session_id), 100000, snapshot.format_version === '1.1');
  }

  function planFor(context, frozen) {
    return {key:'focus:dnr-plan:'+frozen.focus_ref.session_id, generation:context.generation,
      fence:context.fence, focus_ref:frozen.focus_ref, rules:frozenRules(context,frozen)};
  }

  // An expired response may never reach the actor. Retain the exact rule scope
  // while the original preparation and writer are still current.
  async function stageStartPlan(context) {
    const plan = planFor(context,context.frozen);
    let reason;
    await db.transaction('readwrite', (tx, done) => {
      const metadata=tx.objectStore('metadata'), read=metadata.getAll();
      read.onsuccess=()=>{
        try {
          actor.current(trusted,context);
          const rows=read.result;
          requireProof(localGuard(trusted,structuredClone(context),structuredClone(rows)),
            'FOCUS_LOCAL_GUARD');
          const prior=rows.find(row=>row.key===plan.key);
          requireProof(!prior||same(prior,plan),'FOCUS_DNR_PLAN_CHANGED');
          if(!prior)metadata.add(plan);
          done(null);
        } catch(error) { reason=error; tx.abort(); }
      };
    }).catch(error=>{throw reason??error;});
    actor.current(trusted,context);
  }

  // Enlist in the same local database used for actor admission. A competing
  // END, changed owner or replaced command must win even while the DNR writer
  // was waiting for its lock. Never await Chrome inside the transaction.
  function withPending(token, context, envelope, work, mode) {
    const command = envelope.command, sid = command.focus_ref.session_id;
    let reason;
    return db.transaction(mode, (tx, done) => {
      const metadata = tx.objectStore('metadata'), read = metadata.getAll();
      read.onsuccess = () => {
        try {
          const rows = read.result;
          actor.current(token, context);
          requireProof(localGuard(token, structuredClone(context), structuredClone(rows)),
            'FOCUS_LOCAL_GUARD');
          const authority = sourceStore.authority(rows, context.authority_id, context.authority_token);
          requireProof(authority.owner === context.owner_key, 'FOCUS_PROTECTED_OWNER_MISMATCH');
          const originalId = 'focus-issued:' + sid + ':' + command.operation_id;
          const original = rows.find(row => row.key === 'ig04:provider:original:' +
            canonical([context.authority_id, originalId]));
          requireProof(original?.closedBy === null && original.version === 1 &&
            original.authorityId === context.authority_id && original.localId === originalId &&
            same(original.original.issued, envelope) && same(original.original.frozen, context.frozen) &&
            original.original.generation === context.generation &&
            original.original.currentVersion === command.expected_version + 1, 'FOCUS_ISSUED_UNAVAILABLE');
          const row = rows.find(item => item.key === 'candidate:coordinated-focus:' + sid);
          actor.scope(row, context);
          requireProof(row.state.operation_id === command.operation_id &&
            same(row.frozen, context.frozen) && (row.desired !== 'END' || command.action === 'END') &&
            row.operations.some(op => op.status === 'PENDING' && same(op.envelope, envelope)),
            'FOCUS_SUPERSEDED');
          if (endClock && command.action === 'END') endClock(envelope);
          else requireProof(Date.now() < Date.parse(envelope.execute_before), 'FOCUS_COMMAND_EXPIRED');
          actor.current(token, context);
          done(work(rows, metadata, row));
        } catch (error) { reason = error; tx.abort(); }
      };
    }).catch(error => { throw reason ?? error; });
  }

  let observation = null;
  async function execute(token, context, {action, envelope, frozen}) {
    observation = null;
    const plan = planFor(context, frozen);
    const {key:planKey,rules}=plan;
    if(frozen.focus_ref.snapshot_format==='1.3'){
      requireProof(typeof verifyAlways==='function'&&await verifyAlways(JSON.parse(frozen.snapshot_raw).sites,context)===true,
        'ALWAYS_COVERAGE_UNCONFIRMED');
      actor.current(token,context);
    }
    const expectedHash = await digest(rules);
    const removedHash = await digest([]);
    const released = await withPending(token, context, envelope, (rows, metadata, run) => {
      const saved = rows.find(row => row.key === planKey);
      if (!saved && action === 'START') metadata.add(plan);
      else requireProof(!!saved && same(saved, plan), 'FOCUS_DNR_PLAN_CHANGED');
      const previous = run.operations.filter(op => op.status === 'COMPLETED').at(-1);
      if(previous?.envelope.command.action==='END'){
        const done=previous.completion;
        requireProof(done?.evidence?.action==='END'&&done.evidence.focus_sha256===expectedHash&&
          done.evidence.session_rules_sha256===removedHash&&done.generation===context.generation&&
          done.frozen_sha256===run.frozen_sha256,'FOCUS_RELEASE_UNCONFIRMED');
        return true;
      }
      return previous?.envelope.command.action === 'PAUSE';
    }, 'readwrite');
    const proof = await write.call(writer, {action, rules, ...(action === 'END' ? {released} : {})},
      send => withPending(token, context, envelope, rows => {
        requireProof(same(rows.find(row => row.key === planKey) ?? null, plan), 'FOCUS_DNR_PLAN_CHANGED');
        return send();
      }, 'readonly'));
    actor.current(token, context);
    requireProof(proof?.action === action && proof.focus_sha256 === expectedHash &&
      proof.session_rules_sha256 === (action === 'START' || action === 'RESUME' ? expectedHash : removedHash) &&
      /^[a-f0-9]{64}$/.test(proof.unrelated_rules_sha256), 'FOCUS_DNR_READBACK_UNCONFIRMED');
    if ((action === 'START' || action === 'RESUME') && rules.length && chromeApi.tabs?.query) {
      const sites = JSON.parse(frozen.snapshot_raw).sites;
      for (const tab of await chromeApi.tabs.query({})) {
        const address = tab.pendingUrl || tab.url;
        const site = policy.select(sites, address);
        if (site?.access_policy !== 'BLOCK' || site.block_timing === 'ALWAYS') continue;
        const url = blockedUrl + '?host=' + encodeURIComponent(site.canonical_host) +
          '&session=' + encodeURIComponent(frozen.focus_ref.session_id);
        const currentTab = await chromeApi.tabs.get(tab.id).catch(() => null);
        if (!currentTab || (currentTab.pendingUrl || currentTab.url) !== address) continue;
        // Only the pending operation that installed these rules may send the redirect.
        await withPending(token, context, envelope, () =>
          chromeApi.tabs.update(tab.id, {url}).catch(() => null), 'readonly');
      }
    }
    observation = {envelope, proof: structuredClone(proof)};
    return proof;
  }

  const actor = new FocusControlActor({
    db, capture, isCurrent: current, authorize, localGuard, execute,
    async clock(token, context, envelope) {
      const local = await clock(token, context);
      if (!endClock || envelope?.command.action !== 'END') return local;
      // Preserve the boot ID and elapsed-time counter used to account for focus.
      return {...local, observed_at: endClock(envelope, local.observed_at)};
    },
    verifyEffect(token, context, input, evidence) {
      return current(token, context) && input.kind === 'COMPLETE' && observation !== null &&
        same(observation.envelope, input.envelope) && same(observation.proof, evidence);
    }
  });
  return Object.freeze({actor, trusted, client, sourceStore, canonical, issuedHttp: true,
    capture: () => capture(trusted), isCurrent: context => current(trusted, context),
    accessRules:context=>frozenRules(context,context.frozen),
    stageStartPlan,
    async checkUnappliedStart(context) {
      actor.current(trusted,context);
      const plan = planFor(context,context.frozen);
      const dnr = chromeApi.declarativeNetRequest;
      const [session,dynamic] = await Promise.all([dnr.getSessionRules(),dnr.getDynamicRules()]);
      requireProof(!await actor.load(plan.focus_ref.session_id) &&
        [...session,...dynamic].every(rule=>!plan.rules.some(candidate=>candidate.id===rule.id)),
        'FOCUS_RELEASE_UNCONFIRMED');
      actor.current(trusted,context);
    },
    completionProvider: new FocusRuntimeProvider({actor, sourceStore})});
}

// The authenticated server samples its clock after reading the issued command.
// Waiting for that time also covers the original issue time.
export async function awaitIssuedControlClock({serverTime, deadline, started, current,
  now=Date.now, monotonic=()=>performance.now(), wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))}) {
  const sample=Date.parse(serverTime), expires=Date.parse(deadline);
  requireProof(Number.isFinite(sample)&&sample<expires,'FOCUS_CONTROL_CLOCK_UNCONFIRMED');
  const delay=Math.max(0,sample-now());
  const remaining=()=>expires-sample-(monotonic()-started);
  requireProof(current(),'FOCUS_CURRENT_UNCONFIRMED');
  requireProof(delay<=1000&&delay<remaining(),'FOCUS_COMMAND_EXPIRED');
  if(delay>0)await wait(delay);
  requireProof(current(),'FOCUS_CURRENT_UNCONFIRMED');
  requireProof(now()>=sample&&now()<expires&&remaining()>0,'FOCUS_COMMAND_EXPIRED');
}

// A server sample falls between the start and end of the authenticated
// request. Use the upper bound for expiry and the lower bound for receipts,
// which must never claim an observation in the server's future.
export function createIssuedEndClock({serverTime, deadline, started, received,
  monotonic = () => performance.now()}) {
  const sample = Date.parse(serverTime), expires = Date.parse(deadline);
  requireProof(Number.isFinite(sample) && sample < expires && Number.isFinite(started) &&
    Number.isFinite(received) && started <= received, 'FOCUS_CONTROL_CLOCK_UNCONFIRMED');
  return () => {
    const now = monotonic();
    requireProof(Number.isFinite(now) && now >= received, 'FOCUS_CONTROL_CLOCK_UNCONFIRMED');
    requireProof(sample + Math.ceil(now - started) < expires, 'FOCUS_COMMAND_EXPIRED');
    return new Date(sample + Math.floor(now - received)).toISOString();
  };
}

// Only an installation-provided preparation service may admit or recover a
// session. A web wake contributes identifiers for lookup, never a policy.
export function createCoordinatedBrowserFocus({preparation, caller, chromeApi, writer, coverage, policy, verifyAlways, authenticatedRequest, prepareCredential, stagedStart=false, onConfirmed}) {
  const uuid = value => typeof value === 'string' &&
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
  const ready = () => !!preparation && typeof preparation.canStart === 'function' &&
    typeof preparation.prepare === 'function' && typeof preparation.release === 'function' &&
    typeof authenticatedRequest === 'function' &&
    typeof caller?.installCoordinatedFocus === 'function' && typeof caller.consumeIssued === 'function' &&
    typeof caller.redeliverCompletion === 'function' &&
    coverage?.isCurrent() === true;
  let active = null, opening = null, recovering = false;
  let replay = null;
  const pending = new Map();
  const owns = (context, owner, session) => context?.owner_key === 'MEMBER:' + owner.owner_user_id &&
    context.executor_id === owner.executor_id && context.frozen?.focus_ref?.session_id === session;
  function scopedClient(handle, owner, session_id, endSamples) {
    const request = input => authenticatedRequest(handle, {...owner,session_id,...input});
    return Object.freeze({
      credentials: () => request({kind:'credentials'}),
      request(path, credential, body, headers, options) {
        requireProof(headers && Object.keys(headers).length === 0 &&
          options?.expectedStatus === 200 && options.expectedContentType === 'application/json',
          'FOCUS_REQUEST_INVALID');
        const base = '/amvp/focus/' + session_id + '/';
        if (body === undefined) {
          if (path === base+'state') return request({kind:'state',credential});
          const action = ['START','PAUSE','RESUME','END'].find(value => path === base+'issued/'+value);
          if (action === 'START' && stagedStart) return guardedStart(request,handle,credential);
          if (action && action !== 'START' && stagedStart) {
            const readIssued=()=>request({kind:'issued',action,credential,clock:true});
            let started=performance.now();
            return readIssued().then(async response=>{
              let {server_time,...issued}=response;
              const remaining=Date.parse(issued.issued?.execute_before)-Date.parse(server_time);
              if(Number.isFinite(remaining)&&remaining>0&&performance.now()-started>=remaining){
                started=performance.now();
                const {server_time:refreshedTime,...unchanged}=await readIssued();
                requireProof(same(issued,unchanged),'FOCUS_ISSUED_SCOPE_MISMATCH');
                server_time=refreshedTime;
              }
              const current = () => active?.handle === handle && active.options.isCurrent(active.context);
              if (action === 'END') {
                requireProof(current(), 'FOCUS_CURRENT_UNCONFIRMED');
                const envelope = issued.issued;
                const operation = envelope?.command?.operation_id;
                requireProof(uuid(operation) && envelope.command.action === 'END' &&
                  envelope.command.focus_ref?.session_id === session_id, 'FOCUS_ISSUED_SCOPE_MISMATCH');
                const read = createIssuedEndClock({serverTime: server_time, deadline: envelope.execute_before,
                  started, received: performance.now()});
                read();
                let useLocal = true;
                try {
                  await awaitIssuedControlClock({serverTime: server_time, deadline: envelope.execute_before,
                    started, current});
                } catch (error) {
                  if (error.message !== 'FOCUS_COMMAND_EXPIRED') throw error;
                  // Keep the local receipt clock when it passes the original
                  // guard. Mixing clock bases during a normal RUN makes its
                  // elapsed time inconsistent with the previous receipt.
                  useLocal = false;
                }
                read();
                endSamples.set(operation, {envelope: structuredClone(envelope), read, useLocal, serverTime: server_time});
              } else {
                await awaitIssuedControlClock({serverTime: server_time, deadline: issued.issued?.execute_before,
                  started, current});
              }
              return issued;
            });
          }
          if (action) return request({kind:'issued',action,credential});
        } else if (typeof body === 'string' && path.startsWith(base+'operations/')) {
          const operation_id = path.slice((base+'operations/').length).split('/')[0];
          if (uuid(operation_id) && path === base+'operations/'+operation_id+'/completion')
            return request({kind:'completion',operation_id,credential,body});
        }
        throw Error('FOCUS_REQUEST_INVALID');
      }
    });
  }
  async function guardedStart(request,handle,credential) {
    const h=active;
    requireProof(h?.handle===handle,'FOCUS_CURRENT_UNCONFIRMED');
    const context=h.context;
    const operation_id=h.startOperationId;
    const generation=context.generation;
    const ready={kind:'ready',operation_id,generation,fence:context.fence,
      frozen_sha256:await digest(context.frozen),credential};
    const confirm=async (phase, command_sha256)=>{
      const proof=await request({...ready,phase,...(command_sha256?{command_sha256}:{})});
      requireProof(proof?.phase===phase&&proof.session_id===context.frozen.focus_ref.session_id&&
        proof.operation_id===operation_id&&proof.generation===generation,'FOCUS_START_GATE_UNCONFIRMED');
      return proof;
    };
    let offered, attemptedAdmission=false, acknowledged;
    try {
      const response=await request({kind:'issued',action:'START',offer:true,credential});
      requireProof(response?.start_delivery==='OFFERED'&&response.issued?.command?.action==='START'&&
        response.issued.command.operation_id===operation_id&&response.generation===generation&&
        same(response.frozen,context.frozen),'FOCUS_START_GATE_UNCONFIRMED');
      requireProof(Date.parse(response.issued.execute_before)>Date.now(),'FOCUS_COMMAND_EXPIRED');
      offered=response.issued;
      attemptedAdmission=true;
      const requestedAt=performance.now();
      const admission=await confirm('admit');
      acknowledged=response.issued;
      if(admission.issued_at!==undefined||admission.server_time!==undefined){
        const issuedAt=Date.parse(admission.issued_at);
        const serverTime=Date.parse(admission.server_time);
        const expiresAt=Date.parse(acknowledged.execute_before);
        requireProof(Number.isFinite(issuedAt)&&issuedAt<=serverTime&&serverTime<expiresAt,'FOCUS_START_GATE_UNCONFIRMED');
        const lag=Math.max(0,issuedAt-Date.now());
        const remaining=()=>expiresAt-serverTime-(performance.now()-requestedAt);
        requireProof(lag<=1000&&lag<remaining(),'FOCUS_COMMAND_EXPIRED');
        if(lag>0)await new Promise(resolve=>setTimeout(resolve,lag));
        requireProof(active?.handle===handle,'FOCUS_CURRENT_UNCONFIRMED');
        requireProof(Date.now()>=issuedAt&&remaining()>0,'FOCUS_COMMAND_EXPIRED');
      }
      // Keep the document in this private caller until the granted deadline is
      // rechecked. The actor cannot have received it on the decline path.
      requireProof(Date.parse(acknowledged.execute_before)>Date.now(),'FOCUS_COMMAND_EXPIRED');
      const {start_delivery,...document}=response;
      return document;
    } catch(error) {
      try {
        if(attemptedAdmission&&!acknowledged){
          // A lost HTTP response never hands the offer to the actor. Wait out
          // its original window, then ask for readback without renewing it.
          const wait=Date.parse(offered.execute_before)-Date.now();
          if(wait>0&&wait<=6000)await new Promise(resolve=>setTimeout(resolve,wait+100));
          let readback;
          try { readback=await confirm('read-admission'); } catch { /* Retirement still checks the server state. */ }
          if(readback?.command_sha256===await digest(offered))acknowledged=offered;
        }
        await h.options.checkUnappliedStart(context);
        if(acknowledged)await confirm('decline',await digest(acknowledged));
        else await confirm('retire');
        h.retiredStart=operation_id;
      } catch { /* A granted, current or unconfirmed operation must retain its protection. */ }
      throw error;
    }
  }
  function transportCurrent(handle, plan) {
    if (replay && replay.handle === handle) {
      return recovering && replay.current() && owns(replay.context, plan, plan.session_id) &&
        (plan.kind === 'credentials' || (plan.kind === 'completion' &&
         plan.operation_id === replay.operationId && plan.body === replay.body));
    }
    if (!active || active.handle !== handle || !ready() ||
        !owns(active.context, plan, plan.session_id) || !active.options.isCurrent(active.context)) return false;
    if (active.endOperationId && (plan.kind==='issued' && plan.action!=='END' ||
        plan.kind==='completion' && plan.operation_id!==active.endOperationId || plan.kind==='ready')) return false;
    if (plan.kind === 'issued') return Array.from(pending.values()).some(entry => entry.action === plan.action);
    if (plan.kind === 'completion' || plan.kind === 'ready') {
      const key = canonical([plan.owner_user_id,plan.executor_id,plan.session_id,plan.operation_id]);
      if(plan.kind==='ready')return stagedStart&&pending.get(key)?.action==='START'&&
        plan.generation===active.context.generation&&plan.fence===active.context.fence;
      return pending.has(key);
    }
    return ['credentials','state'].includes(plan.kind);
  }
  async function open(owner, session, action, operationId) {
    if (active) {
      requireProof(owns(active.context, owner, session), 'FOCUS_SCOPE_MISMATCH');
      if (active.options.isCurrent(active.context) &&
          (!active.endOperationId || action==='END'&&active.endOperationId===operationId)) return active;
      // An auth refresh retires the in-memory lease. Reopen the durable
      // writer only for this session; preparation will verify its original
      // owner, server generation, fence and frozen policy again.
      requireProof(action !== 'START' && pending.size <= 1, 'FOCUS_CURRENT_UNCONFIRMED');
      active.registration.retire();
      active.options.completionProvider.retire();
      active = null;
    }
    if (opening) {
      requireProof(opening.session === session && opening.operationId===operationId && same(opening.owner, owner), 'FOCUS_SCOPE_MISMATCH');
      return opening.task;
    }
    // The source must acquire the single writer before START, or restore the
    // original generation on worker wake. Concurrent sessions cannot replace it.
    const task = (async () => {
      const prepared = await preparation.prepare(Object.freeze({...owner, session_id: session}), action, operationId);
      requireProof(!!prepared && ready(), 'FOCUS_SOURCE_UNAVAILABLE');
      const handle = Object.freeze({});
      const endSamples = new Map();
      const endClock = (envelope, observedAt = new Date(Date.now()).toISOString()) => {
        const sample = endSamples.get(envelope.command.operation_id);
        requireProof(!!sample && same(sample.envelope, envelope), 'FOCUS_CONTROL_CLOCK_UNCONFIRMED');
        const confirmed = sample.read();
        if (!sample.useLocal) return confirmed;
        const observed = Date.parse(observedAt);
        requireProof(observed >= Date.parse(sample.serverTime) && observed < Date.parse(envelope.execute_before),
          'FOCUS_COMMAND_EXPIRED');
        return observedAt;
      };
      const options = createBrowserFocusExecutor({...prepared, chromeApi, writer, coverage, policy,verifyAlways,
        client: scopedClient(handle, owner, session, endSamples), endClock: stagedStart ? endClock : undefined});
      const context = structuredClone(options.capture());
      requireProof(owns(context, owner, session) && options.isCurrent(context), 'FOCUS_SCOPE_MISMATCH');
      if (action !== 'START') {
        const run = await options.actor.status(options.trusted, session);
        requireProof(owns(context, owner, run.state.focus_ref.session_id) && options.isCurrent(context),
          'FOCUS_SCOPE_MISMATCH');
      }
      const consumePopup = async (action, requestedSession) => {
        const states = {PAUSE:'PAUSING', RESUME:'RESUMING', END:'ENDING'};
        const current = () => requireProof(active?.handle === handle && options.isCurrent(context),
          'FOCUS_CURRENT_UNCONFIRMED');
        current();
        requireProof(Object.hasOwn(states, action) && requestedSession === session, 'FOCUS_SCOPE_MISMATCH');
        const credential = await options.client.credentials(); current();
        const located = await options.client.request('/amvp/focus/'+session+'/state', credential, undefined, {},
          {expectedStatus:200, expectedContentType:'application/json'});
        current();
        requireProof(located?.state === states[action] && uuid(located.operation_id) &&
          same(located.focus_ref,context.frozen.focus_ref), 'FOCUS_OPERATION_UNAVAILABLE');
        return wake({...owner,session_id:session,operation_id:located.operation_id,action});
      };
      const registration = caller.installCoordinatedFocus({...options,consumePopup});
      active = {options, context, registration, prepared, handle, endSamples, endOperationId:prepared.endOperationId};
      return active;
    })();
    const entry = {session, owner, operationId, task}; opening = entry;
    try { return await task; } finally { if (opening === entry) opening = null; }
  }
  async function canStart(owner) {
    if (!ready() || active || opening || recovering || !uuid(owner?.executor_id) ||
        typeof owner?.owner_user_id !== 'string' || !/^[1-9]\d*$/.test(owner.owner_user_id)) return false;
    const available = await preparation.canStart(Object.freeze({
      owner_user_id: owner.owner_user_id, executor_id: owner.executor_id
    }));
    return available === true && ready() && !active && !opening && !recovering;
  }
  async function deliver({owner_user_id, executor_id, session_id, operation_id, action}) {
    requireProof(ready()&&!recovering, 'FOCUS_SOURCE_UNAVAILABLE');
    requireProof(typeof owner_user_id === 'string' && /^[1-9]\d*$/.test(owner_user_id) &&
      uuid(executor_id) && uuid(session_id) && uuid(operation_id) &&
      ['START','PAUSE','RESUME','END'].includes(action), 'FOCUS_REQUEST_INVALID');
    const owner = Object.freeze({owner_user_id, executor_id});
    if (prepareCredential)
      requireProof(await prepareCredential(owner)===true,'FOCUS_CREDENTIAL_WINDOW_UNCONFIRMED');
    const h = await open(owner, session_id, action, operation_id);
    const {options, context} = h;
    const row = await options.actor.load(session_id);
    requireProof(active === h && options.isCurrent(context), 'FOCUS_CURRENT_UNCONFIRMED');
    if (row) options.actor.scope(row, context);
    const previous = row?.operations.find(op => op.envelope.command.operation_id === operation_id);
    if (previous) requireProof(previous.envelope.command.action === action, 'FOCUS_ISSUED_ACTION_MISMATCH');
    if(stagedStart&&action==='START'&&!previous){
      h.startOperationId=operation_id;
      await options.stageStartPlan(context);
      const credential=await options.client.credentials();
      await authenticatedRequest(h.handle,{kind:'ready',owner_user_id,executor_id,session_id,operation_id,
        generation:context.generation,fence:context.fence,frozen_sha256:await digest(context.frozen),credential});
    }
    let result;
    try {
      result=previous?.status === 'COMPLETED' ?
        await caller.redeliverCompletion(session_id, operation_id) :
        await caller.consumeIssued(action, session_id, operation_id);
    } catch(error) {
      if (action==='START' && active===h && h.retiredStart===operation_id) {
        requireProof(await preparation.release(h.prepared,{session_id,operation_id})===true,'FOCUS_RELEASE_UNCONFIRMED');
        h.registration.retire();
        options.completionProvider.retire();
        active=null;
        throw Error('FOCUS_START_RETIRED');
      }
      throw error;
    } finally {
      h.endSamples.delete(operation_id);
    }
    requireProof(active === h && options.isCurrent(context), 'FOCUS_CURRENT_UNCONFIRMED');
    if (onConfirmed) {
      const completion=(await options.actor.load(session_id))?.operations.find(op=>op.envelope.command.operation_id===operation_id)?.completion;
      if(completion)await onConfirmed({owner_user_id,executor_id,session_id,operation_id,action},
        context.frozen.cadence,completion.state,completion.clock.observed_at);
    }
    if (action === 'END') {
      // Retain the protected completion until both projection and cadence settle.
      // A repeated wake can then finish either step after a worker interruption.
      requireProof(await preparation.release(h.prepared, {session_id, operation_id}) === true,
        'FOCUS_RELEASE_UNCONFIRMED');
      h.registration.retire(); options.completionProvider.retire(); active = null;
    }
    // A duplicate receipt confirms the same stored effect to either caller.
    return previous?.status === 'COMPLETED' ?
      {kind:'COORDINATED_FOCUS',state:structuredClone(previous.completion.state)} : result;
  }
  async function wake(hint) {
    const input = structuredClone(hint);
    const key = canonical([input.owner_user_id,input.executor_id,input.session_id,input.operation_id]);
    const existing = pending.get(key);
    if (existing) {
      requireProof(existing.action === input.action, 'FOCUS_ISSUED_ACTION_MISMATCH');
      return existing.task;
    }
    const task = deliver(input);
    pending.set(key,{action: input.action, task});
    try { return await task; } finally { pending.delete(key); }
  }
  const supportsEndReplay = typeof preparation?.replayCompletedEnd === 'function' &&
    typeof writer?.withReleasedFocusRules === 'function' && typeof coverage?.isCurrent === 'function' &&
    typeof authenticatedRequest === 'function';
  async function recoverExpired(owner, allowSignedRelease = true) {
    const canRecoverRelease = allowSignedRelease && typeof preparation?.recoverExpired === 'function';
    if (opening || recovering || pending.size || (!supportsEndReplay && !canRecoverRelease)) return false;
    const scope=Object.freeze({...owner});
    const existing=active;
    if(existing&&!owns(existing.context,scope,scope.session_id))return false;
    recovering=true;
    try {
      let recovered = false;
      if (supportsEndReplay && coverage.isCurrent() === true) {
        const withReleased = (rules, confirm) => writer.withReleasedFocusRules(rules, confirm);
        recovered = await preparation.replayCompletedEnd(scope, withReleased, async (op, current) => {
          const handle = Object.freeze({});
          const operationId = op.envelope.command.operation_id, body = JSON.stringify(op);
          const context = {owner_key:'MEMBER:' + scope.owner_user_id, executor_id:scope.executor_id,
            frozen:{focus_ref:op.envelope.command.focus_ref}};
          requireProof(op.envelope.command.action === 'END' && op.completion.state.state === 'ENDED' &&
            owns(context, scope, scope.session_id), 'FOCUS_RELEASE_UNCONFIRMED');
          replay = {handle, context, operationId, body, current:() => coverage.isCurrent() && current()};
          try {
            const client = scopedClient(handle, scope, scope.session_id);
            const credential = await client.credentials();
            const ack = await client.request('/amvp/focus/'+scope.session_id+'/operations/'+operationId+'/completion',
              credential, body, {}, {expectedStatus:200, expectedContentType:'application/json'});
            requireProof(ack?.session_id === scope.session_id && ack.operation_id === operationId &&
              typeof ack.duplicate === 'boolean' && ack.projected === true && current(), 'FOCUS_RECEIPT_UNCONFIRMED');
            if (onConfirmed) await onConfirmed({...scope, operation_id:operationId, action:'END', recovered:true},
              null, op.completion.state, op.completion.clock.observed_at);
            return ack;
          } finally {
            replay = null;
          }
        });
      }
      if (!recovered && (!canRecoverRelease || await preparation.recoverExpired(scope) !== true)) return false;
      if(existing&&active===existing){
        existing.registration.retire();
        existing.options.completionProvider.retire();
        active=null;
      }
      return true;
    } finally {
      recovering=false;
    }
  }
  async function accessContext(identity) {
    const run = active;
    if (!run) return null;
    const {options, context} = run;
    const ref = context.frozen.focus_ref;
    const owner = {owner_user_id:identity.owner_key.slice(7), executor_id:identity.executor_id};
    if (!owns(context, owner, ref.session_id) || !options.isCurrent(context)) return null;
    const row = await options.actor.load(ref.session_id);
    if (!row || row.state.state !== 'RUNNING' || row.desired !== 'RUN' || !row.running_anchor) return null;
    options.actor.scope(row, context);
    const credential = await options.client.credentials();
    const server = await options.client.request('/amvp/focus/'+ref.session_id+'/state', credential, undefined, {},
      {expectedStatus:200, expectedContentType:'application/json'});
    if (active !== run || !options.isCurrent(context) || server?.state !== 'RUNNING' ||
        server.operation_id !== row.state.operation_id || !same(server.focus_ref,ref)) return null;
    const current = await options.actor.load(ref.session_id);
    if (active !== run || !options.isCurrent(context) || current?.local_version !== row.local_version) return null;
    const snapshot = JSON.parse(context.frozen.snapshot_raw);
    const planned = options.accessRules(context);
    const visible = planned.length ? await chromeApi.declarativeNetRequest?.getSessionRules() : [];
    if (active !== run || !options.isCurrent(context) ||
        (await options.actor.load(ref.session_id))?.local_version !== row.local_version) return null;
    const rules = planned.filter(rule=>visible?.some(existing=>same(existing,rule)));
    return {base_url:identity.authority, owner_key:identity.owner_key, executor_id:identity.executor_id,
      session_id:ref.session_id, revision:row.local_version, snapshot,
      applied_at:row.running_anchor.observed_at, can_freeze:true, rules};
  }
  return Object.freeze({canStart, wake, transportCurrent, recoverExpired, accessContext,
    replayCompletedEnd:supportsEndReplay ? owner => recoverExpired(owner, false) : undefined,
    hasAccessRun:()=>active!==null});
}
