// Coalesced notification only. No tick/RELEASE wait, authority or deadline change.
function notifyMemberFeatureProof(core,{flush=()=>flushMemberFeature(),current=()=>globalThis.__memberA1?.core===core,hasPending=()=>typeof memberFeatureInit!=='undefined'&&memberFeatureInit?.pendingProof===true&&memberFeatureInit.adapter===globalThis.__memberA1,report=e=>console.error('MEMBER_FEATURE_EVENT_UNCONFIRMED',e.message)}={}){
 const tick=core.tick.bind(core);let running=null,dirty=false;
 function notify(){if(!current()||!hasPending())return;dirty=true;if(running)return;running=Promise.resolve().then(async()=>{while(dirty){dirty=false;if(!current()||!hasPending())break;await flush();}}).catch(report).finally(()=>{running=null;if(dirty)queueMicrotask(notify);});}
 core.tick=(...args)=>{const pending=tick(...args);pending.then(()=>queueMicrotask(notify),()=>{});return pending;};return notify;
}
globalThis.__memberRootAuthority=new FocurveMemberRoot.RootAuthority(MemberA1DBFactory(indexedDB,'focurve-member-a1-root-authority'));

function memberServicePoll(operation){
 const admission=globalThis.FocurveUserAdmission;
 if(typeof admission?.withServices!=='function')return Promise.reject(Error('INSTALLATION_NOT_READY'));
 return admission.withServices(operation);
}
const memberBrowserFocusInit=Symbol('member browser focus');
let browserFocusActorPending;
async function openBrowserFocusActor(){
 const existing=globalThis.__memberA1;
 if(existing){
  if(existing.scopedTransport!==memberBrowserFocusRuntime.scopedTransport)throw Error('INSTALLATION_NOT_READY');
  try{
   await existing.identity();
   if(globalThis.__memberA1===existing)return existing;
  }catch(error){
   if(error.message!=='OWNER_MISMATCH'||existing.preservedEndScope)throw error;
   const status=await __memberIntegration.auth.status();
   if(status.phase!=='LINKED'||status.recovery_pending||!status.owner_user_id||
      existing.frozen?.executor_id!==status.executor_id||existing.frozen?.authority!==status.server_url||
      existing.frozen?.owner_key==='MEMBER:'+status.owner_user_id)throw error;
   // The previous account has disconnected. Keep its database and open the
   // new owner's database through the normal scoped initializer.
   if(globalThis.__memberA1===existing){
    globalThis.__memberA1=null;
    globalThis.__memberFeatureProofNotify=null;
   }
  }
 }
 if(!browserFocusActorPending){
  const task=initializeMemberA1Unshared(memberBrowserFocusInit);browserFocusActorPending=task;
  const clear=()=>{if(browserFocusActorPending===task)browserFocusActorPending=null;};task.then(clear,clear);
 }
 return browserFocusActorPending;
}
const memberBrowserFocusRuntime=globalThis.FOCURVE_DEPLOYMENT?.accountMode==='BROWSER'&&
 typeof globalThis.FocurveMemberA1Adapter?.createBrowserFocusRuntime==='function'
 ? FocurveMemberA1Adapter.createBrowserFocusRuntime({
   db:MemberA1DBFactory(indexedDB,'focurve-member-a1-root-authority'),getAuth:()=>__memberIntegration.auth,
   getAdapter:()=>globalThis.__memberA1,openAdapter:openBrowserFocusActor,getRoot:()=>__memberRootAuthority,
   getExtensionId:()=>chrome.runtime.id,getAuthFence:()=>FocurveMemberAuth.AuthStore.writeState(),inspectIdle:()=>__memberIntegration.inspectIdle(),
   getOwnerDb:async identity=>MemberA1DBFactory(indexedDB,'focurve-member-a1:'+await MemberA1Contract.digest(identity)),
   readUiHold:async()=> (await chrome.storage.local.get('focurve_user_ui_hold')).focurve_user_ui_hold,
   clearRejectedStart:async (expected,request,isCurrent)=>{
    const key='focurve_user_ui_hold';
    const hold=(await chrome.storage.local.get(key))[key];
    if(!isCurrent()||hold?.action!=='START'||hold.requestId!==request||hold.unconfirmed||hold.errorCode||
       hold.owner_user_id!==expected.owner_user_id||hold.executor_id!==expected.executor_id||hold.session_id||hold.operation_id)
      return false;
    await chrome.storage.local.remove(key);
    return isCurrent();
   },
   inspectRecoveryQueues:async (identity,options)=>{
    if(await globalThis.FocurveVisitObserver?.hasPendingOwnerDelivery(identity)!==false) return false;
    const suffix=await MemberA1Contract.digest(identity);
    const originals=new FocurveMemberExecution.MemberAccessStore({indexedDB,name:'member-a1-site-access:'+suffix});
    const events=new FocurveMemberEvents.MemberEventStore({indexedDB,name:'member-a1-site-events:'+suffix});
    const rows=await originals.originals(identity.owner_key,identity.executor_id,identity.authority);
    const deliveries=await events.list(identity.owner_key,identity.executor_id);
    if(!FocurveMemberEvents.canRetainAccessRows(identity,rows,deliveries))return false;
    return globalThis.FocurveAlwaysSites?.inspectRecovery({owner_user_id:identity.owner_key.slice(7),executor_id:identity.executor_id,server_url:identity.authority,web_origin:new URL(identity.authority).origin},options);
   },
   coordinatedTransportCurrent:(handle,plan)=>globalThis.__memberIntegration?.coordinatedBrowserFocus?.transportCurrent(handle,plan)===true,
   refreshAlways:async()=>globalThis.FocurveAlwaysSites?.refresh(),
   verifyMixed:(sites,identity)=>{if(!globalThis.FocurveAlwaysSites)throw Error('ALWAYS_COVERAGE_UNCONFIRMED');return FocurveAlwaysSites.assertFocusCoverage(sites,identity);},
   onSessionChanged:async()=>{await globalThis.FocurveVisitObserver?.invalidate().catch(()=>{});},
   onBasicReleased:release=>globalThis.__memberIntegration?.browserFocusCadence?.confirmed(
     {...release,mode:'BASIC',action:'END',operation_id:release.session_id},null,{},release.observed_at),
   readEndFence:async()=>{const r=await fetch(chrome.runtime.getURL('preserved-end-context.json'),{cache:'no-store'});
    return r.ok&&(await r.json())?.contract==='PRESERVED_END_DISABLED_1';}
 }):null;
