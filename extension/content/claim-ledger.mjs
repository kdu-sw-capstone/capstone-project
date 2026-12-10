// Document-local effect primitive. The verified caller owns policy selection,
// durable intent/receipt, native binding, and the Core wire evidence envelope.
// Sharing this ledger is required when independent options own the same node.
export class ClaimLedger {
  #document;
  #entries = new Map();
  #open = true;
  #busy = false;
  #hidePlans = new WeakMap();
  #appliedHidePlans = new WeakMap();
  #filterPlans = new WeakMap();
  #appliedFilterPlans = new WeakMap();
  #concealPlans = new WeakMap();
  #appliedConcealPlans = new WeakMap();

  constructor(document) { this.#document = document; }

  // A lifecycle invalidation never grants a new document authority. Cleanup of
  // this exact document remains possible after new effects have been closed.
  suspend() { this.#open = false; }

  hide(claim, element, canApply = () => true) { return this.#acquire(claim, element, ['display', 'inert'], canApply); }
  conceal(claim, element, canApply = () => true) { return this.#acquire(claim, element, ['opacity', 'inert'], canApply); }
  grayscale(claim, element, canApply = () => true) { return this.#acquire(claim, element, ['filter'], canApply); }

  #hideState(element) {
    return ['display','inert'].map(property=>{
      const current=this.#read(element,property),entry=this.#entries.get(element)?.get(property);
      const restore=entry&&(!entry.written||entry.pending||this.#equal(current,entry.written))?entry.original:current;
      return {property,current,restore,target:this.#restricted(property,restore),
        entry:entry?{original:entry.original,written:entry.written,pending:entry.pending??null,claims:[...entry.claims].sort()}:null};
    });
  }
  // Read-only local plan, not a durable reservation or authority proof. Do not
  // expose Element references to a persistence callback.
  planHide(claim,element) {
    if(typeof claim!=='string'||!claim||claim.length>256)throw Error('INVALID_CLAIM_ID');
    if(!this.#open||this.#busy||element?.ownerDocument!==this.#document||!element.isConnected)throw Error('HIDE_PLAN_UNAVAILABLE');
    const state=this.#hideState(element);
    if(state.some(p=>p.entry?.pending))throw Error('HIDE_PLAN_UNAVAILABLE');
    const plan={plan_id:crypto.randomUUID(),claim,properties:state.map(({property,current,restore,target})=>({property,current:{...current},restore:{...restore},target:{...target}}))};
    plan.properties.forEach(p=>{Object.freeze(p.current);Object.freeze(p.restore);Object.freeze(p.target);Object.freeze(p);});
    Object.freeze(plan.properties);Object.freeze(plan);
    this.#hidePlans.set(plan,{element,claim,state:JSON.stringify(state)});return plan;
  }
  applyHidePlan(plan,element,canApply) {
    const saved=this.#hidePlans.get(plan);this.#hidePlans.delete(plan);
    if(!saved||saved.element!==element||!this.#open||this.#busy||element?.ownerDocument!==this.#document||!element.isConnected
      ||JSON.stringify(this.#hideState(element))!==saved.state)return null;
    // Consuming a plan never supplies authority. A caller callback can reenter
    // or edit the target: reject that change rather than adopt it under an old
    // reserved preimage. Apply/release primitives and their busy lock stay intact.
    if(typeof canApply!=='function')return false;
    const current=()=>{
      const before=JSON.stringify(this.#hideState(element));
      let verdict;try{verdict=canApply();}catch{return false;}
      if(verdict!==true){
        // Async input is never permission. Observe only its rejection; do not
        // await, retry the callback, or apply on a late true/duplicate settle.
        try{if(verdict&&typeof verdict.then==='function')Promise.resolve(verdict).then(()=>{},()=>{});}catch{}
        return false;
      }
      return before===JSON.stringify(this.#hideState(element));
    };
    if(!current()||JSON.stringify(this.#hideState(element))!==saved.state)return false;
    const verified=this.hide(saved.claim,element,current);
    if(verified)this.#appliedHidePlans.set(plan,{element,state:JSON.stringify(this.#hideState(element))});
    return verified;
  }
  isHiddenBy(claim,element,plan) {
    if(element?.ownerDocument!==this.#document)return false;
    if(plan){const applied=this.#appliedHidePlans.get(plan);
      if(!applied||applied.element!==element||applied.state!==JSON.stringify(this.#hideState(element)))return false;}
    return ['display','inert'].every(property=>{const entry=this.#entries.get(element)?.get(property);
      return entry?.claims.has(claim)&&!entry.pending&&entry.written&&this.#equal(this.#read(element,property),entry.written);})
      &&this.#document.defaultView.getComputedStyle(element).display==='none'&&element.inert===true;
  }

  // Filter plans have their own local identity and registry; never reuse a
  // hide plan or an issued Core plan_id. No Element/foreign-owner IDs leave here.
  #filterState(element) {
    const current=this.#read(element,'filter'),entry=this.#entries.get(element)?.get('filter');
    const changed=entry?.written&&!entry.pending&&!this.#equal(current,entry.written);
    const restore=entry&&!changed?entry.original:current;
    const computed=this.#document.defaultView.getComputedStyle(element).filter;
    const base=entry&&!changed&&entry.filterBase!==undefined?entry.filterBase:computed;
    if(typeof computed!=='string'||!computed||typeof base!=='string')throw Error('FILTER_STATE_UNAVAILABLE');
    return {current,restore,target:this.#restricted('filter',restore,base),computed,
      entry:entry?{original:entry.original,written:entry.written,pending:entry.pending??null,claims:[...entry.claims].sort()}:null};
  }
  planGrayscale(claim,element) {
    if(typeof claim!=='string'||!claim||claim.length>256)throw Error('INVALID_CLAIM_ID');
    if(!this.#open||this.#busy||element?.ownerDocument!==this.#document||!element.isConnected)throw Error('FILTER_PLAN_UNAVAILABLE');
    const state=this.#filterState(element);if(state.entry?.pending)throw Error('FILTER_PLAN_UNAVAILABLE');
    const plan={local_plan_id:crypto.randomUUID(),claim,properties:[{property:'filter',current:{...state.current},restore:{...state.restore},target:{...state.target},computed:state.computed}]};
    for(const p of plan.properties){Object.freeze(p.current);Object.freeze(p.restore);Object.freeze(p.target);Object.freeze(p);}Object.freeze(plan.properties);Object.freeze(plan);
    this.#filterPlans.set(plan,{element,claim,state:JSON.stringify(state)});return plan;
  }
  applyGrayscalePlan(plan,element,canApply) {
    const saved=this.#filterPlans.get(plan);this.#filterPlans.delete(plan);
    if(!saved||saved.element!==element||!this.#open||this.#busy||element?.ownerDocument!==this.#document||!element.isConnected
      ||JSON.stringify(this.#filterState(element))!==saved.state)return null;
    const current=()=>{
      const before=JSON.stringify(this.#filterState(element));let verdict;
      try{verdict=canApply?.();if(verdict&&typeof verdict.then==='function')Promise.resolve(verdict).catch(()=>{});}catch{return false;}
      return verdict===true&&before===JSON.stringify(this.#filterState(element));
    };
    if(!current()||JSON.stringify(this.#filterState(element))!==saved.state)return false;
    const verified=this.grayscale(saved.claim,element,current);
    if(verified)this.#appliedFilterPlans.set(plan,{element,state:JSON.stringify(this.#filterState(element))});return verified;
  }
  isGrayscaledBy(claim,element,plan) {
    if(element?.ownerDocument!==this.#document)return false;
    if(plan){const applied=this.#appliedFilterPlans.get(plan);if(!applied||applied.element!==element||applied.state!==JSON.stringify(this.#filterState(element)))return false;}
    const e=this.#entries.get(element)?.get('filter');return !!e?.claims.has(claim)&&!e.pending&&!!e.written&&this.#equal(this.#read(element,'filter'),e.written)
      &&/(?:^|\s)grayscale\(1\)$/.test(this.#document.defaultView.getComputedStyle(element).filter);
  }

  // IG03 opacity/inert plans are independently branded, never hide/filter
  // plans or public issued IDs. The existing acquire/release algorithm is reused.
  #concealState(element){
    return ['opacity','inert'].map(property=>{const current=this.#read(element,property),entry=this.#entries.get(element)?.get(property);
      const restore=entry&&(!entry.written||entry.pending||this.#equal(current,entry.written))?entry.original:current;
      return {property,current,restore,target:this.#restricted(property,restore),entry:entry?{original:entry.original,written:entry.written,pending:entry.pending??null,claims:[...entry.claims].sort()}:null};});
  }
  planConceal(claim,element){
    if(typeof claim!=='string'||!claim||claim.length>256)throw Error('INVALID_CLAIM_ID');
    if(!this.#open||this.#busy||element?.ownerDocument!==this.#document||!element.isConnected)throw Error('CONCEAL_PLAN_UNAVAILABLE');
    const state=this.#concealState(element);if(state.some(p=>p.entry?.pending))throw Error('CONCEAL_PLAN_UNAVAILABLE');
    const plan={local_plan_id:crypto.randomUUID(),claim,properties:state.map(({property,current,restore,target})=>({property,current:{...current},restore:{...restore},target:{...target}}))};
    for(const p of plan.properties){Object.freeze(p.current);Object.freeze(p.restore);Object.freeze(p.target);Object.freeze(p);}Object.freeze(plan.properties);Object.freeze(plan);
    this.#concealPlans.set(plan,{element,claim,state:JSON.stringify(state)});return plan;
  }
  applyConcealPlan(plan,element,canApply){
    const saved=this.#concealPlans.get(plan);this.#concealPlans.delete(plan);
    if(!saved||saved.element!==element||!this.#open||this.#busy||element?.ownerDocument!==this.#document||!element.isConnected||JSON.stringify(this.#concealState(element))!==saved.state)return null;
    const current=()=>{const before=JSON.stringify(this.#concealState(element));let verdict;try{verdict=canApply?.();if(verdict&&typeof verdict.then==='function')Promise.resolve(verdict).catch(()=>{});}catch{return false;}return verdict===true&&before===JSON.stringify(this.#concealState(element));};
    if(!current()||JSON.stringify(this.#concealState(element))!==saved.state)return false;
    const applied=this.conceal(saved.claim,element,current);if(applied)this.#appliedConcealPlans.set(plan,{element,state:JSON.stringify(this.#concealState(element))});return applied;
  }
  isConcealedBy(claim,element,plan){
    if(element?.ownerDocument!==this.#document)return false;
    if(plan){const applied=this.#appliedConcealPlans.get(plan);if(!applied||applied.element!==element||applied.state!==JSON.stringify(this.#concealState(element)))return false;}
    return ['opacity','inert'].every(property=>{const e=this.#entries.get(element)?.get(property);return !!e?.claims.has(claim)&&!e.pending&&!!e.written&&this.#equal(this.#read(element,property),e.written);})&&this.#document.defaultView.getComputedStyle(element).opacity==='0'&&element.inert===true;
  }

  #read(element, property) {
    if (property === 'inert') return { value: element.inert };
    return { value: element.style.getPropertyValue(property), priority: element.style.getPropertyPriority(property) };
  }

  #equal(a, b) { return a.value === b.value && a.priority === b.priority; }

  #write(element, property, state) {
    if (property === 'inert') element.inert = state.value;
    else if (state.value) element.style.setProperty(property, state.value, state.priority);
    else element.style.removeProperty(property);
  }

  #restricted(property, original, filterBase) {
    if (property === 'inert') return { value: true };
    if (property === 'display') return { value: 'none', priority: 'important' };
    if (property === 'opacity') return { value: '0', priority: 'important' };
    const base = filterBase.trim();
    return { value: `${base && base !== 'none' ? base + ' ' : ''}grayscale(1)`, priority: 'important' };
  }

  #apply(element, property, entry, canApply = () => true) {
    if (element.ownerDocument !== this.#document || canApply() !== true) return false;
    if (entry.pending?.kind === 'RESTORE') return false;
    const current = this.#read(element, property);
    // A page edit is the new baseline; never adopt another claim's owned value.
    const changed = !entry.pending && entry.written && !this.#equal(current, entry.written);
    if (changed) entry.original = current;
    // Preserve the original declaration (including variables) for cleanup, but
    // compose from its resolved value so `var(--x) -> none` stays valid CSS.
    // Reuse this baseline while owned to avoid accumulating our own grayscale.
    if (property === 'filter' && ((!entry.written && !entry.pending) || changed)) {
      entry.filterBase = this.#document.defaultView.getComputedStyle(element).filter;
      if (typeof entry.filterBase !== 'string' || !entry.filterBase) return false;
    }
    const next = entry.pending?.target ?? this.#restricted(property, entry.original, entry.filterBase);
    // Record intended ownership before the setter: a setter can mutate then throw.
    entry.written = next;
    entry.pending = {kind:'APPLY',target:next};
    if (canApply() !== true || element.ownerDocument !== this.#document) return false;
    if (!this.#equal(current, next)) this.#write(element, property, next);
    if (canApply() !== true || element.ownerDocument !== this.#document) return false;
    const written = this.#equal(this.#read(element, property), next);
    const verified = property === 'filter'
      ? written && /(?:^|\s)grayscale\(1\)$/.test(this.#document.defaultView.getComputedStyle(element).filter)
      : written;
    if (verified) entry.pending = null;
    return verified;
  }

  #acquire(claim, element, properties, canApply) {
    if (typeof claim !== 'string' || !claim || claim.length > 256) throw Error('INVALID_CLAIM_ID');
    if (!this.#open) throw Error('DOCUMENT_EFFECTS_CLOSED');
    if (element?.ownerDocument !== this.#document) throw Error('FOREIGN_DOCUMENT');
    // A page setter can synchronously call back into acquire/release. Never
    // mutate an entry while an outer effect still owns its pending write.
    if (this.#busy) return false;
    if (canApply() !== true) return false;
    let entries = this.#entries.get(element);
    // Do not add another owner or reapply over an unresolved restoration.
    if ([...(entries?.values() ?? [])].some(entry => entry.pending?.kind === 'RESTORE')) return false;
    if (!entries) { entries = new Map(); this.#entries.set(element, entries); }
    this.#busy = true;
    try {
      // Plan ALL properties before effect. This is an in-memory cleanup ledger,
      // not a replacement for the caller's effect-before-durable-write gate.
      for (const property of properties) {
        let entry = entries.get(property);
        if (!entry) {
          entry = { original: this.#read(element, property), written: null, claims: new Set() };
          entries.set(property, entry);
        }
        entry.claims.add(claim);
      }
      let verified = true;
      for (const property of properties) {
        if (canApply() !== true || !this.#apply(element, property, entries.get(property), canApply)) { verified = false; break; }
      }
      // Inline values alone do not prove hiding against page/user styles.
      if (properties.includes('display')) {
        verified = this.#document.defaultView.getComputedStyle(element).display === 'none' && element.inert === true && verified;
      }
      if (properties.includes('opacity')) {
        verified = this.#document.defaultView.getComputedStyle(element).opacity === '0' && element.inert === true && verified;
      }
      return verified;
    } catch { return false; } finally { this.#busy = false; }
  }

  release(claim,canCleanup = () => true) {
    const authorized=()=>{try{const value=canCleanup();if(value&&typeof value.then==='function')Promise.resolve(value).catch(()=>{});return value===true;}catch{return false;}};
    if(!authorized())return {restored:false,remaining_targets:this.inspect(claim).remaining_targets,error_count:1,cleanup_pending:true};
    if (this.#busy) return {restored:false,remaining_targets:this.inspect(claim).remaining_targets,error_count:0,cleanup_pending:true};
    this.#busy = true;
    try {
    let errors = 0;
    for (const [element, entries] of this.#entries) {
      for (const [property, entry] of entries) {
        if (!entry.claims.has(claim)) continue;
        // Adoption is not detachment or GONE. No authority to mutate the new
        // document, including when reasserting another old claim. Retain debt.
        if (element.ownerDocument !== this.#document) { errors++; continue; }
        try {
          if (entry.claims.size > 1) {
            // Reconcile a page edit while the other owner still needs protection.
            if (!this.#apply(element, property, entry, authorized)||!authorized()) { errors++; continue; }
            entry.claims.delete(claim);
          } else {
            const current = this.#read(element, property);
            // A detached node is not GONE: attempt restoration and retain failures.
            // Once a write has begun, an unexpected value may be its partial
            // result, not a page edit. Keep the immutable goal across retries.
            // Without separate provenance, pending writes never redefine baseline.
            const expected = entry.pending?.kind === 'RESTORE' ? entry.pending.target
              : entry.pending?.kind === 'APPLY' || entry.written && this.#equal(current, entry.written) ? entry.original : current;
            entry.pending = {kind:'RESTORE',target:expected};
            if (!authorized()) { errors++; continue; }
            if (!this.#equal(current, expected)) this.#write(element, property, expected);
            if (!this.#equal(this.#read(element, property), expected)||!authorized()) { errors++; continue; }
            entries.delete(property);
          }
        } catch { errors++; }
      }
      if (entries.size === 0) this.#entries.delete(element);
    }
    const remaining = this.inspect(claim).remaining_targets;
    return { restored: errors === 0 && remaining === 0, remaining_targets: remaining, error_count: errors };
    } finally { this.#busy = false; }
  }

  hasClaim(claim, element) {
    const entries = this.#entries.get(element);
    if (!entries) return false;
    return Array.from(entries.values()).some(entry => entry.claims.has(claim));
  }

  inspect(claim) {
    let remaining = 0, properties = 0;
    for (const entries of this.#entries.values()) {
      let matched = false;
      for (const entry of entries.values()) {
        if (claim === undefined || entry.claims.has(claim)) { matched = true; properties++; }
      }
      if (matched) remaining++;
    }
    // No DOM references, text, URL, or native/whole-session success assertion.
    return { remaining_targets: remaining, remaining_properties: properties };
  }
  // The Session supplies its private claim set. Never enumerate another
  // owner's IDs, DOM text/attributes, original styles or Element references.
  snapshotClaims(claims) {
    const selected=new Set(claims),rows=[],targets=new Set();
    for(const [element,entries]of this.#entries)for(const claim of selected){
      const properties=[];
      for(const [property,entry]of entries)if(entry.claims.has(claim)){
        let matches=null;try{if(element.ownerDocument===this.#document)matches=!!entry.written&&this.#equal(this.#read(element,property),entry.written);}catch{}
        properties.push({property,pending:entry.pending?.kind??null,matches_owned:matches});
      }
      if(properties.length){targets.add(element);rows.push({claim,foreign_document:element.ownerDocument!==this.#document,connected:element.isConnected===true,properties});}
    }
    return structuredClone({remaining_targets:targets.size,claims:rows});
  }
}
