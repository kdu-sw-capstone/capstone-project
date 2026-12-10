// Move of the reviewed Focus caller only. No legacy loop/tick/alarm/delivery.
// getInstalled supplies an EXISTING trusted composition; missing truth denies.
// This module issues no capability, admits no run, supplies no clock/executor.
export function createFocusCaller({getInstalled=()=>null}={}) {
  if(typeof getInstalled!=='function')throw Error('FOCUS_SOURCE_UNAVAILABLE');
  const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
  let focusComposition,focusConfigured=false;
  function installCoordinatedFocus({actor,trusted,client,sourceStore,capture,isCurrent,readIssued,canonical,issuedHttp=false,reportCompletion,completionProvider,consumePopup}={}) {
    if(focusComposition)throw Error('FOCUS_COMPOSITION_ALREADY_INSTALLED');
    if(!actor||typeof actor.submit!=='function'||!client||typeof client.credentials!=='function'
      ||typeof client.request!=='function'||!sourceStore||typeof sourceStore.atomic!=='function'
      ||typeof sourceStore.authority!=='function'||typeof capture!=='function'||typeof isCurrent!=='function'||typeof canonical!=='function')throw Error('FOCUS_COMPOSITION_UNAVAILABLE');
    if(reportCompletion!==undefined&&typeof reportCompletion!=='function')throw Error('FOCUS_RECEIPT_TRANSPORT_UNAVAILABLE');
    if(completionProvider!==undefined&&(typeof completionProvider?.publishCompletion!=='function'||reportCompletion!==undefined))
      throw Error('FOCUS_RECEIPT_TRANSPORT_UNAVAILABLE');
    if(typeof issuedHttp!=='boolean'||issuedHttp&&readIssued!==undefined)throw Error('FOCUS_TRANSPORT_AMBIGUOUS');
    if(consumePopup!==undefined&&typeof consumePopup!=='function')throw Error('FOCUS_COMPOSITION_UNAVAILABLE');
    let live=true;
    const equal=(a,b)=>canonical(a)===canonical(b);
    const installed={actor,trusted,capture,reportCompletion,consumePopup,isCurrent:c=>live&&isCurrent(c)===true};
    const current=c=>{if(focusComposition!==installed||!live||isCurrent(c)!==true||!equal(capture(),c))throw Error('FOCUS_CURRENT_UNCONFIRMED');};
    async function scopedCredentials(c) {
      const credential=structuredClone(await client.credentials());current(c);
      if(credential.owner_key!==c.owner_key||credential.executor_id!==c.executor_id)throw Error('FOCUS_CREDENTIAL_SCOPE');
      return credential;
    }
    if(completionProvider!==undefined) {
      installed.reportCompletion=async (authority,{sessionId,operationId})=>{
        const c=structuredClone(capture());current(c);
        if(!uuid(sessionId)||!uuid(operationId)||sessionId!==c.frozen?.focus_ref?.session_id)throw Error('FOCUS_SCOPE_MISMATCH');
        const credential=await scopedCredentials(c);current(c);
        const ack=await completionProvider.publishCompletion(authority,{sessionId,operationId},async operation=>{
          current(c);
          if(!equal(credential,await scopedCredentials(c)))throw Error('FOCUS_CREDENTIAL_CHANGED');
          current(c);
          const path='/amvp/focus/'+sessionId+'/operations/'+operationId+'/completion';
          const reply=await client.request(path,credential,JSON.stringify(operation),{},
            {expectedStatus:200,expectedContentType:'application/json'});
          current(c);
          if(!equal(credential,await scopedCredentials(c)))throw Error('FOCUS_CREDENTIAL_CHANGED');
          current(c);return reply;
        });
        current(c);return ack;
      };
    }
    const scope=(c,value,sessionId,operationId)=>{
      // Existing private IssuedSource is exactly four fields, not an extensible
      // pending ACK. Reject before protected persistence or actor admission.
      if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==4
        ||!['issued','frozen','generation','currentVersion'].every(k=>Object.hasOwn(value,k)))throw Error('FOCUS_ISSUED_SCOPE_MISMATCH');
      const e=value.issued,cmd=e?.command;
      if(!e||!cmd||cmd.focus_ref?.session_id!==sessionId||cmd.operation_id!==operationId
        ||e.owner_binding_id!==c.owner_binding_id||e.executor_id!==c.executor_id||e.owner_epoch!==c.owner_epoch
        ||!uuid(c.capability_receipt_id)||e.capability_receipt_id!==c.capability_receipt_id
        ||!Number.isSafeInteger(value.generation)||value.generation<1||value.generation!==c.generation||!Number.isSafeInteger(cmd.expected_version)||cmd.expected_version<1
        ||!Number.isSafeInteger(value.currentVersion)||value.currentVersion!==cmd.expected_version+1||!equal(value.frozen,c.frozen)
        ||!equal(cmd.focus_ref,value.frozen?.focus_ref))throw Error('FOCUS_ISSUED_SCOPE_MISMATCH');
    };
    installed.resolveIssued=async({action,session_id,operation_id})=>{
      const c=structuredClone(capture());current(c);
      // Explicit opt-in only; no ambient fallback or product bootstrap enablement.
      if(typeof readIssued!=='function'&&!issuedHttp)throw Error('FOCUS_ISSUED_TRANSPORT_UNAVAILABLE');
      if(!['START','PAUSE','RESUME','END'].includes(action)||!uuid(session_id)||session_id!==c.frozen?.focus_ref?.session_id)throw Error('FOCUS_REQUEST_INVALID');
      const credential=await scopedCredentials(c);current(c);
      const credentialCurrent=async()=>{const fresh=structuredClone(await client.credentials());current(c);if(!equal(fresh,credential))throw Error('FOCUS_CREDENTIAL_CHANGED');};
      let operationId=operation_id;
      // For PAUSE, RESUME and END, the operation ID is only a correlation hint. The
      // authenticated issued route independently reads the owner's current run,
      // and scope() still checks the exact operation and frozen policy before
      // writing any protected state. Keep the lookup for callers without a hint.
      if (!issuedHttp || !uuid(operationId) || !['PAUSE','RESUME','END'].includes(action)) {
        const located=structuredClone(await client.request('/amvp/focus/'+encodeURIComponent(session_id)+'/state',credential,undefined,{},
          {expectedStatus:200,expectedContentType:'application/json'}));current(c);
        operationId=located?.operation_id;
        if(!uuid(operationId)||(operation_id!==undefined&&operationId!==operation_id)||!equal(located.focus_ref,c.frozen.focus_ref))
          throw Error('FOCUS_OPERATION_UNAVAILABLE');
      }
      await credentialCurrent();current(c);
      const result=issuedHttp
        ?await client.request('/amvp/focus/'+encodeURIComponent(session_id)+'/issued/'+action,credential,undefined,{},
          {expectedStatus:200,expectedContentType:'application/json'})
        :await readIssued({sessionId:session_id,operationId,action});
      const value=result==null?null:structuredClone(result);current(c);scope(c,value,session_id,operationId);
      if(value.issued.command.action!==action)throw Error('FOCUS_ISSUED_ACTION_MISMATCH');
      await credentialCurrent();current(c);
      // Existing IG04 protected metadata transaction, under the same owner
      // authority/fence and current capture. No initialize/transition/overwrite.
      const localId='focus-issued:'+session_id+':'+operationId;
      const record=await sourceStore.atomic('focus-issued-capture',{authorityId:c.authority_id,token:c.authority_token,localId,value},(rows,md,a)=>{
        current(c);const authority=sourceStore.authority(rows,a.authorityId,a.token);
        if(authority.owner!==c.owner_key)throw Error('FOCUS_PROTECTED_OWNER_MISMATCH');
        const key='ig04:provider:original:'+JSON.stringify([a.authorityId,a.localId]);
        const old=rows.find(row=>row.key===key);
        if(old){if(old.closedBy!==null||!equal(old.original,a.value))throw Error('FOCUS_PROTECTED_CONFLICT');return old;}
        const row={key,authorityId:a.authorityId,localId:a.localId,version:1,original:a.value,closedBy:null};md.add(row);return row;
      });current(c);
      // Consume the exact committed original, not the locator/pending ACK.
      await credentialCurrent();current(c);
      scope(c,record.original,session_id,operationId);return structuredClone(record.original.issued);
    };
    focusConfigured=true;focusComposition=installed;
    return Object.freeze({retire(){live=false;if(focusComposition===installed)focusComposition=null;}});
  }
  async function focusState(message) {
    if(!message.payload||Object.keys(message.payload).join(',')!=='session_id'
      ||Object.keys(message).some(k=>!['type','request_id','payload'].includes(k)))throw Error('FOCUS_REQUEST_INVALID');
    const installed=focusConfigured?focusComposition:getInstalled();
    if(typeof installed?.actor?.status!=='function'||typeof installed.capture!=='function'||typeof installed.isCurrent!=='function')throw Error('FOCUS_SOURCE_UNAVAILABLE');
    const c=structuredClone(installed.capture()),sid=c?.frozen?.focus_ref?.session_id;
    const current=()=>{if((focusConfigured?focusComposition:getInstalled())!==installed
      ||installed.isCurrent(c)!==true||JSON.stringify(installed.capture())!==JSON.stringify(c))throw Error('FOCUS_CURRENT_UNCONFIRMED');};
    current();if(typeof sid!=='string'||(message.payload.session_id!==null&&message.payload.session_id!==sid))throw Error('FOCUS_SCOPE_MISMATCH');
    const row=await installed.actor.status(installed.trusted,sid);current();
    if(row?.state?.focus_ref?.session_id!==sid)throw Error('FOCUS_SCOPE_MISMATCH');
    return {kind:'COORDINATED_FOCUS',state:structuredClone(row.state)};
  }
  // Private coordinated-focus caller. Popup supplies only action/session; a
  // trusted Worker composition must resolve protected issued originals. A UI
  // message, member login or successful command POST is never effect authority.
  async function focusControl(message) {
    const p=message.payload;
    if(!p||Object.keys(p).sort().join(',')!=='action,session_id'
      ||!['PAUSE','RESUME','END'].includes(p.action)||typeof p.session_id!=='string'
      ||!/^[-a-f0-9]{36}$/.test(p.session_id)
      ||Object.keys(message).some(k=>!['type','request_id','payload'].includes(k)))throw Error('FOCUS_REQUEST_INVALID');
    const installed=focusConfigured?focusComposition:getInstalled();
    if(focusConfigured&&installed?.consumePopup)return installed.consumePopup(p.action,p.session_id);
    return consume(installed,p.action,p.session_id,message.request_id);
  }
  async function consume(installed,action,sessionId,requestId,expectedOperation) {
    if(!installed||typeof installed.resolveIssued!=='function'||typeof installed.capture!=='function'
      ||typeof installed.isCurrent!=='function'||typeof installed.actor?.submit!=='function')throw Error('FOCUS_SOURCE_UNAVAILABLE');
    const before=structuredClone(installed.capture());
    const current=()=>{if((focusConfigured?focusComposition:getInstalled())!==installed
      ||installed.isCurrent(before)!==true||JSON.stringify(installed.capture())!==JSON.stringify(before))throw Error('FOCUS_CURRENT_UNCONFIRMED');};
    current();
    // Resolver owns authenticated issuance and protected operation lookup. No
    // envelope/capability/clock can be supplied or overridden by the popup.
    const supplied=await installed.resolveIssued({action,session_id:sessionId,request_id:requestId,operation_id:expectedOperation});
    const issued=supplied==null?null:structuredClone(supplied);current();
    if(!issued||issued.command?.action!==action||issued.command?.focus_ref?.session_id!==sessionId)throw Error('FOCUS_ISSUED_UNAVAILABLE');
    const result=await installed.actor.submit(installed.trusted,issued);current();
    if(typeof installed.reportCompletion==='function'){
      const operationId=issued.command.operation_id;
      await publish(installed,sessionId,operationId);current();
    }
    return {kind:'COORDINATED_FOCUS',state:result};
  }
  async function publish(installed,sessionId,operationId) {
    const ack=await installed.reportCompletion(installed.trusted,{sessionId,operationId});
    if(ack?.session_id!==sessionId||ack.operation_id!==operationId||typeof ack.duplicate!=='boolean'||ack.projected!==true)
      throw Error('FOCUS_RECEIPT_UNCONFIRMED');
    return ack;
  }
  // Private Worker entry points. A retry names the retained operation and
  // sends its original again without submitting a second Chrome write.
  function readyForDelivery(sessionId) {
    const installed=focusComposition;
    if(!uuid(sessionId)||typeof installed?.reportCompletion!=='function')throw Error('FOCUS_RECEIPT_TRANSPORT_UNAVAILABLE');
    const c=structuredClone(installed.capture());
    if(!installed.isCurrent(c)||c?.frozen?.focus_ref?.session_id!==sessionId)throw Error('FOCUS_SCOPE_MISMATCH');
    return installed;
  }
  async function consumeIssued(action,sessionId,operationId) {
    if(!['START','PAUSE','RESUME','END'].includes(action)||!uuid(operationId))throw Error('FOCUS_REQUEST_INVALID');
    return consume(readyForDelivery(sessionId),action,sessionId,undefined,operationId);
  }
  async function redeliverCompletion(sessionId,operationId) {
    if(!uuid(operationId))throw Error('FOCUS_REQUEST_INVALID');
    return publish(readyForDelivery(sessionId),sessionId,operationId);
  }
  return Object.freeze({installCoordinatedFocus,state:focusState,control:focusControl,consumeIssued,redeliverCompletion});
}

// Candidate route for the already selected manifest UI. This identifies an
// extension UI sender, never approval or effect authority. Shared route review
// is separate from the unchanged protected source/admission/current guards.
export function installFocusMessages(chrome,options={}) {
  const caller=createFocusCaller(options);
  chrome.runtime.onMessage.addListener((message,sender,respond)=>{
    if(!['MEMBER_FOCUS_STATE','MEMBER_FOCUS_CONTROL'].includes(message?.type))return;
    if(sender.id!==chrome.runtime.id
      ||![chrome.runtime.getURL('popup/popup.html'),chrome.runtime.getURL('member-ui/popup.html')].includes(sender.url)
      ||sender.frameId&&sender.frameId!==0||typeof message.request_id!=='string'||!message.request_id.length||message.request_id.length>64)return;
    const operation=message.type==='MEMBER_FOCUS_STATE'?caller.state(message):caller.control(message);
    operation.then(data=>respond({request_id:message.request_id,status:'OK',data,error:null}))
      .catch(()=>respond({request_id:message.request_id,status:'ERROR',data:null,error:{code:'FOCUS_CONTROL_UNCONFIRMED'}}));
    return true;
  });
  return caller;
}