globalThis.__memberIntegration=new FocurveMemberIntegration.MemberIntegrationAdapter({browserFocus:memberBrowserFocusRuntime,
 inspectBrowserRecovery:(expected,options)=>memberBrowserFocusRuntime?.inspectBrowserRecovery(expected,options),authStore:new FocurveMemberAuth.AuthStore(),getInstallation:()=>LocalStore.guestContext(),inspectIdle:async()=>{const s=await GuestSession.state(),rules=await chrome.declarativeNetRequest.getSessionRules();return {active_session_id:(await __memberRootAuthority.current())?.phase==='ACTIVE'?(await __memberRootAuthority.current()).session_id:s&&!['ENDED','START_FAILED','INTERRUPTED'].includes(s.session.status)?s.session.session_id:null,owned_rule_ids:rules.map(r=>r.id),pending_action_count:s&&s.journal.observed!=='RELEASED'?1:0};},callbackUri:chrome.runtime.getURL('popup/popup.html'),clientVersion:chrome.runtime.getManifest().version,openApproval:url=>chrome.tabs.create({url}),indexedDB,dnr:chrome.declarativeNetRequest,tabs:chrome.tabs,blockedPageUrl:chrome.runtime.getURL('blocked/blocked.html')});
// Focus messages share this A1 service worker; do not load the legacy loop.
// An old/missing compiled factory leaves the route unavailable, never enabled.
// Existing trusted composition remains absent/default-deny until supplied.
if(!globalThis.__memberFocusCaller&&typeof globalThis.FocurveCoordinatedFocus?.installFocusMessages==='function')
 globalThis.__memberFocusCaller=FocurveCoordinatedFocus.installFocusMessages(chrome,{getInstalled:()=>globalThis.__memberIntegration?.coordinatedFocus});

