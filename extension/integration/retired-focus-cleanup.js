// Only called by the periodic worker, with a retirement obtained using the
// original installation's bearer. This does not complete an expired END.
(() => {
  const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
  const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  const positive = value => Number.isSafeInteger(value) && value > 0;
  function check(value) {
    if (!value) throw Error('FOCUS_RETIRED_SCOPE_UNCONFIRMED');
  }

  function read(db, mode, work) {
    let reason;
    return db.transaction(mode, (tx, done) => {
      const md = tx.objectStore('metadata'), request = md.getAll();
      request.onsuccess = () => {
        try { done(work(request.result, md)); }
        catch (error) { reason = error; tx.abort(); }
      };
    }).catch(error => { throw reason ?? error; });
  }

  async function observe({db, owner, intent, current, contract, policy, writer, chromeApi}) {
    const equal = (a, b) => a !== undefined && b !== undefined && contract.canonical(a) === contract.canonical(b);
    const ownerKey = 'MEMBER:' + owner.owner_user_id;
    const sid = owner.session_id, ref = intent.focus_ref;
    check(current() && intent.contract === 'FOCURVE_COORDINATED_RETIRED_CLEANUP_1' &&
      /^[1-9][0-9]*$/.test(owner.owner_user_id) && owner.owner_user_id === intent.owner_user_id &&
      owner.executor_id === intent.executor_id && sid === ref?.session_id &&
      [sid, owner.executor_id, ref.snapshot_id, intent.owner_binding_id, intent.writer_fence_id,
        intent.capability_receipt_id, intent.start_operation_id, intent.end_operation_id, intent.retirement_id].every(uuid) &&
      intent.start_operation_id !== intent.end_operation_id && positive(ref.desired_revision) &&
      positive(intent.owner_epoch) && positive(intent.generation) && hash(ref.snapshot_sha256) && hash(intent.frozen_sha256));
    const authorityId = 'focus:' + sid;
    const localId = 'focus-issued:' + sid + ':' + intent.start_operation_id;
    const keys = ['a1:owner-fence', 'focus:prepared-writer', 'focus:server-preparation:' + sid,
      'ig04:provider:authority:' + authorityId, 'candidate:coordinated-focus:' + sid, 'focus:dnr-plan:' + sid,
      'ig04:provider:original:' + contract.canonical([authorityId, localId])];
    const snapshot = rows => {
      check(current() && !rows.some(row => row.key === 'current' || row.key === 'focus:recovery-outbox:' + sid));
      const records = keys.map(key => rows.find(row => row.key === key));
      check(records.every(Boolean));
      return records;
    };
    const records = await read(db, 'readonly', snapshot);
    const [fence, reservation, prep, authority, run, plan, original] = records;
    const binding = {executor_id:owner.executor_id, owner_binding_id:intent.owner_binding_id,
      owner_epoch:intent.owner_epoch, capability_receipt_id:intent.capability_receipt_id,
      generation:intent.generation, frozen_sha256:intent.frozen_sha256};
    const scope = {...binding, fence:intent.writer_fence_id};
    delete scope.frozen_sha256;
    check(fence.owner_context === ownerKey && fence.transitioning === false && fence.epoch === intent.writer_fence_id &&
      reservation.fence === fence.epoch && reservation.session_id === sid &&
      ['executor_id','owner_binding_id','owner_epoch','generation'].every(key => reservation[key] === binding[key]) &&
      prep.fence === fence.epoch && prep.generation === binding.generation && prep.digest === binding.frozen_sha256 &&
      prep.receipt === binding.capability_receipt_id && Date.parse(prep.expiresAt) <= Date.now() &&
      authority.owner === ownerKey && authority.ownerFence === fence.epoch && authority.active === true &&
      positive(authority.token?.revision) && uuid(authority.token.lifetime_ref) && equal(authority.binding,binding) &&
      equal(run.scope,scope) && run.frozen_sha256 === binding.frozen_sha256 && equal(run.frozen.focus_ref,ref) &&
      equal(run.state.focus_ref,ref) && run.frozen.attachment === null && Array.isArray(run.operations) &&
      run.operations.length === 1 && run.desired === 'RUN' && run.state.state === 'RUNNING' &&
      plan.fence === fence.epoch && plan.generation === binding.generation && equal(plan.focus_ref,ref));

    const start = run.operations[0], issued = start.envelope, done = start.completion;
    check(start.status === 'COMPLETED' && issued?.command?.action === 'START' &&
      issued.command.operation_id === intent.start_operation_id && equal(issued.command.focus_ref,ref) &&
      ['executor_id','owner_binding_id','owner_epoch','capability_receipt_id'].every(key => issued[key] === binding[key]) &&
      original.version === 1 && original.closedBy === null && original.authorityId === authorityId && original.localId === localId &&
      original.original?.generation === binding.generation && original.original.currentVersion === issued.command.expected_version + 1 &&
      equal(original.original.issued,issued) && equal(original.original.frozen,run.frozen) &&
      done?.generation === binding.generation && done.frozen_sha256 === binding.frozen_sha256 &&
      equal(done.state,start.result) && equal(done.state,run.state) && done.state.operation_id === intent.start_operation_id &&
      Date.parse(done.clock?.observed_at) < Date.parse(issued.execute_before) &&
      await contract.digest(done.evidence) === done.evidence_sha256 && await contract.digest(run.frozen) === binding.frozen_sha256);
    const raw = new TextEncoder().encode(run.frozen.snapshot_raw);
    const rawDigest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', raw)), b => b.toString(16).padStart(2,'0')).join('');
    const data = JSON.parse(run.frozen.snapshot_raw);
    check(rawDigest === ref.snapshot_sha256 && data.owner_user_id === owner.owner_user_id &&
      data.executor_id === owner.executor_id && data.format_version === ref.snapshot_format && data.policy_snapshot_id === ref.snapshot_id);
    policy.validateSnapshot(data, true);
    const url = chromeApi.runtime.getURL('blocked/blocked.html');
    check(/^[a-p]{32}$/.test(chromeApi.runtime.id) && url === 'chrome-extension://' + chromeApi.runtime.id + '/blocked/blocked.html');
    const rules = policy.rules(data.sites, [], site => url + '?host=' + encodeURIComponent(site.canonical_host) +
      '&session=' + encodeURIComponent(sid), 100000, ref.snapshot_format === '1.1');
    const expected = await contract.digest(rules), empty = await contract.digest([]);
    check(equal(plan.rules,rules) && done.evidence.action === 'START' && done.evidence.focus_sha256 === expected &&
      done.evidence.session_rules_sha256 === expected && hash(done.evidence.unrelated_rules_sha256));

    const key = 'focus:retired-cleanup-observation:' + sid;
    const stable = rows => check(equal(snapshot(rows),records));
    const previous = await read(db,'readonly', rows => {
      stable(rows);
      return rows.find(row => row.key === key) ?? null;
    });
    if (previous) {
      check(previous.retirement_id === intent.retirement_id && previous.executor_id === owner.executor_id &&
        previous.frozen_sha256 === intent.frozen_sha256 && previous.focus_sha256 === expected &&
        previous.session_rules_sha256 === empty && hash(previous.unrelated_rules_sha256));
      // A changed or reappearing rule after observation may belong to new work.
      // In that case, do not remove it again or claim a clean readback.
      check(await writer.withReleasedFocusRules(rules, () => read(db,'readonly', rows => {
        stable(rows); return equal(rows.find(row => row.key === key), previous);
      })));
      return true;
    }
    const proof = await writer.observeFocusWrite({action:'END', rules}, send =>
      read(db, 'readonly', rows => {
        stable(rows);
        check(!rows.some(row => row.key === key));
        return send();
      }));
    check(proof?.action === 'END' && proof.focus_sha256 === expected &&
      proof.session_rules_sha256 === empty && hash(proof.unrelated_rules_sha256));
    check(await writer.withReleasedFocusRules(rules, () => read(db, 'readwrite', (rows, md) => {
      stable(rows);
      md.add({key, kind:'LOCAL_DNR_RELEASE_OBSERVED', retirement_id:intent.retirement_id,
        executor_id:owner.executor_id, frozen_sha256:intent.frozen_sha256, focus_sha256:expected,
        session_rules_sha256:empty, unrelated_rules_sha256:proof.unrelated_rules_sha256});
      return true;
    })));
    return true;
  }
  async function inspect({db,owner,current,contract}) {
    const records=await read(db,'readonly',rows=>{
      check(current() && !rows.some(row=>row.key==='current'));
      const get=key=>rows.find(row=>row.key===key);
      const w=get('focus:prepared-writer');
      check(uuid(w?.session_id) && w.executor_id===owner.executor_id && uuid(w.fence));
      const sid=w.session_id;
      check(!get('focus:recovery-outbox:'+sid) && !get('focus:retired-cleanup-observation:'+sid));
      const prep=get('focus:server-preparation:'+sid), run=get('candidate:coordinated-focus:'+sid);
      const fence=get('a1:owner-fence'), authority=get('ig04:provider:authority:focus:'+sid);
      const plan=get('focus:dnr-plan:'+sid);
      check(fence?.owner_context==='MEMBER:'+owner.owner_user_id && !fence.transitioning && fence.epoch===w.fence &&
        authority?.active===true && authority.owner===fence.owner_context && authority.ownerFence===w.fence &&
        authority.binding?.owner_binding_id===w.owner_binding_id && authority.binding.executor_id===w.executor_id &&
        authority.binding.owner_epoch===w.owner_epoch && authority.binding.generation===w.generation &&
        prep?.generation===w.generation && prep.fence===w.fence && Date.parse(prep.expiresAt)<=Date.now() &&
        prep.receipt===authority.binding.capability_receipt_id && prep.digest===authority.binding.frozen_sha256 &&
        run?.scope?.fence===w.fence && run.scope.executor_id===w.executor_id && run.scope.generation===w.generation &&
        run.frozen_sha256===prep.digest && run.frozen?.focus_ref?.session_id===sid && run.frozen.attachment===null &&
        run.operations?.[0]?.status==='COMPLETED' && run.operations[0].envelope?.command?.action==='START' &&
        plan?.fence===w.fence && plan.generation===w.generation && plan.focus_ref?.session_id===sid);
      return {w,run};
    });
    check(await contract.digest(records.run.frozen)===records.run.frozen_sha256 && current());
    return {executor_id:owner.executor_id,session_id:records.w.session_id,writer_fence_id:records.w.fence,
      frozen_sha256:records.run.frozen_sha256};
  }
  Object.defineProperty(globalThis,'FocurveRetiredFocusCleanup',{value:Object.freeze({observe,inspect})});
})();
