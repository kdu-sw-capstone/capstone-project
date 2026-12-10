import { ContentSessionAdapter } from './session-adapter.mjs';
// Static source compatibility only; not a capability, receipt or authority.
export const YT03_RESERVATION_CONTRACT='YT03_HIDE_RESERVATION_DRAFT_1';

// Private, inactive composition candidate. This is NOT a wire listener or issuer.
// admit must authenticate/validate the complete frozen FocusAttachment, bind it
// to the protected package/focus/document/profile and persist intent BEFORE return.
// A setting, hash, login or historical attachment alone cannot satisfy admission.
export async function connectYt03Watch(document, attachment, { admit, onObservation, ledger, yt03Reservation } = {}) {
  if (onObservation !== undefined && typeof onObservation !== 'function') throw Error('INVALID_OBSERVATION_CALLBACK');
  if (typeof admit !== 'function') throw Error('TRUSTED_WATCH_ADMISSION_UNAVAILABLE');
  const original = structuredClone(attachment);
  const freeze = value => { if (value && typeof value === 'object') { for (const v of Object.values(value)) freeze(v); Object.freeze(value); } return value; };
  freeze(original);
  if (original?.format_version !== 'AMVP_FOCUS_ATTACHMENT_1' || original.content?.kind !== 'CONTENT') throw Error('FOCUS_ATTACHMENT_REQUIRED');
  const content = original.content;
  if (!Array.isArray(content.features) || !content.features.length ||
      ['keyword','adult','blur'].some(key => content[key]?.enabled !== false)) throw Error('YT03_ONLY_CONNECTION');
  const seen = new Set();
  for (const f of content.features) {
    if (!f || typeof f.feature_id !== 'string' || typeof f.enabled !== 'boolean' || f.required !== true || seen.has(f.feature_id)) throw Error('INVALID_FEATURE_SET');
    seen.add(f.feature_id);
    if (f.enabled && f.feature_id !== 'YT-03') throw Error('YT03_ONLY_CONNECTION');
  }
  const feature = content.features.find(f => f.feature_id === 'YT-03');
  if (!feature?.enabled) throw Error('YT03_DISABLED');
  // Keep URL fixed across the asynchronous admission/persist boundary. Existing
  // adapter owns subsequent document/route invalidation and retryable cleanup.
  const href = document.location.href;
  const url = new URL(href);
  if (document.defaultView?.document !== document || document.defaultView.top !== document.defaultView ||
      url.protocol !== 'https:' || !['youtube.com','www.youtube.com'].includes(url.hostname) ||
      url.port || url.username || url.password || url.pathname !== '/watch') throw Error('WATCH_DOCUMENT_REQUIRED');
  const admission = await admit(original, document);
  if (!admission || admission.original !== original || admission.document !== document ||
      admission.owner_binding_id !== original.owner_binding_id || typeof admission.isCurrent !== 'function') throw Error('WATCH_ADMISSION_REJECTED');
  const current = admission.isCurrent;
  const isCurrent = () => {
    if (document.defaultView?.document !== document || document.location.href !== href) return false;
    try { const result = current(original, document); if (result && typeof result.then === 'function') Promise.resolve(result).catch(()=>{}); return result === true; } catch { return false; }
  };
  // Final synchronous currentness check and consumer launch: no await between.
  if (!isCurrent()) throw Error('WATCH_ADMISSION_STALE');
  let adapter, observing = true, delivering = false;
  // Same-instance, local-only lifecycle controls; never a transferable grant.
  // Unsubscribe only stops delivery. Existing effects still require release.
  const control = Object.freeze({ original,
    scope: Object.freeze({ owner_binding_id: original.owner_binding_id, binding_id: admission.binding_id }),
    inspect: () => adapter.inspect(),
    stopObserving: () => { observing = false; },
    invalidate: reason => { observing = false; return adapter.invalidate(reason); },
    release: () => { observing = false; return adapter.release(); },
    ...(yt03Reservation!==undefined?{reservationSnapshot:()=>adapter.reservationSnapshot(),completeReservation:(identity,proof)=>adapter.completeReservation(identity,proof)}:{}),
  });
  adapter = new ContentSessionAdapter(document, {
    // Reuse the caller's existing document ledger when other features/owners
    // are composed. The adapter validates the exact class and document singleton.
    ledger,yt03Reservation,
    owner_binding_id: original.owner_binding_id, binding_id: admission.binding_id,
    features: [feature], isCurrent,
    onObservation: state => {
      if (!onObservation || !observing || delivering || adapter.inspect().closed) return;
      if (!isCurrent()) { observing = false; adapter.invalidate('AUTHORITY_REVOKED'); return; }
      delivering = true;
      // Existing adapter supplies an isolated clone and contains sync/async
      // callback errors. Neither callback return nor state grants permission.
      try {
        const result = onObservation(state, control);
        if (result && typeof result.then === 'function') return Promise.resolve(result).catch(error => { observing = false; throw error; });
        return result;
      } catch (error) {
        observing = false;
        throw error; // Existing adapter still counts the original failure.
      } finally {
        delivering = false;
        if (!isCurrent()) { observing = false; adapter.invalidate('AUTHORITY_REVOKED'); }
      }
    },
  });
  const initial = adapter.start();
  // Retain the actual consumer even on startup failure so cleanup is retryable.
  // Inspection remains local_only/native_verified:false, never ACK or terminal.
  return Object.freeze({ ...control, initial });
}