if(memberBrowserFocusRuntime && globalThis.__memberFocusCaller &&
   typeof FocurveCoordinatedFocus.createCoordinatedBrowserFocus==='function'){
 const protectedValue=name=>{
   const descriptor=Object.getOwnPropertyDescriptor(globalThis,name);
   return descriptor?.configurable===false && descriptor.writable===false &&
     descriptor.value && Object.isFrozen(descriptor.value) ? descriptor.value : null;
 };
 const installedFactory=FocurveCoordinatedFocus.createInstalledFocusPreparationSource;
 const releaseObserver=protectedValue('FocurveExpiredFocusReleaseObserver');
 const focusClock=FocurveFocusSessionClock.create(chrome.storage.session);
 const installedSource=typeof installedFactory==='function'
   ? installedFactory({
       loadOwner:()=>__memberIntegration.auth.status(),
       ownerFence:()=>FocurveMemberAuth.AuthStore.writeState(),
       openDb:async identity=>MemberA1DBFactory(indexedDB,'focurve-member-a1:'+await MemberA1Contract.digest(identity)),
       readApproval:async(owner,current)=>{
         try{return await __memberIntegration.auth.browserFocusApprovedSelection(owner,current);}
         catch(error){if(error.message==='FOCUS_CAPABILITY_UNCONFIRMED')return null;throw error;}
       },
       reserveExpiredRelease:(owner,current)=>{
         if(releaseObserver?.hasBinding?.(owner.executor_id)===false)throw Error('FOCUS_RECOVERY_HOST_NOT_CONFIGURED');
         return __memberIntegration.auth.browserFocusReserveExpiredRelease(owner,current);
       },
       observeBeforeExpiredRelease:typeof releaseObserver?.begin==='function'
         ? (owner,release,current)=>current()&&releaseObserver.begin({owner,release}) : undefined,
       publishSignedRelease:typeof releaseObserver?.publish==='function'
         ? async (owner,release,pending,current)=>{
             if(!current()||await releaseObserver.publish({owner,release,pending})!==true||!current())return false;
             return __memberIntegration.auth.browserFocusPublishRecovery(owner,pending,current);
           } : undefined,
       clock:focusClock
     }) : null;
 const source=protectedValue('FocurveFocusPreparationSource')??installedSource;
 const capabilityClient=FocurveCoordinatedFocus.createFocusCapabilityClient;
 const usesCap01=source && typeof capabilityClient==='function' &&
   [source.authorization,source.authorizationCurrent].every(method=>typeof method==='function');
 const selection=usesCap01 ? capabilityClient({source,
   negotiate:(owner,offer,current)=>__memberIntegration.auth.browserFocusCapabilitySelection(owner,offer,current)})
   : typeof source?.approvalCurrent==='function'
     ? owner=>__memberIntegration.auth.browserFocusApprovedSelection(owner,()=>source.approvalCurrent(owner))
   : typeof source?.selection==='function' ? source.selection.bind(source) : null;
 const stagedStart=typeof source?.acquireIssued==='function'||typeof source?.writerContext==='function';
 const acquire=stagedStart
   ? async (owner,action,approval,operationId)=>{
       let issued=null;
       const fetchIssued=async current=>{
         issued=await __memberIntegration.auth.browserFocusPreparation(owner,approval.selection,current,
           action==='END'&&typeof source.acquireIssued!=='function'?operationId:null);
         return issued;
       };
       let lease;
       if(typeof source.acquireIssued==='function')lease=await source.acquireIssued(owner,action,fetchIssued);
       else{
         const context=await source.writerContext(owner);
         if(!context||typeof context.current!=='function')throw Error('FOCUS_PREPARATION_UNCONFIRMED');
         await fetchIssued(context.current);
         const endAuthorization=action==='END'&&Date.parse(issued.expires_at)<=Date.now()
           ?await __memberIntegration.auth.browserFocusIssuedEnd(owner,context.current):null;
         lease=await FocurveCoordinatedFocus.acquireExistingFocusWriter({...context,owner,issued,
           endAuthorization,operationId,action});
       }
       return {lease,issued};
     }
   : typeof source?.acquire==='function' ? source.acquire.bind(source) : null;
 const preparation=source === null ? protectedValue('FocurveFocusPreparation')
   : typeof FocurveCoordinatedFocus.createBrowserFocusPreparation==='function' &&
     [selection,acquire,source.release].every(method=>typeof method==='function')
     ? FocurveCoordinatedFocus.createBrowserFocusPreparation({source:{selection,
       acquire,stagedStart,release:source.release.bind(source),
       replayCompletedEnd:source.replayCompletedEnd?.bind(source),
       recoverExpired:typeof source.expiredRecoveryObligation==='function'?async owner=>{
         const obligation=await source.expiredRecoveryObligation(owner);
         const publish=typeof obligation?.publish==='function'?obligation.publish:
           pending=>__memberIntegration.auth.browserFocusPublishRecovery(owner,pending,obligation.isCurrent);
         return obligation?FocurveCoordinatedFocus.recoverPreparedFocus(owner,{...obligation,publish},
           globalThis.FocurveMemberDnrWriter,(result,current)=>
             __memberIntegration.auth.browserFocusRecoveryConfirmation(owner,result,current)):null;
       }:typeof source.recoverExpired==='function'?async owner=>{
         let staged,receipt;
         const recovered=await source.recoverExpired(owner,async (result,current)=>{
           if(!staged||staged.result!==MemberA1Contract.canonical(result))throw Error('FOCUS_RELEASE_UNCONFIRMED');
           receipt=await __memberIntegration.auth.browserFocusRecoveryConfirmation(owner,result,current);
           return receipt;
         },async (db,evidence,guard)=>{
           staged=await FocurveCoordinatedFocus.stageExpiredFocusRecovery(db,owner,evidence,guard);
           return staged;
         },async (db,guard)=>{
           staged=await FocurveCoordinatedFocus.readStagedExpiredFocusRecovery(db,owner,guard);
           return staged;
         });
         if(!recovered)return null;
         if(!receipt||staged.result!==MemberA1Contract.canonical(recovered.result))throw Error('FOCUS_RELEASE_UNCONFIRMED');
         return {...recovered,receipt,staged};
       }:undefined}}) : null;
 const cadence=typeof globalThis.FocurveCoordinatedFocus.createBrowserFocusCadence==='function'
   ?globalThis.FocurveCoordinatedFocus.createBrowserFocusCadence({chrome,locks:navigator.locks,auth:__memberIntegration.auth,
     control:()=>__memberIntegration.coordinatedBrowserFocus,
     startBasic:(account,requestId,minutes)=>navigator.locks.request('focurve-user-ui-operation',{ifAvailable:true},async lock=>{
      if(!lock)return null;
      const holdKey='focurve_user_ui_hold';
      const current=async()=>{
       const owner=await __memberIntegration.auth.status();
       if(owner.phase!=='LINKED'||owner.account_only!==true||owner.error||owner.recovery_pending||
          owner.owner_user_id!==account.owner_user_id||owner.executor_id!==account.executor_id||
          owner.server_url!==account.server_url)throw Error('FOCUS_OWNER_CHANGED');
      };
      await current();
      const hold=(await chrome.storage.local.get(holdKey))[holdKey];
      const marker={action:'START',requestId,owner_user_id:account.owner_user_id,executor_id:account.executor_id};
      const matches=held=>held&&!held.unconfirmed&&Object.entries(marker).every(([key,value])=>held[key]===value);
      if(hold&&!matches(hold))return null;
      const result=await memberBrowserFocusRuntime.perform('START',{...account,minutes},requestId,hold,async()=>{
       await current();
       await chrome.storage.local.set({[holdKey]:{...marker,atUTC:new Date().toISOString()}});
      });
      await current();
      if(!matches((await chrome.storage.local.get(holdKey))[holdKey]))throw Error('FOCUS_PENDING');
      await chrome.storage.local.remove(holdKey);
      return result;
     })})
   :null;
 if(cadence)Object.defineProperty(__memberIntegration,'browserFocusCadence',{value:cadence});
 let lastVisitOperation=null;
 Object.defineProperty(__memberIntegration,'coordinatedBrowserFocus',{value:
  FocurveCoordinatedFocus.createCoordinatedBrowserFocus({preparation,caller:__memberFocusCaller,
   prepareCredential:owner=>__memberIntegration.auth.browserFocusPrepareCredential(owner),
   stagedStart,onConfirmed:async(scope,...state)=>{
    if(lastVisitOperation!==scope.operation_id){
     lastVisitOperation=scope.operation_id;
     await globalThis.FocurveVisitObserver?.invalidate().catch(()=>{});
    }
    return cadence?.confirmed(scope,...state);
   },
   verifyAlways:async(sites,context)=>{
     if(!globalThis.FocurveAlwaysSites)return false;
     await FocurveAlwaysSites.assertFocusCoverage(sites,context);
     return true;
   },
   chromeApi:chrome,writer:globalThis.FocurveMemberDnrWriter,coverage:globalThis.FocurveBrowserDnrCoverage,
   policy:globalThis.FocurveHostPolicy,authenticatedRequest:(handle,plan)=>__memberIntegration.auth.browserCoordinatedFocusRequest(handle,plan)})});
}

