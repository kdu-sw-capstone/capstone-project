// DRAFT private same-document primitive. Not a Core DTO, authority, commit
// verifier, listener admission, media/audio proof, or durable cleanup closure.
const frozen=value=>Object.freeze(value);
export class MediaPausePlans {
  #document;#open=true;#busy=false;#entries=new Map();#plans=new WeakMap();#history=[];#issued=[];#retiredClaims=new Set();
  constructor(document){this.#document=document;}
  suspend(){this.#open=false;}
  #claim(claim){if(typeof claim!=='string'||!claim||claim.length>256)throw Error('INVALID_LOCAL_CLAIM');}
  #target(element){return element?.ownerDocument===this.#document&&this.#document.defaultView?.document===this.#document
    &&element.isConnected===true&&['VIDEO','AUDIO'].includes(element.tagName);}
  #read(element){
    const state={paused:element.paused,muted:element.muted,autoplay:element.autoplay};
    if(Object.values(state).some(v=>typeof v!=='boolean'))throw Error('MEDIA_STATE_UNCONFIRMED');
    // Resource identity remains private. No URL/srcObject/DOM reference enters
    // the plan, snapshot or a future persistence callback.
    return {state,resource:{src:element.getAttribute('src'),currentSrc:element.currentSrc,srcObject:element.srcObject}};
  }
  #same(a,b){return a.state.paused===b.state.paused&&a.state.muted===b.state.muted&&a.state.autoplay===b.state.autoplay
    &&a.resource.src===b.resource.src&&a.resource.currentSrc===b.resource.currentSrc&&a.resource.srcObject===b.resource.srcObject;}
  #sameResource(a,b){return a.src===b.src&&a.currentSrc===b.currentSrc&&a.srcObject===b.srcObject;}
  #valid(saved,element){
    if(!this.#open||this.#retiredClaims.has(saved.claim)||!this.#target(element)||saved.element!==element)return false;
    const entry=this.#entries.get(element);
    return entry===saved.entry&&(entry?.revision??0)===saved.revision&&this.#same(this.#read(element),saved.observed);
  }
  planPause(claim,element){
    this.#claim(claim);
    if(this.#busy||!this.#open||this.#retiredClaims.has(claim)||!this.#target(element))throw Error('LOCAL_PAUSE_PLAN_UNAVAILABLE');
    const observed=this.#read(element),entry=this.#entries.get(element);
    if(entry&&!this.#sameResource(entry.resource,observed.resource))throw Error('LOCAL_MEDIA_RESOURCE_CHANGED');
    const baseline=entry?.baseline??frozen({baseline_ref:crypto.randomUUID(),...observed.state});
    const plan=frozen({local_plan_id:crypto.randomUUID(),claim,baseline,attempt:frozen({...observed.state}),desired_effect:'PAUSE_ONLY'});
    const saved={element,claim,entry,revision:entry?.revision??0,observed,baseline,local_plan_id:plan.local_plan_id,state:'PLANNED'};
    this.#issued.push(saved);this.#plans.set(plan,saved);return plan;
  }
  #guard(callback){
    let value;try{value=callback();}catch{return false;}
    if(value===true)return true;
    try{if(value&&typeof value.then==='function')Promise.resolve(value).then(()=>{},()=>{});}catch{}
    return false;
  }
  applyPausePlan(plan,element,isCurrent){
    const saved=this.#plans.get(plan);this.#plans.delete(plan);
    if(saved)saved.state='DENIED_LOCAL';
    if(!saved||this.#busy||typeof isCurrent!=='function')return false;
    this.#busy=true;
    try{
      // A local guard is required but is NOT a substitute for an adopted,
      // authenticated Core reservation. The caller owns that missing boundary.
      if(!this.#valid(saved,element)||!this.#guard(isCurrent)||!this.#valid(saved,element))return false;
      let entry=saved.entry;
      if(!entry){entry={baseline:saved.baseline,resource:saved.observed.resource,owners:new Map(),revision:0};this.#entries.set(element,entry);}
      let owner=entry.owners.get(saved.claim);
      if(!owner){owner={claim:saved.claim,element,baseline:entry.baseline,attempts:[],released:false,cleanup_observations:[]};entry.owners.set(saved.claim,owner);this.#history.push(owner);}
      // Retain original duty before a pause() that may mutate then throw or
      // synchronously reenter cleanup. Never replace baseline with our pause.
      const attempt={local_plan_id:plan.local_plan_id,observed:plan.attempt,result:'UNCONFIRMED'};
      owner.attempts.push(attempt);entry.revision++;
      saved.state='CONSUMING_LOCAL';
      try{if(!saved.observed.state.paused)element.pause();
        attempt.result=this.#open&&!this.#retiredClaims.has(saved.claim)&&this.#target(element)&&this.#guard(isCurrent)
          &&this.#open&&!this.#retiredClaims.has(saved.claim)&&this.#target(element)
          &&this.#same(this.#read(element),{state:{...saved.observed.state,paused:true},resource:saved.observed.resource})?'PAUSED_LOCAL':'UNCONFIRMED';
      }catch{attempt.result='ERROR_LOCAL';}
      saved.state=attempt.result;
      return frozen({local_only:true,native_verified:false,accepted:true,result:attempt.result,cleanup_pending:true,audio_verification:'NOT_VERIFIED'});
    }catch{return false;}finally{this.#busy=false;}
  }
  observeOwnCleanup(claim,ownResourcesRemoved){
    this.#claim(claim);
    // Revoke this owner synchronously even if it has not consumed any plan,
    // or removal is pending/reentrant. Other owners and cleanup retries survive.
    this.#retiredClaims.add(claim);
    for(const record of this.#issued)if(record.claim===claim&&record.state==='PLANNED')record.state='CANCELLED_LOCAL';
    // This primitive installs no enforcement resources. Its owning Session must
    // first remove its own listener/observer and supply an actual local readback.
    // Literal true records only that local observation; durable debt stays open.
    if(this.#busy||typeof ownResourcesRemoved!=='function')return frozen({local_only:true,local_cleanup_observed:false,cleanup_pending:true});
    this.#busy=true;
    try{
      const owners=this.#history.filter(o=>o.claim===claim&&!o.released);
      if(owners.length===0)return frozen({local_only:true,local_cleanup_observed:false,cleanup_pending:true});
      const original=owners.map(o=>({owner:o,entry:this.#entries.get(o.element)}));
      const same=()=>original.every(({owner,entry})=>this.#target(owner.element)&&this.#entries.get(owner.element)===entry&&entry?.owners.get(claim)===owner);
      if(!same()||!this.#guard(ownResourcesRemoved)||!same())return frozen({local_only:true,local_cleanup_observed:false,cleanup_pending:true});
      let other=false;
      for(const {owner,entry}of original){
        owner.cleanup_observations.push({own_resources_removed_local:true});owner.released=true;
        entry.owners.delete(claim);entry.revision++;other||=entry.owners.size>0;
        if(entry.owners.size===0)this.#entries.delete(owner.element);
      }
      // Never play/unmute/seek or write paused/muted/autoplay during cleanup.
      // These strings are internal observations, not public RELEASED evidence.
      return frozen({local_only:true,native_verified:false,local_cleanup_observed:true,
        other_local_owner_remains:other,manual_control_verified:false,cleanup_pending:true});
    }catch{return frozen({local_only:true,local_cleanup_observed:false,cleanup_pending:true});}finally{this.#busy=false;}
  }
  snapshot(claim){
    this.#claim(claim);const rows=this.#history.filter(o=>o.claim===claim);
    const plans=this.#issued.filter(p=>p.claim===claim);
    return structuredClone({local_only:true,native_verified:false,cleanup_pending:plans.length>0,
      // No global resource absence, authenticated other-owner claim, current
      // media state, release success, or whole-session termination assertion.
      local_remaining_targets:rows.filter(o=>!o.released).length,
      plans:plans.map(p=>({local_plan_id:p.local_plan_id,baseline:p.baseline,state:p.state,durable_completion:'UNCONFIRMED'})),
      obligations:rows.map(o=>({baseline:o.baseline,attempts:o.attempts,released_local:o.released,cleanup_observations:o.cleanup_observations}))});
  }
}
