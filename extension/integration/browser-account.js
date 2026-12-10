// Member login in the regular browser. The server verifies the installation's
// proof, web approval and PKCE before issuing credentials to this worker.
(() => {
  'use strict';
  if (globalThis.FOCURVE_DEPLOYMENT?.accountMode !== 'BROWSER') return;
  const runtime = chrome.runtime;
  const config = FocurveDeploymentBinding.config();
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  const holdKey = 'focurve_user_ui_hold';
  function actor() {
    const auth = globalThis.__memberIntegration?.auth;
    if (!auth || auth.callbackUri !== runtime.getURL('popup/popup.html')) throw Error('INSTALLATION_NOT_READY');
    FocurveDeploymentBinding.assertInput(config);
    return auth;
  }
  async function available(action, requestId) {
    const hold = (await chrome.storage.local.get(holdKey))[holdKey];
    return !hold || (typeof requestId==='string' && uuid.test(requestId) && hold.requestId===requestId &&
      hold.action===action && !hold.unconfirmed && !hold.errorCode);
  }
  async function checkHold(action, requestId) {
    if (!await available(action, requestId)) throw Error('USER_OPERATION_UNCONFIRMED');
  }
  function present(state, clear) {
    return {...state, browser_login:true, account_only:true, account_link_available:clear,
      local_status:'AUTH_HOLD', server_confirmed_running:false};
  }
  const account = Object.freeze({
    async state() {return present(await actor().browserStatus(), await available());},
    async connect(deployment,requestId) {
      FocurveDeploymentBinding.assertInput(deployment);
      await checkHold('CONNECT',requestId);
      return present(await actor().browserBegin(config), true);
    },
    async claim(requestId) {
      await checkHold('CLAIM',requestId);
      return present(await actor().browserClaim(), true);
    },
    async createSite(input, requestId) {
      await checkHold();
      return actor().browserCreateSite(input, requestId);
    },
    async updateSite(input, requestId) {
      await checkHold();
      return actor().browserUpdateSite(input, requestId);
    },
    async deleteSite(input, requestId) {
      await checkHold();
      return actor().browserDeleteSite(input, requestId);
    },
    async readSites(input) {
      await checkHold();
      return actor().browserSites(input);
    }
  });
  globalThis.FocurveBrowserAccount = account;
  runtime.onInstalled?.addListener(() => {
    void (async () => {
      await LocalStore.guestContext();
      if (globalThis.FOCURVE_DEPLOYMENT?.contract === 'TEAM_BETA_API_1') {
        try { await actor().browserRegister(config); }
        catch (error) { console.warn('BROWSER_INSTALLATION_UNCONFIRMED',error.message); }
      }
      const tabPattern = globalThis.FOCURVE_DEPLOYMENT?.contract === 'TEAM_BETA_API_1'
        ? config.web_origin+'/*' : 'https://localhost/*';
      const tabs = await chrome.tabs.query({url:tabPattern});
      await Promise.allSettled(tabs.filter(tab => Number.isInteger(tab.id) &&
        tab.url?.startsWith(config.web_origin+'/')).map(tab => chrome.scripting.executeScript({
          target:{tabId:tab.id},
          func:origin => {
            if (location.origin === origin) window.postMessage('FOCURVE_EXTENSION_READY',origin);
          },
          args:[config.web_origin],
        })));
    })().catch(error => console.warn('BROWSER_INSTALLATION_UNCONFIRMED',error.message));
  });
  runtime.onMessageExternal.addListener((message,sender,reply)=>{
    const accountOperation = ['FOCURVE_BROWSER_ACCOUNT_STATUS','FOCURVE_BROWSER_ACCOUNT_PREPARE',
      'FOCURVE_BROWSER_ACCOUNT_SIGN_OUT'].includes(message?.type);
    if(!accountOperation && message?.type!=='FOCURVE_BROWSER_LOGIN_APPROVED')return;
    let origin;
    try {origin=new URL(sender.url).origin;} catch {return;}
    if(sender.id || sender.frameId!==0 || !Number.isInteger(sender.tab?.id) || sender.tab.id<0 ||
      sender.origin!==config.web_origin || origin!==config.web_origin || !uuid.test(message.request_id))return;
    if(accountOperation){
      if(Object.keys(message).sort().join(',')!=='owner_user_id,request_id,type' ||
        typeof message.owner_user_id!=='string' || !/^[1-9][0-9]{0,19}$/.test(message.owner_user_id))return;
      (async()=>{
        await checkHold();
        const auth = actor(), owner = message.owner_user_id;
        let connection;
        if(message.type==='FOCURVE_BROWSER_ACCOUNT_PREPARE') connection=await auth.browserPrepare(config,owner);
        else if(message.type==='FOCURVE_BROWSER_ACCOUNT_SIGN_OUT') connection=await auth.browserSignOut(owner);
        else connection=await auth.browserConnection(owner);
        await checkHold();
        return connection;
      })().then(data=>reply({request_id:message.request_id,status:'OK',data,error:null}),
        ()=>reply({request_id:message.request_id,status:'ERROR',data:null,error:{code:'CONNECTION_UNCONFIRMED'}}));
      return true;
    }
    if(Object.keys(message).sort().join(',')!=='link_request_id,request_id,type' || !uuid.test(message.link_request_id))return;
    // Web supplies a wake-up hint. Only the pending local request can claim,
    // and approval is verified directly by the server, using the actor's queue.
    (async()=>{
      await checkHold();
      const result=await actor().browserClaim(message.link_request_id);
      return result.phase==='LINKED';
    })().then(linked=>reply({request_id:message.request_id,status:'OK',data:{linked},error:null}),
      ()=>reply({request_id:message.request_id,status:'ERROR',data:null,error:{code:'APPROVAL_UNCONFIRMED'}}));
    return true;
  });
})();
