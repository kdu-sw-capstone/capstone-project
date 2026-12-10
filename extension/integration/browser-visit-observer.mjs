import { MemberAccessStore } from '../src/member-access.js';
import {canonicalInstagramMediaPath} from '../content/instagram-media-path.mjs';
// A running session owns its frozen site visits. This observer owns current independent effects
// plus allowed visits with no frozen match or with an explicit delegation.
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// Chromium serializes document tokens as 32 hexadecimal digits. Older captures use hyphenated UUIDs.
const validDocumentId=id=>typeof id==='string' && (/^[a-f0-9]{32}$/i.test(id)||UUID.test(id));
const ENTRY_TYPES = new Set(['link','typed','auto_bookmark','reload','form_submit','generated','keyword','keyword_generated']);


function binding(context) {
  if (!context || !(context.session_state==='IDLE'&&context.session_id==null||
      context.session_state==='RUNNING_ALWAYS'&&UUID.test(context.session_id)) || !/^MEMBER:[1-9]\d*$/.test(context.owner_key) ||
      !UUID.test(context.executor_id) || !Array.isArray(context.sites)) return null;
  try {
    const url = new URL(context.web_origin);
    if (url.protocol !== 'https:' || url.origin !== context.web_origin) return null;
  } catch { return null; }
  return JSON.stringify([context.web_origin, context.owner_key, context.executor_id]);
}

function topLevel(detail) {
  return detail?.frameId === 0 && Number.isInteger(detail.tabId) && detail.tabId >= 0 &&
    UUID.test(detail.navigation_id) && Number.isFinite(detail.timeStamp) && detail.timeStamp >= 0;
}

function outcomeFor(context,site,url,selectSite) {
  if(site.access_policy==='BLOCK'&&site.block_timing==='ALWAYS')return 'BLOCKED';
  const allowed=site.access_policy==='ALLOW'||site.access_policy==='RECORD';
  if(context.session_state==='IDLE')return allowed||site.access_policy==='BLOCK'&&site.block_timing==='FOCUS'?'ALLOWED':null;
  if(!allowed||!Array.isArray(context.delegated_sites))return null;
  const frozen=selectSite(context.delegated_sites,url);
  // No frozen policy could have handed this navigation to the focus collector.
  if(!frozen)return 'ALLOWED';
  return frozen.delegated===true && frozen.site_id===site.site_id && frozen.canonical_host===site.canonical_host &&
    Number.isSafeInteger(frozen.version)&&frozen.version>0&&site.version>frozen.version?'ALLOWED':null;
}

// Inputs originate in the worker. The policy selector is the product's selectSite.
// featureDisposition must come from the SITE/FEATURE arbiter; unresolved also suppresses SITE.
export function observeBefore(context, detail, featureDisposition, selectSite) {
  const scope = binding(context);
  if (!scope || !Number.isSafeInteger(context.fence) || context.fence < 1 ||
      !topLevel(detail) || featureDisposition !== 'SITE') return null;
  const site = selectSite(context.sites, detail.url);
  if (!site || typeof site.site_id !== 'string' || !/^[1-9]\d*$/.test(site.site_id) ||
      !Number.isSafeInteger(site.version) || site.version < 1) return null;
  const outcome=outcomeFor(context,site,detail.url,selectSite);
  if(!outcome)return null;
  const target = new URL(detail.url);
  if (!['http:', 'https:'].includes(target.protocol)) return null;
  return Object.freeze({scope, fence:context.fence, owner_key:context.owner_key, executor_id:context.executor_id,
    web_origin:context.web_origin, site_id:site.site_id, policy_version:site.version,
    policy_host:site.canonical_host, target_host:target.hostname.toLowerCase().replace(/\.$/, ''),
    navigation_id:detail.navigation_id, tab_id:detail.tabId, started_at:detail.timeStamp, outcome,
    ...(context.session_state==='RUNNING_ALWAYS'?{session_id:context.session_id}:{})});
}

