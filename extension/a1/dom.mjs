import {same,fail,digest,effectConfirmed,valid} from './contract.mjs';
import {id,coverageConfirmed,closeInterval,saveSession} from './domain.mjs';
export const DP='DP01_1';
export class DomRoot {
 constructor(core){this.core=core;}
 active(a){return a?.intent!=='END'&&a?.dom_transition_contract===DP&&['VERIFYING','READY'].includes(a.effect_transition?.phase);}
 pending(a){return a?.intent!=='END'&&a?.dom_transition_contract===DP&&a.effect_transition?.phase==='VERIFYING';}
 grant(a,b){return a.effect_transition?.grants.find(g=>g.binding_id===b.scope.binding_id);}
 check(a){const n=a.effect_transition;if(a?.dom_transition_contract!==DP||!['VERIFYING','READY'].includes(n?.phase))return;const predicate=n.boot!==this.core.boot?'DP_BOOT':n.profile!==this.core.profile?'DP_PROFILE':Date.now()>=n.deadline_at?'DP_DEADLINE':n.deadline_at-n.started_at>3000||n.deadline_at<=n.started_at?'DP_WINDOW':a.nr_first_failure?'DP_PRIOR_FAILURE':null;if(predicate){const error=new Error('REVALIDATION_REQUIRED',{cause:{stage:'DOM_TRANSITION_GUARD'}});this.core.rememberGuardFailure?.(error,a,'DOM_TRANSITION_GUARD',predicate);throw error;}}
 async expire(){const b=await this.core.bundle();if(b?.a.intent!=='END'&&b?.a.dom_transition_contract===DP&&['VERIFYING','READY'].includes(b.a.effect_transition?.phase))try{this.check(b.a);}catch(error){await this.core.markUnknown('REVALIDATION_REQUIRED','RESPONSE_UNCONFIRMED',null,null,error.cause);}}
 guard(ctx,m,rows,b,a,fp){
  if(!this.pending(a)||b.ordinary_authority!=='INACTIVE')return false;this.check(a);
  const n=a.effect_transition,g=this.grant(a,b),q=m.payload,p=rows.find(r=>r.key==='a1:p1:NATIVE_BINDING_PROOF:'+b.scope.binding_id);
  const retained=this.core.p1.retainedIdentity(rows,b,p,ctx.native_hash,ctx.fence_epoch);if(retained&&!this.core.p1.retainedPolicyCurrent(a,retained))return false;if(!g||!p||ctx.native_hash!==p.native_url_sha256&&!this.core.p1.retainedIdentity(rows,b,p,ctx.native_hash,ctx.fence_epoch)||g.native_hash!==ctx.native_hash||g.scope_hash!==ctx.scope_hash||g.credential_hash!==ctx.credential_hash||g.proof_version!==p.record_version||g.fence!==ctx.fence_epoch||g.generation!==a.generation||g.operation_id!==q.change?.operation_id&&q.action==='COMMIT')return false;
  const replay=rows.find(r=>r.key==='a1:receipt:'+b.scope.binding_id+':'+q.write_id);
  if(q.action==='COMMIT'&&q.change.kind==='LEDGER_PLAN'&&q.write_id===g.plan_write_id&&replay?.fingerprint===fp&&replay.first_response)return true;
  if(!q.dom_cap||!same(q.dom_cap,this.cap(n,g)))return false;
  if(q.action==='READ')return q.selector==='SUMMARY'||q.selector==='LEDGER'||q.selector==='RECEIPT'&&q.selected_id===g.plan_write_id;
  return q.change.kind==='LEDGER_PLAN'||q.change.kind==='DOM_CONFIRM'&&g.phase==='OPEN';
 }
 cap(n,g){return {version:DP,transition_id:n.transition_id,grant_id:g.grant_id,token:g.token,plan_hash:g.plan_hash,plan_version:g.plan_version,deadline_at:n.deadline_at};}
 retainPolicyDeadlines(rows,tx,a){
  if(a.time.planned_end_at===null)return;const end=Date.parse(a.time.planned_end_at),now=Date.now();
  for(const b of rows.filter(x=>x.record_kind==='A1_BINDING'&&x.scope.session_id===a.session_id&&x.resolution==='NONE'&&x.ordinary_authority==='ACTIVE'&&x.retained_effect?.phase==='CONFIRMED')){
   if(!valid(b,'binding')||b.scope.owner_context!==a.owner_context||b.scope.executor_id!==a.executor_id||!same(b.scope.snapshot_ref,a.snapshot_ref)||b.retained_effect.id!==b.retained_effect_ref||b.retained_effect.binding_id!==b.scope.binding_id)fail('SCOPE_MISMATCH');
   if(!Number.isFinite(end)||now>=end)fail('REVALIDATION_REQUIRED');const bound=Math.min(end,b.retained_effect.policy_deadline_at??end);if(bound!==b.retained_effect.policy_deadline_at){b.retained_effect.policy_deadline_at=bound;b.record_version=id();tx.objectStore('metadata').put(b);}
  }
 }
 beginQueryPending(rows,tx,a,b,ctx,sessionReq,journalReq){
  const c=this.core,now=Date.now(),p=rows.find(x=>x.key==='a1:p1:NATIVE_BINDING_PROOF:'+b.scope.binding_id),member=rows.find(x=>x.key==='member:admission:'+a.session_id);
  if(a.dom_transition_contract!==DP||!['RUNNING','EFFECT_VERIFYING'].includes(a.session_status)||a.intent==='END'||a.nr_first_failure||c.nrPending(a)||!ctx||!p||ctx.native_hash!==p.native_url_sha256&&!c.p1.retainedProof(rows,a,b,p,ctx.native_hash,ctx.fence_epoch)&&!c.p1.retainedForeignQueryIdentity(rows,a,b,p,ctx)||p.creation_boot!==c.boot||b.resolution!=='NONE')fail('INVALID_TRANSITION');
  this.retainPolicyDeadlines(rows,tx,a);if(!['VERIFYING','READY'].includes(a.effect_transition?.phase)){const deadline=Math.min(now+3000,member?Date.parse(member.command.execute_before):Infinity,Date.parse(a.time.last_trusted_at)+30000);if(deadline<=now)fail('REVALIDATION_REQUIRED');if(a.generation===Number.MAX_SAFE_INTEGER)fail('INVALID_TRANSITION');a.generation++;a.effect_transition={version:DP,transition_id:id(),phase:'VERIFYING',anchor_generation:a.generation,started_at:now,deadline_at:deadline,last_seen_at:now,boot:c.boot,profile:c.profile,grants:[]};}else this.check(a);
  // A QUERY may reopen the same READY window before Core commits RUNNING.
  // Its confirmed grant remains the only authority for the next plan. Close
  // ordinary authority first, so the existing scoped DP guard can consume it.
  const grant=this.grant(a,b);
  if(grant){
   const op=rows.find(x=>x.record_kind==='A1_OPERATION'&&x.binding_id===b.scope.binding_id&&x.operation_id===grant.operation_id),receipt=rows.find(x=>x.key==='a1:receipt:'+b.scope.binding_id+':'+grant.plan_write_id);
   if(grant.phase!=='CONFIRMED'||grant.generation!==a.generation||grant.proof_version!==p.record_version||grant.native_hash!==ctx.native_hash||grant.scope_hash!==ctx.scope_hash||grant.credential_hash!==ctx.credential_hash||grant.fence!==ctx.fence_epoch||!valid(op,'operation')||op.phase!=='COMPLETED'||op.command.payload.operation!=='APPLY'||op.fingerprint!==grant.operation_fingerprint||!same(op.command.payload.scope,b.scope)||!valid(op.first_response,'control_ok')||op.first_response.data.operation_id!==op.operation_id||op.first_response.data.operation!=='APPLY'||!same(op.first_response.data.scope,b.scope)||!valid(receipt,'receipt')||receipt.phase!=='COMPLETED'||receipt.binding_id!==b.scope.binding_id||receipt.write_id!==grant.plan_write_id||receipt.scope_epoch!==b.scope.scope_epoch||receipt.first_response?.data?.write_id!==grant.plan_write_id||!same(receipt.first_response?.data?.view?.dom_cap,this.cap(a.effect_transition,grant)))fail('REVALIDATION_REQUIRED');
   b.ordinary_authority='INACTIVE';b.record_version=id();tx.objectStore('metadata').put(b);
  }
  a.effect_transition.pending_query_bindings??=[];if(!a.effect_transition.pending_query_bindings.includes(b.scope.binding_id))a.effect_transition.pending_query_bindings.push(b.scope.binding_id);a.effect_transition.phase='VERIFYING';a.session_status='EFFECT_VERIFYING';a.phase='REVALIDATING';a.commit_fence=null;a.time.clock_quality='UNCONFIRMED';a.record_version=id();
  sessionReq.onsuccess=()=>{journalReq.onsuccess=()=>{if(!sessionReq.result||!journalReq.result){tx.abort();return;}closeInterval(a,sessionReq.result,journalReq.result,tx);sessionReq.result.status='EFFECT_VERIFYING';saveSession(tx,sessionReq.result,journalReq.result);tx.objectStore('metadata').put(a);};};
 }
 enter(rows,tx,a,b,op,m,ctx,planHash,sessionReq,journalReq){
  const c=this.core,now=Date.now(),n=a.effect_transition,p=rows.find(x=>x.key==='a1:p1:NATIVE_BINDING_PROOF:'+b.scope.binding_id),member=rows.find(x=>x.key==='member:admission:'+a.session_id);
  if(a.dom_transition_contract!==DP||!['RUNNING','EFFECT_VERIFYING'].includes(a.session_status)||a.intent==='END'||a.nr_first_failure||c.nrPending(a)||!ctx||!p||ctx.native_hash!==p.native_url_sha256&&!c.p1.retainedProof(rows,a,b,p,ctx.native_hash,ctx.fence_epoch)&&!this.guard(ctx,m,rows,b,a,null)&&!c.p1.retainedQueryPending(rows,a,b,p,ctx,m)||p.creation_boot!==c.boot||op.phase!=='COMPLETED'||op.command.payload.operation!=='APPLY'||!op.first_response||b.resolution!=='NONE'||rows.some(r=>r.record_kind==='A1_OPERATION'&&r.binding_id===b.scope.binding_id&&['IN_FLIGHT','IN_DOUBT'].includes(r.phase)))fail('INVALID_TRANSITION');
  if(member&&member.command.dom_transition_contract!==DP)fail('SCOPE_MISMATCH');
  this.retainPolicyDeadlines(rows,tx,a);if(!['VERIFYING','READY'].includes(a.effect_transition?.phase)){
   const expiry=member?Date.parse(member.command.execute_before):Infinity,deadline=Math.min(now+3000,expiry,Date.parse(a.time.last_trusted_at)+30000);if(deadline<=now)fail('REVALIDATION_REQUIRED');
   if(a.generation===Number.MAX_SAFE_INTEGER)fail('INVALID_TRANSITION');a.generation++;a.effect_transition={version:DP,transition_id:id(),phase:'VERIFYING',anchor_generation:a.generation,started_at:now,deadline_at:deadline,last_seen_at:now,boot:c.boot,profile:c.profile,grants:[]};
  }else this.check(a);
  const w=a.effect_transition;w.pending_query_bindings=(w.pending_query_bindings??[]).filter(id=>id!==b.scope.binding_id);w.phase='VERIFYING';let g=this.grant(a,b);if(!g){if(w.grants.length>=5)fail('STORE_CAPACITY');g={binding_id:b.scope.binding_id,plan_version:0};w.grants.push(g);}
  Object.assign(g,{grant_id:id(),token:id(),plan_hash:planHash,plan_version:g.plan_version+1,operation_id:op.operation_id,operation_fingerprint:op.fingerprint,plan_write_id:m.payload.write_id,phase:'OPEN',scope_hash:ctx.scope_hash,credential_hash:ctx.credential_hash,native_hash:ctx.native_hash,proof_version:p.record_version,fence:ctx.fence_epoch,generation:a.generation});
  tx.objectStore('metadata').add({key:'a1:dom:'+g.grant_id+':plan',record_kind:'DOM_EFFECT_PROOF',phase:'OPEN',session_id:a.session_id,binding_id:b.scope.binding_id,transition_id:w.transition_id,anchor_generation:w.anchor_generation,base_ledger:rows.some(x=>x.record_kind==='DOM_EFFECT_PROOF'&&x.binding_id===b.scope.binding_id)?null:structuredClone(b.ledger),delta:structuredClone(m.payload.change.entries.slice(b.ledger.length)),started_at:w.started_at,deadline_at:w.deadline_at,boot:w.boot,profile:w.profile,grant:structuredClone(g)});b.ordinary_authority='INACTIVE';a.session_status='EFFECT_VERIFYING';a.phase='REVALIDATING';a.commit_fence=null;a.time.clock_quality='UNCONFIRMED';a.record_version=id();w.last_seen_at=now;
  if(new TextEncoder().encode(JSON.stringify(w)).length>8192)fail('STORE_CAPACITY');
  sessionReq.onsuccess=()=>{journalReq.onsuccess=()=>{if(!sessionReq.result||!journalReq.result){tx.abort();return;}closeInterval(a,sessionReq.result,journalReq.result,tx);sessionReq.result.status='EFFECT_VERIFYING';saveSession(tx,sessionReq.result,journalReq.result);tx.objectStore('metadata').put(a);};};
  clearTimeout(this.timer);this.timer=setTimeout(()=>c.serial(()=>this.expire()).catch(()=>{}),Math.max(1,w.deadline_at-now));this.timer.unref?.();
 }
 confirm(a,b,c,op,tx){this.check(a);const g=this.grant(a,b);if(!op||op.phase!=='COMPLETED'||op.command.payload.operation!=='APPLY'||c.round_id!==op.command.payload.round_id||!g||g.phase!=='OPEN'||g.operation_id!==c.operation_id||!same(c.dom_cap,this.cap(a.effect_transition,g)))fail('UNAUTHORIZED_SENDER');if(!effectConfirmed(c.effect_evidence)&&!coverageConfirmed(c.coverage_evidence))fail('INVALID_EFFECT_EVIDENCE');tx.objectStore('metadata').add({key:'a1:dom:'+g.grant_id+':confirmed',record_kind:'DOM_EFFECT_PROOF',phase:'CONFIRMED',session_id:a.session_id,binding_id:b.scope.binding_id,transition_id:a.effect_transition.transition_id,grant:structuredClone(g),effect:structuredClone(c.effect_evidence),coverage:structuredClone(c.coverage_evidence),confirmed_at:Date.now()});g.phase='CONFIRMED';b.current_effect=structuredClone(c.effect_evidence);b.current_coverage=structuredClone(c.coverage_evidence);b.evidence_generation=a.generation;a.record_version=id();}
 async after(m){const b=await this.core.bundle();if(!this.pending(b?.a))return;if(m.payload.change?.kind==='LEDGER_PLAN'&&this.core.env.onEffectWait){this.reportPending=true;try{await this.core.env.onEffectWait();}catch(e){await this.core.markUnknown('STORE_UNCONFIRMED');throw e;}finally{this.reportPending=false;}}this.core.requestCheck();}
 async finish(bundle){
  const c=this.core,frames=[];
  try{this.check(bundle.a);if(this.reportPending||bundle.a.effect_transition.pending_query_bindings?.length||bundle.a.effect_transition.grants.some(g=>g.phase!=='CONFIRMED'))return false;
  for(const g of bundle.a.effect_transition.grants){const b=bundle.bindings.find(b=>b.scope.binding_id===g.binding_id),f=await c.p1.frame(b);if(f.url_sha256!==g.native_hash){const error=new Error('REVALIDATION_REQUIRED',{cause:{stage:'DOM_NATIVE_REVALIDATION',native_observation:{origin:'ROOT_DOM_FINISH_NATIVE',reason:'SAME_DOCUMENT_NATIVE_VIEW_CHANGED',observed_at:new Date(c.now()).toISOString(),tab_id:b.scope.tab_id,document_id:f.documentId,authority_granted:false}}});c.rememberGuardFailure?.(error,bundle.a,'DOM_NATIVE_REVALIDATION','SAME_DOCUMENT_URL_CHANGE',{same_document:f.documentId===b.scope.document_id,native_url_changed:f.url_sha256!==g.native_hash});throw error;}frames.push([g,b,f]);}
  await c.updateBundle(bundle,({a,rows,tx})=>{this.check(a);for(const [g,b]of frames){const current=rows.find(x=>x.key===b.key),proof=rows.find(x=>x.key==='a1:p1:NATIVE_BINDING_PROOF:'+g.binding_id),op=rows.find(x=>x.record_kind==='A1_OPERATION'&&x.operation_id===g.operation_id&&x.binding_id===g.binding_id),receipt=rows.find(x=>x.key==='a1:receipt:'+g.binding_id+':'+g.plan_write_id);if(!current||current.record_version!==b.record_version||proof?.record_version!==g.proof_version||op?.fingerprint!==g.operation_fingerprint||!receipt?.first_response||current.resolution!=='NONE')fail('GENERATION_CHANGED');current.ordinary_authority='ACTIVE';current.record_version=id();tx.objectStore('metadata').put(current);}a.effect_transition.phase='READY';a.record_version=id();tx.objectStore('metadata').put(a);return a;});return true;
  }catch(error){
   c.rememberDomFailure?.(bundle,error);
   // An aborted exact CAS may observe a newer authenticated plan in this same
   // DP window. Never replay the old completion or activate its old grant.
   if(error?.message!=='GENERATION_CHANGED'||error.cause?.stage!=='AGGREGATE_CAS_GUARD')throw error;
   const fresh=await c.bundle(),a=fresh?.a,old=bundle.a,n=a?.effect_transition,w=old.effect_transition;
   const stable=['owner_context','session_id','executor_id','generation','session_revision','desired_revision','intent','session_status','phase','boot_epoch','profile_epoch','dom_transition_contract'];
   if(!a||stable.some(k=>a[k]!==old[k])||a.intent==='END'||a.nr_first_failure||fresh.ownerFenceEpoch!==bundle.ownerFenceEpoch||!same(a.snapshot_ref,old.snapshot_ref)||!same(a.r0,old.r0)||!same(a.native_transition,old.native_transition)||fresh.state.journal.revision!==bundle.state.journal.revision||fresh.state.journal.action_seq!==bundle.state.journal.action_seq||!this.pending(a)||!n||!w||['version','transition_id','anchor_generation','started_at','deadline_at','boot','profile'].some(k=>n[k]!==w[k])||n.grants.length!==w.grants.length)throw error;
   this.check(a);let advanced=false;
   const fixed=['binding_id','operation_id','operation_fingerprint','scope_hash','credential_hash','native_hash','proof_version','fence','generation'];
   for(const prior of w.grants){const current=n.grants.find(g=>g.binding_id===prior.binding_id);if(!current||fixed.some(k=>current[k]!==prior[k])||current.plan_version<prior.plan_version)throw error;if(current.plan_version>prior.plan_version){
    const binding=fresh.bindings.find(b=>b.scope.binding_id===current.binding_id),original=bundle.bindings.find(b=>b.scope.binding_id===current.binding_id),plan=await c.store.read('a1:dom:'+current.grant_id+':plan'),receipt=await c.store.read('a1:receipt:'+current.binding_id+':'+current.plan_write_id),proof=await c.store.read('a1:p1:NATIVE_BINDING_PROOF:'+current.binding_id),operation=await c.store.read('a1:operation:'+current.binding_id+':'+current.operation_id);
    const command=structuredClone(operation?.command);if(command)delete command.request_id;
    if(!operation||!valid(operation,'operation')||operation.phase!=='COMPLETED'||operation.fingerprint!==current.operation_fingerprint||!command||await digest(command)!==operation.fingerprint||operation.command.payload.operation!=='APPLY'||!same(operation.command.payload.scope,binding?.scope)||!valid(operation.first_response,'control_ok')||operation.first_response.data.operation_id!==current.operation_id||!same(operation.first_response.data.scope,binding?.scope)||!binding||!original||!same(binding.scope,original.scope)||binding.resolution!=='NONE'||binding.apply_closed||proof?.record_version!==current.proof_version||plan?.record_kind!=='DOM_EFFECT_PROOF'||plan.session_id!==a.session_id||plan.binding_id!==current.binding_id||plan.transition_id!==n.transition_id||!same({...plan.grant,phase:current.phase},current)||receipt?.record_kind!=='A1_WRITE_RECEIPT'||receipt.phase!=='COMPLETED'||receipt.binding_id!==current.binding_id||receipt.write_id!==current.plan_write_id||!same(receipt.first_response?.data?.view?.dom_cap,this.cap(n,current)))throw error;
    advanced=true;
   }else if(!same(current,prior))throw error;}
   if(!advanced)throw error;
   const latest=await c.bundle();if(!latest||latest.ownerFenceEpoch!==fresh.ownerFenceEpoch||!same(latest.a,a)||fresh.bindings.some(b=>{const current=latest.bindings.find(x=>x.key===b.key);return !current||current.record_version!==b.record_version;}))throw error;
   this.check(latest.a);c.requestCheck();return false;
  }
 }
}
