// Independent composition: retain the standard Guest Popup auth envelope using ONE auth actor.
// The legacy auth runtime is not loaded alongside the MEMBER A1 composition.
(() => {
 const types=new Set(['FOCURVE_AUTH_STATUS','FOCURVE_AUTH_BEGIN','FOCURVE_AUTH_POLL','FOCURVE_MEMBER_SITE_PAGE','FOCURVE_MEMBER_SITE_CREATE','FOCURVE_MEMBER_SITE_UPDATE','FOCURVE_MEMBER_SITE_DELETE']);
 const focusActions=new Map([
  ['FOCURVE_MEMBER_FOCUS_STATE','STATE'],
  ['FOCURVE_MEMBER_FOCUS_START','START'],
  ['FOCURVE_MEMBER_FOCUS_PAUSE','PAUSE'],
  ['FOCURVE_MEMBER_FOCUS_RESUME','RESUME'],
  ['FOCURVE_MEMBER_FOCUS_REST_PAUSE','REST_PAUSE'],
  ['FOCURVE_MEMBER_FOCUS_REST_RESUME','REST_RESUME'],
  ['FOCURVE_MEMBER_FOCUS_CANCEL_REST','CANCEL'],
  ['FOCURVE_MEMBER_FOCUS_END','END']
 ]);
 const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
 const holdKey='focurve_user_ui_hold';
 const services=operation=>{
  const admission=globalThis.FocurveUserAdmission;
  if(typeof admission?.withServices!=='function')return Promise.reject(Error('INSTALLATION_NOT_READY'));
  return admission.withServices(operation);
 };
 async function focus(message,account){
  const action=focusActions.get(message.type),input=message.payload;
  const sessionAction=['END','PAUSE','RESUME'].includes(action);
  const fields=action==='START'?'executor_id,minutes,owner_user_id':sessionAction?'executor_id,owner_user_id,session_id':'executor_id,owner_user_id';
  if(!uuid.test(message.request_id)||!input||Object.keys(input).sort().join(',')!==fields||
     typeof input.owner_user_id!=='string'||!/^[1-9][0-9]{0,19}$/.test(input.owner_user_id)||!uuid.test(input.executor_id)||
     sessionAction&&!uuid.test(input.session_id))throw Error('INVALID_FOCUS_REQUEST');
  if(action==='START'&&(!Number.isInteger(input.minutes)||input.minutes<1||input.minutes>180))throw Error('INVALID_DURATION');
  const auth=__memberIntegration.auth;
  async function owner(){
   const s=account?await account.state():await auth.status();
   if(s.phase!=='LINKED'||s.owner_user_id!==input.owner_user_id||s.executor_id!==input.executor_id)throw Error('AUTH_OWNER_MISMATCH');
   FocurveDeploymentBinding.assertInput(s);
   if(s.error||s.recovery_pending)throw Error('MEMBER_AUTH_REQUIRED');
   return s;
  }
  if((await owner()).account_only===true||account||globalThis.FOCURVE_DEPLOYMENT?.accountMode==='BROWSER'){
   const browser=__memberIntegration.browserFocus;
   if (browser?.available()===true && account===globalThis.FocurveBrowserAccount &&
       globalThis.FOCURVE_DEPLOYMENT?.accountMode==='BROWSER') {
    const operate=async()=>{
     await owner();
     const hold=(await chrome.storage.local.get(holdKey))[holdKey];
     const coordinatedFocus=__memberIntegration.coordinatedBrowserFocus;
     const cadence=__memberIntegration.browserFocusCadence;
     const plan=await cadence?.status(input);
     const withCurrentCadence=result=>result?.session_id && plan?.session_id===result.session_id &&
       ['FOCUS','PAUSED','ENDING'].includes(plan.phase) && ['RUNNING','PAUSED','ENDING'].includes(result.local_status)
       ? {...result,cadence:plan} : result;
     const restAction=['REST_PAUSE','REST_RESUME','CANCEL'].includes(action);
     if(restAction&&(!plan||hold))throw Error('SESSION_CHANGED');
     if(plan&&['REST','REST_PAUSED','WAIT_NEXT','STARTING_NEXT'].includes(plan.phase)){
      if(restAction)await cadence.advance(action,input);
      else if(action==='START'&&plan.phase==='WAIT_NEXT'&&!hold)
       await cadence.advance('NEXT',input);
      else if(action!=='STATE')throw Error('SESSION_CHANGED');
      const sequence=await cadence.status(input);
      if(sequence&&['REST','REST_PAUSED','WAIT_NEXT','STARTING_NEXT'].includes(sequence.phase))
       return {mode:'COORDINATED',local_status:sequence.phase,session_id:null,cadence:sequence,
        focus_start_available:sequence.phase==='WAIT_NEXT',focus_end_available:false};
      if(restAction&&!sequence)return {local_status:'IDLE',session_id:null,focus_start_available:true,focus_end_available:false};
      if(action==='START')return {mode:'COORDINATED',local_status:'STARTING_NEXT',session_id:null,
       focus_start_available:false,focus_end_available:false};
     }
     if(restAction)throw Error('SESSION_CHANGED');
     if(!hold&&typeof auth.browserPopupCoordinatedFocus==='function'&&
        (action!=='START'||await coordinatedFocus?.canStart(input))){
      const coordinated=await auth.browserPopupCoordinatedFocus(input,action,message.request_id);
      if(coordinated){
       const {session,operationId}=coordinated;
       let state=coordinated.state;
       if(operationId){
        const completion=await coordinatedFocus.wake({...input,session_id:session.session_id,operation_id:operationId,action});
        state=completion?.state;
        const confirmed={START:'RUNNING',PAUSE:'PAUSED',RESUME:'RUNNING',END:'ENDED'};
        if(state?.state!==confirmed[action]||state.focus_ref?.session_id!==session.session_id)
         throw Error('FOCUS_RELEASE_UNCONFIRMED');
       }
       await owner();
       const local=state?.state??'UNKNOWN';
       const missingRecoveryRoute=state&&['ENDING','UNKNOWN'].includes(local)&&
        globalThis.FocurveExpiredFocusReleaseObserver?.hasBinding?.(input.executor_id)===false;
       return {mode:'COORDINATED',local_status:local,session_id:local==='ENDED'?null:session.session_id,
        ...(missingRecoveryRoute?{recovery_reason:'FOCUS_RECOVERY_HOST_NOT_CONFIGURED'}:{}),
        started_at:session.started_at??null,duration_minutes:session.duration_minutes,
        remaining_ms:local==='PAUSED'?state.remaining_ms:null,
        planned_end_at:local==='RUNNING'?(['START','RESUME'].includes(action)&&Number.isFinite(state.remaining_ms)
         ?new Date(Date.now()+state.remaining_ms).toISOString():session.planned_end_at??null):null,
        cadence:await cadence?.status(input),server_confirmed_running:local==='RUNNING',focus_start_available:local==='ENDED',
        focus_end_available:!!state&&['RUNNING','PAUSED','UNKNOWN'].includes(local)};
      }
     }
     if(action==='PAUSE'||action==='RESUME'){
      if(hold)throw Error('USER_OPERATION_UNCONFIRMED');
      const result=await browser.perform(action,input,message.request_id,null);
      await owner();
      return withCurrentCadence(result);
     }
     const mark=async()=>{await owner();await chrome.storage.local.set({[holdKey]:{
      action,requestId:message.request_id,owner_user_id:input.owner_user_id,executor_id:input.executor_id,
      ...(action==='END'?{session_id:input.session_id}:{}),atUTC:new Date().toISOString()}});};
     const result=await browser.perform(action,input,message.request_id,hold,mark);
     await owner();
     if(action!=='STATE'){
      const latest=(await chrome.storage.local.get(holdKey))[holdKey];
      if(latest?.requestId!==message.request_id||latest.action!==action||latest.unconfirmed)throw Error('USER_OPERATION_UNCONFIRMED');
      await chrome.storage.local.remove(holdKey);
     }
     return withCurrentCadence(result);
    };
    try {
     if(action==='STATE')return await operate();
     return await navigator.locks.request('focurve-user-ui-operation',{ifAvailable:true},lock=>{
      if(!lock)throw Error('USER_OPERATION_UNCONFIRMED');return operate();
     });
    } catch(error) {
     if(action!=='STATE')throw error;
     return {local_status:'AUTH_HOLD',session_id:null,started_at:null,planned_end_at:null,duration_minutes:null,
      server_confirmed_running:false,focus_start_available:false,focus_end_available:false,
      readiness_reason:error.message==='BROWSER_FOCUS_DISABLED'?'DISABLED':error.message==='CLEANUP_REQUIRED'?'CLEANUP_REQUIRED':'UNAVAILABLE'};
    }
   }
   if(action!=='STATE')throw Error('INSTALLATION_NOT_READY');
   return {local_status:'AUTH_HOLD',session_id:null,started_at:null,planned_end_at:null,duration_minutes:null,
    server_confirmed_running:false,focus_start_available:false,focus_end_available:false};
  }
  if(action==='PAUSE'||action==='RESUME')throw Error('SESSION_CHANGED');
  const held=async()=>(await chrome.storage.local.get(holdKey))[holdKey];
  const checkExecutor=async()=>{
   if((await owner()).account_only===true)throw Error('INSTALLATION_NOT_READY');
  };
  async function run(){
   await checkExecutor();
   const actor=await initializeMemberA1();
   if(!actor||actor.preservedEndScope)throw Error('INSTALLATION_NOT_READY');
   const identity=await actor.identity();
   if(identity.owner_key!=='MEMBER:'+input.owner_user_id||identity.executor_id!==input.executor_id)throw Error('AUTH_OWNER_MISMATCH');
   const present=(s,clear)=>{
    return {...s,focus_start_available:clear&&['IDLE','ENDED'].includes(s.local_status),
     focus_end_available:clear&&s.local_status==='RUNNING'&&s.server_confirmed_running===true};
   };
   const current=present(await actor.status(true),!(await held()));
   await checkExecutor();
   if(action==='STATE')return current;
   if(await held())throw Error('USER_OPERATION_UNCONFIRMED');
   if(action==='START'&&!current.focus_start_available||action==='END'&&(!current.focus_end_available||current.session_id!==input.session_id))throw Error('SESSION_CHANGED');
   // Keep the same durable uncertainty marker and cross-popup lock as the existing member controls.
   // A worker shutdown or uncertain result leaves the original request available for recovery.
   await chrome.storage.local.set({[holdKey]:{action,requestId:message.request_id,atUTC:new Date().toISOString()}});
   if(action==='START'){
    await actor.start(input.minutes,message.request_id);
    await seedMemberFeatureBaseline();
   }else await actor.end(input.session_id);
   await checkExecutor();
   const marker=await held();
   if(marker?.requestId!==message.request_id||marker.action!==action||marker.unconfirmed)throw Error('USER_OPERATION_UNCONFIRMED');
   const result=await actor.status(true);
   if(['UNKNOWN','UNCONFIRMED','START_FAILED'].includes(result.local_status))throw Error('USER_OPERATION_UNCONFIRMED');
   await checkExecutor();
   await chrome.storage.local.remove(holdKey);
   return present(result,true);
  }
  if(action==='STATE')return services(run);
  return navigator.locks.request('focurve-user-ui-operation',{ifAvailable:true},lock=>{
   if(!lock)throw Error('USER_OPERATION_UNCONFIRMED');
   return action==='START'?FocurveUserAdmission.start(run,input.minutes):services(run);
  });
 }
 async function readSitePage(input){
  const auth=__memberIntegration.auth;
  const checkOwner=async()=>{
   const state=await auth.status();
   if(state.phase!=='LINKED'||!state.owner_user_id||!state.executor_id||
      state.owner_user_id!==input?.owner_user_id||state.executor_id!==input?.executor_id)throw Error('AUTH_OWNER_MISMATCH');
   FocurveDeploymentBinding.assertInput(state);
   return state;
  };
  const state=await checkOwner(),credentials=await auth.credentials();
  if(credentials.owner_key!=='MEMBER:'+state.owner_user_id||credentials.executor_id!==state.executor_id)throw Error('AUTH_OWNER_MISMATCH');
  const params=new URLSearchParams({limit:'100'});
  if(input.cursor!==null){
   if(typeof input.cursor!=='string'||!input.cursor||input.cursor.length>2048)throw Error('INVALID_CURSOR');
   params.set('cursor',input.cursor);
  }
  await checkOwner();
  const page=await auth.request(state,'/sites?'+params,null,{Authorization:'Bearer '+credentials.access_token});
  await checkOwner();
  if(!Array.isArray(page?.items)||typeof page.has_more!=='boolean'||
     (page.has_more?typeof page.next_cursor!=='string'||!page.next_cursor:page.next_cursor!==null))throw Error('INVALID_SITE_PAGE');
  return {items:page.items,has_more:page.has_more,next_cursor:page.next_cursor};
 }
 chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  if(!types.has(message?.type)&&!focusActions.has(message?.type))return;
  if(sender.id!==chrome.runtime.id||sender.url!==chrome.runtime.getURL('popup/popup.html')||sender.frameId&&sender.frameId!==0||typeof message.request_id!=='string'||!message.request_id.length||message.request_id.length>64)return;
  Promise.resolve().then(async()=>{
   const account=globalThis.FocurveBrowserAccount??globalThis.FocurveExistingAccount;
   if(focusActions.has(message.type))return focus(message,account);
   if(message.type==='FOCURVE_MEMBER_SITE_CREATE'||message.type==='FOCURVE_MEMBER_SITE_UPDATE'||message.type==='FOCURVE_MEMBER_SITE_DELETE'){
    if(!uuid.test(message.request_id)||!globalThis.FocurveBrowserAccount)throw Error('ACCOUNT_ADMISSION_REQUIRED');
    const siteAction=message.type==='FOCURVE_MEMBER_SITE_UPDATE'?'updateSite':
      message.type==='FOCURVE_MEMBER_SITE_DELETE'?'deleteSite':'createSite';
    const saved=await FocurveBrowserAccount[siteAction](message.payload,message.request_id);
    void Promise.resolve().then(()=>globalThis.FocurveVisitObserver?.invalidate()).catch(()=>{});
    if(globalThis.FocurveAlwaysSites)await globalThis.FocurveAlwaysSites.refresh();
    return saved;
   }
   if(message.type==='FOCURVE_MEMBER_SITE_PAGE')return account?account.readSites(message.payload):services(()=>readSitePage(message.payload));
   if(message.type==='FOCURVE_AUTH_STATUS')return account?account.state():__memberIntegration.auth.status();
   if(message.type==='FOCURVE_AUTH_BEGIN')return account?account.connect(message.payload,message.request_id):services(()=>__memberIntegration.connect(message.payload));
   if(account)return account.claim(message.request_id);
   return services(async()=>{const state=await __memberIntegration.pollLink();if(state.phase==='LINKED')await initializeMemberA1();return state;});
  }).then(data=>respond({request_id:message.request_id,status:'OK',data,error:null}),async error=>{
   if(message.type==='FOCURVE_MEMBER_SITE_CREATE'||message.type==='FOCURVE_MEMBER_SITE_UPDATE'||message.type==='FOCURVE_MEMBER_SITE_DELETE'){
    const known=['SITE_NOT_FOUND','VERSION_CONFLICT','INVALID_SITE','INVALID_SITE_URL','SITE_SCOPE_CONFLICT','INVALID_POLICY_COMBINATION','VALIDATION_FAILED','IDEMPOTENCY_CONFLICT','AUTH_OWNER_MISMATCH','USER_OPERATION_UNCONFIRMED'];
    respond({request_id:message.request_id,status:'ERROR',data:null,error:{code:known.includes(error.message)?error.message:'RESPONSE_UNCONFIRMED'}});
    return;
   }
   if(focusActions.has(message.type)){
    const known=['INSTALLATION_NOT_READY','INSTALLATION_CONFIGURATION_REQUIRED','INSTALLATION_START_WINDOW_CLOSED','INSTALLATION_STOPPING','BROWSER_FOCUS_DISABLED','CLEANUP_REQUIRED','MEMBER_AUTH_REQUIRED','AUTH_OWNER_MISMATCH','INVALID_DURATION','INVALID_FOCUS_REQUEST','ACTIVE_SESSION_EXISTS','SESSION_CHANGED','USER_OPERATION_UNCONFIRMED'];
    respond({request_id:message.request_id,status:'ERROR',data:null,error:{code:known.includes(error.message)?error.message:'FOCUS_OPERATION_UNCONFIRMED'}});
    return;
   }
   let data=null;try{data=await __memberIntegration.auth.status();}catch{}
   const allowed=['INSTALLATION_NOT_READY','RELEASE_API_MISMATCH','GUEST_SESSION_ACTIVE','ACCOUNT_TRANSITION_ACTIVE','AUTH_SERVER_BOUND','INVALID_SERVER_CONFIG','INSTALLATION_EXISTS','INVALID_CALLBACK','INVALID_INSTALLATION','INVALID_STATE','LINK_EXPIRED','INVALID_GRANT','TOKEN_REUSE','IDENTITY_ALREADY_LINKED','ACTIVE_SESSION_EXISTS','EXECUTION_EVIDENCE_REQUIRED','RELEASE_UNCONFIRMED','INVALID_TOKEN','UNAUTHENTICATED','AUTH_RESPONSE_UNCONFIRMED','INVALID_AUTH_RESPONSE','AUTH_OWNER_MISMATCH'];
   respond({request_id:message.request_id,status:'ERROR',data,error:{code:allowed.includes(error.message)?error.message:'AUTH_OPERATION_FAILED'}});
  });return true;
 });
})();
