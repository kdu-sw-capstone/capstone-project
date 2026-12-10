(() => {
  if (globalThis.FOCURVE_DEPLOYMENT?.contract!=='TEAM_BETA_API_1' || FOCURVE_DEPLOYMENT.accountMode!=='BROWSER') return;
  const config=FocurveDeploymentBinding.config();
  const prefix='FOCURVE_WEB_RETIRED_CLEANUP_';
  const storageKey='focurve_pending_retired_focus_approval';
  const uuid=v=>typeof v==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
  const encode=bytes=>btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
  function requireCurrent(ok) {if(!ok)throw Error('FOCUS_RETIRED_NOT_AVAILABLE');}
  async function handle(action, message, sender) {
    // Chromium can omit MessageSender.documentId for messages from websites.
    // Pin the actual current top document using Chrome's own navigation API.
    const frame=await chrome.webNavigation.getFrame({tabId:sender.tab.id,frameId:0});
    // Chrome's document ID is an opaque platform token. Current Chromium uses
    // 32 uppercase hex characters. Preserve the exact value across both calls.
    // MessageSender.url can retain the document's initial URL after a same-
    // document SPA navigation. Both URLs must remain on the pinned origin;
    // the actual tab/document, rather than the mutable route, binds redemption.
    requireCurrent(typeof frame?.documentId==='string' && frame.documentId.length>0 && frame.documentId.length<=128 &&
      new URL(frame.url).origin===config.web_origin && (!frame.documentLifecycle||frame.documentLifecycle==='active') &&
      (sender.documentId===undefined||sender.documentId===frame.documentId));
    const auth=__memberIntegration.auth;
    const authFence=FocurveMemberAuth.AuthStore.writeState();
    const current=()=>!authFence.pending&&FocurveMemberAuth.AuthStore.writeState()===authFence&&
      FocurveBrowserDnrCoverage.isCurrent()===true;
    requireCurrent(current() && auth.callbackUri===chrome.runtime.getURL('popup/popup.html'));
    const owner=await auth.browserRetiredLocalOwner(message.owner_user_id);
    requireCurrent(current() && owner.server_url===config.server_url);
    const identity={owner_key:'MEMBER:'+owner.owner_user_id,executor_id:owner.executor_id,authority:owner.server_url};
    const name='focurve-member-a1:'+await MemberA1Contract.digest(identity);
    // Avoid creating empty databases for unaffected accounts on Settings loads.
    requireCurrent((await indexedDB.databases()).some(row=>row.name===name));
    const db=MemberA1DBFactory(indexedDB,name);
    const scope=await FocurveRetiredFocusCleanup.inspect({db,owner,current,contract:MemberA1Contract});
    if(action==='STATUS')return {available:true};
    const context={owner_user_id:owner.owner_user_id,request_id:message.request_id,tab_id:sender.tab.id,
      document_id:frame.documentId,...scope};
    const session=chrome.storage.session;
    if(action==='BEGIN'){
      const verifier=encode(crypto.getRandomValues(new Uint8Array(32)));
      const challenge=encode(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))));
      requireCurrent(current());
      await session.set({[storageKey]:{context,verifier,expires:Date.now()+120000}});
      requireCurrent(current());
      return {executor_id:scope.executor_id,session_id:scope.session_id,writer_fence_id:scope.writer_fence_id,code_challenge:challenge};
    }
    const item=(await session.get(storageKey))[storageKey];
    requireCurrent(current() && item?.expires>Date.now() && item.expires<=Date.now()+120000 &&
      MemberA1Contract.canonical(item.context)===MemberA1Contract.canonical(context));
    // A lost redemption response is ambiguous. Drop this verifier before
    // dispatch; the same signed-in member can request a fresh ticket.
    await session.remove(storageKey);
    const intent=await auth.browserRedeemRetiredCleanup({...owner,...scope},message.approval_id,item.verifier,current);
    requireCurrent(current() && scope.frozen_sha256===intent.frozen_sha256);
    await FocurveRetiredFocusCleanup.observe({db,owner:{...owner,session_id:scope.session_id},
      intent,current,contract:MemberA1Contract,policy:FocurveHostPolicy,writer:FocurveMemberDnrWriter,chromeApi:chrome});
    return {local_release_observed:true,session_id:scope.session_id};
  }
  chrome.runtime.onMessageExternal.addListener((message,sender,reply)=>{
    if(typeof message?.type!=='string'||!message.type.startsWith(prefix))return;
    const action=message.type.slice(prefix.length);
    let origin;
    try{origin=new URL(sender.url).origin;}catch{return;}
    if(!['STATUS','BEGIN','REDEEM'].includes(action)||sender.id||sender.frameId!==0||sender.origin!==config.web_origin||
        origin!==config.web_origin||!Number.isInteger(sender.tab?.id)||sender.tab.id<0||
        !uuid(message.request_id)||typeof message.owner_user_id!=='string'||!/^[1-9][0-9]{0,18}$/.test(message.owner_user_id))return;
    const fields=action==='REDEEM'?'approval_id,owner_user_id,request_id,type':'owner_user_id,request_id,type';
    if(Object.keys(message).sort().join(',')!==fields || action==='REDEEM'&&!uuid(message.approval_id))return;
    navigator.locks.request('focurve-user-ui-operation',{ifAvailable:true},async lock=>{
      requireCurrent(!!lock);
      return handle(action,message,sender);
    }).then(data=>reply({request_id:message.request_id,status:'OK',data,error:null}),error=>{
      if(action==='STATUS')reply({request_id:message.request_id,status:'OK',data:{available:false},error:null});
      else reply({request_id:message.request_id,status:'ERROR',data:null,
        error:{code:error?.message==='FOCUS_CLEANUP_APPROVAL_UNCONFIRMED'?error.message:'FOCUS_RETIRED_NOT_AVAILABLE'}});
    });
    return true;
  });
})();
