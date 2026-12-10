import {canonical, digest} from '../../a1/contract.mjs';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const sha = /^[a-f0-9]{64}$/;
const positive = value => Number.isSafeInteger(value) && value > 0;

const ids = ['observation_id','obligation_id','recovery_operation_id','session_id',
    'executor_id','owner_binding_id','writer_fence_id','boot_id'];
const counts = ['owner_epoch','focus_generation','writer_fence_generation','observation_seq'];

export function validateExpiredFocusReleaseScope(scope) {
  if (!scope || !ids.every(key => typeof scope[key] === 'string' && uuid.test(scope[key])) ||
      !counts.every(key => positive(scope[key])) ||
      !Number.isSafeInteger(scope.mono_ms) || scope.mono_ms < 0 ||
      typeof scope.observed_at !== 'string' ||
      !Number.isFinite(Date.parse(scope.observed_at)) ||
      new Date(scope.observed_at).toISOString() !== scope.observed_at) {
    throw Error('FOCUS_RELEASE_SCOPE_INVALID');
  }
}

/** Serialize a complete Chrome readback captured under the protected writer fence. */
export async function expiredFocusReleaseEvidence(scope, ownedRules, sessionRules) {
  validateExpiredFocusReleaseScope(scope);
  const owned = ownedRules.map(({id, canonical_sha256}) => ({id, canonical_sha256}))
    .sort((a,b) => a.id - b.id);
  const observedIds = sessionRules.map(rule => rule.id).sort((a,b) => a - b);
  const observedSet = new Set(observedIds);
  if (new Set(owned.map(rule => rule.id)).size !== owned.length ||
      owned.some(rule => !positive(rule.id) || typeof rule.canonical_sha256 !== 'string' ||
        !sha.test(rule.canonical_sha256) || observedSet.has(rule.id)) ||
      observedSet.size !== observedIds.length || !observedIds.every(positive)) {
    throw Error('FOCUS_RELEASE_UNCONFIRMED');
  }
  const observation = {
    ...Object.fromEntries([...ids,...counts,'mono_ms','observed_at'].map(key => [key,scope[key]])),
    owned_rules_sha256: await digest(owned),
    observed_session_rule_ids: observedIds
  };
  const ref = {observation_id: observation.observation_id, canonical_sha256: await digest(observation)};
  const result = {
    version:'1', kind:'FOCUS_SESSION_RELEASE_CONFIRMED',
    ...Object.fromEntries(['obligation_id','recovery_operation_id','executor_id',
      'owner_binding_id','owner_epoch','session_id','focus_generation','observed_at']
      .map(key => [key,observation[key]])),
    release_observation_ref:ref
  };
  return {observation:canonical(observation), result:canonical(result)};
}
