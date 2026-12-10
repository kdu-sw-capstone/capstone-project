// Existing CONNECT/WAKE protocol; hints never authorize APPLY/END and return no credentials.
function installMemberWebBridge({runtime=chrome.runtime,auth=__memberIntegration.auth,initialize=initializeMemberA1,baseline=()=>seedMemberFeatureBaseline(),
 refreshContent=()=>Promise.resolve(memberRuntimePolicyPending).then(syncMemberRuntimePolicy)}={}){
 let running=null,dirty=false;
 const same=(a,b)=>['phase','owner_user_id','executor_id','server_url','web_origin'].every(k=>a[k]===b[k]);
 const services=operation=>{
  const admission=globalThis.FocurveUserAdmission;
  if(typeof admission?.withServices!=='function')return Promise.reject(Error('INSTALLATION_NOT_READY'));
  return admission.withServices(operation);
 };
 function lookup(){dirty=true;if(!running)running=(async()=>{let state;do{dirty=false;state=await services(async()=>{const actor=await initialize();if(!actor)throw Error('MEMBER_AUTH_REQUIRED');await actor.identity();const current=await actor.tick();await baseline();return current;});}while(dirty);return state;})().finally(()=>{running=null;});return running;}
 runtime.onMessageExternal.addListener((m,sender,respond)=>{
  if(sender.id||sender.frameId!==0||!Number.isInteger(sender.tab?.id)||!m||Object.keys(m).sort().join(',')!=='owner_context,payload,request_id,type'||!['FOCURVE_EXECUTION_CONNECT','FOCURVE_EXECUTION_WAKE','FOCURVE_CONTENT_SETTINGS_WAKE'].includes(m.type)||m.owner_context!==null||typeof m.request_id!=='string'||!m.request_id.length||m.request_id.length>64||!m.payload||Array.isArray(m.payload)||typeof m.payload!=='object'||(m.type==='FOCURVE_EXECUTION_CONNECT'?Object.keys(m.payload).length!==0:Object.keys(m.payload).join(',')!=='executor_id'||!/^[-0-9a-f]{36}$/i.test(m.payload.executor_id??'')))return;
  const contentWake=m.type==='FOCURVE_CONTENT_SETTINGS_WAKE';
  const hosted=contentWake&&typeof hostedRuntimePolicyDeployment==='function'&&hostedRuntimePolicyDeployment();
  const status=hosted?()=>auth.browserStatus():()=>services(()=>auth.status());
  (async()=>{const before=await status();let origin;try{origin=new URL(sender.url).origin;}catch{return{received:false};}if(before.phase!=='LINKED'||origin!==before.web_origin||sender.origin&&sender.origin!==origin)return{received:false};
   if(contentWake){
    if(before.executor_id!==m.payload.executor_id||before.error||before.recovery_pending)return{received:false};
    const refreshed=await refreshContent();
    if(!refreshed)return{received:false};
    const after=await status();
    return{received:same(before,after)&&!after.error&&!after.recovery_pending};
   }
   if(m.type==='FOCURVE_EXECUTION_WAKE'){if(before.executor_id!==m.payload.executor_id)return{received:false};lookup().catch(()=>console.warn('MEMBER_WEB_WAKE_UNCONFIRMED'));return{received:true};}
   const state=await lookup(),after=await services(()=>auth.status());if(!same(before,after)||after.phase!=='LINKED'||['UNKNOWN','UNCONFIRMED','RECOVERY_REQUIRED','AUTH_RECOVERY_REQUIRED'].includes(state.local_status??state.status))throw Error('CONNECTION_UNCONFIRMED');return{executor_id:before.executor_id};
  })().then(data=>respond({request_id:m.request_id,status:'OK',data,error:null}),()=>respond({request_id:m.request_id,status:'ERROR',data:null,error:{code:'WAKE_UNAVAILABLE'}}));return true;
 });
}
if(typeof chrome!=='undefined'&&globalThis.__memberIntegration)installMemberWebBridge();