globalThis.initializeMemberA1=async mode=>{if(globalThis.__memberA1){await __memberA1.identity();return __memberA1;}const s=await __memberIntegration.auth.status();const browser=s.account_only===true;if(browser&&(mode!==memberBrowserFocusInit||!memberBrowserFocusRuntime?.available()))return null;
 if((!['LINKED','AUTH_RECOVERY_REQUIRED'].includes(s.phase)&&!s.recovery_pending)||!s.owner_user_id)return null;await Promise.all([FocurveA0.ready,FocurveA1.ready]);const identity={owner_key:'MEMBER:'+s.owner_user_id,executor_id:s.executor_id,authority:s.server_url};const suffix=await MemberA1Contract.digest(identity),db=MemberA1DBFactory(indexedDB,'focurve-member-a1:'+suffix);let adapter;
 const owner=async()=>{const i=await adapter.identity();return {owner_key:i.owner_key,installation_id:i.executor_id};};
 const dnrAuthorityState=()=>FocurveMemberAuth.AuthStore.writeState();
 const core=MemberA1Factory({browserSiteTiming:browser,dnrAuthorityState,dnrWriter:globalThis.FocurveMemberDnrWriter?.write,...(browser?{verifyScheduledAdmission:memberBrowserFocusRuntime.verifyScheduledAdmission}:{documentTransitionContract:'ND01_1',domTransitionContract:'DP01_1',nativeTransitionContract:'NR01_1'}),chrome,db,owner,policy:FocurveHostPolicy,access:AccessStore,authorize:c=>adapter.authorize(c),assertApply:()=>adapter.assertApply(),onInitialConfirmed:async()=>{const b=await core.bundle();await adapter.report(b.state.session.member_admission.command,'APPLIED');await adapter.flush();},onEffectWait:async()=>{if(adapter){const b=await core.bundle();await adapter.report(b.state.session.member_admission.command,'EFFECT_VERIFYING');await adapter.flush();}},onEffectConfirmed:async()=>{if(adapter){const b=await core.bundle();await adapter.report(b.state.session.member_admission.command,'APPLIED');await adapter.flush();}},onNativeWait:async()=>{const b=await adapter.core.bundle();await adapter.report(b.state.session.member_admission.command,'REVALIDATING');await adapter.flush();},onNativeConfirmed:async()=>{const b=await adapter.core.bundle();await adapter.report(b.state.session.member_admission.command,'APPLIED');await adapter.flush();}});
 globalThis.__memberFeatureProofNotify=notifyMemberFeatureProof(core);
 adapter=new FocurveMemberA1Adapter.MemberA1Adapter({auth:__memberIntegration.auth,...(browser?{focusPurpose:memberBrowserFocusRuntime.focusPurpose,scopedTransport:memberBrowserFocusRuntime.scopedTransport}:{}),core,db,authority:__memberRootAuthority,inspectGuest:async()=>{const b=await FocurveA1.bundle(),rows=await FocurveA1.registry.rows();return {active:!!b&&!['ENDED','START_FAILED','INTERRUPTED'].includes(b.a.session_status),unresolved:rows.some(x=>x.record_kind==='A1_BINDING'&&x.resolution==='NONE'),cleanup:!!b?.a.cleanup_pending};},fetch:(...args)=>{if(globalThis.__memberOffline)throw Error('CONTROLLED_OFFLINE');return fetch(...args);}});adapter.preservedEndScope={pendingValidation:true};globalThis.__memberA1=adapter;
 // A provisioned END-only context fences ordinary polling before its first tick.
 // Presence is a restriction, never authority; the termination controller validates it fully.
 try{const r=await fetch(chrome.runtime.getURL('preserved-end-context.json'),{cache:'no-store'});if(r.ok&&(await r.json())?.contract==='PRESERVED_END_DISABLED_1')delete adapter.preservedEndScope;}catch{}
 await core.ready;return adapter;};
// Share the in-flight initializer; identity is rechecked before exposing its result.
const initializeMemberA1Unshared=globalThis.initializeMemberA1;let memberA1InitPending=null;
// Private supplied-reference bookkeeping only, never an approval/source registry.
let memberA1Ig01Pending=null;const memberA1Ig01Bindings=new WeakMap();
globalThis.initializeMemberA1=provider=>{
 let resolve,current;try{resolve=provider?.resolveComposition;current=provider?.verifyCurrentSync;}catch{}
 if(provider!==undefined&&memberA1Ig01Pending){
  if(memberA1Ig01Pending.provider===provider&&memberA1Ig01Pending.resolve===resolve&&memberA1Ig01Pending.current===current)return memberA1Ig01Pending.task;
  return Promise.reject(Error('IG01_BOOTSTRAP_PROVIDER_CONFLICT'));
 }
 if(!memberA1InitPending){const task=initializeMemberA1Unshared().then(async adapter=>{if(adapter)await adapter.identity();return adapter;});memberA1InitPending=task;const clear=()=>{if(memberA1InitPending===task)memberA1InitPending=null;};task.then(clear,clear);}
 const ordinary=memberA1InitPending;if(provider===undefined)return ordinary;
 const task=ordinary.then(async adapter=>{
  if(!adapter)return adapter;
  if(typeof resolve!=='function'||typeof current!=='function')throw Error('IG01_BOOTSTRAP_PROVIDER_REQUIRED');
  const core=adapter.core,env=core?.env,registry=core?.registry;
  if(!env||!registry||typeof core?.ready?.then!=='function')throw Error('IG01_BOOTSTRAP_CORE_UNCONFIRMED');
  await core.ready;
  const identity=Object.freeze({...await adapter.identity()}),context=Object.freeze({adapter,core,registry,identity});
  let record=memberA1Ig01Bindings.get(core);const expectedSlot=record?.composition;
  const check=()=>{
   if(globalThis.__memberA1!==adapter||adapter.core!==core||core.env!==env||core.registry!==registry
    ||provider.resolveComposition!==resolve||provider.verifyCurrentSync!==current||env.ig01StorageComposition!==expectedSlot)throw Error('IG01_BOOTSTRAP_REFERENCE_CHANGED');
   if(record&&(record.provider!==provider||record.resolve!==resolve||record.current!==current||record.raw.core!==core||record.raw.registry!==registry||record.raw.composition!==record.composition
    ||['dispatch','handleStorage','providerGuard','bindRuntime'].some(k=>record.composition[k]!==record.methods[k])))throw Error('IG01_BOOTSTRAP_BINDING_CHANGED');
  };
  check();
  if(record){if(record.identity.owner_key!==identity.owner_key||record.identity.executor_id!==identity.executor_id||record.identity.authority!==identity.authority)throw Error('OWNER_MISMATCH');}
  else{
   const raw=await resolve.call(provider,context);check();const composition=raw?.composition;
   if(raw?.core!==core||raw?.registry!==registry||!composition||!Object.isFrozen(composition)
    ||['dispatch','handleStorage','providerGuard','bindRuntime'].some(k=>typeof composition[k]!=='function'))throw Error('IG01_BOOTSTRAP_BINDING_UNQUALIFIED');
   record={provider,resolve,current,raw,composition,identity,methods:Object.fromEntries(['dispatch','handleStorage','providerGuard','bindRuntime'].map(k=>[k,composition[k]]))};
  }
  const again=await adapter.identity();
  if(again.owner_key!==identity.owner_key||again.executor_id!==identity.executor_id||again.authority!==identity.authority)throw Error('OWNER_MISMATCH');
  check();const verified=current.call(provider,Object.freeze({...context,binding:record.raw}));
  if(verified&&typeof verified.then==='function')Promise.resolve(verified).catch(()=>{});
  if(verified!==true)throw Error('IG01_BOOTSTRAP_CURRENT_UNCONFIRMED');
  check();
  if(expectedSlot===undefined){env.ig01StorageComposition=record.composition;if(env.ig01StorageComposition!==record.composition)throw Error('IG01_BOOTSTRAP_PUBLISH_UNCONFIRMED');memberA1Ig01Bindings.set(core,record);}
  return adapter;
 });
 memberA1Ig01Pending={provider,resolve,current,task};const clear=()=>{if(memberA1Ig01Pending?.task===task)memberA1Ig01Pending=null;};task.then(clear,clear);return task;
};