// Keep the original navigation evidence and record the final committed host
// when a server redirect stays within the same registered policy.
function followAllowedServerRedirect(entry, detail, context, selectSite) {
  const {draft, site} = entry;
  const qualifiers = detail.transitionQualifiers;
  if (!Array.isArray(qualifiers) || !qualifiers.includes('server_redirect') ||
      qualifiers.includes('client_redirect')) return null;
  const source = new URL(entry.url);
  let target;
  try { target = new URL(detail.url); } catch { return null; }
  if (source.username || source.password || target.username || target.password) return null;
  if (target.origin === source.origin) return entry;

  const targetHost = target.hostname.toLowerCase().replace(/\.$/, '');
  const includesSubdomains = site.include_subdomains === true;
  const sameProtocolRedirect = target.protocol === source.protocol && includesSubdomains;
  const secureUpgrade = source.protocol === 'http:' && target.protocol === 'https:' &&
    (targetHost === draft.target_host || includesSubdomains);
  if (target.port !== source.port || (!sameProtocolRedirect && !secureUpgrade)) return null;

  const finalSite = selectSite(context.sites, detail.url);
  if (finalSite?.site_id !== draft.site_id || finalSite.version !== draft.policy_version ||
      finalSite.canonical_host !== draft.policy_host) return null;
  return {draft: {...draft, target_host: targetHost}, site: finalSite};
}

export function observeCommit(draft, context, detail, featureDisposition, effect, blockedPageUrl, selectSite, receipt=null) {
  if (!draft || draft.scope !== binding(context) || context.fence !== draft.fence ||
      (draft.session_id??null)!==(context.session_id??null) ||
      !topLevel(detail) || detail.tabId !== draft.tab_id || detail.navigation_id !== draft.navigation_id ||
      detail.timeStamp < draft.started_at || detail.documentLifecycle !== 'active' || !validDocumentId(detail.documentId) ||
      featureDisposition !== 'SITE') return null;
  if (receipt) {
    if (draft.outcome!=='BLOCKED' || receipt.kind!=='OWN_REDIRECT_DOCUMENT' ||
        receipt.redirectUrl!==detail.url || receipt.documentId!==detail.documentId ||
        !Number.isFinite(receipt.redirectedAt) || receipt.redirectedAt<draft.started_at ||
        receipt.confirmedAt!==detail.timeStamp || receipt.redirectedAt>receipt.confirmedAt) return null;
  } else if (!ENTRY_TYPES.has(detail.transitionType) || !Array.isArray(detail.transitionQualifiers) ||
             detail.transitionQualifiers.includes('client_redirect')) return null;
  const currentSite = selectSite(context.sites, 'https://' + draft.target_host + '/');
  if (currentSite?.site_id !== draft.site_id || currentSite.version !== draft.policy_version ||
      currentSite.canonical_host !== draft.policy_host ||
      outcomeFor(context,currentSite,'https://'+draft.target_host+'/',selectSite)!==draft.outcome) return null;
  if (draft.outcome === 'BLOCKED') {
    // Worker-owned evidence for this navigation, not a redirect URL alone.
    if (!effect || effect.kind !== 'MATCHED_OWN_RULE' || effect.fence !== draft.fence ||
        effect.owner_key !== draft.owner_key || effect.executor_id !== draft.executor_id ||
        effect.site_id !== draft.site_id || effect.policy_version !== draft.policy_version ||
        effect.navigation_id !== draft.navigation_id || effect.tab_id !== draft.tab_id ||
        effect.document_id !== detail.documentId || effect.target_host !== draft.target_host ||
        !Number.isSafeInteger(effect.rule_id) || effect.rule_id < 1 || effect.redirect_url !== detail.url) return null;
    try {
      const observed = new URL(detail.url), base = new URL(blockedPageUrl);
      if (base.protocol !== 'chrome-extension:' || observed.protocol !== base.protocol ||
          observed.host !== base.host || observed.pathname !== base.pathname) return null;
    } catch { return null; }
  } else {
    let target;
    try { target = new URL(detail.url); } catch { return null; }
    if (!['http:', 'https:'].includes(target.protocol) ||
        target.hostname.toLowerCase().replace(/\.$/, '') !== draft.target_host) return null;
  }
  return {...draft, document_id:detail.documentId, committed_at:detail.timeStamp,
    ...(draft.outcome === 'BLOCKED' ? {matched_rule_id:effect.rule_id} : {})};
}


