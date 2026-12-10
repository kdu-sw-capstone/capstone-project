import {AlwaysSiteDnr} from './always-site-dnr.mjs';
import {AdditionalDnrCoordinator} from '../src/additional-dnr-coordinator.js';
import {AdditionalDnrStore} from '../src/additional-dnr-store.js';
import {createMemberDB} from '../member-a1/db.mjs';
import {LEGACY_DNR_REGISTRY_DB} from '../src/additional-dnr-legacy-writer.js';
import {digest} from '../a1/contract.mjs';
import {createSiteQuotaLedger,quotaPolicies} from '../src/site-quota-ledger.js';
import {evaluateSiteWindows,reservationWindowPhase} from '../src/additional-site-windows.js';
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const need=(v,c)=>{if(!v)throw Error(c);},same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
// Wait for mildly fast server clocks while retaining catalogue expiry and owner checks.
const MAX_CATALOGUE_ISSUE_WAIT_MS=3000;
const matches=(rule,url)=>{try{const u=new URL(url),host=u.hostname.toLowerCase().replace(/\.$/,'');return rule.condition.resourceTypes?.includes('main_frame')&&new RegExp(rule.condition.regexFilter,rule.condition.isUrlFilterCaseSensitive?'':'i').test(url)&&!(rule.condition.excludedRequestDomains??[]).some(d=>host===d||host.endsWith('.'+d));}catch{return false;}};
// Private root composition only. No runtime message endpoint or login promotion.
export function createAlwaysSiteRuntime({chrome,indexedDB,locks,hostPolicy,auth,
 getCatalogue,browserReservationUsage,assertWritersGuarded=()=>false,authWriteState=()=>globalThis.FocurveMemberAuth?.AuthStore.writeState(),
 assertDeployment=state=>globalThis.FocurveDeploymentBinding.assertInput(state),now=Date.now,
 waitForCatalogueIssue=delay=>new Promise(resolve=>setTimeout(resolve,delay))}){
 need(chrome?.runtime?.id&&indexedDB&&hostPolicy&&auth,'ALWAYS_RUNTIME_DEPENDENCY_REQUIRED');
 const dnr=chrome.declarativeNetRequest,db=createMemberDB(indexedDB,LEGACY_DNR_REGISTRY_DB),store=new AdditionalDnrStore(db);
 const coordinator=new AdditionalDnrCoordinator({store,dnr,locks,assertWritersGuarded});
 const blockedPage=chrome.runtime.getURL('blocked/blocked.html'),alarm='focurve-site-always-refresh';
 let cache=null,epoch=0,disposed=false,pending=null,lastError=null,startupTask=null;
 let timeSource=null, boundaryTimer=null, planQueue=Promise.resolve();
 function serialPlan(operation){
  const task=planQueue.then(operation);
  planQueue=task.catch(()=>{});
  return task;
 }
 function scopedPlan(base,timed,next,baseUntil){
  const sites=new Map(base.map(site=>[site.canonical_host,site]));
  for(const {scope} of timed){
   const prior=sites.get(scope.host);
   sites.set(scope.host,{...prior,canonical_host:scope.host,include_subdomains:scope.include_subdomains||prior?.include_subdomains===true,
    ...(prior?{}:{purpose:'QUOTA'})});
  }
  return {next,sites:[...sites.values()].sort((a,b)=>a.canonical_host.localeCompare(b.canonical_host)),
   deadlineSnapshot:timed.length?{base,timed,baseUntil}:null};
 }
 function persistedPlan(snapshot,timestamp){
  const base=snapshot.baseUntil===null||timestamp<snapshot.baseUntil?snapshot.base:[];
  const timed=snapshot.timed.filter(({until})=>timestamp<until);
  const next=Math.min(...timed.map(({until})=>until),
   base.length?(snapshot.baseUntil??Infinity):Infinity);
  const plan=scopedPlan(base,timed,Number.isFinite(next)?next:null,base.length?snapshot.baseUntil:null);
  if(!plan.deadlineSnapshot&&base.length)plan.deadlineSnapshot={base,timed,baseUntil:snapshot.baseUntil};
  return plan;
 }
 const quota=chrome.storage?.local?createSiteQuotaLedger(chrome.storage.local,locks):null;
 async function timePlan(entry,timestamp){
  const sites=new Map();
  let next=null;
  for(const policy of entry?.pack.runtime_policies??[]){
   if(policy.enabled!==true||policy.kind!=='SITE_TIME')continue;
   const {reasons,nextCheckAtMs}=evaluateSiteWindows(policy.windows,timestamp,policy.reservation);
   if(nextCheckAtMs!==null&&(next===null||nextCheckAtMs<next))next=nextCheckAtMs;
   if(!reasons.length)continue;
   for(const {host,include_subdomains} of [policy.scope,...(policy.reservation?.additional_scopes??[])]){
    sites.set(host,{canonical_host:host,include_subdomains:include_subdomains||sites.get(host)?.include_subdomains===true});
   }
  }
  if(quota&&entry){
   const usage=await quota.plan(entry.pack,timestamp);
   const baseDeadline=Math.min(next??Infinity,usage.dailyBoundary??Infinity);
   if(usage.boundary!==null&&(next===null||usage.boundary<next))next=usage.boundary;
   for(const scope of usage.dailyBlocked??usage.blocked){
    const prior=sites.get(scope.host);
    sites.set(scope.host,{canonical_host:scope.host,include_subdomains:scope.include_subdomains||prior?.include_subdomains===true,
      ...(prior?{}:{purpose:'QUOTA'})});
   }
   return scopedPlan([...sites.values()],usage.timedCutoffs??[],next,Number.isFinite(baseDeadline)?baseDeadline:null);
  }
  return scopedPlan([...sites.values()],[],next,next);
 }
 const owner=async()=>{
  const state=await (typeof auth.browserStatus==='function'?auth.browserStatus():auth.status());
  need(state.phase==='LINKED'&&/^[1-9][0-9]*$/.test(state.owner_user_id)&&UUID.test(state.executor_id)&&!state.error&&!state.recovery_pending,'MEMBER_AUTH_REQUIRED');
  assertDeployment(state);return state;
 };
 const liveCatalogue=entry=>!!entry&&!disposed&&cache===entry&&entry.epoch===epoch&&now()>=entry.original.issued_at_ms&&
  now()<entry.original.expires_at_ms&&authWriteState()===entry.authToken&&!entry.authToken?.pending;
 const current=entry=>liveCatalogue(entry)&&(!entry.timeSource||entry.timeSource===timeSource&&entry.timeSource.current())&&
  (entry.timePlan.next===null||now()<entry.timePlan.next);
 const source={read:async()=>{need(cache&&current(cache),'ALWAYS_NOT_CURRENT');const entry=cache;return {original:structuredClone(entry.original),reservations:structuredClone(entry.timePlan?.sites??[]),reservationBoundary:entry.timePlan?.next??null,deadlineSnapshot:structuredClone(entry.timePlan.deadlineSnapshot),isCurrent:()=>current(entry)};},verifyOriginal:async original=>cache&&current(cache)&&await digest(original)===cache.originalHash,isCurrent:()=>cache&&current(cache)};
 const priorityProof=async({rules,dynamic,session})=>{
  if(rules.some(r=>r.action?.type!=='redirect'))return false;
  const minimum=Math.min(...rules.map(r=>r.priority));
  // Our exceptions emit no allow action. Refuse any existing allow that could
  // suppress our BLOCK; other purposes' block/redirect effects are left intact.
  return [...dynamic,...session].every(r=>!['allow','allowAllRequests'].includes(r.action?.type)||Number.isSafeInteger(r.priority)&&r.priority<minimum);
 };
 const controller=new AlwaysSiteDnr({coordinator,hostPolicy,source,blockedPageUrl:blockedPage,verifyCoexistence:priorityProof,now});
 // Recovery may retain an already installed effect only for its original, still-live lease.
 // No account queue entry, network request, ledger write, or Chrome mutation is allowed here.
 async function inspectRecovery(expected,{requireClosed=false}={}){
  const {owner_user_id,executor_id,server_url,web_origin}=expected??{};
  if(disposed||!/^[1-9][0-9]*$/.test(owner_user_id)||!UUID.test(executor_id))return false;
  if(globalThis.FOCURVE_DEPLOYMENT?.contract==='TEAM_BETA_API_1'){
   try{globalThis.FocurveDeploymentBinding.assertInput({server_url,web_origin});}catch{return false;}
  }else if(server_url!=='https://localhost:18449/api/v1'||web_origin!=='https://localhost:18449')return false;
  return controller.serial(()=>coordinator.exclusive(async()=>{
   const row=await controller.read(),registry=await store.read(),dynamic=await dnr.getDynamicRules();
   const claims=registry.claims.filter(c=>c.restore_state!=='RELEASED');
   if(registry.operations.some(op=>op.state!=='RELEASED'))return false;
   if(!row||row.phase==='CLOSED'){
    if(dynamic.length||claims.length||row?.groups.some(g=>g.released!==true))return false;
    return requireClosed?'CLOSED':true;
   }
   if(requireClosed)return false;
   const live=row.groups.filter(g=>!g.released),original=row.current_source;
   if(row.phase!=='ACTIVE'||live.length!==1||row.owner_key!=='MEMBER:'+owner_user_id||row.executor_id!==executor_id||
      original?.owner_key!==row.owner_key||original.executor_id!==executor_id||original.installation_id!==executor_id||
      original.extension_id!==chrome.runtime.id||original.web_origin!==web_origin||original.server_url!==server_url||
      original.expires_at_ms!==row.current_expires_at_ms||!Number.isSafeInteger(row.current_expires_at_ms)||
      row.reservation_boundary_ms!=null&&now()>=row.reservation_boundary_ms||
      now()<original.issued_at_ms||now()>=original.expires_at_ms||await digest(original)!==row.current_source_sha256)return false;
   const group=live[0];
   if(group.effect_evidence?.kind!=='OWNED_DNR_READBACK'||!group.rules.length||
      claims.length!==group.rules.length||group.claims.length!==claims.length||dynamic.length!==claims.length)return false;
   for(const rule of group.rules){
    const saved=group.claims.find(c=>c.rule_key.rule_id===rule.id),actual=claims.find(c=>c.claim_id===saved?.claim_id);
    if(!saved||!actual||actual.restore_state!=='APPLIED'||actual.rule_key.rule_store!=='DYNAMIC'||
       actual.rule_key.rule_id!==rule.id||actual.generation!==group.generation||actual.owner_binding_id!==row.owner_binding_id||
       actual.rule_sha256!==saved.rule_sha256||actual.rule_sha256!==await digest(rule))return false;
   }
   await controller.verifyFootprint(row);
   return !disposed&&now()<row.current_expires_at_ms;
  }));
 }
 async function retainRecoveryLease(){
  const retained=r=>r?.browser_lease_held===true&&r.account_channel==='BROWSER_LOGIN_1'&&
   ['AUTH_RECOVERY_REQUIRED','REQUESTING','LINK_PENDING'].includes(r.phase);
  const r=await auth.store?.get();
  if(!retained(r)||!await inspectRecovery(r))return 0;
  const row=await controller.read(),last=await auth.store.get();
  if(!retained(last)||last.owner_user_id!==r.owner_user_id||last.executor_id!==r.executor_id||
     last.server_url!==r.server_url||last.web_origin!==r.web_origin||row?.phase!=='ACTIVE'||
     row.owner_key!=='MEMBER:'+r.owner_user_id||row.executor_id!==r.executor_id||now()>=row.current_expires_at_ms)return 0;
  return row.current_expires_at_ms;
 }
 const rulePurpose=rule=>rule.action?.redirect?.url?.startsWith(blockedPage+'?')
  ?new URL(rule.action.redirect.url).searchParams.get('purpose'):null;
 const reservationRule=rule=>rulePurpose(rule)==='RESERVATION';
 const siteTimeRule=rule=>['RESERVATION','QUOTA'].includes(rulePurpose(rule));
 async function enforceOpenSiteTime(tabId,entry=cache){
  if(!current(entry)||!entry.timePlan.sites.length||!chrome.tabs?.get)return;
  const tab=await chrome.tabs.get(tabId).catch(()=>null);
  if(!tab?.active||tab.incognito||tab.pendingUrl||!tab.url)return;
  const rules=await dnr.getDynamicRules();
  if(!rules.some(rule=>siteTimeRule(rule)&&matches(rule,tab.url)))return;
  const latest=await chrome.tabs.get(tabId).catch(()=>null);
  if(current(entry)&&latest?.active&&!latest.incognito&&!latest.pendingUrl&&latest.url===tab.url){
   await chrome.tabs.update(tabId,{url:tab.url}).catch(()=>{});
  }
 }
 const onTabActivated=({tabId})=>{void enforceOpenSiteTime(tabId).catch(()=>{});};
 chrome.tabs?.onActivated?.addListener(onTabActivated);
 function verifiedTime(executor){
  return timeSource?.pack.executor_id===executor&&timeSource.current()?timeSource:null;
 }
 async function applyPlan(entry,timestamp){
  const {original,timePlan:plan}=entry;
  const hasNewSiteTimeBlock=plan.sites.some(site=>
   !cache?.timePlan.sites.some(previous=>previous.canonical_host===site.canonical_host&&previous.include_subdomains===site.include_subdomains));
  cache=entry;
  // Share the installation writer epoch; do not take over every refresh.
  if((await store.read()).writer_epoch===0)await coordinator.startWriter();
  const result=await controller.onSettingsChanged({});
  need(current(entry),'ALWAYS_NOT_CURRENT');
  clearTimeout(boundaryTimer);boundaryTimer=null;
  if(plan.next!==null)boundaryTimer=setTimeout(runRefresh,Math.min(2147483647,Math.max(0,plan.next-now())));
  boundaryTimer?.unref?.();
  await chrome.alarms.create(alarm,{when:Math.min(original.expires_at_ms,timestamp+30000,plan.next??Infinity)});
  lastError=null;
  if(browserReservationUsage&&entry.timeSource)void reportQuotaEnforcement(entry).catch(()=>{});
  if(hasNewSiteTimeBlock&&chrome.tabs?.query){
   void chrome.tabs.query({active:true}).then(tabs=>Promise.all(tabs.map(tab=>enforceOpenSiteTime(tab.id,entry)))).catch(()=>{});
  }
  return result;
 }
 function reconcileLocalTime(){
  return serialPlan(async()=>{
   const entry=cache;
   if(!liveCatalogue(entry))return false;
   const candidate=verifiedTime(entry.original.executor_id);
   const snapshot=entry.restored&&entry.timePlan.deadlineSnapshot;
   if(!candidate&&!snapshot)return false;
   const timestamp=now();
   const plan=candidate?await timePlan(candidate,timestamp):persistedPlan(snapshot,timestamp);
   if(!liveCatalogue(entry)||candidate&&(candidate!==timeSource||!candidate.current()))return false;
   await applyPlan({...entry,timeSource:candidate,timePlan:plan,restored:!candidate&&!!plan.deadlineSnapshot},timestamp);
   return true;
  });
 }
 function recoverTimedDeadline(row){
  return serialPlan(async()=>{
   if(cache||row?.phase!=='ACTIVE'||!row.deadline_snapshot||now()>=row.current_expires_at_ms)return false;
   const before=await owner(),token=authWriteState(),attempt=epoch,original=row.current_source;
   if(!token||token.pending||original?.purpose!=='SITE_ALWAYS'||original.owner_key!=='MEMBER:'+before.owner_user_id||
      original.executor_id!==before.executor_id||original.installation_id!==before.executor_id||original.extension_id!==chrome.runtime.id||
      original.web_origin!==before.web_origin||original.server_url!==before.server_url||
      original.expires_at_ms!==row.current_expires_at_ms||await digest(original)!==row.current_source_sha256||
      await digest(row.deadline_snapshot)!==row.deadline_snapshot_sha256||
      !same(row,await controller.read())||epoch!==attempt||authWriteState()!==token||disposed)return false;
   const timestamp=now();
   if(timestamp<original.issued_at_ms||timestamp>=original.expires_at_ms)return false;
   const plan=persistedPlan(row.deadline_snapshot,timestamp);
   await applyPlan({original,originalHash:row.current_source_sha256,epoch,authToken:token,
    timeSource:null,timePlan:plan,restored:!!plan.deadlineSnapshot},timestamp);
   return true;
  });
 }
 function refresh({afterPending=false}={}){
  if(pending){
   // Settings saved after an in-flight catalogue was read need a new read.
   if(afterPending)return pending.catch(()=>{}).then(()=>refresh());
   return pending;
  }
  const task=(async()=>{
   need(!disposed,'ALWAYS_RUNTIME_DISPOSED');const attemptEpoch=epoch;
   const before=await owner(),expected={owner_user_id:before.owner_user_id,executor_id:before.executor_id};
   const fetchCatalogue=getCatalogue??(input=>auth.browserSiteCatalogue(input));
   need(typeof fetchCatalogue==='function','ALWAYS_SOURCE_REQUIRED');
   const token=authWriteState();need(token&&token.pending===false,'AUTH_WRITE_PENDING');
   const original=await fetchCatalogue(expected),after=await owner();
   need(after.owner_user_id===before.owner_user_id&&after.executor_id===before.executor_id&&authWriteState()===token&&!token?.pending,'AUTH_OWNER_MISMATCH');
   const observedAt=now();
   need(original?.purpose==='SITE_ALWAYS'&&original.owner_key==='MEMBER:'+before.owner_user_id&&original.executor_id===before.executor_id&&original.installation_id===before.executor_id&&original.extension_id===chrome.runtime.id&&original.server_url===before.server_url&&original.web_origin===before.web_origin&&UUID.test(original.configuration_id)&&Number.isSafeInteger(original.revision)&&original.revision>0&&original.catalog_complete===true&&Array.isArray(original.sites)&&Number.isSafeInteger(original.issued_at_ms)&&Number.isSafeInteger(original.expires_at_ms)&&original.issued_at_ms<original.expires_at_ms&&original.expires_at_ms>observedAt&&typeof original.server_instance==='string'&&original.server_instance.length>0,'ALWAYS_CATALOGUE_INVALID');
   const hash=await digest({owner:original.owner_key,executor:original.executor_id,id:original.configuration_id,revision:original.revision,sites:original.sites});
   need(hash===original.policy_sha256,'ALWAYS_CATALOGUE_HASH');
   const originalHash=await digest(original);need(epoch===attemptEpoch&&!disposed,'ALWAYS_NOT_CURRENT');need(authWriteState()===token&&token.pending===false,'AUTH_WRITE_PENDING');
   let timestamp=now();
   if(original.issued_at_ms>timestamp){
    // Keep a valid existing effect during the wait, without making the new catalogue eligible early.
    const previous=cache,scheduled=timeSource;
    // A saved schedule can supersede the cached plan before its new
    // catalogue becomes usable. Verify the old catalogue lease independently.
    const previousLeaseValid=()=>!previous||liveCatalogue(previous)&&
      (previous.timePlan.next===null||now()<previous.timePlan.next);
    const eligibleAt=original.issued_at_ms;
    need(eligibleAt-timestamp<=MAX_CATALOGUE_ISSUE_WAIT_MS&&previousLeaseValid(),'ALWAYS_CATALOGUE_INVALID');
    if(previous?.original.configuration_id===original.configuration_id){
     need(original.revision>=previous.original.revision,'ALWAYS_STALE_REVISION');
     need(original.revision!==previous.original.revision||original.policy_sha256===previous.original.policy_sha256,'ALWAYS_REVISION_CONFLICT');
    }
    const verifiedSchedule=scheduled?.pack.executor_id===before.executor_id&&scheduled.current()?scheduled:null;
    const boundary=verifiedSchedule?(await timePlan(verifiedSchedule,timestamp)).next:null;
    const deadline=Math.min(previous?.original.expires_at_ms??Infinity,previous?.timePlan.next??Infinity,boundary??Infinity);
    const remaining=eligibleAt-now();
    need(eligibleAt<deadline&&remaining<=MAX_CATALOGUE_ISSUE_WAIT_MS,'ALWAYS_CATALOGUE_INVALID');
    if(remaining>0)await waitForCatalogueIssue(remaining);
    const confirmed=await owner();
    timestamp=now();
    need(confirmed.owner_user_id===before.owner_user_id&&confirmed.executor_id===before.executor_id&&authWriteState()===token&&!token.pending,'AUTH_OWNER_MISMATCH');
    need(epoch===attemptEpoch&&!disposed&&cache===previous&&timeSource===scheduled&&(!verifiedSchedule||verifiedSchedule.current()),'ALWAYS_NOT_CURRENT');
    need(timestamp<deadline&&previousLeaseValid(),'ALWAYS_CATALOGUE_INVALID');
   }
   need(Number.isSafeInteger(timestamp)&&original.issued_at_ms<=timestamp&&original.expires_at_ms>timestamp,'ALWAYS_CATALOGUE_INVALID');
   return serialPlan(async()=>{
    const candidate=verifiedTime(before.executor_id);
    const observed=now();
    const snapshot=cache?.restored&&cache.original.executor_id===before.executor_id&&cache.authToken===token
     ?cache.timePlan.deadlineSnapshot:null;
    const plan=candidate||!snapshot?await timePlan(candidate,observed):persistedPlan(snapshot,observed);
    need(epoch===attemptEpoch&&authWriteState()===token,'ALWAYS_NOT_CURRENT');
    if(candidate)need(candidate===timeSource&&candidate.current(),'ALWAYS_NOT_CURRENT');
    return applyPlan({original:structuredClone(original),originalHash,epoch,authToken:token,
     timeSource:candidate,timePlan:plan,restored:!candidate&&!!plan.deadlineSnapshot},observed);
   });
  })().catch(async error=>{
   lastError=error.message;cache=null;epoch++;
   let deadline=0;
   if(['MEMBER_AUTH_REQUIRED','AUTH_RESPONSE_UNCONFIRMED'].includes(error.message)){
    try{deadline=await retainRecoveryLease();}catch{}
   }
   if(!deadline){try{await controller.close('AUTHORITY_UNCONFIRMED');}catch{}}
   try{await chrome.alarms.create(alarm,{when:Math.min(now()+5000,deadline||Infinity)});}catch{}
   throw error;
  }).finally(()=>{if(pending===task)pending=null;});
  pending=task;
  return task;
 }
 // A focus snapshot can leave an effect to the independent dynamic writer only
 // after its exact registered host versions and installed rules have been read back.
 async function assertFocusCoverage(sites,identity){
  const entry=cache;
  need(current(entry)&&entry.original.owner_key===identity.owner_key&&entry.original.executor_id===identity.executor_id&&
    Array.isArray(sites)&&sites.length===entry.original.sites.length,'ALWAYS_COVERAGE_UNCONFIRMED');
  const registered=new Map(entry.original.sites.map(s=>[s.site_id,s]));
  for(const site of sites){
   const actual=registered.get(site.site_id);
   need(actual&&actual.version===site.version&&actual.canonical_host===site.canonical_host&&
      actual.include_subdomains===site.include_subdomains&&actual.access_policy===site.access_policy&&
      actual.block_timing===site.block_timing,'ALWAYS_COVERAGE_CHANGED');
  }
  const row=await controller.read();
  need(row?.phase==='ACTIVE'&&(row.catalogue_sha256??row.policy_sha256)===entry.original.policy_sha256,'ALWAYS_COVERAGE_UNCONFIRMED');
  await controller.verifyFootprint(row);need(current(entry),'ALWAYS_NOT_CURRENT');
 }
 function refreshAtBoundary(){
  return reconcileLocalTime().catch(error=>{lastError=error.message;}).then(()=>refresh());
 }
 function runRefresh(){
  void refreshAtBoundary().catch(()=>{});
 }
 function setSiteTimePackage(pack,isCurrent){
  if(disposed)return Promise.resolve();
  const next=pack?.runtime_policies?.some(policy=>policy.kind==='SITE_TIME'&&(policy.windows?.length||policy.enabled===true&&policy.daily_limit_ms>0))
   &&typeof isCurrent==='function'&&isCurrent() ? {pack:structuredClone(pack),current:isCurrent}:null;
  if(next&&timeSource?.pack.package_id===next.pack.package_id){timeSource.current=isCurrent;return Promise.resolve();}
  if(!next&&!timeSource)return Promise.resolve();
  timeSource=next;
  return refresh({afterPending:true});
 }
 async function logout(){epoch++;cache=null;startupTask=null;timeSource=null;clearTimeout(boundaryTimer);boundaryTimer=null;return controller.onLogout();}
 function startup(){if(startupTask)return startupTask;const task=(async()=>{const row=await controller.read();if(row&&row.phase!=='CLOSED'&&(row.phase!=='ACTIVE'||now()>=row.current_expires_at_ms))await controller.recover();
  else await recoverTimedDeadline(row).catch(error=>{lastError=error.message;});
  return refresh();})();startupTask=task;task.catch(async error=>{if(startupTask===task)startupTask=null;lastError=error.message;try{await chrome.alarms.create(alarm,{when:now()+5000});}catch{}});return task;}
 async function getOwnedEffect(draft,detail,receipt=null){
  if(pending&&(!cache||!current(cache))){try{await pending;}catch{return null;}}
  const observedNow=receipt&&now===Date.now?performance.timeOrigin+performance.now():now();
  const entry=cache;if(!entry||!current(entry)||draft?.outcome!=='BLOCKED'||!Number.isSafeInteger(draft.fence)||draft.fence<1||draft.web_origin!==entry.original.web_origin||draft.owner_key!==entry.original.owner_key||draft.executor_id!==entry.original.executor_id||!UUID.test(draft.navigation_id)||!(UUID.test(detail?.documentId)||typeof detail?.documentId==='string'&&/^[0-9a-f]{32}$/i.test(detail.documentId))||detail.tabId!==draft.tab_id||detail.frameId!==0||detail.documentLifecycle!=='active'||!Number.isFinite(detail.timeStamp)||!Number.isFinite(draft.started_at)||detail.timeStamp<draft.started_at||detail.timeStamp>observedNow)return null;
  let ruleTarget='https://'+draft.target_host+'/';
  if(receipt){
   if(receipt.kind!=='OWN_REDIRECT_DOCUMENT'||receipt.tabId!==detail.tabId||receipt.frameId!==0||receipt.documentId!==detail.documentId||
     receipt.documentLifecycle!==detail.documentLifecycle||receipt.redirectUrl!==detail.url||receipt.confirmedAt!==detail.timeStamp||
     !Number.isFinite(receipt.redirectedAt)||receipt.redirectedAt<draft.started_at||receipt.redirectedAt>detail.timeStamp||typeof receipt.isCurrent!=='function')return null;
   if(!URL.canParse(receipt.sourceUrl))return null;
   const url=new URL(receipt.sourceUrl);
   if(!['http:','https:'].includes(url.protocol)||url.hostname.toLowerCase().replace(/\.$/,'')!==draft.target_host)return null;
   ruleTarget=receipt.sourceUrl;
  }else if(!Array.isArray(detail.transitionQualifiers)||detail.transitionQualifiers.includes('client_redirect'))return null;
  const documentCurrent=async()=>{
   if(receipt)return await receipt.isCurrent()===true;
   const frame=await chrome.webNavigation.getFrame({tabId:detail.tabId,frameId:0,documentId:detail.documentId});
   return frame?.documentId===detail.documentId&&(frame.frameId===undefined||frame.frameId===0)&&frame.documentLifecycle==='active'&&frame.url===detail.url&&!frame.errorOccurred;
  };
  const authenticated=await owner();if(authenticated.executor_id!==draft.executor_id||'MEMBER:'+authenticated.owner_user_id!==draft.owner_key||!current(entry))return null;
  const row=await controller.read();if(row?.phase!=='ACTIVE'||row.owner_key!==draft.owner_key||row.executor_id!==draft.executor_id)return null;
  const site=hostPolicy.select(entry.original.sites,'https://'+draft.target_host+'/');
  if(!site||site.site_id!==draft.site_id||site.version!==draft.policy_version||site.canonical_host!==draft.policy_host||site.access_policy!=='BLOCK'||site.block_timing!=='ALWAYS')return null;
  const group=row.groups.find(g=>!g.released&&g.effect_evidence?.kind==='OWNED_DNR_READBACK'&&g.effect_evidence.observed_at_ms<=draft.started_at&&g.original.configuration_id===entry.original.configuration_id&&g.original.revision===entry.original.revision);
  if(!group)return null;
  const historical=[row.current_source,row.previous_source,group.original].some(o=>o&&o.configuration_id===entry.original.configuration_id&&o.revision===entry.original.revision&&Number.isSafeInteger(o.issued_at_ms)&&o.issued_at_ms<=draft.started_at&&o.expires_at_ms>=detail.timeStamp);if(!historical)return null;
  const rule=group.rules.find(r=>r.action.redirect.url===detail.url&&matches(r,ruleTarget));
  if(!rule)return null;
  if(!await documentCurrent())return null;
  const inventory=await store.read(),claim=inventory.claims.find(c=>group.claims.some(g=>g.claim_id===c.claim_id)&&c.rule_key.rule_id===rule.id&&c.rule_key.rule_store==='DYNAMIC'&&c.owner_binding_id===row.owner_binding_id&&c.generation===group.generation&&c.restore_state==='APPLIED');
  if(!claim)return null;
  const actual=await dnr.getDynamicRules(),native=actual.find(r=>r.id===rule.id);if(!native||await digest(native)!==claim.rule_sha256||await digest(rule)!==claim.rule_sha256)return null;
  const fresh=await controller.read();if(!await documentCurrent()||!current(entry)||fresh?.phase!=='ACTIVE'||fresh.policy_sha256!==row.policy_sha256||!same(fresh.groups,row.groups))return null;
  return {kind:'MATCHED_OWN_RULE',fence:draft.fence,owner_key:draft.owner_key,executor_id:draft.executor_id,site_id:draft.site_id,policy_version:draft.policy_version,navigation_id:draft.navigation_id,tab_id:draft.tab_id,document_id:detail.documentId,target_host:draft.target_host,rule_id:rule.id,redirect_url:detail.url};
 }
 function shouldTrackQuota(executor,host){
  const source=timeSource;
  return !!quota&&source?.pack.executor_id===executor&&source.current()&&quotaPolicies(source.pack,host).length>0;
 }
 function captureQuota(executor,host){
  if(disposed||!shouldTrackQuota(executor,host))return null;
  const source=timeSource,authToken=authWriteState();
  if(!authToken||authToken.pending)return null;
  const isCurrent=()=>!disposed&&source===timeSource&&source.current()&&authWriteState()===authToken;
  return (start,end)=>recordQuota(source,host,start,end,isCurrent);
 }
 async function observeQuota(executor,host,start,end){
  return captureQuota(executor,host)?.(start,end);
 }
 async function recordQuota(source,host,start,end,isCurrent){
  if(!isCurrent())return;
  const from=Math.max(start,Date.parse(source.pack.issued_at));
  const reached=await quota.record(source.pack,host,from,end,isCurrent);
  if(browserReservationUsage&&isCurrent()) {
   void owner().then(state=>browserReservationUsage.observe(state,source.pack,host,from,end,isCurrent)).catch(()=>{});
  }
  if(!reached||!isCurrent())return;
  const applied=await reconcileLocalTime().catch(()=>false);
  if(!applied&&isCurrent())await refresh({afterPending:true});
 }
 async function reportQuotaEnforcement(entry){
  const installation=await owner();
  if(!current(entry)||installation.phase!=='LINKED'||!installation.account_only||
     installation.error||installation.executor_id!==entry.original.executor_id)return;
  const proof=await siteTimeReadback(installation.executor_id);
  if(!proof||!current(entry))return;
  const pack=entry.timeSource.pack;
  for(const claim of proof.quotaEnforcement){
   if(!current(entry))return;
   const sample={sample_id:crypto.randomUUID(),package_id:pack.package_id,
    observed_ms:claim.observed_ms,locked_until_ms:claim.locked_until_ms};
   try{await auth.browserRecordReservationUsage(installation,claim.policy_id,sample);}catch{}
  }
 }
 async function siteTimeReadback(expectedExecutor){
  const entry=cache;
  if(!entry?.timeSource||!current(entry)||entry.original.executor_id!==expectedExecutor)return null;
  return controller.serial(async()=>{
   if(!current(entry))return null;
   const row=await controller.read();
   if(row&&(!['ACTIVE','CLOSED'].includes(row.phase)||row.executor_id!==expectedExecutor||
      row.owner_key!==entry.original.owner_key))return null;
   const timestamp=now(),pack=entry.timeSource.pack;
   const owned=row?.phase==='ACTIVE'?row.groups.filter(group=>!group.released).flatMap(group=>group.rules):[];
   const expected=owned.filter(siteTimeRule);
   const actual=(await dnr.getDynamicRules()).filter(siteTimeRule);
   if(expected.length!==actual.length)return null;
   const hashes=new Map(await Promise.all(actual.map(async rule=>[rule.id,await digest(rule)])));
   for(const rule of expected)if(hashes.get(rule.id)!==await digest(rule))return null;
   const reservations=[],windowRules=actual.filter(reservationRule);
   for(const policy of pack.runtime_policies){
    if(policy.kind!=='SITE_TIME')continue;
    const installed=[policy.scope,...(policy.reservation?.additional_scopes??[])].every(scope=>
     windowRules.some(rule=>matches(rule,'https://'+scope.host+'/')));
    for(const window of policy.windows){
     if(window.kind!=='BLOCK_WINDOW')continue;
     const phase=policy.enabled?reservationWindowPhase(window,timestamp,policy.reservation):'DISABLED';
     if(phase==='ACTIVE'&&!installed)continue;
     reservations.push({policy_id:policy.policy_id,version:policy.version,window_id:window.window_id,phase});
    }
   }
   const quotaRows=quota?await quota.usage(pack,timestamp):[];
   const quotaRules=actual.filter(rule=>rulePurpose(rule)==='QUOTA');
   const quotaEnforcement=quotaRows.flatMap(usage=>{
    if(usage.lock_mode!=='TIMED')return [];
    const expectedLock=usage.in_schedule&&usage.lock_state==='LOCKED';
    const installed=quotaRules.some(rule=>matches(rule,'https://'+usage.scope.host+'/'));
    if(expectedLock!==installed||expectedLock&&usage.locked_until_ms<=now())return [];
    return [{policy_id:usage.policy_id,observed_ms:timestamp,
     locked_until_ms:expectedLock?usage.locked_until_ms:null}];
   });
   const daily_quotas=quotaRows.map(({scope,...usage})=>({
    ...usage,blocked:usage.in_schedule&&(usage.lock_mode==='TIMED'?usage.lock_state==='LOCKED':usage.remaining_ms===0)&&
     actual.some(rule=>siteTimeRule(rule)&&matches(rule,'https://'+scope.host+'/')),
   }));
   return current(entry)?{reservations,daily_quotas,quotaEnforcement}:null;
  });
 }
 const onAlarm=event=>{if(event.name===alarm)void controller.onDeadline().then(()=>cache?refreshAtBoundary():startup()).catch(async error=>{lastError=error.message;try{await chrome.alarms.create(alarm,{when:now()+5000});}catch{}});};
 chrome.alarms.onAlarm.addListener(onAlarm);
 const onStartup=()=>{void startup().catch(async error=>{lastError=error.message;try{await chrome.alarms.create(alarm,{when:now()+5000});}catch{}});};chrome.runtime.onStartup?.addListener(onStartup);
 return Object.freeze({refresh,startup,logout,setSiteTimePackage,siteTimeReadback,
  reservationStates:async executor=>(await siteTimeReadback(executor))?.reservations??null,
  shouldTrackQuota,captureQuota,observeQuota,getOwnedEffect,inspectRecovery,assertFocusCoverage,status:async()=>({state:(await controller.read())?.phase??'CLOSED',last_error:lastError}),dispose:async()=>{disposed=true;epoch++;cache=null;clearTimeout(boundaryTimer);chrome.alarms.onAlarm.removeListener?.(onAlarm);chrome.runtime.onStartup?.removeListener?.(onStartup);chrome.tabs?.onActivated?.removeListener(onTabActivated);return controller.close('DISPOSE');},controller});
}
