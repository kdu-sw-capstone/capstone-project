import {digest} from '../a1/contract.mjs';

const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
const terminal = new Set(['ACCEPTED', 'DUPLICATE']);
const measured = new Set(['COUNTED', 'QUARANTINED']);

function storageKey(scope) {
  if (!/^[1-9][0-9]*$/.test(scope?.owner_user_id) || !uuid(scope.executor_id) ||
      !uuid(scope.owner_binding_id) || typeof scope.web_origin !== 'string') {
    throw Error('USAGE_SCOPE_UNAVAILABLE');
  }
  return 'confirmed-usage:' + JSON.stringify([scope.web_origin, scope.owner_user_id, scope.executor_id, scope.owner_binding_id]);
}

function validateReceipt(row, receipt) {
  return receipt?.item_id === row.segment.segment_id && receipt.payload_sha256 === row.segment.payload_sha256;
}

// This queue accepts sealed segments from the protected clock/capture composition.
export function createConfirmedUsageDelivery({db, isCurrent, submit, status, capacity = 256}) {
  let serial = Promise.resolve();
  function ordered(operation) {
    const next = serial.then(operation);
    serial = next.catch(() => {});
    return next;
  }

  function transaction(key, mode, change) {
    let failure;
    return db.transaction(mode, (tx, done) => {
      const store = tx.objectStore('metadata');
      const query = store.get(key);
      query.onsuccess = () => {
        try {
          const before = query.result?.rows ?? [];
          if (!Array.isArray(before)) throw Error('USAGE_OUTBOX_INVALID');
          const after = change(before);
          if (after !== before) {
            if (after.length) store.put({key, rows:after});
            else store.delete(key);
          }
          done(after);
        } catch (error) {
          failure = error;
          tx.abort();
        }
      };
    }).catch(error => { throw failure ?? error; });
  }

  function assertCurrent(scope) {
    const current = isCurrent(scope);
    if (current && typeof current.then === 'function') Promise.resolve(current).catch(() => {});
    if (current !== true) throw Error('USAGE_SCOPE_CHANGED');
  }

  async function enqueue(scope, segments) {
    const key = storageKey(scope);
    assertCurrent(scope);
    const list = structuredClone(segments);
    if (!Array.isArray(list) || list.length > 100) throw Error('USAGE_CAPTURE_INVALID');
    for (const segment of list) {
      const {payload_sha256,...payload} = segment;
      if (!uuid(segment.segment_id) || segment.executor_id !== scope.executor_id ||
          segment.owner_binding_id !== scope.owner_binding_id || !segment.clock ||
          await digest(payload) !== payload_sha256) throw Error('USAGE_CAPTURE_INVALID');
    }
    return ordered(() => transaction(key, 'readwrite', before => {
      assertCurrent(scope);
      const next = [...before];
      for (const segment of list) {
        const original = next.find(row => row.segment.segment_id === segment.segment_id);
        if (original && original.segment.payload_sha256 !== segment.payload_sha256) throw Error('USAGE_CAPTURE_CONFLICT');
        if (!original) next.push({batch_id:crypto.randomUUID(), segment, attempted:false});
      }
      if (next.length > capacity) throw Error('USAGE_OUTBOX_FULL');
      return next.length === before.length ? before : next;
    }));
  }

  function flush(scope) {
    return ordered(async () => {
      const key = storageKey(scope);
      assertCurrent(scope);
      const queued = await transaction(key, 'readonly', rows => rows);
      for (const row of queued) {
        assertCurrent(scope);
        let receipt;
        if (row.attempted) {
          const reply = await status(scope, {item_ids:[row.segment.segment_id]});
          assertCurrent(scope);
          if (!Array.isArray(reply?.items) || reply.items.length > 1) throw Error('USAGE_RECEIPT_INVALID');
          [receipt] = reply.items;
          if (receipt && !validateReceipt(row, receipt)) throw Error('USAGE_RECEIPT_INVALID');
        }
        if (!terminal.has(receipt?.status)) {
          await transaction(key, 'readwrite', before => {
            assertCurrent(scope);
            return before.map(item => item.batch_id === row.batch_id ? {...item, attempted:true} : item);
          });
          assertCurrent(scope);
          const reply = await submit(scope, {
            stream:'RUNTIME_USAGE', schema_version:'AMVP_BROWSER_USAGE_2',
            batch_id:row.batch_id, executor_id:scope.executor_id, segments:[row.segment]
          });
          assertCurrent(scope);
          if (reply?.batch_id !== row.batch_id || !Array.isArray(reply.items) || reply.items.length !== 1 ||
              !validateReceipt(row, reply.items[0])) throw Error('USAGE_RECEIPT_INVALID');
          [receipt] = reply.items;
        }
        if (!terminal.has(receipt.status) || !measured.has(receipt.measurement_state) ||
            receipt.error_code !== null) return receipt;
        await transaction(key, 'readwrite', before => {
          assertCurrent(scope);
          return before.filter(item => item.batch_id !== row.batch_id);
        });
      }
      return null;
    });
  }
  return Object.freeze({enqueue,flush});
}