// Read only, scoped to the same linked installation as the requesting dashboard.
function installReservationReadback({runtime=chrome.runtime,auth=__memberIntegration.auth,
 read=executor=>globalThis.FocurveAlwaysSites?.siteTimeReadback?.(executor)}={}){
 const id=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
 runtime.onMessageExternal.addListener((message,sender,reply)=>{
  if(message?.type!=='FOCURVE_RESERVATION_STATES')return;
  if(sender.id||sender.frameId!==0||!Number.isInteger(sender.tab?.id)||sender.tab.id<0||
     !id.test(message.request_id??'')||!id.test(message.payload?.executor_id??'')||
     Object.keys(message).sort().join(',')!=='payload,request_id,type'||
     Object.keys(message.payload).join(',')!=='executor_id')return;
  const executor=message.payload.executor_id;
  const link=async()=>{
   const status=await auth.browserStatus();
   if(status.phase!=='LINKED'||status.error||status.recovery_pending||status.executor_id!==executor||
      status.web_origin!==sender.origin||new URL(sender.url).origin!==status.web_origin)throw Error('RESERVATION_READ_UNAVAILABLE');
   return status;
  };
  (async()=>{
   const before=await link(),observed=await read(executor),after=await link();
   if(before.owner_user_id!==after.owner_user_id||!Array.isArray(observed?.reservations)||
      !Array.isArray(observed?.daily_quotas))throw Error('RESERVATION_READ_UNAVAILABLE');
   return {reservations:observed.reservations,daily_quotas:observed.daily_quotas};
  })().then(data=>reply({request_id:message.request_id,status:'OK',data}),
   ()=>reply({request_id:message.request_id,status:'ERROR'}));
  return true;
 });
}
if(typeof chrome!=='undefined'&&globalThis.__memberIntegration)installReservationReadback();

// Existing Web import contract (11 section72-78). No automatic list/upload.
function installMemberWebImportBridge({runtime=chrome.runtime,auth=__memberIntegration.auth,getImporter=memberGuestImporter}={}){
 const active=new Set(),same=(a,b)=>['phase','owner_user_id','executor_id','server_url','web_origin'].every(k=>a[k]===b[k]);
 runtime.onMessageExternal.addListener((m,sender,respond)=>{
  if(!['FOCURVE_GUEST_IMPORT_LIST','FOCURVE_GUEST_IMPORT_SUBMIT'].includes(m?.type))return;
  const deny=()=>{respond({error:{code:'IMPORT_UNAVAILABLE'}});return false;};
  if(sender.id||sender.frameId!==0||!Number.isInteger(sender.tab?.id)||m.version!=='1.0'||typeof m.owner_user_id!=='string'||!/^\d{1,20}$/.test(m.owner_user_id))return deny();
  const keys=m.type.endsWith('LIST')?'owner_user_id,type,version':'executor_id,items,owner_user_id,request_id,type,version';if(Object.keys(m).sort().join(',')!==keys)return deny();
  (async()=>{const before=await auth.status();let origin;try{origin=new URL(sender.url).origin;}catch{throw Error('IMPORT_UNAVAILABLE');}
   if(before.phase!=='LINKED'||before.owner_user_id!==m.owner_user_id||origin!==before.web_origin||sender.origin&&sender.origin!==origin)throw Error('IMPORT_UNAVAILABLE');
   const actor=await getImporter(before);let data;if(m.type.endsWith('LIST'))data=await actor.webList(m.owner_user_id);
   else{if(before.executor_id!==m.executor_id||active.has(before.executor_id))throw Error('IMPORT_UNAVAILABLE');active.add(before.executor_id);try{data=await actor.webSelected(m);}finally{active.delete(before.executor_id);}}
   if(!same(before,await auth.status()))throw Error('IMPORT_UNAVAILABLE');return data;
  })().then(respond,()=>respond({error:{code:'IMPORT_UNAVAILABLE'}}));return true;
 });
}
if(typeof chrome!=='undefined'&&globalThis.__memberIntegration)installMemberWebImportBridge();

