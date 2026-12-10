(() => {
  const alarm = 'focurve-foreground-site-usage';
  const outboxKey = 'focurve-foreground-usage-outbox';
  const retryWindow = 115000;
  let previous = null;
  let sampling = false;
  let resample = false;
  let contextVersion = 0;
  let catalogue = null;
  let pendingStart = null;
  let pendingWitness = null;
  let journal = Promise.resolve();
  let draining = false;
  let drainAgain = false;

  const scopeOf = status => status?.phase === 'LINKED' && status.account_only && !status.error
    ? JSON.stringify([status.web_origin, status.owner_user_id, status.executor_id]) : null;
  const transient = error => error?.message === 'AUTH_RESPONSE_UNCONFIRMED' || error?.status >= 500 || error?.status === 429;

  function editPending(edit) {
    const result = journal.then(async () => {
      const stored = (await chrome.storage.session.get(outboxKey))[outboxKey];
      const rows = (Array.isArray(stored) ? stored : []).filter(row => row?.sample && row.sample.start_ms >= Date.now() - retryWindow);
      const next = edit(rows);
      const unchanged = Array.isArray(stored)
        ? stored.length === next.length && next.every((row,index) => row === stored[index])
        : next.length === 0;
      if (!unchanged) await chrome.storage.session.set({[outboxKey]:next});
      return next;
    });
    journal = result.catch(() => {});
    return result;
  }

  async function flush() {
    if (draining) { drainAgain = true; return; }
    draining = true;
    try {
      do {
        drainAgain = false;
        const auth = globalThis.__memberIntegration?.auth;
        const status = await auth?.status();
        const scope = scopeOf(status);
        if (!scope) return;
        const rows = await editPending(rows => rows.filter(row => row.scope === scope));
        const owner = {owner_user_id:status.owner_user_id, executor_id:status.executor_id};
        for (const {sample} of rows) {
          try {
            try {
              await auth.browserRecordForegroundUsage(owner, sample);
            } catch (error) {
              if (error?.message !== 'AUTH_RESPONSE_UNCONFIRMED') throw error;
              await auth.browserRecordForegroundUsage(owner, sample);
            }
          } catch (error) {
            if (transient(error)) return;
          }
          await editPending(rows => rows.filter(row => row.sample.sample_id !== sample.sample_id));
        }
      } while (drainAgain);
    } finally {
      draining = false;
    }
  }

  async function submit(before, end, endMono) {
    const elapsed = end - before.now;
    if (elapsed <= 0 || elapsed > 40000 ||
        Math.abs(elapsed - (endMono - before.mono)) > 750) return;
    if(before.quota)void before.quota(before.now,end,before.tabId).catch(()=>{});
    if(!before.collectStatistics)return;
    // A delayed alarm can exceed a single server sample's 25-second limit.
    const firstEnd = elapsed > 25000 ? before.now + Math.floor(elapsed / 2) : end;
    const rows = [];
    for (let start = before.now, stop = firstEnd; start < end; start = stop, stop = end) {
      const sample = {
        sample_id: crypto.randomUUID(), host: before.host, site_id: before.siteId,
        start_ms: start, end_ms: stop
      };
      rows.push({scope:before.scope, sample});
    }
    await editPending(pending => [...pending, ...rows]);
    void flush().catch(() => {});
  }

  // A late collection lookup can qualify statistics only. Quota is submitted
  // at the tab boundary using authority captured when the tab was observed.
  async function submitEndedWitness(witness, siteId, collectStatistics) {
    if (!witness?.end || witness.cancelled || !collectStatistics) return;
    const status = await globalThis.__memberIntegration?.auth?.status();
    if (witness.cancelled || scopeOf(status) !== witness.scope) return;
    await submit({...witness, siteId, collectStatistics:true, quota:null}, witness.end.now, witness.end.mono);
  }

  async function sample() {
    if (sampling) return;
    sampling = true;
    const version = contextVersion;
    let witness = null;
    try {
      const auth = globalThis.__memberIntegration?.auth;
      const status = await auth?.status();
      const window = await chrome.windows.getLastFocused();
      const [tab] = window?.focused ? await chrome.tabs.query({active:true, windowId:window.id}) : [];
      const now = Date.now(), mono = performance.now();
      if (version !== contextVersion) return;
      const boundary = pendingStart;
      pendingStart = null;
      if (status?.phase !== 'LINKED' || !status.account_only || status.error || !tab?.url || tab.incognito) {
        previous = null;
        return;
      }
      const url = new URL(tab.url);
      if (!['http:', 'https:'].includes(url.protocol)) {
        previous = null;
        return;
      }
      const owner = {owner_user_id:status.owner_user_id, executor_id:status.executor_id};
      const scope = scopeOf(status);
      const host = url.hostname.toLowerCase().replace(/\.$/, '');
      const quota = globalThis.FocurveAlwaysSites?.captureQuota(status.executor_id,host);
      if (catalogue?.scope !== scope || catalogue.expires <= now) {
        if (!previous) {
          witness = {scope, host, now, mono, tabId:tab.id, windowId:window.id, url:tab.url, quota, collectStatistics:false};
          pendingWitness = witness;
        }
        const collection = await auth.browserForegroundUsageCollection(owner);
        const enabled = collection?.enabled === true;
        const allSites = enabled && collection.all_sites === true;
        const result = enabled && !allSites ? await auth.browserSiteCatalogue(owner) : null;
        catalogue = {scope, enabled, allSites, sites:result?.sites??[], expires:now+15000};
      }
      if (version !== contextVersion && !witness?.end) return;
      const site = catalogue.allSites ? null : FocurveHostPolicy.select(catalogue.sites, tab.url);
      const collectStatistics=catalogue.enabled&&(catalogue.allSites||!!site);
      if (version !== contextVersion) {
        await submitEndedWitness(witness, site?.site_id??null, collectStatistics);
        return;
      }
      if (!collectStatistics&&!quota) { previous = null; return; }
      const key = JSON.stringify([scope, tab.id, host, site?.site_id??null, site?.version??null]);
      const before = previous;
      const startsAtEvent = boundary && now>=boundary.now && now-boundary.now<=40000 &&
        (boundary.scope===undefined||boundary.scope===scope) &&
        (boundary.tabId===undefined||boundary.tabId===tab.id) &&
        (boundary.windowId===undefined||boundary.windowId===window.id) &&
        (boundary.url===undefined||boundary.url===tab.url);
      previous = {
        key, now: startsAtEvent ? boundary.now : now, mono: startsAtEvent ? boundary.mono : mono,
        scope, host, siteId:site?.site_id??null, tabId:tab.id, collectStatistics, quota
      };
      if (before?.key === key) await submit(before, now, mono);
    } catch {
      previous = null;
      catalogue = null;
    } finally {
      if (pendingWitness === witness) pendingWitness = null;
      sampling = false;
      if (resample) {
        resample = false;
        void sample();
      }
    }
  }
  const invalidate = (next, endsWitness = false) => {
    const now = Date.now(), mono = performance.now();
    const before = previous;
    const witness = pendingWitness;
    if (witness && endsWitness && !witness.end) {
      witness.end = {now, mono};
      if (!witness.cancelled && witness.quota) void submit(witness, now, mono).catch(() => {});
    }
    previous = null;
    pendingStart = next ? { ...next, now, mono } : null;
    ++contextVersion;
    if (before) void submit(before, now, mono).catch(() => {});
    if (sampling) resample = true;
    else void sample();
  };
  globalThis.FocurveForegroundUsage = Object.freeze({
    connected(owner) {
      const scope = scopeOf(owner);
      if (pendingWitness && pendingWitness.scope !== scope) pendingWitness.cancelled = true;
      if (scope && previous?.scope !== scope) invalidate({scope});
    }
  });
  chrome.tabs.onActivated.addListener(({tabId,windowId}) => {
    const endsWitness = pendingWitness?.windowId === windowId && pendingWitness.tabId !== tabId;
    invalidate({tabId,windowId}, endsWitness);
  });
  chrome.tabs.onUpdated.addListener((id,change,tab) => {
    if (!tab.active || !change.url) return;
    const endsWitness = pendingWitness?.tabId === id && pendingWitness.url !== change.url;
    invalidate({tabId:id,windowId:tab.windowId,url:change.url}, endsWitness);
  });
  chrome.tabs.onRemoved.addListener(id => {
    const trackedTab = previous?.tabId ?? pendingWitness?.tabId;
    if (trackedTab === id || trackedTab === undefined && sampling) invalidate(null, pendingWitness?.tabId === id);
  });
  chrome.windows.onFocusChanged.addListener(windowId => {
    const endsWitness = pendingWitness && pendingWitness.windowId !== windowId;
    invalidate(windowId>=0 ? {windowId} : null, endsWitness);
  });
  function tick() {
    void sample();
    void flush().catch(() => {});
  }
  chrome.alarms.onAlarm.addListener(event => { if (event.name === alarm) tick(); });
  void chrome.alarms.create(alarm,{periodInMinutes:.5});
  setInterval(tick,5000);
  tick();
})();

