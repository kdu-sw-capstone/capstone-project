import { AdditionalDnrStore } from './additional-dnr-store.js';
import { createMemberDB } from '../member-a1/db.mjs';
import { canonical, digest } from '../a1/contract.mjs';
import { expiredFocusReleaseEvidence, validateExpiredFocusReleaseScope } from '../integration/focus/expired-focus-release-evidence.mjs';

const LOCK = 'focurve:amvp:dnr-writer';
const positiveId = n => Number.isSafeInteger(n) && n > 0 && n <= 2147483647;
const fail = code => { throw Error(code); };
function orderedRules(rules) {
  if (!Array.isArray(rules) || rules.some(rule => !positiveId(rule?.id)) ||
      new Set(rules.map(rule => rule.id)).size !== rules.length) fail('DNR_INVENTORY_UNCONFIRMED');
  return [...rules].sort((a, b) => a.id - b.id);
}
// Reuse the existing installation-wide RootAuthority DB/metadata, not an owner DB.
export const LEGACY_DNR_REGISTRY_DB = 'focurve-member-a1-root-authority';

export class LegacyDnrWriter {
  constructor({ store, dnr, locks = globalThis.navigator?.locks }) { Object.assign(this, { store, dnr, locks }); }
  writeObservedFocus({ action, rules, released = false }, dispatchAtCurrentState) {
    if (!['START', 'PAUSE', 'RESUME', 'END'].includes(action) || typeof released !== 'boolean' ||
        (released && action !== 'END') || !Array.isArray(rules) ||
        rules.some(rule => !positiveId(rule?.id)) || new Set(rules.map(rule => rule.id)).size !== rules.length) {
      fail('INVALID_FOCUS_DNR_FOOTPRINT');
    }

    const expected = orderedRules(structuredClone(rules));
    const applying = action === 'START' || action === 'RESUME';
    const request = applying ? { addRules: expected } : { removeRuleIds: expected.map(rule => rule.id) };
    return this.#write('SESSION', request, dispatchAtCurrentState, { action, expected, applying, released });
  }

  write(storeName, supplied, dispatchAtCurrentState) {
    return this.#write(storeName, supplied, dispatchAtCurrentState);
  }

  async withReleasedFocusRules(rules, confirm) {
    const expected = orderedRules(structuredClone(rules));
    return this.locks.request(LOCK, {mode:'exclusive'}, async () => {
      const inventory = await this.#focusInventory(expected);
      if (inventory.focus.length) return false;
      return confirm();
    });
  }