// Web-origin messages can only adopt an operation already created by this authenticated account.
function installBrowserWebFocusBridge({
 runtime=chrome.runtime, getIntegration=()=>globalThis.__memberIntegration,
 config=()=>globalThis.FOCURVE_DEPLOYMENT, binding=()=>globalThis.FocurveDeploymentBinding,
 storage=chrome.storage.local, locks=globalThis.navigator?.locks
}={}) {
 const id=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, holdKey='focurve_user_ui_hold';
 runtime.onMessageExternal.addListener((message,sender,reply)=>{
  const state=message?.type==='FOCURVE_WEB_FOCUS_STATE', command=message?.type==='FOCURVE_WEB_FOCUS_RECEIPT';
  const wake=message?.type==='FOCURVE_WEB_COORDINATED_FOCUS_WAKE';
  const cadence=message?.type==='FOCURVE_WEB_FOCUS_CADENCE';
  const drain=message?.type==='FOCURVE_WEB_FOCUS_ACCESS_DRAIN';
  if (!state&&!command&&!wake&&!cadence&&!drain) return;
  const pinned=config(), p=message.payload;
  if (pinned?.accountMode!=='BROWSER'||(pinned.contract!=='TEAM_BETA_API_1'&&
      !id.test(pinned.focusExecutorId??'')&&pinned.origin!=='https://localhost:18449')||sender.id||
      sender.frameId!==0||!Number.isInteger(sender.tab?.id)||sender.tab.id<0||sender.origin!==pinned.origin||
      !id.test(message.request_id)||Object.keys(message).sort().join(',')!=='payload,request_id,type'||
      !p||typeof p!=='object'||Array.isArray(p)||
      typeof p.owner_user_id!=='string'||!/^[1-9]\d*$/.test(p.owner_user_id)) return;
  try {if(new URL(sender.url).origin!==pinned.origin)return;}catch{return;}
  const basic=command&&p.action==='START'&&Object.hasOwn(p,'cycles');
  const fields=state?'owner_user_id':drain?'executor_id,owner_user_id,session_id':cadence?'action,executor_id,owner_user_id':wake?'action,executor_id,operation_id,owner_user_id,session_id':p.action==='START'?
    (basic?'action,cycles,executor_id,minutes,operation_id,owner_user_id,request_key,rest_minutes,session_id':'action,executor_id,minutes,operation_id,owner_user_id,request_key,session_id'):
    'action,executor_id,operation_id,owner_user_id,request_key,session_id';
  if(Object.keys(p).sort().join(',')!==fields||command&&(!['START','PAUSE','RESUME','END'].includes(p.action)||
    ![p.executor_id,p.operation_id,p.session_id,p.request_key].every(key=>id.test(key))||
    p.action==='START'&&(!Number.isInteger(p.minutes)||p.minutes<1||p.minutes>180)))return;
  if(basic&&(!Number.isInteger(p.cycles)||p.cycles<2||p.cycles>12||
    !Number.isInteger(p.rest_minutes)||p.rest_minutes<1||p.rest_minutes>180))return;
  if(drain&&![p.executor_id,p.session_id].every(key=>id.test(key)))return;
  if(wake&&(!['START','PAUSE','RESUME','END'].includes(p.action)||![p.executor_id,p.session_id,p.operation_id].every(key=>id.test(key))))return;
  if(cadence&&(!['STATE','NEXT','CANCEL','REST_PAUSE','REST_RESUME'].includes(p.action)||!id.test(p.executor_id)))return;
  const send=(status,data,error)=>reply({request_id:message.request_id,status,data,...(error?{error}:{})});
  (async()=>{
   const {auth,browserFocus,coordinatedBrowserFocus,browserFocusCadence}=getIntegration()??{};
   if(!wake&&browserFocus?.available()!==true)throw Error('FOCUS_UNAVAILABLE');
   const current=async()=>{
    const row=await auth.status();binding().assertInput(row);
    if(row.phase!=='LINKED'||row.account_only!==true||row.error||!id.test(row.executor_id)||
       row.web_origin!==pinned.origin||row.owner_user_id!==p.owner_user_id)
      throw Error('FOCUS_OWNER_CHANGED');
    if(!state&&row.executor_id!==p.executor_id)throw Error('FOCUS_EXECUTOR_MISMATCH');
    return row.executor_id;
   };
   const executor=await current(), owner={owner_user_id:p.owner_user_id,executor_id:executor};
   if(drain){
    const scope=await coordinatedBrowserFocus?.accessContext?.({owner_key:'MEMBER:'+owner.owner_user_id,
      executor_id:executor,authority:(await auth.status()).server_url});
    if (scope?.session_id!==p.session_id||await current()!==executor)return {drained:false};
    let timer;
    try {
     const complete=await Promise.race([
      Promise.resolve(globalThis.FocurveFocusAccessReadback?.()).then(()=>true),
      new Promise(resolve=>{timer=setTimeout(()=>resolve(false),1800);}),
     ]);
     return {drained:complete&&await current()===executor};
    } finally {clearTimeout(timer);}
   }
   if(cadence){
    if(!browserFocusCadence)throw Error('FOCUS_UNAVAILABLE');
    if(p.action!=='STATE')await browserFocusCadence.advance(p.action,owner);
    return {cadence:await browserFocusCadence.status(owner)};
   }
   if(wake) {
    if(typeof coordinatedBrowserFocus?.wake!=='function')throw Error('FOCUS_UNAVAILABLE');
    await coordinatedBrowserFocus.wake({...owner,session_id:p.session_id,operation_id:p.operation_id,action:p.action});
    if(await current()!==executor)throw Error('FOCUS_OWNER_CHANGED');
    return {received:true};
   }
   if(state) {
    const held=(await storage.get(holdKey))[holdKey];
    const result=await browserFocus.perform('STATE',owner,message.request_id,held);
    const coordinatedReady=!held&&!result.session_id&&typeof coordinatedBrowserFocus?.canStart==='function'&&
     await coordinatedBrowserFocus.canStart(owner)===true;
    if(await current()!==executor)throw Error('FOCUS_OWNER_CHANGED');
    const sequence=await browserFocusCadence?.status(owner);
    return {executor_id:executor,session_id:result.session_id??null,focus_start_available:!sequence&&(coordinatedReady||result.focus_start_available===true),
     ...(coordinatedReady?{coordinated_start_available:true}:{}),
     ...(browserFocusCadence?{basic_repeat_available:true}:{}),
     focus_end_available:result.focus_end_available===true};
   }
   return locks.request('focurve-user-ui-operation',{ifAvailable:true},async lock=>{
    if(!lock||await current()!==executor||typeof browserFocus.acceptWeb!=='function')throw Error('FOCUS_UNAVAILABLE');
    const held=(await storage.get(holdKey))[holdKey];
    const input={...owner,session_id:p.session_id,operation_id:p.operation_id,...(p.action==='START'?{minutes:p.minutes}:{})};
    if(['PAUSE','RESUME'].includes(p.action)){
     if(held)throw Error('FOCUS_PENDING');
     await browserFocus.acceptWeb(p.action,input,p.request_key,null);
     if(await current()!==executor)throw Error('FOCUS_OWNER_CHANGED');
     return {received:true};
    }
    const marker={action:p.action,requestId:p.request_key,...owner,session_id:p.session_id,operation_id:p.operation_id};
    const owns=value=>value&&!value.unconfirmed&&Object.entries(marker).every(([key,v])=>value[key]===v);
    if(held&&!owns(held))throw Error('FOCUS_PENDING');
    const mark=async()=>{await current();await storage.set({[holdKey]:{...marker,atUTC:new Date().toISOString()}});};
    if(basic&&!browserFocusCadence)throw Error('FOCUS_UNAVAILABLE');
    const applied=await browserFocus.acceptWeb(p.action,input,p.request_key,held,mark);
    if(await current()!==executor)throw Error('FOCUS_OWNER_CHANGED');
    if(basic&&applied?.session_id===p.session_id&&applied.server_confirmed_running===true)
     await browserFocusCadence.confirmed({...input,action:'START',mode:'BASIC'},
       {enabled:true,focus_minutes:p.minutes,rest_minutes:p.rest_minutes,cycles:p.cycles},{},new Date().toISOString());
    else if(basic)throw Error('FOCUS_START_UNCONFIRMED');
    const latest=(await storage.get(holdKey))[holdKey];
    if(latest&&!owns(latest))throw Error('FOCUS_PENDING');
    if(latest)await storage.remove(holdKey);
    return {received:true};
   });
  })().then(data=>send('OK',data),error=>{
   const known=['FOCUS_OWNER_CHANGED','FOCUS_EXECUTOR_MISMATCH','FOCUS_UNAVAILABLE','FOCUS_PENDING',
    'FOCUS_COMMAND_EXPIRED','RELEASE_UNCONFIRMED','FOCUS_OBSERVATION_BEFORE_ISSUE',
    'AUTH_RESPONSE_UNCONFIRMED','SOURCE_CONFLICT'];
   send('ERROR',null,{code:known.includes(error?.message)?error.message:'FOCUS_RESULT_UNCONFIRMED'});
  });
  return true;
 });
}
// Invalidate displayed records after a genuine acknowledgement. The page receives no record data.
async function notifyBrowserAccessAccepted(
  owner, {api=globalThis.chrome, getAuth=()=>globalThis.__memberIntegration?.auth}={}
) {
  const deployment=globalThis.FOCURVE_DEPLOYMENT;
  if (deployment?.contract!=='TEAM_BETA_API_1' || deployment.accountMode!=='BROWSER') return;
  const {web_origin:origin, server_url:server}=globalThis.FocurveDeploymentBinding.config();
  const auth=getAuth();
  const current=async()=>{
    const status=await auth?.status();
    return getAuth()===auth && status?.phase==='LINKED' && status.account_only===true &&
      !status.error && !status.recovery_pending && status.owner_user_id===owner.owner_user_id &&
      status.executor_id===owner.executor_id && status.web_origin===origin && status.server_url===server;
  };
  if (!await current()) return;
  const tabs=await api.tabs.query({url:origin+'/*'});
  if (!tabs.length || !await current()) return;
  await Promise.allSettled(tabs.filter(tab=>Number.isInteger(tab.id) && tab.id>=0 &&
    !tab.incognito && tab.url?.startsWith(origin+'/')).map(async tab=>{
    await api.scripting.executeScript({
      target:{tabId:tab.id,frameIds:[0]},
      func: expectedOrigin=>{
        if (location.origin===expectedOrigin)
          window.postMessage('FOCURVE_ACCESS_RECORDS_CHANGED',expectedOrigin);
      },
      args:[origin]
    });
  }));
}

