import { AdditionalForegroundObserver } from './additional-foreground-observer.js';
import { AdditionalBudgetLedger, ProtectedOpeningSource } from './additional-budget-ledger.js';
import { calculateConservativeBudget } from './additional-conservative-budget.js';

/** Internal staging runtime: OBSERVING means observations are being saved, not
 * trusted measurement, confirmed usage, or an applied quota restriction.
 */
export class AdditionalTimeRuntime {
  constructor({ journal, browser, onStatus = () => {}, now, maxPending = 128, budgetComposition = null,
    createObserver = options => new AdditionalForegroundObserver(options) }) {
    if (!Number.isSafeInteger(maxPending) || maxPending < 1) throw Error('INVALID_QUEUE_CAPACITY');
    this.journal = journal;
    this.maxPending = maxPending;
    this.onStatus = onStatus;
    this.state = 'STOPPED';
    this.queue = [];
    this.failure = null;
    this.generation = 0;
    this.draining = null;
    this.starting = false;
    this.budgetComposition = budgetComposition;
    this.budgetProjection = null;
    this.observer = createObserver({ ...browser, now, onBoundary: b => this.capture(b) });
  }
  status(state) {
    // A retired observer is not ongoing collection or proof of completed stop.
    // Keep final queue/cleanup confirmation on the existing explicit stop path.
    if (state === 'OBSERVING' && this.observer.running === false) state = this.failure ? 'FAILED' : 'STOPPING';
    this.state = state;
    let budget = null;const b = this.budgetProjection;
    try {
      if(b&&b.generation===this.generation&&this.budgetComposition===b.supplied&&b.supplied.ledger===b.ledger
        &&b.ledger.source===b.source&&b.ledger.scope===b.scope){
        const current=b.source.isCurrent(b.context);
        if(current&&typeof current.then==='function')Promise.resolve(current).catch(()=>{});
        if(current===true)budget=structuredClone(b.value);
      }
    } catch { /* Missing currentness can only remove a budget projection. */ }
    if(!budget)this.budgetProjection=null;
    this.onStatus(Object.freeze({ state, pending: this.queue.length,
      measurementQuality: 'UNKNOWN', requiresLimitedSiteHold: true,
      budget,
      failure: this.failure?.message ?? null }));
  }
  fail(error) {
    if (this.failure) return;
    this.failure = error instanceof Error ? error : Error('CAPTURE_FAILED');
    // Notification failure cannot cancel owned cleanup or replace the first error.
    try { this.status('FAILED'); } catch { /* Original failure remains latched. */ }
    // FAILED prevents the observer's STOP boundary from recursively queuing work.
    // Cleanup failure must not replace the first capture/storage failure.
    // The observer retains unresolved owned listener identities for stop retry.
    try { this.observer.stop(); } catch { /* Runtime remains FAILED. */ }
  }
  capture(boundary) {
    if (!['STARTING','OBSERVING','STOPPING'].includes(this.state) || this.failure) return;
    try {
      if (this.queue.length >= this.maxPending) throw Error('OBSERVATION_QUEUE_EXHAUSTED');
      this.queue.push({ id: crypto.randomUUID(), epoch: this.epoch, boundary: structuredClone(boundary) });
      this.drain();
    } catch (error) { this.fail(error); }
  }
  drain() {
    if (this.draining || this.failure) return;
    this.draining = this.runQueue().finally(() => {
      this.draining = null;
      if (this.queue.length && !this.failure) this.drain();
    });
  }
  async runQueue() {
    while (this.queue.length && !this.failure) {
      const item = this.queue[0];
      try {
        await this.journal.append(item.epoch, item.id, item.boundary);
        // Remove only after durable append succeeds, even if stop/failure raced it.
        this.queue.shift();
      } catch (error) {
        try {
          // A lost commit response is recoverable only when the original is
          // already durable. Never retry an absent capture as a new write.
          const stored = await this.journal.recover();
          if (stored.epoch !== item.epoch || !stored.captures.some(row => row.id === item.id && row.epoch === item.epoch)) throw error;
          // Existing duplicate append verifies the immutable boundary and
          // rechecks the current epoch in its readonly transaction.
          await this.journal.append(item.epoch, item.id, item.boundary);
          this.queue.shift();
        } catch { this.fail(error); }
      }
    }
  }
  async flush() {
    while (this.draining) await this.draining;
    if (this.failure) throw this.failure;
  }
  async start(context) {
    if (this.state !== 'STOPPED' || this.failure || this.starting) throw Error('RUNTIME_NOT_STOPPED');
    this.starting = true;
    this.budgetProjection = null;
    const generation = ++this.generation;
    try {
      this.status('STARTING');
      const captured=structuredClone(context);
      const epoch = await this.journal.start(captured);
      if (generation !== this.generation) return;
      this.epoch = epoch;
      if(this.budgetComposition!==null){
        // Explicit internal supplied composition only, never a JSON budget or a
        // new factory. No registration, collector, clock or policy effect here.
        const supplied=this.budgetComposition,ledger=supplied?.ledger,source=ledger?.source,scope=ledger?.scope;
        if(!(ledger instanceof AdditionalBudgetLedger)||!(source instanceof ProtectedOpeningSource))throw Error('BUDGET_COMPOSITION_UNVERIFIED');
        if(scope.owner_binding_id!==captured.ownerBindingId||scope.executor_id!==captured.executorId)throw Error('BUDGET_SCOPE_MISMATCH');
        const qualified=source.capture(scope);
        const read=await ledger.read();if(generation!==this.generation)return;if(this.failure)throw this.failure;
        const snapshot=await ledger.snapshot();if(generation!==this.generation)return;if(this.failure)throw this.failure;
        if(!snapshot||snapshot.opening.opening_id!==read.opening_id)throw Error('BUDGET_SCOPE_MISMATCH');
        if(await source.verify('opening',structuredClone(snapshot.opening),scope,qualified)!==true)throw Error('BUDGET_ORIGINAL_UNVERIFIED');
        if(generation!==this.generation)return;if(this.failure)throw this.failure;
        if(this.budgetComposition!==supplied||supplied.ledger!==ledger||ledger.source!==source||ledger.scope!==scope||source.isCurrent(qualified)!==true)throw Error('BUDGET_COMPOSITION_NOT_CURRENT');
        // The stored budget is not evidence for this raw collector's boot/tail.
        // Keep every unmeasured/restart obligation UNKNOWN; reuse C05 with a gap
        // rather than treating missing segments as zero or clearing the HOLD.
        const conservative=calculateConservativeBudget({limitMs:snapshot.opening.budget.limitMs,debitMs:read.debitMs,provisionalMs:read.provisionalMs,hasUnconfirmedGap:true});
        this.budgetProjection={supplied,ledger,source,scope,context:qualified,generation,value:{...conservative,scope:structuredClone(scope),opening_id:read.opening_id,carryDebitMs:read.carryDebitMs,debitMs:read.debitMs,provisionalMs:read.provisionalMs,recordCount:read.recordCount}};
      }
      await this.observer.start();
      if (generation !== this.generation) return;
      await this.flush();
      // The observer retains UNKNOWN failure originals but may stop internally.
      // Persist that boundary before rejecting a startup that is not observing.
      if (generation === this.generation && this.observer.running === false) throw Error('OBSERVATION_START_FAILED');
      if (generation === this.generation && !this.failure) this.status('OBSERVING');
    } catch (error) {
      if (generation === this.generation) this.fail(error);
      throw this.failure??error;
    } finally { this.starting = false; }
  }
  async stop() {
    ++this.generation;
    let cleanupError;
    try { if (!this.failure) this.status('STOPPING'); }
    catch (error) { cleanupError = error instanceof Error ? error : new Error('STATUS_DELIVERY_FAILED', { cause: error }); }
    try { this.observer.stop(); } catch (error) { cleanupError ??= error instanceof Error ? error : new Error('OBSERVATION_CLEANUP_FAILED', { cause: error }); }
    // A cleanup exception does not cancel durability of already accepted raws.
    try { await this.flush(); } catch (error) { throw this.failure ?? error; }
    if (cleanupError) { this.fail(cleanupError); throw this.failure; }
    try { this.status('STOPPED'); }
    catch (error) { this.fail(error); throw this.failure; }
  }
}