const runtimePolicyAlarm='focurve-member-runtime-policy';
const grayscalePages=['https://www.youtube.com/*','https://youtube.com/*','https://m.youtube.com/*'];
const grayscaleScriptId='focurve-always-grayscale';
const homeScriptId='focurve-always-youtube-home';
const homePages=grayscalePages.slice(0,2);
const internalProfiles=[
 {matches:homePages,prefix:'YT-'},
 {matches:['https://www.instagram.com/*','https://instagram.com/*'],prefix:'IG-'},
];
const internalScript='content/always-internal.bundle.js';
let adultCatalog;
const alwaysImageBlur=typeof globalThis.FocurveBlurInference==='function'
 ? globalThis.FocurveAlwaysImageBlur?.({chrome,dashboardOrigin:globalThis.FOCURVE_DEPLOYMENT.origin,
  classify:globalThis.FocurveBlurInference}) : null;
const alwaysUrlRestrictions=globalThis.FOCURVE_DEPLOYMENT?.automaticInternalFeatures===true
 ? globalThis.FocurveAlwaysUrlRestrictions({
  chrome,dashboardOrigin:globalThis.FOCURVE_DEPLOYMENT.origin,
  async fetchCatalog({artifact_sha256:expected}){
   if(adultCatalog?.sha256===expected)return adultCatalog.hosts;
   const url=new URL('/catalogs/adult-domains.txt',globalThis.FOCURVE_DEPLOYMENT.origin);
   const response=await fetch(url,{credentials:'omit',redirect:'error'});
   if(!response.ok)throw Error('ADULT_CATALOG_UNAVAILABLE');
   const bytes=await response.arrayBuffer();
   if(bytes.byteLength>4_000_000)throw Error('ADULT_CATALOG_INVALID');
   const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
   if(sha256!==expected)throw Error('ADULT_CATALOG_HASH_MISMATCH');
   const hosts=new Set(new TextDecoder().decode(bytes).split(/\r?\n/).filter(line=>line&&!line.startsWith('#')));
   adultCatalog={sha256,hosts};
   return hosts;
  }
 }) : null;
