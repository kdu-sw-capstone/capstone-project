/* A Chrome session keeps a clock across extension worker restarts. */
(() => {
  'use strict';
  const key = 'focurve-coordinated-clock-v1';
  const clockId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
  const maxWallDriftMs = 250;

  function create(storage, perf = performance, wallNow = Date.now, newId = () => crypto.randomUUID()) {
    const fallbackId = newId();
    let anchor;
    let lastMonotonic;
    let unavailable = !storage;
    let sampled = Promise.resolve();

    const fallback = () => ({
      boot_id: fallbackId,
      observed_at: new Date(wallNow()).toISOString(),
      mono_ms: Math.floor(perf.now())
    });

    async function readClock() {
      if (unavailable) return fallback();

      try {
        if (anchor === undefined) anchor = (await storage.get(key))[key] ?? null;

        // Translate this worker's origin into the shared Chrome monotonic
        // timeline before comparing it with the saved browser-session anchor.
        const monotonic = Math.floor(perf.timeOrigin + perf.now());
        const wall = wallNow();
        if (!Number.isSafeInteger(monotonic) || !Number.isSafeInteger(wall)) throw Error('FOCUS_CLOCK_UNCONFIRMED');

        const elapsed = monotonic - anchor?.monotonic;
        const valid = clockId.test(anchor?.id ?? '') && Number.isSafeInteger(anchor.monotonic) &&
          Number.isSafeInteger(anchor.wall) && elapsed >= 0 &&
          (lastMonotonic === undefined || lastMonotonic <= monotonic) &&
          Math.abs(wall - (anchor.wall + elapsed)) <= maxWallDriftMs;
        if (!valid) {
          const next = {id: newId(), monotonic, wall};
          await storage.set({[key]: next});
          anchor = next;
        }

        lastMonotonic = monotonic;
        const confirmed = monotonic - anchor.monotonic;
        return {
          boot_id: anchor.id,
          observed_at: new Date(anchor.wall + confirmed).toISOString(),
          mono_ms: confirmed
        };
      } catch {
        // A missing session store must never make two worker lifetimes look
        // like one clock. Preserve the existing worker-local behavior.
        unavailable = true;
        return fallback();
      }
    }

    return () => {
      const next = sampled.then(readClock);
      sampled = next.catch(() => {});
      return next;
    };
  }

  globalThis.FocurveFocusSessionClock = Object.freeze({create});
})();

