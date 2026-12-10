// Inactive lifecycle connection only. No browser discovery, transport, DOM or policy writes.
// The exact reviewed observer and an official same-document first-exposure source
// must be supplied. A missing source is a refusal, never an inferred success.
export function connectIdentity({document, observeIdentity, confirmBaseline, subscribeFirstExposure, saveOnce}) {
  if (!document || typeof observeIdentity !== 'function' || typeof confirmBaseline !== 'function' ||
      typeof subscribeFirstExposure !== 'function' || typeof saveOnce !== 'function') throw Error('CONNECTION_INPUT_MISSING');
  const baseline = confirmBaseline(document);
  if (baseline?.document !== document || baseline?.restricted !== true || typeof baseline?.evidenceId !== 'string' || !baseline.evidenceId) throw Error('BASELINE_CONFIRMATION_REQUIRED');
  let observer, unsubscribe, sourceRetryCleanup, stopResult, pending = false, setupFailed = false, finishPromise;
  let resolveDone; const done = new Promise(resolve => {resolveDone = resolve;});
  const isAsync = value => {
    if (typeof value?.then !== 'function') return false;
    // Only synchronous detach is supported. Never discard an unresolved cleanup
    // handle or allow an unsupported rejected Promise to escape as unhandled.
    Promise.resolve(value).catch(() => {}); return true;
  };
  function detachSignal() {
    if (unsubscribe) { try { if(isAsync(unsubscribe())) pending=true; else unsubscribe=null; } catch { pending = true; } }
    if (sourceRetryCleanup) {try {const state=sourceRetryCleanup(); if(!isAsync(state)&&state?.cleanupPending===false) sourceRetryCleanup=null; else pending=true;} catch {pending=true;}}
  }
  function cleanup() {
    pending = false; detachSignal();
    if (observer) {try {stopResult = observer.stop(); pending ||= stopResult.cleanupPending === true;} catch {pending = true;}}
    return {cleanupPending: pending, observer: stopResult ?? null};
  }
  function finish(signal) {
    if (finishPromise) return finishPromise;
    // Scheduling a microtask also handles a source that signals during registration.
    finishPromise = Promise.resolve().then(async () => {
      if (setupFailed) {const result = {storage:'NOT_ATTEMPTED',status:'SETUP_FAILED'}; resolveDone(result); return result;}
      const matching = signal?.document === document && signal?.kind === 'FIRST_EXPOSURE';
      const cleaned = cleanup();
      // Materialize one immutable JSON result before asynchronous storage.
      const receipt = JSON.parse(JSON.stringify({contract:'FOCURVE_IDENTITY_STOP_RESULT_1',
        status: !cleaned.observer ? 'OBSERVER_STOP_UNCONFIRMED' : matching ? 'STOPPED_AT_SUPPLIED_FIRST_EXPOSURE' : 'STOP_SIGNAL_UNCONFIRMED',
        baselineEvidenceId: baseline.evidenceId, signalAt: Number.isFinite(signal?.at) ? signal.at : null,
        cleanupPending: cleaned.cleanupPending, result: cleaned.observer}));
      let storage = 'SAVED';
      try {await saveOnce(receipt);} catch {storage = 'SAVE_FAILED';}
      const result = {storage, receipt}; resolveDone(result); return result;
    }).catch(() => {const result = {storage:'NOT_ATTEMPTED',status:'RESULT_MATERIALIZATION_FAILED',cleanupPending:true}; resolveDone(result); return result;});
    return finishPromise;
  }
  try {
    observer = observeIdentity(document);
    unsubscribe = subscribeFirstExposure(document, finish);
    if (typeof unsubscribe !== 'function') throw Error('STOP_SOURCE_CLEANUP_REQUIRED');
  } catch (error) {
    setupFailed = true;
    if (!observer && typeof error?.retryCleanup === 'function') observer = {stop:error.retryCleanup};
    else if (observer && typeof error?.retryCleanup === 'function') sourceRetryCleanup = error.retryCleanup;
    // Do not leave a scheduled finish writing a success-shaped receipt after setup failure.
    const state = cleanup();
    if (state.cleanupPending) {const failure = new Error('CONNECTION_SETUP_CLEANUP_PENDING', {cause:error}); failure.retryCleanup = cleanup; throw failure;}
    throw error;
  }
  return Object.freeze({done, stop:finish, retryCleanup:cleanup});
}