function confirmAlwaysContentVisit(detail){return alwaysUrlRestrictions?.confirmDocument(detail) ?? null;}
async function registerAlwaysContent(id,matches,js,enabled){
 const [existing]=await chrome.scripting.getRegisteredContentScripts({ids:[id]});
 if(!enabled){
  if(existing)await chrome.scripting.unregisterContentScripts({ids:[id]});
  return;
 }
 if(!existing)await chrome.scripting.registerContentScripts([{
  id,matches,js,
  runAt:'document_start',persistAcrossSessions:true
 }]);
}
async function refreshAlwaysContent(id,matches,path,effect,enabled,current){
 if(!current())return;
 await registerAlwaysContent(id,matches,[path],enabled);
 if(!current())return;
 const tabs=await chrome.tabs.query({url:matches});
 await Promise.all(tabs.filter(tab=>Number.isInteger(tab.id)).map(async tab=>{
  if(!current())return;
  try{await chrome.scripting.executeScript({target:{tabId:tab.id},injectImmediately:true,func:effect,args:[enabled]});}
  catch(error){
   const now=await chrome.tabs.get(tab.id).catch(()=>null);
   if(now?.url===tab.url)throw error;
  }
 }));
}
async function refreshAlwaysContentSettings(pack,current=()=>true){
 const enabled=id=>pack?.focus_defaults?.features?.some(feature=>feature.feature_id===id&&feature.enabled===true)===true;
 await refreshAlwaysContent(grayscaleScriptId,grayscalePages,'content/always-grayscale.js',
  globalThis.FocurveSetAlwaysGrayscale,enabled('YT-09'),current);
 if(globalThis.FOCURVE_DEPLOYMENT?.automaticYouTubeHome===true||
    globalThis.FOCURVE_DEPLOYMENT?.automaticInternalFeatures===true)
  await refreshAlwaysContent(homeScriptId,homePages,'content/always-youtube-home.js',
   globalThis.FocurveSetAlwaysYouTubeHome,enabled('YT-01'),current);
 if(globalThis.FOCURVE_DEPLOYMENT?.automaticInternalFeatures!==true||!current())return;
 for(const {matches,prefix} of internalProfiles){
  if(!current())return;
  const supported=globalThis.FocurveAlwaysInternalIds.filter(id=>id.startsWith(prefix));
  const features=supported.filter(enabled);
  for(const id of supported){
   if(!current())return;
   await registerAlwaysContent('focurve-always-'+id.toLowerCase(),matches,
    [internalScript,'content/always-options/'+id+'.js'],features.includes(id));
  }
  const tabs=await chrome.tabs.query({url:matches});
  await Promise.all(tabs.filter(tab=>Number.isInteger(tab.id)).map(async tab=>{
   if(!current())return;
   const target={tabId:tab.id};
   try{
    await chrome.scripting.executeScript({target,injectImmediately:true,files:[internalScript]});
    if(!current())return;
    const [result]=await chrome.scripting.executeScript({target,injectImmediately:true,func:ids=>{
     const controller=globalThis.FocurveSetAlwaysInternal;
     if(!controller)return false;
     const restored=controller.setEnabled(ids);
     if(restored)controller.refreshObsoleteShortsIfIdle();
     return restored;
    },args:[features]});
    if(result?.result===false)throw Error('INTERNAL_FEATURE_RELEASE_UNCONFIRMED');
   }catch(error){
    const now=await chrome.tabs.get(tab.id).catch(()=>null);
    if(now?.url===tab.url)throw error;
   }
  }));
 }
}
let featureRevision=0, featureKey;
function scheduleAlwaysContentSettings(pack,current=()=>true){
 const content=pack?.focus_defaults;
 void globalThis.FocurveAlwaysSites?.setSiteTimePackage?.(pack,current)
  .catch(error=>console.warn('SITE_RESERVATION_UNCONFIRMED',error.message));
 alwaysImageBlur?.(content?.blur,current,pack?.owner_binding_id);
 void alwaysUrlRestrictions?.(content,current,pack?.package_id)
  .catch(error=>console.warn('ALWAYS_URL_RESTRICTIONS_UNCONFIRMED',error.message));
 const key=JSON.stringify([pack?.owner_binding_id,content?.features?.filter(x=>x.enabled).map(x=>x.feature_id).sort()]);
 if(key===featureKey)return;
 const revision=++featureRevision;
 featureKey=key;
 // Apply document effects outside the receipt read. A slow tab cannot keep
 // subsequent verified settings reads queued behind installation admission.
 void refreshAlwaysContentSettings(pack,()=>revision===featureRevision&&current()).catch(error=>{
  if(revision===featureRevision)featureKey=undefined;
  console.warn('ALWAYS_INTERNAL_SETTINGS_UNCONFIRMED',error.message);
 });
}
function bindMemberRuntimePolicy(){
 const deployment=globalThis.FOCURVE_DEPLOYMENT;
 if(deployment?.accountMode!=='BROWSER')return null;
 const descriptor=Object.getOwnPropertyDescriptor(globalThis,'FocurveRuntimePolicySource');
 try{
  if(descriptor?.configurable===false&&descriptor.writable===false&&descriptor.value&&
     typeof globalThis.createMemberRuntimePackageIntake==='function')
   return createMemberRuntimePackageIntake({auth:__memberIntegration.auth,source:descriptor.value,
    origin:FocurveDeploymentBinding.config().server_url,ownerFence:()=>FocurveMemberAuth.AuthStore.browserOwnerState()});
  if((deployment.grayscaleSelection||deployment.automaticGrayscale===true)&&typeof globalThis.createInstalledGrayscaleSync==='function'){
   return createInstalledGrayscaleSync({auth:__memberIntegration.auth,selection:deployment.grayscaleSelection,
    automaticExecutor:deployment.automaticGrayscale===true?(deployment.focusExecutorId??(async()=> (await LocalStore.guestContext()).installation_id)):undefined,
    automaticHome:deployment.automaticYouTubeHome===true,
    automaticInternal:deployment.automaticInternalFeatures===true,
    origin:FocurveDeploymentBinding.config().server_url,ownerFence:()=>FocurveMemberAuth.AuthStore.browserOwnerState(),
    observe:async(owner,pack,current)=>{
     if(!current())return;
     scheduleAlwaysContentSettings(pack,current);
     if(!current())return;
     const key='focurve_grayscale_observed:'+owner.owner_user_id+':'+owner.executor_id;
     await chrome.storage.session.set({[key]:pack});
     if(!current())await chrome.storage.session.remove(key);
    }});
  }
 }catch(error){console.warn('RUNTIME_POLICY_SYNC_UNCONFIRMED',error.message);}
 return null;
}
const memberRuntimePolicySync=bindMemberRuntimePolicy();
const hasAlwaysGrayscale=!!memberRuntimePolicySync&&
 !!(globalThis.FOCURVE_DEPLOYMENT?.grayscaleSelection||globalThis.FOCURVE_DEPLOYMENT?.automaticGrayscale);