function installBrowserWebSiteSignals({
 runtime=chrome.runtime, auth=globalThis.__memberIntegration.auth, config=()=>globalThis.FocurveDeploymentBinding.config(),
 getAlways=()=>globalThis.FocurveAlwaysSites, getObserver=()=>globalThis.FocurveVisitObserver,
 writersReady=()=>globalThis.FocurveBrowserDnrCoverage?.isCurrent()===true
}={}) {
 runtime.onMessageExternal.addListener((m,sender,reply)=>{
  if(!['FOCURVE_WEB_SITES_STATUS','FOCURVE_WEB_SITES_CHANGED'].includes(m?.type))return;
  const p=m.payload,uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  if(!p||Object.keys(m).sort().join(',')!=='payload,request_id,type'||Object.keys(p).sort().join(',')!=='executor_id,owner_user_id'||
    !uuid.test(m.request_id)||!uuid.test(p.executor_id)||typeof p.owner_user_id!=='string'||!/^[1-9]\d*$/.test(p.owner_user_id)||
    sender.id||sender.frameId!==0||!Number.isInteger(sender.tab?.id)||sender.tab.id<0) return;
  let origin;
  try{origin=config().web_origin;if(sender.origin!==origin||new URL(sender.url).origin!==origin)return;}catch{return;}
  (async()=>{
   const owner=async()=>{const s=await auth.status();if(s.phase!=='LINKED'||s.account_only!==true||s.error||
     s.web_origin!==origin||s.owner_user_id!==p.owner_user_id||s.executor_id!==p.executor_id)throw Error('FOCUS_OWNER_CHANGED');};
   await owner();
   const always=getAlways();
   if(m.type==='FOCURVE_WEB_SITES_CHANGED'){
    // Only local owner-bound readers receive the hint. No policy comes from a page.
    await Promise.allSettled([Promise.resolve().then(()=>getObserver()?.invalidate()),
      Promise.resolve().then(()=>always?.refresh({afterPending:true}))]);
   }
   const status=await always?.status();
   await owner();
   return {executor_id:p.executor_id,site_runtime_supported:!!status&&!status.last_error&&writersReady()};
  })().then(data=>reply({request_id:m.request_id,status:'OK',data}),()=>reply({request_id:m.request_id,status:'ERROR',data:null}));
  return true;
 });
}
if(typeof chrome!=='undefined'&&globalThis.FOCURVE_DEPLOYMENT?.accountMode==='BROWSER'&&globalThis.__memberIntegration){
 installBrowserWebFocusBridge();installBrowserWebSiteSignals();
}
