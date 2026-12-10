import {createConfirmedUsageDelivery} from '../src/confirmed-usage-delivery.js';
import {AdditionalObservationJournal} from '../src/additional-observation-journal.js';
import {AdditionalTimeRuntime} from '../src/additional-time-runtime.js';
import {createMemberDB} from '../member-a1/db.mjs';

export function createConfirmedUsageRuntime({chrome, indexedDB, source, auth}) {
  const delivery = createConfirmedUsageDelivery({
    db:createMemberDB(indexedDB,'focurve-confirmed-usage'),
    isCurrent:scope=>source.isCurrent(scope),
    submit:(scope,batch)=>auth.browserSubmitConfirmedUsage(scope,batch),
    status:(scope,query)=>auth.browserConfirmedUsageStatus(scope,query)
  });
  let active = null, running = null, desired = null, dirty = false;

  async function synchronize(owner) {
    const scope = owner ? await source.currentScope(owner) : null;
    const valid = scope && scope.web_origin === owner.web_origin && scope.owner_user_id === owner.owner_user_id &&
      scope.executor_id === owner.executor_id && source.isCurrent(scope) === true;
    const key = valid ? JSON.stringify([scope.web_origin,scope.owner_binding_id,scope.executor_id,scope.boot_id]) : null;
    if (active && active.key !== key) {
      const retiring = active;
      await retiring.runtime.stop();
      active = null;
    }
    if (!key) return;
    if (!active) {
      const journal = new AdditionalObservationJournal(createMemberDB(indexedDB,'focurve-usage-observations:'+key));
      const runtime = new AdditionalTimeRuntime({
        journal, browser:{tabs:chrome.tabs,windows:chrome.windows,idle:chrome.idle,permissions:chrome.permissions}
      });
      await runtime.start({bootId:scope.boot_id,executorId:scope.executor_id,ownerBindingId:scope.owner_binding_id});
      active = {key,journal,runtime};
    }
    // The protected producer can advance its source cursor only after durable enqueue.
    await active.runtime.flush();
    const segments = await source.sealAvailable(scope,active.journal);
    if (segments?.length) {
      await delivery.enqueue(scope,segments);
      await source.confirmQueued(scope,segments);
    }
    await delivery.flush(scope);
  }

  function tick(owner) {
    desired = owner;
    dirty = true;
    if (!running) {
      running = (async () => {
        while (dirty) {
          dirty = false;
          await synchronize(desired);
        }
      })().finally(() => { running = null; });
    }
    return running;
  }
  return Object.freeze({tick});
}