let memberRuntimePolicyPending;
function hostedRuntimePolicyDeployment(){
 const deployment=globalThis.FOCURVE_DEPLOYMENT;
 if(deployment?.contract!=='TEAM_BETA_API_1'||deployment.accountMode!=='BROWSER'||
    deployment.automaticGrayscale!==true||deployment.launchId||deployment.grayscaleSelection||
    Object.hasOwn(globalThis,'FocurveRuntimePolicySource'))return null;
 return deployment;
}
function pollRuntimePolicy(operation){
 const deployment=globalThis.FOCURVE_DEPLOYMENT;
 const hosted=!!hostedRuntimePolicyDeployment();
 const manual=deployment?.manualGrayscale===true&&!deployment.launchId;
 if(!hasAlwaysGrayscale||(!hosted&&!manual))return memberServicePoll(operation);
 // A hosted install has no native service to start. Its existing runtime
 // policy intake requires a live server receipt for the exact linked installation.
 return navigator.locks.request('focurve-user-installation-admission',async()=>{
  const keys=['focurve_installation_ready_launch','focurve_installation_prepared_launch','focurve_installation_quiesced'];
  const state=await chrome.storage.local.get(keys);
  const response=await fetch(chrome.runtime.getURL('launch-context.json'),{cache:'no-store'});
  if(!response.ok)throw Error('INSTALLATION_NOT_READY');
  const launch=await response.json();
  const launchMatches=launch?.contract==='STANDALONE_LAUNCH_1'&&!launch.launchId;
  const contextMatches=hosted
   ? launchMatches&&launch.configured===false&&Object.keys(launch).length===2&&hostedRuntimePolicyDeployment()===deployment
   : launchMatches&&deployment.origin==='https://localhost:18449'&&launch.extensionId===chrome.runtime.id&&
     launch.origin===deployment.origin&&launch.api===deployment.api;
  if(!contextMatches||globalThis.FOCURVE_DEPLOYMENT!==deployment||
     keys.some(key=>state[key]!=null))throw Error('INSTALLATION_NOT_READY');
  return operation();
 });
}
function syncMemberRuntimePolicy(){
 if(!memberRuntimePolicySync||memberRuntimePolicyPending)return memberRuntimePolicyPending;
 memberRuntimePolicyPending=pollRuntimePolicy(async()=>{
  let result;
  try{result=await memberRuntimePolicySync();}
  catch(error){
   if(hasAlwaysGrayscale)scheduleAlwaysContentSettings(null);
   throw error;
  }
  if(hasAlwaysGrayscale&&(!result||result.package===null))scheduleAlwaysContentSettings(null);
  return result;
 })
  .catch(error=>console.warn('RUNTIME_POLICY_SYNC_UNCONFIRMED',error.message))
  .finally(()=>{memberRuntimePolicyPending=null;});
 return memberRuntimePolicyPending;
}
if(memberRuntimePolicySync){
 if(hasAlwaysGrayscale){
  const dashboardOrigin=globalThis.FOCURVE_DEPLOYMENT.origin;
  const {protocol,hostname}=new URL(dashboardOrigin);
  chrome.webRequest.onCompleted.addListener(details=>{
   if(details.tabId<0||details.initiator!==dashboardOrigin||
      !['PUT','DELETE'].includes(details.method)||![200,202,503].includes(details.statusCode))return;
   const url=new URL(details.url);
   if(url.origin!==dashboardOrigin||!/^\/api\/v1\/amvp\/configs\/[0-9a-f-]{36}$/i.test(url.pathname))return;
   // Read current settings through the linked account's authenticated connection.
   Promise.resolve(memberRuntimePolicyPending).then(syncMemberRuntimePolicy);
  },{urls:[protocol+'//'+hostname+'/api/v1/amvp/configs/*'],types:['xmlhttprequest']});
 }
 chrome.storage.onChanged.addListener((changes,area)=>{
  if(area!=='local')return;
  const auth=changes.focurve_member_auth;
  const old=auth?.oldValue,current=auth?.newValue;
  if(auth&&(old?.phase!==current?.phase||
     old?.owner_user_id!==current?.owner_user_id||old?.executor_id!==current?.executor_id))
   Promise.resolve(memberRuntimePolicyPending).then(syncMemberRuntimePolicy);
 });
 Promise.resolve().then(async()=>{
  if(!await chrome.alarms.get(runtimePolicyAlarm))await chrome.alarms.create(runtimePolicyAlarm,{periodInMinutes:1});
  await syncMemberRuntimePolicy();
 }).catch(error=>console.warn('RUNTIME_POLICY_SYNC_UNCONFIRMED',error.message));
}

const scheduledExecution=memberBrowserFocusRuntime?.scheduleExecution;
const scheduledBrowser=memberBrowserFocusRuntime&&scheduledExecution&&
 typeof FocurveMemberA1Adapter.createBrowserScheduleWorker==='function'
 ?FocurveMemberA1Adapter.createBrowserScheduleWorker({chrome,auth:__memberIntegration.auth,
    runtime:memberBrowserFocusRuntime,locks:navigator.locks,execution:scheduledExecution}):null;
function scheduleRefresh(){
 return scheduledBrowser?.refresh().catch(error=>console.warn('FOCUS_SCHEDULE_UNCONFIRMED',error.message));
}
if(scheduledBrowser?.available()){
 const dashboardOrigin=globalThis.FOCURVE_DEPLOYMENT.origin;
 chrome.webRequest.onCompleted.addListener(details=>{
  if(details.tabId<0||details.initiator!==dashboardOrigin||!['PUT','DELETE'].includes(details.method)||
    ![200,202].includes(details.statusCode))return;
  if(new URL(details.url).origin===dashboardOrigin)scheduleRefresh();
 },{urls:[dashboardOrigin+'/api/v1/amvp/configs/*'],types:['xmlhttprequest']});
 chrome.storage.onChanged.addListener((changes,area)=>{
  if(area!=='local'||!changes.focurve_member_auth)return;
  const {oldValue:old,newValue:next}=changes.focurve_member_auth;
  if(old?.phase!==next?.phase||old?.owner_user_id!==next?.owner_user_id||
    old?.executor_id!==next?.executor_id||old?.server_url!==next?.server_url)scheduleRefresh();
 });
 chrome.runtime.onStartup.addListener(()=>scheduleRefresh());
 chrome.alarms.onAlarm.addListener(alarm=>{
  scheduledBrowser.onAlarm(alarm)?.catch(error=>console.warn('FOCUS_SCHEDULE_UNCONFIRMED',error.message));
 });
 Promise.resolve().then(()=>globalThis.__memberA1Ready).then(()=>scheduledBrowser.start())
   .catch(error=>console.warn('FOCUS_SCHEDULE_UNCONFIRMED',error.message));
}

const focusExpiryAlarm='focurve-browser-focus-expiry';
function hasProtectedFocusObserver(){
 const descriptor=Object.getOwnPropertyDescriptor(globalThis,'FocurveExpiredFocusReleaseObserver');
 return descriptor?.configurable===false&&descriptor.writable===false&&
   Object.isFrozen(descriptor.value)&&typeof descriptor.value?.begin==='function'&&
   typeof descriptor.value?.publish==='function';
}