const VISIT_ALARM = 'focurve-sessionless-visit-refresh';

function snapshotOwner(status) {
  return status?.phase==='LINKED' && status.account_only===true && !status.error &&
    /^[1-9]\d*$/.test(status.owner_user_id) && UUID.test(status.executor_id)
    ? {owner_user_id:status.owner_user_id, executor_id:status.executor_id} : null;
}

function inWindow(scope, time) {
  return Number.isSafeInteger(scope?.issued_at_ms) && Number.isSafeInteger(scope.expires_at_ms) &&
    time>=scope.issued_at_ms && time<scope.expires_at_ms;
}

function featureDisposition(site, raw) {
  if (!site) return null;
  const enabled = site.feature_policies?.filter(policy=>policy.enabled).map(policy=>policy.feature_code) ?? [];
  const url = new URL(raw);
  if (enabled.includes('YOUTUBE_SHORTS') && ['youtube.com','www.youtube.com'].includes(url.hostname) &&
      /^\/shorts(?:\/|$)/.test(url.pathname)) return null;
  if (enabled.includes('INSTAGRAM_REELS') && ['instagram.com','www.instagram.com'].includes(url.hostname) &&
      /^\/reels?(?:\/|$)/.test(canonicalInstagramMediaPath(url.pathname))) return null;
  return 'SITE';
}

// The outbox stores normalized evidence only. Visit URLs, history and bearer tokens are never needed for retry.
export class BrowserVisitOutbox {
  constructor(store = new MemberAccessStore({name:'focurve-browser-site-visits-v1'})) { this.store=store; }
  add(visit) {
    const {scope,navigation_id}=visit.original;
    return this.store.transaction('readwrite',(tx,done)=>{
      const rows=tx.objectStore('originals'), read=rows.get([scope,navigation_id]);
      read.onsuccess=()=>{
        if (read.result) { done(false); return; }
        rows.add({scope,event_id:navigation_id,visit,state:'new'});
        done(true);
      };
    });
  }
  list(scope) {
    return this.store.transaction('readonly',(tx,done)=>{
      const request=tx.objectStore('originals').openCursor(IDBKeyRange.bound([scope],[scope,[]]));
      const result=[];
      request.onsuccess=()=>{
        const cursor=request.result;
        if (!cursor || result.length===64) { done(result); return; }
        if (cursor.value.state!=='held') result.push(cursor.value);
        cursor.continue();
      };
    });
  }
  // A held original stays in its owner scope and is excluded from automatic delivery.
  // Recovery must wait for work that still participates in delivery.
  async hasPendingOwnerDelivery(identity) {
    const scope=JSON.stringify([new URL(identity.authority).origin,identity.owner_key,identity.executor_id]);
    return this.store.transaction('readonly',(tx,done)=>{
      const request=tx.objectStore('originals').openCursor(IDBKeyRange.bound([scope],[scope,[]]));
      request.onsuccess=()=>{
        const cursor=request.result;
        if (!cursor || cursor.value.state!=='held') return done(Boolean(cursor));
        cursor.continue();
      };
    });
  }
  settle(row,state) {
    return this.store.transaction('readwrite',(tx,done)=>{
      const rows=tx.objectStore('originals'), key=[row.scope,row.event_id], read=rows.get(key);
      read.onsuccess=()=>{
        if (!read.result) { done(false); return; }
        if (state==='ack') rows.delete(key);
        else rows.put({...read.result,state});
        done(true);
      };
    });
  }
}