  recoverExpiredFocus(scope, rules, dispatchAtCurrentState) {
    const expected=orderedRules(structuredClone(rules));
    const recovery=structuredClone(scope);
    validateExpiredFocusReleaseScope(recovery);
    return this.#write('SESSION',{removeRuleIds:expected.map(rule=>rule.id)},dispatchAtCurrentState,
      {action:'END',expected,applying:false,released:false,recovery});
  }

  #write(storeName, supplied, dispatchAtCurrentState, focus) {
    const request = structuredClone(supplied);
    if (!['SESSION', 'DYNAMIC'].includes(storeName) || !request || Array.isArray(request)
      || Object.keys(request).some(k => !['addRules', 'removeRuleIds'].includes(k))
      || !Object.keys(request).length || typeof dispatchAtCurrentState !== 'function') fail('INVALID_LEGACY_DNR_WRITE');
    const adds = request.addRules ?? [], removes = request.removeRuleIds ?? [];
    if (!Array.isArray(adds) || !Array.isArray(removes) || adds.some(r => !positiveId(r?.id)) || removes.some(n => !positiveId(n))
      || new Set(adds.map(r => r.id)).size !== adds.length || new Set(removes).size !== removes.length) fail('INVALID_LEGACY_DNR_WRITE');
    if (typeof this.locks?.request !== 'function') fail('DNR_WRITER_LOCK_UNAVAILABLE');
    return this.locks.request(LOCK, { mode: 'exclusive' }, async () => {
      const journal = await this.store.read();
      const ids = new Set([...adds.map(r => r.id), ...removes]);
      // RESERVED/UNCONFIRMED/old-epoch claims still carry obligations. Same hash
      // does not grant a legacy actor permission to overwrite/remove a runtime claim.
      if (journal.claims.some(c => c.restore_state !== 'RELEASED' && c.rule_key.rule_store === storeName && ids.has(c.rule_key.rule_id))) fail('DNR_RUNTIME_CLAIM_PROTECTED');
      const allows = adds.filter(rule => ['allow','allowAllRequests'].includes(rule.action?.type));
      const dynamicClaims = journal.claims.filter(c => c.restore_state !== 'RELEASED' && c.rule_key.rule_store === 'DYNAMIC');
      if (allows.length && dynamicClaims.length) {
        const installed = await this.dnr.getDynamicRules();
        for (const claim of dynamicClaims) {
          const rule = installed.find(r => r.id === claim.rule_key.rule_id);
          if (!rule || await digest(rule) !== claim.rule_sha256) fail('DNR_RUNTIME_PRIORITY_UNCONFIRMED');
          if (rule.action?.type === 'redirect' || rule.action?.type === 'block') {
            const priority = rule.priority ?? 1;
            if (!positiveId(priority) || allows.some(r => !positiveId(r.priority ?? 1) || (r.priority ?? 1) >= priority)) fail('DNR_RUNTIME_PRIORITY_CONFLICT');
          }
        }
      }
      const method = storeName === 'SESSION' ? 'updateSessionRules' : 'updateDynamicRules';
      if (typeof this.dnr?.[method] !== 'function') fail('DNR_API_UNAVAILABLE');
      const before = focus ? await this.#focusInventory(focus.expected) : null;
      if (focus) {
        // END may follow PAUSE. A foreign replacement or partial footprint
        // is never eligible for a successful observation.
        const validBefore = focus.applying || focus.released
          ? before.focus.length === 0
          : canonical(before.focus) === canonical(focus.expected) ||
            (focus.action === 'END' && before.focus.length === 0);
        if (!validBefore) fail('FOCUS_DNR_SCOPE_UNCONFIRMED');
      }
      let dispatched = false;
      const send = () => {
        if (dispatched) fail('DNR_WRITE_ALREADY_DISPATCHED');
        dispatched = true;
        // Box an immediately handled Promise: IndexedDB must not wait for Chrome.
        return { outcome: Promise.resolve(this.dnr[method](request)).then(value => ({ ok: true, value }), error => ({ ok: false, error })) };
      };
      // The actor invokes send synchronously within its final local state check.
      // No authentication/storage await may be appended after that check.
      const box = await dispatchAtCurrentState(send);
      if (!dispatched || !box?.outcome) fail('DNR_WRITE_NOT_DISPATCHED');
      const outcome = await box.outcome;
      if (!outcome.ok) throw outcome.error;
      if (!focus) return outcome.value;

      const after = await this.#focusInventory(focus.expected);
      const expectedAfter = focus.applying ? focus.expected : [];
      if (canonical(after.focus) !== canonical(expectedAfter) ||
          canonical(before.unrelated) !== canonical(after.unrelated)) {
        fail('FOCUS_DNR_READBACK_UNCONFIRMED');
      }
      if(focus.recovery){
        const observed={...focus.recovery,observed_at:new Date().toISOString(),mono_ms:Math.floor(performance.now())};
        const owned=await Promise.all(focus.expected.map(async rule=>({
          id:rule.id,canonical_sha256:await digest(rule)
        })));
        return expiredFocusReleaseEvidence(observed,owned,after.unrelated.session);
      }
      return {
        action: focus.action,
        focus_sha256: await digest(focus.expected),
        session_rules_sha256: await digest(after.focus),
        unrelated_rules_sha256: await digest(after.unrelated)
      };
    });
  }

  async #focusInventory(expected) {
    const ids = new Set(expected.map(rule => rule.id));
    const session = orderedRules(await this.dnr.getSessionRules());
    const dynamic = orderedRules(await this.dnr.getDynamicRules());
    return {
      focus: session.filter(rule => ids.has(rule.id)),
      unrelated: { session: session.filter(rule => !ids.has(rule.id)), dynamic }
    };
  }
}

/** One gate for each SESSION writer loaded by the shipped, classic Worker. */
export function installMemberDnrWriter(chromeApi, indexedDB, locks, world = globalThis) {
  if (Object.hasOwn(world, 'FocurveMemberDnrWriter') || Object.hasOwn(world, 'FocurveBrowserDnrCoverage')) fail('DNR_WRITER_ALREADY_INSTALLED');
  const store = new AdditionalDnrStore(createMemberDB(indexedDB, LEGACY_DNR_REGISTRY_DB));
  const writer = new LegacyDnrWriter({ store, dnr: chromeApi.declarativeNetRequest, locks });
  const service = Object.freeze({ store, registry_db: LEGACY_DNR_REGISTRY_DB,
    write: (request, dispatch) => writer.write('SESSION', request, dispatch),
    withReleasedFocusRules: (rules, confirm) => writer.withReleasedFocusRules(rules, confirm),
    recoverExpiredFocus: (scope, rules, dispatch) => writer.recoverExpiredFocus(scope, rules, dispatch),
    observeFocusWrite: (focus, dispatch) => writer.writeObservedFocus(focus, dispatch) });
  Object.defineProperty(world, 'FocurveMemberDnrWriter', { value: service, configurable: false, writable: false });
  const dnr = chromeApi.declarativeNetRequest;
  const native = ['getSessionRules','updateSessionRules','getDynamicRules','updateDynamicRules'].map(k => [k,dnr[k]]);
  const actors = new Set(['guest-session','guest-a1','member-site','member-a1']), loaded = new Set();
  const sameRuntime = () => world.chrome === chromeApi && world.indexedDB === indexedDB && world.navigator?.locks === locks
    && typeof locks?.request === 'function' && chromeApi.declarativeNetRequest === dnr
    && native.every(([key,fn]) => typeof fn === 'function' && dnr[key] === fn);
  const coverage = Object.freeze({
    bind(actor) {
      if (!actors.has(actor) || loaded.has(actor)) fail('DNR_WRITER_BINDING_CONFLICT');
      loaded.add(actor);
      return service.write;
    },
    isCurrent() { return loaded.size === actors.size && sameRuntime(); }
  });
  Object.defineProperty(world, 'FocurveBrowserDnrCoverage', { value: coverage, configurable: false, writable: false });
  return service;
}