function hasFocusExpiryRecovery(){
 return hasProtectedFocusObserver()||typeof __memberIntegration.coordinatedBrowserFocus?.replayCompletedEnd==='function';
}

async function recoverBrowserMemberFocus(periodic=false){
 return navigator.locks.request('focurve-user-ui-operation',{ifAvailable:true},async lock=>{
  if(!lock)return;
  const hasObserver=hasProtectedFocusObserver();
  if(!periodic||hasObserver){
   const key='focurve_user_ui_hold',hold=(await chrome.storage.local.get(key))[key];
   if(await memberBrowserFocusRuntime.recover(hold)&&hold){
    const current=(await chrome.storage.local.get(key))[key];
    if(current?.requestId===hold.requestId&&current.action===hold.action&&!current.unconfirmed)await chrome.storage.local.remove(key);
   }
  }
  const coordinated=__memberIntegration.coordinatedBrowserFocus;
  const recover=periodic&&!hasObserver?coordinated?.replayCompletedEnd:coordinated?.recoverExpired;
  const discover=globalThis.FocurveCoordinatedFocus?.findExpiredFocusReservation;
  if(typeof recover!=='function'||typeof discover!=='function')return;
  const auth=await __memberIntegration.auth.status();
  if(auth.phase!=='LINKED'||auth.account_only!==true||auth.error||auth.recovery_pending||!auth.owner_user_id||!auth.executor_id)return;
  const owner={owner_user_id:auth.owner_user_id,executor_id:auth.executor_id};
  const identity={owner_key:'MEMBER:'+owner.owner_user_id,executor_id:owner.executor_id,authority:auth.server_url};
  const db=MemberA1DBFactory(indexedDB,'focurve-member-a1:'+await MemberA1Contract.digest(identity));
  const expired=await discover(db,owner);
  if(!expired)return;
  const writeFence=FocurveMemberAuth.AuthStore.writeState();
  const current=()=>writeFence.pending===false&&FocurveMemberAuth.AuthStore.writeState()===writeFence&&
    globalThis.FocurveBrowserDnrCoverage?.isCurrent()===true;
  if(current()){
   // A retired binding has a separate, original-installation-only read path.
   // An active binding still follows the existing authenticated END path.
   let intent=null;
   try{intent=await __memberIntegration.auth.browserRetiredFocusCleanup(expired,current);}
   catch{ /* Older servers may not yet expose the optional read route. */ }
   if(intent){
    await FocurveRetiredFocusCleanup.observe({db,owner:expired,intent,current,
     contract:MemberA1Contract,policy:FocurveHostPolicy,writer:FocurveMemberDnrWriter,chromeApi:chrome});
    return;
   }
  }
  await recover.call(coordinated,expired);
 });
}
globalThis.__memberA1Ready=memberBrowserFocusRuntime?Promise.resolve().then(async()=>{
 if(hasFocusExpiryRecovery()&&!await chrome.alarms.get(focusExpiryAlarm))
   await chrome.alarms.create(focusExpiryAlarm,{periodInMinutes:1});
 await recoverBrowserMemberFocus();
 await __memberIntegration.browserFocusCadence?.advance().catch(error=>console.warn('FOCUS_CADENCE_UNCONFIRMED',error.message));
}).catch(e=>console.warn('MEMBER_A1_RECOVERY_UNCONFIRMED',e.message)):
 initializeMemberA1().then(async a=>{if(a){try{await memberServicePoll(()=>a.tick());}catch(e){console.warn('MEMBER_A1_RECOVERY_UNCONFIRMED',e.message);}}});

chrome.alarms.onAlarm.addListener(a=>{
 if(a.name===runtimePolicyAlarm){syncMemberRuntimePolicy();return;}
 if(a.name===focusExpiryAlarm){
  if(memberBrowserFocusRuntime&&hasFocusExpiryRecovery())
   recoverBrowserMemberFocus(true).catch(e=>console.warn('MEMBER_A1_POLL_UNCONFIRMED',e.message));
  return;
 }
 const deadline=/^focurve-member-fixed-end:([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.exec(a.name);
 if(deadline){
  if(scheduledBrowser){
   scheduledBrowser.onAlarm({name:'focurve-browser-schedule-end:'+deadline[1]})
    ?.catch(e=>console.warn('FOCUS_SCHEDULE_UNCONFIRMED',e.message));
  }else if(!memberBrowserFocusRuntime)Promise.resolve(globalThis.__memberA1Ready).then(()=>{
   const adapter=globalThis.__memberA1;
   if(typeof adapter?.checkScheduledDeadline==='function')
    return memberServicePoll(()=>adapter.checkScheduledDeadline(deadline[1]));
  }).catch(e=>console.warn('MEMBER_A1_POLL_UNCONFIRMED',e.message));
  return;
 }
 if(a.name!=='focurve-member-a1-check')return;
 if(memberBrowserFocusRuntime)recoverBrowserMemberFocus().catch(e=>console.warn('MEMBER_A1_POLL_UNCONFIRMED',e.message));
 else if(globalThis.__memberA1)memberServicePoll(()=>__memberA1.tick()).catch(e=>console.warn('MEMBER_A1_POLL_UNCONFIRMED',e.message));});

// Diagnostic-free, minimum metadata for this session's own gate document only.
chrome.runtime.onMessage.addListener((m,s,reply)=>{if(m?.type!=='FOCURVE_SHORTS_GATE_STATUS')return;let source;try{source=new URL(s.url);}catch{return;}if(s.id!==chrome.runtime.id||source.protocol!=='chrome-extension:'||source.hostname!==chrome.runtime.id||source.pathname!=='/blocked/shorts.html'||source.searchParams.get('session')!==m.session)return;Promise.resolve().then(async()=>{const a=globalThis.__memberA1;if(!a)return {state:'UNKNOWN'};const b=await a.core.bundle();if(!b||b.a.session_id!==m.session)return {state:'UNKNOWN'};const rules=await chrome.declarativeNetRequest.getSessionRules();return {state:MemberA1GateState(b,rules,m.session)};}).then(reply,()=>reply({state:'UNKNOWN'}));return true;});
