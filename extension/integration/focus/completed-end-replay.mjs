import {canonical, digest} from '../../a1/contract.mjs';
import {FocusControlActor} from './focus-control.mjs';
import {FocusRuntimeProvider} from './focus-runtime-provider.mjs';
import {IG04ProviderStore} from '../../src/ig04-provider-store.js';
import {A1Store} from '../../member-a1/store.mjs';

const same = (left, right) => canonical(left) === canonical(right);
function requireMatch(condition) {
  if (!condition) throw Error('FOCUS_RELEASE_UNCONFIRMED');
}

// Replay only a terminal effect already committed by the original writer. This
// reader has no executor, clock or ability to (re)acquire a writer.
export async function replayCompletedFocusEnd({db, owner, selection, current, now, withReleased, publish}) {
  const sid = owner.session_id, ownerKey = 'MEMBER:' + owner.owner_user_id;
  const authorityId = 'focus:' + sid, writerKey = 'focus:prepared-writer';
  const keys = [writerKey, 'focus:server-preparation:' + sid, 'ig04:provider:authority:' + authorityId,
    'candidate:coordinated-focus:' + sid, 'focus:dnr-plan:' + sid];
  const snapshot = rows => keys.map(key => rows.find(row => row.key === key) ?? null);
  const guard = (action, _args, rows) => current() === true && ['lookup','retire-completed-focus'].includes(action)
    && !rows.some(row => row.key === 'current' || row.key === 'focus:recovery-outbox:' + sid);
  const store = new IG04ProviderStore(new A1Store(db), {guard});
  const records = await store.atomic('lookup', {}, snapshot);
  const [writer, preparation, authority, run, plan] = records;
  const end = run?.operations?.at(-1);
  if (end?.status !== 'COMPLETED' || end.envelope?.command?.action !== 'END' ||
      run.state?.state !== 'ENDED' || !writer || writer.session_id !== sid) return false;
  const operationId = end.envelope.command.operation_id;
  requireMatch(selection?.result === 'SELECTED_VERIFIED' && selection.selected?.FOCUS_CONTROL === 'AMVP_FOCUS_CONTROL_1'
    && selection.executor_id === owner.executor_id && selection.owner_binding_id === writer.owner_binding_id
    && selection.owner_epoch === writer.owner_epoch && selection.capability_receipt_id === preparation?.receipt
    && writer.executor_id === owner.executor_id && authority?.owner === ownerKey && authority.active === true
    && authority.ownerFence === writer.fence && preparation.fence === writer.fence
    && preparation.generation === writer.generation && preparation.digest === run.frozen_sha256
    && Date.parse(end.completion?.clock?.observed_at) < Date.parse(preparation.expiresAt)
    && Date.parse(preparation.expiresAt) <= now() && Date.parse(selection.expires_at) > now()
    && run.desired === 'END' && run.running_anchor === null && same(run.state, end.result)
    && plan?.generation === writer.generation && plan.fence === writer.fence
    && same(plan.focus_ref, run.frozen.focus_ref) && Array.isArray(plan.rules)
    && end.completion.evidence?.action === 'END' && end.completion.evidence.focus_sha256 === await digest(plan.rules)
    && end.completion.evidence.session_rules_sha256 === await digest([]));
  const binding = {executor_id:owner.executor_id, owner_binding_id:writer.owner_binding_id,
    owner_epoch:writer.owner_epoch, capability_receipt_id:preparation.receipt,
    generation:writer.generation, frozen_sha256:preparation.digest};
  requireMatch(same(authority.binding, binding));
  const context = {...binding, owner_key:ownerKey, fence:writer.fence, revision:authority.token.revision,
    request_lifetime:authority.token.lifetime_ref, authority_id:authorityId,
    authority_token:authority.token, frozen:run.frozen};
  const trusted = Object.freeze({});
  const live = () => current() === true && Date.parse(selection.expires_at) > now();
  const stable = rows => {
    const found = store.authority(rows, authorityId, authority.token);
    return live() && found.owner === ownerKey && same(snapshot(rows), records);
  };
  const actor = new FocusControlActor({db, capture:token => token === trusted ? context : null,
    isCurrent:(token, c) => token === trusted && same(c, context) && live(),
    authorize:(_token, _c, input) => input.kind === 'STATUS' && input.session_id === sid,
    localGuard:(_token, _c, rows) => stable(rows)});
  const reader = new FocusRuntimeProvider({actor, sourceStore:store});
  try {
    return await withReleased(plan.rules, async () => {
      await reader.publishCompletion(trusted, {sessionId:sid, operationId}, op => publish(op, live));
      // The response can be lost after server commit. Keep the original and
      // retire both local records atomically only after a positive replay ACK.
      return store.atomic('retire-completed-focus', {}, (rows, metadata) => {
        requireMatch(stable(rows) && Number.isSafeInteger(authority.token.revision + 1));
        metadata.put({...authority, active:false, binding:null,
          token:{...authority.token, revision:authority.token.revision + 1}});
        metadata.delete(writerKey);
        return true;
      });
    });
  } finally {
    reader.retire();
  }
}
