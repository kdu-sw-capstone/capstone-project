import {quotaPolicies} from '../src/site-quota-ledger.js';

export function createBrowserReservationUsage({chrome,auth,now=Date.now}) {
  const storage = chrome.storage.session;
  const key = 'focurve-reservation-usage-queue';
  const alarm = 'focurve-reservation-usage-delivery';
  let mutations = Promise.resolve();
  let uploading = false;
  let again = false;

  function edit(update) {
    const job = mutations.then(async () => {
      const stored = (await storage.get(key))[key] ?? [];
      const fresh = stored.filter(row => now() - row.sample.start_ms <= 115000);
      const next = update(fresh);
      if (next.length !== stored.length || next.some((row,index) => row !== stored[index]))
        await storage.set({[key]:next});
      return next;
    });
    mutations = job.catch(() => {});
    return job;
  }

  async function flush() {
    if (uploading) { again = true; return; }
    uploading = true;
    try {
      do {
        again = false;
        const owner = await auth.browserStatus();
        if (owner.phase !== 'LINKED' || !owner.account_only || owner.error) return;
        const rows = await edit(items => items.filter(row => row.executor === owner.executor_id &&
          row.ownerUserId === owner.owner_user_id && row.webOrigin === owner.web_origin));
        for (const row of rows) {
          try {
            const receipt = await auth.browserRecordReservationUsage(owner,row.policy,row.sample);
            if (receipt?.sample_id !== row.sample.sample_id || receipt.stored !== true) return;
          } catch (error) {
            if (!Number.isInteger(error.status) || ![404,409,422].includes(error.status)) return;
          }
          await edit(items => items.filter(item => item.sample.sample_id !== row.sample.sample_id));
        }
      } while (again);
    } finally {
      uploading = false;
    }
  }

  async function observe(owner,pack,host,start,end,isCurrent) {
    if (!isCurrent() || owner.executor_id !== pack.executor_id || !owner.owner_user_id ||
        !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start || end-start > 40000) return;
    const records = quotaPolicies(pack,host).filter(policy => policy.quota_schedule == null)
      .map(policy => ({
        executor:owner.executor_id,ownerUserId:owner.owner_user_id,webOrigin:owner.web_origin,
        policy:policy.policy_id,sample:{sample_id:crypto.randomUUID(),package_id:pack.package_id,
          host,start_ms:start,end_ms:end}
      }));
    if (!records.length) return;
    await edit(pending => isCurrent() ? [...pending,...records].slice(-256) : pending);
    if (isCurrent()) void flush().catch(() => {});
  }

  chrome.alarms.onAlarm.addListener(event => {
    if (event.name === alarm) void flush().catch(() => {});
  });
  void Promise.resolve(chrome.alarms.create(alarm,{periodInMinutes:0.5})).then(flush).catch(() => {});

  return Object.freeze({observe});
}