export function installBrowserVisitObserver({
  api=globalThis.chrome, getAuth=()=>globalThis.__memberIntegration?.auth,
  selectSite=(sites,url)=>globalThis.FocurveHostPolicy.select(sites,url),
  outbox=new BrowserVisitOutbox(), now=Date.now, uuid=()=>crypto.randomUUID(),
  getOwnedEffect=()=>null, getContentEffect=()=>null, blockedRedirect=globalThis.FocurveBlockedRedirect,
  onAccessAccepted=()=>{},
}={}) {
  const drafts=new Map(), pendingBefore=new Map(), overlappingScopes=new Map();
  const counters={matched:0,queued:0,acknowledged:0};
  let lastFailure=null;
  const fail=code=>{lastFailure=code;};
  let scope=null, generation=0, refreshing=null, sending=null, needsDrain=false, disposed=false;
  const blockedPage=api.runtime.getURL('blocked/blocked.html');
  function forget() { scope=null; drafts.clear(); pendingBefore.clear(); overlappingScopes.clear(); generation++; refreshing=null; }
  async function readScope() {
    const attempt=generation, auth=getAuth();
    if(!auth) return null;
    const status=await auth.status(), owner=snapshotOwner(status);
    const fresh=owner?await auth.browserVisitScope(owner):null;
    if (attempt!==generation || disposed) return null;
    if (!owner || !binding(fresh) || !inWindow(fresh,now()) || fresh.web_origin!==status.web_origin ||
        fresh.owner_key!=='MEMBER:'+owner.owner_user_id || fresh.executor_id!==owner.executor_id ||
        !Number.isSafeInteger(fresh.fence) || fresh.fence<1) {
      forget(); return null;
    }
    if (scope && binding(fresh)===binding(scope) && fresh.session_state===scope.session_state &&
        fresh.session_id===scope.session_id && fresh.fence===scope.fence &&
        fresh.issued_at_ms===scope.issued_at_ms && fresh.expires_at_ms===scope.expires_at_ms) return scope;
    if (scope) {
      const renewal=binding(fresh)===binding(scope) &&
        fresh.session_state===scope.session_state && fresh.session_id===scope.session_id &&
        fresh.issued_at_ms>scope.issued_at_ms && fresh.issued_at_ms<scope.expires_at_ms &&
        JSON.stringify(fresh.sites)===JSON.stringify(scope.sites) &&
        JSON.stringify(fresh.delegated_sites)===JSON.stringify(scope.delegated_sites);
      if(renewal) {
        overlappingScopes.set(scope.fence,scope);
        for(const [fence,old] of overlappingScopes)
          if(old.expires_at_ms<=fresh.issued_at_ms) overlappingScopes.delete(fence);
      } else {
        drafts.clear();
        overlappingScopes.clear();
      }
    }
    scope=fresh;
    return fresh;
  }
  function refresh() {
    if (refreshing) return refreshing;
    const attempt=generation;
    const current=readScope().catch(()=>{if(attempt===generation)forget();return null;});
    refreshing=current;
    current.finally(()=>{if(refreshing===current)refreshing=null;});
    return current;
  }
  async function drain() {
    const current=await refresh();
    if (!current) return;
    const owner={owner_user_id:current.owner_key.slice(7),executor_id:current.executor_id};
    let accepted=false;
    try {
      for (const row of await outbox.list(binding(current))) {
        if (disposed || scope!==current) return;
        if (row.state==='new') {
          if (row.visit.original.fence!==current.fence && !overlappingScopes.has(row.visit.original.fence)) {fail('SCOPE_CHANGED');await outbox.settle(row,'held');continue;}
          if (!await outbox.settle(row,'submitted')) continue;
        }
        // The exact submitted body may have committed before its ACK was lost.
        // The receiver checks the original scope and handles replay across lease renewal.
        try {
          const ack=await getAuth().browserRecordVisit(owner,row.visit);
          if (!UUID.test(ack?.event_id) || !['ACCEPTED','DUPLICATE'].includes(ack.status)) {fail('ACK_INVALID');return;}
          await outbox.settle(row,'ack');counters.acknowledged++;lastFailure=null;
          accepted=true;
        } catch(error) {
          fail(Number.isInteger(error?.status)?'HTTP_'+error.status:'DELIVERY_UNCONFIRMED');
          if ([400,409,422].includes(error?.status)) { await outbox.settle(row,'held'); continue; }
          return;
        }
      }
    } finally {
      if (accepted && !disposed)
        void Promise.resolve().then(()=>onAccessAccepted(owner)).catch(()=>{});
    }
  }
  function flush() {
    if (disposed) return Promise.resolve();
    if (sending) needsDrain=true;
    else sending=(async()=>{do {needsDrain=false;await drain();} while(needsDrain&&!disposed);})().finally(()=>{sending=null;});
    return sending;
  }
  function invalidate() {forget();return flush().then(refresh);}
  function capture(detail) {
    // The owned redirect may itself emit a before-navigation notification.
    const old=drafts.get(detail.tabId);
    if(old?.draft.outcome==='BLOCKED' && detail.url.split(/[?#]/,1)[0]===blockedPage) return;
    drafts.delete(detail.tabId);
    if(!scope || !inWindow(scope,detail.timeStamp) || !inWindow(scope,now())) return;
    const site=selectSite(scope.sites,detail.url);
    if(!site) return;
    const draft=observeBefore(scope,{...detail,navigation_id:uuid()},featureDisposition(site,detail.url),selectSite);
    if(draft){counters.matched++;drafts.set(detail.tabId,{draft,url:detail.url,site,observationScope:scope});}
  }
  function before(detail) {
    if(detail.frameId!==0 || detail.tabId<0) return;
    // A redirect's second BEFORE may arrive while the original HTTP BEFORE is
    // waiting for its already-issued lease on worker startup.
    if(detail.url.split(/[?#]/,1)[0]===blockedPage && pendingBefore.has(detail.tabId)) return;
    pendingBefore.delete(detail.tabId);
    if(scope || !refreshing) {capture(detail);return;}
    // A worker can wake for this navigation. Use only a pre-existing lease
    // whose server-issued window already included the actual BEFORE timestamp.
    const attempt=generation, pending={url:detail.url,timeStamp:detail.timeStamp};
    pendingBefore.set(detail.tabId,pending);
    pending.ready=refreshing.then(()=>{
      if(!disposed&&attempt===generation&&pendingBefore.get(detail.tabId)===pending) capture(detail);
    }).finally(()=>{
      if(pendingBefore.get(detail.tabId)===pending) pendingBefore.delete(detail.tabId);
    });
  }
  async function commit(detail,receipt=null) {
    if(detail.frameId!==0 || detail.tabId<0) return;
    const pending=pendingBefore.get(detail.tabId);
    if(pending) await pending.ready;
    const entry=drafts.get(detail.tabId), current=entry?.observationScope;
    const stillCurrent=()=>current===scope || overlappingScopes.get(current?.fence)===current;
    if(!entry || !current || !stillCurrent() || detail.timeStamp<entry.draft.started_at) return false;
    if(receipt && (entry.draft.outcome!=='BLOCKED' || typeof receipt.sourceUrl!=='string' ||
      entry.url.split('#',1)[0]!==receipt.sourceUrl.split('#',1)[0] ||
      !Number.isFinite(receipt.redirectedAt) || receipt.redirectedAt<entry.draft.started_at ||
      receipt.redirectedAt>detail.timeStamp)) return false;
    // In production, the bridge independently observes the network redirect and
    // the loaded extension document. A native notification must not consume its draft.
    if(!receipt && blockedRedirect && entry.draft.outcome==='BLOCKED' && detail.url.split(/[?#]/,1)[0]===blockedPage) return false;
    drafts.delete(detail.tabId);
    if(!inWindow(current,detail.timeStamp) || !inWindow(current,now())) return;
    const qualified=entry.draft.outcome==='ALLOWED' && detail.url!==entry.url
      ?followAllowedServerRedirect(entry,detail,current,selectSite):entry;
    if(!qualified) {fail('NAVIGATION_CHANGED');return;}
    const {draft,site}=qualified;
    if(!validDocumentId(detail.documentId)) {fail('DOCUMENT_FORMAT');return;}
    const effect=draft.outcome==='BLOCKED'?await getOwnedEffect(draft,detail,receipt):null;
    if(!stillCurrent()) return;
    const original=observeCommit(draft,current,{...detail,navigation_id:draft.navigation_id},
      draft.outcome==='BLOCKED'?'SITE':featureDisposition(site,detail.url),effect,blockedPage,selectSite,receipt);
    if (!original) {fail(draft.outcome==='BLOCKED'&&!effect?'RULE_EFFECT_UNCONFIRMED':'COMMIT_NOT_QUALIFIED');return;}
    const isBlocked=draft.outcome==='BLOCKED', location=isBlocked?blockedPage:new URL(detail.url).origin;
    const contentEffect=isBlocked?null:await getContentEffect(detail);
    if(!stillCurrent()) return false;
    if(contentEffect && (contentEffect.confirmed!==true || !UUID.test(contentEffect.packageId) ||
       !['keyword','adult'].includes(contentEffect.reason))) {
      fail('CONTENT_EFFECT_UNCONFIRMED');return false;
    }
    if(contentEffect) original.outcome='BLOCKED';
    if(receipt && (!await receipt.isCurrent() || !stillCurrent())) return false;
    const evidence=receipt?{observation:'OWN_REDIRECT_DOCUMENT',redirected_at:receipt.redirectedAt,confirmed_at:receipt.confirmedAt}:
      {transition_type:detail.transitionType,transition_qualifiers:detail.transitionQualifiers,committed_at:detail.timeStamp};
    const observed={frame_id:0,document_id:detail.documentId,tab_id:detail.tabId,
      document_lifecycle:detail.documentLifecycle,...evidence,location,...(original.session_id?{session_id:original.session_id}:{})};
    await outbox.add({original,commit:observed,...(isBlocked?{effect:{kind:effect.kind,fence:effect.fence,
      owner_key:effect.owner_key,executor_id:effect.executor_id,site_id:effect.site_id,policy_version:effect.policy_version,
      navigation_id:effect.navigation_id,tab_id:effect.tab_id,document_id:effect.document_id,target_host:effect.target_host,
      rule_id:effect.rule_id,redirect_url:location}}:contentEffect?{effect:{kind:'OWN_CONTENT_COVER',
      package_id:contentEffect.packageId,reason:contentEffect.reason}}:{})});
    counters.queued++;await flush();return true;
  }
  let activeTab=null;
  async function activated({tabId,windowId}) {
    const key=String(windowId)+':'+String(tabId);
    if (activeTab===key) return;
    activeTab=key;
    const startedAt=now();
    const current=scope;
    const stillCurrent=()=>scope===current || overlappingScopes.get(current?.fence)===current;
    if (!current || !inWindow(current,startedAt) || drafts.has(tabId)) return;
    const tab=await api.tabs.get(tabId);
    if (tab.incognito || tab.status!=='complete' || !/^https?:\/\//i.test(tab.url??'')) return;
    if (api.windows?.get && !(await api.windows.get(windowId)).focused) return;
    const frame=await api.webNavigation.getFrame({tabId,frameId:0});
    if (!stillCurrent() || drafts.has(tabId) ||
        frame?.url!==tab.url || frame.documentLifecycle!=='active' || !validDocumentId(frame.documentId)) return;
    const site=selectSite(current.sites,tab.url);
    const detail={tabId,frameId:0,url:tab.url,timeStamp:startedAt,navigation_id:uuid()};
    const draft=observeBefore(current,detail,featureDisposition(site,tab.url),selectSite);
    if (draft?.outcome!=='ALLOWED') return;
    if (await getContentEffect({...frame,tabId,frameId:0}) || !stillCurrent() || drafts.has(tabId)) return;
    const observedAt=now();
    if (!inWindow(current,observedAt)) return;
    await outbox.add({original:{...draft,document_id:frame.documentId,committed_at:observedAt},
      commit:{frame_id:0,document_id:frame.documentId,tab_id:tabId,document_lifecycle:'active',
        observation:'FOREGROUND_TAB_ACTIVATION',confirmed_at:observedAt,location:new URL(tab.url).origin,
        ...(draft.session_id?{session_id:draft.session_id}:{})}});
    counters.queued++;await flush();
  }
  const onActivated=info=>{void activated(info).catch(()=>fail('FOREGROUND_CAPTURE_UNCONFIRMED'));};
  const onCommit=detail=>{void commit(detail).catch(()=>fail('LOCAL_CAPTURE_UNCONFIRMED'));};
  const onAlarm=alarm=>{if(alarm.name===VISIT_ALARM)void flush().catch(()=>{});};
  const onError=detail=>{
    const pending=pendingBefore.get(detail.tabId);
    if(detail.frameId===0 && pending?.url===detail.url && detail.timeStamp>=pending.timeStamp) pendingBefore.delete(detail.tabId);
    const entry=drafts.get(detail.tabId);
    if(detail.frameId===0 && entry?.url===detail.url && detail.timeStamp>=entry.draft.started_at) drafts.delete(detail.tabId);
  };
  const onRemoved=tabId=>{drafts.delete(tabId);pendingBefore.delete(tabId);};
  const onStorage=(changes,area)=>{
    if(area!=='local') return;
    const auth=changes.focurve_member_auth;
    const identity=value=>JSON.stringify([value?.phase,value?.account_channel,value?.owner_user_id,value?.executor_id,
      value?.web_origin,value?.server_url,value?.recovery_mode,value?.error]);
    if((auth&&identity(auth.oldValue)!==identity(auth.newValue)) || changes.focurve_user_ui_hold) {
      void invalidate().catch(()=>{});
    }
  };
  const listeners=[[api.webNavigation.onBeforeNavigate,before],[api.webNavigation.onCommitted,onCommit],
    [api.webNavigation.onErrorOccurred,onError],[api.tabs.onRemoved,onRemoved],
    [api.alarms.onAlarm,onAlarm],[api.storage.onChanged,onStorage]];
  if(api.tabs.onActivated && api.tabs.get && api.webNavigation.getFrame) listeners.push([api.tabs.onActivated,onActivated]);
  for(const [event,handler] of listeners) event.addListener(handler);
  const unregister=blockedRedirect?.register('ALWAYS',receipt=>commit({
    tabId:receipt.tabId,frameId:receipt.frameId,documentId:receipt.documentId,documentLifecycle:receipt.documentLifecycle,
    url:receipt.redirectUrl,timeStamp:receipt.confirmedAt
  },receipt));
  void Promise.resolve(api.alarms.create(VISIT_ALARM,{periodInMinutes:1})).catch(()=>{});
  void flush().catch(()=>{});
  return {invalidate,refresh,flush,hasPendingOwnerDelivery:identity=>outbox.hasPendingOwnerDelivery(identity),diagnostics:()=>({...counters,scope_ready:inWindow(scope,now()),last_failure:lastFailure}),dispose(){
    disposed=true;forget();unregister?.();
    for(const [event,handler] of listeners)event.removeListener(handler);
  }};
}
