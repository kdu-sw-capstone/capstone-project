import {digest} from '../a1/contract.mjs';
const KEY='member:always-site-dnr',uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const need=(v,c)=>{if(!v)throw Error(c);},clone=structuredClone;
const strict=fn=>{try{const v=fn();if(v&&typeof v.then==='function')Promise.resolve(v).catch(()=>{});return v===true;}catch{return false;}};
const freeze=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x);}return x;};
// One installation service. Uses existing root metadata/claims and writer lock.
// Source is authenticated current configuration, never raw popup/settings JSON.
export class AlwaysSiteDnr {
 constructor({coordinator,hostPolicy,source,blockedPageUrl,verifyCoexistence=async()=>false,now=Date.now}){Object.assign(this,{coordinator,hostPolicy,source,blockedPageUrl,verifyCoexistence,now});this.localEpoch=0;}
 read(){return this.coordinator.store.db.transaction('readonly',(tx,done)=>{const q=tx.objectStore('metadata').get(KEY);q.onsuccess=()=>done(q.result??null);});}
 save(row){return this.coordinator.store.db.transaction('readwrite',(tx,done)=>{tx.objectStore('metadata').put({key:KEY,...clone(row)});done(row);});}
 serial(fn){need(typeof this.coordinator.locks?.request==='function','DNR_WRITER_LOCK_UNAVAILABLE');return this.coordinator.locks.request('focurve:site-always-controller',{mode:'exclusive'},fn);}
 async drain(row,reason){
  if(!row)return {state:'CLOSED'};
  const epoch=(await this.coordinator.store.read()).writer_epoch;
  row={...row,phase:'RELEASING',reason};await this.save(row);
  for(const group of row.groups.filter(g=>!g.released)){
   const state=await this.coordinator.store.read();
   const claims=state.claims.filter(c=>c.owner_binding_id===row.owner_binding_id&&c.generation===group.generation&&c.restore_state!=='RELEASED');
   if(claims.length)await this.coordinator.releaseOwner(epoch,{operationId:group.release_id,ownerBindingId:row.owner_binding_id,generation:group.generation});
   group.released=true;await this.save(row);
  }
  row.phase='CLOSED';await this.save(row);return {state:'CLOSED'};
 }
 close(reason='LOGOUT'){this.localEpoch++;return this.serial(async()=>this.drain(await this.read(),reason));}
 async onStartup(token){const row=await this.read();if(row&&row.phase!=='CLOSED'&&(row.phase!=='ACTIVE'||this.now()>=row.current_expires_at_ms))await this.recover();return this.reconcile(token);}
 onSettingsChanged(token){return this.reconcile(token);}
 onLogout(){return this.close('LOGOUT');}
 async onDeadline(){const row=await this.read();if(row?.phase==='ACTIVE'&&this.now()>=row.current_expires_at_ms)return this.close('SOURCE_EXPIRED');return {state:row?.phase??'CLOSED'};}
 recover(){this.localEpoch++;return this.serial(async()=>this.drain(await this.read(),'RESTART_RECONCILE'));}
 reconcile(token){const localEpoch=this.localEpoch;return this.serial(async()=>{
  const source=this.source,read=source?.read,verify=source?.verifyOriginal,current=source?.isCurrent;
  need([read,verify,current].every(x=>typeof x==='function'),'ALWAYS_SOURCE_REQUIRED');
  const lease=await read.call(source,token),original=freeze(clone(lease?.original));
  need(original?.purpose==='SITE_ALWAYS'&&/^MEMBER:[1-9][0-9]*$/.test(original.owner_key)&&uuid.test(original.executor_id)&&uuid.test(original.configuration_id)&&Number.isSafeInteger(original.revision)&&original.revision>0&&Array.isArray(original.sites)&&original.catalog_complete===true,'ALWAYS_SOURCE_INVALID');
  let last=this.now();
  const check=()=>{const now=this.now();need(this.localEpoch===localEpoch&&this.source===source&&source.read===read&&source.verifyOriginal===verify&&source.isCurrent===current&&Number.isSafeInteger(now)&&now>=last&&Number.isSafeInteger(original.expires_at_ms)&&now<original.expires_at_ms&&strict(()=>lease.isCurrent())&&strict(()=>current.call(source,token,original)),'ALWAYS_NOT_CURRENT');last=now;return true;};
  check();need(await verify.call(source,clone(original),token)===true,'ALWAYS_SOURCE_UNVERIFIED');check();
  let row=await this.read();check();
  if(row&&row.phase!=='ACTIVE'&&row.phase!=='CLOSED'){await this.drain(row,'RECOVER_UNCONFIRMED');row=await this.read();check();}
  if(row&&(row.owner_key!==original.owner_key||row.executor_id!==original.executor_id)){await this.drain(row,'OWNER_CHANGED');row=null;check();}
  const originalHash=await digest(original);check();
  const active=row?.groups.filter(g=>!g.released)??[];
  // Current source leases may renew expiry; configuration identity/version and
  // immutable site content define idempotency, not a new claim per poll.
  const catalogueHash=await digest({owner:original.owner_key,executor:original.executor_id,id:original.configuration_id,revision:original.revision,sites:original.sites});check();
  const scheduled=lease.reservations??[],deadline_snapshot=lease.deadlineSnapshot??null;
  const deadline_snapshot_sha256=deadline_snapshot?await digest(deadline_snapshot):null;check();
  const policyHash=scheduled.length?await digest({catalogueHash,scheduled}):catalogueHash;check();
  if(active.length&&row.policy_sha256===policyHash)return this.coordinator.exclusive(async()=>{check();const dynamic=await this.coordinator.dnr.getDynamicRules(),session=await this.coordinator.dnr.getSessionRules();need(await this.verifyCoexistence({rules:active.flatMap(g=>clone(g.rules)),dynamic,session,original:clone(original)})===true,'ALWAYS_PRIORITY_UNCONFIRMED');await this.verifyFootprint(row);need(await this.coordinator.assertWritersGuarded()===true,'LEGACY_WRITER_NOT_FENCED');check();row.previous_source=clone(row.current_source??row.groups.at(-1).original);row.current_source=clone(original);row.current_expires_at_ms=original.expires_at_ms;row.current_source_sha256=originalHash;row.reservation_boundary_ms=scheduled.length?lease.reservationBoundary:null;row.deadline_snapshot=deadline_snapshot;row.deadline_snapshot_sha256=deadline_snapshot_sha256;await this.save(row);check();return {state:'APPLIED',generation:active.at(-1).generation,unchanged:true};});
  if(row&&row.configuration_id===original.configuration_id){need(original.revision>=row.revision,'ALWAYS_STALE_REVISION');if(original.revision===row.revision&&(row.catalogue_sha256??row.policy_sha256)!==catalogueHash)throw Error('ALWAYS_REVISION_CONFLICT');}
  // Keep every host row so a more-specific ALLOW/FOCUS-only row remains an
  // exception to an ALWAYS ancestor. Do not turn ALLOW into a global whitelist.
  const sites=original.sites.map(site=>{
   need(typeof site.canonical_host==='string'&&/^[a-z0-9.-]+$/.test(site.canonical_host)&&typeof site.include_subdomains==='boolean'&&['ALLOW','RECORD','BLOCK'].includes(site.access_policy),'INVALID_ALWAYS_SITE');
   if(site.access_policy==='BLOCK')need(['FOCUS','ALWAYS'].includes(site.block_timing??'FOCUS'),'INVALID_ALWAYS_TIMING');
   return {...site,access_policy:site.access_policy==='BLOCK'&&site.block_timing==='ALWAYS'?'BLOCK':'ALLOW'};
  });need(new Set(sites.map(s=>s.canonical_host)).size===sites.length,'ALWAYS_SCOPE_CONFLICT');
  const registry=await this.coordinator.store.read(),epoch=registry.writer_epoch;need(epoch>0,'STALE_DNR_WRITER');
  const dynamic=await this.coordinator.dnr.getDynamicRules(),session=await this.coordinator.dnr.getSessionRules();check();
  const reserved=registry.claims.filter(c=>c.restore_state!=='RELEASED'&&c.rule_key.rule_store==='DYNAMIC').map(c=>({id:c.rule_key.rule_id}));
  const used=[...dynamic,...reserved];
  const ordinaryRules=buildAlwaysSiteRules(sites,used,this.blockedPageUrl,this.hostPolicy);
  const reservationRules=this.hostPolicy.partitionedRules(scheduled,[...used,...ordinaryRules],
    site=>this.blockedPageUrl+'?host='+encodeURIComponent(site.canonical_host)+'&purpose='+(site.purpose==='QUOTA'?'QUOTA':'RESERVATION'),1400000,1500,()=>true);
  const rules=[...ordinaryRules,...reservationRules];
  need(await this.verifyCoexistence({rules:clone(rules),dynamic:clone(dynamic),session:clone(session),original:clone(original)})===true,'ALWAYS_PRIORITY_UNCONFIRMED');check();
  if(!rules.length){await this.drain(row,'POLICY_DISABLED');return {state:'CLOSED'};}
  const ownerBinding=row?.owner_binding_id??crypto.randomUUID(),generation=(row?.next_generation??0)+1;need(Number.isSafeInteger(generation),'ALWAYS_GENERATION_LIMIT');
  const claims=await Promise.all(rules.map(async rule=>({claim_id:crypto.randomUUID(),owner_binding_id:ownerBinding,generation,writer_epoch:epoch,rule_key:{rule_store:'DYNAMIC',rule_id:rule.id},rule_sha256:await digest(rule),restore_state:'RESERVED'})));check();
  row={...(row??{}),owner_key:original.owner_key,executor_id:original.executor_id,configuration_id:original.configuration_id,revision:original.revision,owner_binding_id:ownerBinding,next_generation:generation,policy_sha256:policyHash,catalogue_sha256:catalogueHash,reservation_boundary_ms:scheduled.length?lease.reservationBoundary:null,deadline_snapshot,deadline_snapshot_sha256,phase:'PREPARED',current_source:clone(original),previous_source:null,current_expires_at_ms:original.expires_at_ms,current_source_sha256:originalHash,groups:[...(row?.groups??[]),{generation,release_id:crypto.randomUUID(),original:clone(original),original_sha256:originalHash,rules,claims,released:false}]};
  await this.save(row);check();
  try{
   await this.coordinator.applyOwned(epoch,claims,rules,{check,verifyCoexistence:input=>this.verifyCoexistence({...input,original:clone(original)}),retiring:active.map(g=>({owner_binding_id:ownerBinding,generation:g.generation}))});
   for(const group of row.groups.filter(g=>!g.released&&g.generation!==generation)){await this.coordinator.releaseOwner(epoch,{operationId:group.release_id,ownerBindingId:ownerBinding,generation:group.generation});group.released=true;}
   check();row.groups.at(-1).effect_evidence={kind:'OWNED_DNR_READBACK',observed_at_ms:this.now(),rule_sha256:claims.map(c=>c.rule_sha256),actual_access_proven:false};row.phase='ACTIVE';await this.save(row);check();await this.verifyFootprint(row);check();
   return {state:'APPLIED',generation,original_sha256:originalHash,evidence_kind:'OWNED_DNR_READBACK',actual_access_proven:false};
  }catch(error){try{await this.save({...row,phase:'IN_DOUBT'});}catch{}throw error;}
 });}
 async verifyFootprint(row){
  const actual=await this.coordinator.dnr.getDynamicRules();
  for(const group of row.groups.filter(g=>!g.released))for(const rule of group.rules){const found=actual.find(r=>r.id===rule.id);need(found&&await digest(found)===await digest(rule),'ALWAYS_EFFECT_UNCONFIRMED');}
  return {kind:'OWNED_DNR_FOOTPRINT',owner_binding_id:row.owner_binding_id,generations:row.groups.filter(g=>!g.released).map(g=>g.generation)};
 }
}

// Only BLOCK/redirect rules: own exceptions must never whitelist a different
// purpose. excludedRequestDomains includes descendants, so exact-only child
// rows get a separate strict-descendant continuation of their nearest ancestor.
export function buildAlwaysSiteRules(sites,existing,blockedPageUrl,policy=globalThis.FocurveHostPolicy){
 return policy.partitionedRules(sites,existing,site=>blockedPageUrl+'?host='+encodeURIComponent(site.canonical_host)+'&purpose=ALWAYS',1200000,2000,site=>site.access_policy==='BLOCK');
}
