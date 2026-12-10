import {canonical} from '../../a1/contract.mjs';

import schema from '../../../contracts/additional-mvp/rc1/schema.json' with {type:'json'};

const exact = (value, keys) => value && typeof value === 'object' &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);

export function createFocusCapabilityClient({source, negotiate, now = Date.now}) {
  return async function selection(owner) {
    owner = Object.freeze({...owner});
    const original = await source.authorization(owner);
    if (!original) return null;
    const {owner_user_id, offer, selection: expected} = structuredClone(original);
    const valid = () => owner_user_id === owner.owner_user_id &&
      typeof owner_user_id === 'string' && /^[1-9]\d*$/.test(owner_user_id) &&
      exact(offer, schema.$defs.CapabilityOffer.required) &&
      exact(expected, schema.$defs.CapabilitySelection.required) && uuid(owner.executor_id) && offer.executor_id === owner.executor_id &&
      expected?.executor_id === owner.executor_id && uuid(offer.negotiation_id) &&
      expected.negotiation_id === offer.negotiation_id &&
      /^[a-f0-9]{64}$/.test(offer.artifact_sha256) &&
      expected.verified_artifact_sha256 === offer.artifact_sha256 &&
      expected.result === 'SELECTED_VERIFIED' && uuid(expected.capability_receipt_id) &&
      uuid(expected.owner_binding_id) && Number.isSafeInteger(expected.owner_epoch) &&
      expected.owner_epoch > 0 && expected.selected?.FOCUS_CONTROL === 'AMVP_FOCUS_CONTROL_1' &&
      Date.parse(expected.expires_at) > now();
    const snapshot = canonical({owner_user_id, offer, selection: expected});
    const current = () => valid() && source.authorizationCurrent(owner, original) === true &&
      canonical(original) === snapshot;

    if (!current()) return null;
    const received = await negotiate(owner, offer, current);
    if (!current() || canonical(received) !== canonical(expected))
      throw Error('FOCUS_CAPABILITY_UNCONFIRMED');
    return {owner_user_id, selection: expected};
  };
}
