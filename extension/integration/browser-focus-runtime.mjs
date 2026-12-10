import {equal,uuid,validateReport,MODE} from '../member-a1/protocol.mjs';
import {digest} from '../member-a1/contract.mjs';
import {captureBrowserScheduleAuthorization} from './browser-schedule-authorization.mjs';
import {createPopupFocusStarter,popupStartJournal} from './browser-popup-focus-start.mjs';

const deny=()=>{throw Error('INSTALLATION_NOT_READY');};
const mismatch=()=>{throw Error('FOCUS_SCOPE_MISMATCH');};
const ownerMatches=(row,id)=>row?.owner_key===id.owner_key && row.executor_id===id.executor_id && row.authority===id.authority;

// Provider is captured at trusted worker construction, never obtained from a popup message.
// It must provide distinct start/apply and own-cleanup currency. Missing provider denies.
export function createBrowserFocusRuntime({db,provider,getAuth,getAdapter,openAdapter,getOwnerDb,getRoot,getExtensionId,getAuthFence,inspectIdle,readEndFence,
  refreshAlways,verifyMixed,onSessionChanged,onBasicReleased,inspectRecoveryQueues,readUiHold,clearRejectedStart,coordinatedTransportCurrent,now=Date.now}) {
  const journal=popupStartJournal(db);
  const focusOrigin=()=>globalThis.FOCURVE_DEPLOYMENT?.contract==='TEAM_BETA_API_1'
    ? globalThis.FocurveDeploymentBinding.config()
    : {server_url:'https://localhost:18449/api/v1',web_origin:'https://localhost:18449'};
  let opening=null;
  const sameFence=f=>!!f && !f.pending && getAuthFence()===f;
  const localProvider={
    captureStart:(id,minutes)=>opening?.request===id&&opening.minutes===minutes?opening.scope:deny(),
    startCurrent:scope=>opening?.scope===scope && sameFence(opening.fence) && scope.extension_id===getExtensionId(),
    captureSession:async original=>{
      const fence=getAuthFence(),extension=getExtensionId();
      if(original.extension_id!==extension || !sameFence(fence))deny();
      return {isCurrent:()=>sameFence(fence)&&getExtensionId()===extension};
    },
    available:()=>typeof getAuthFence==='function'&&typeof inspectIdle==='function'&&typeof openAdapter==='function'
  };
  provider??=localProvider;
  const intent={capture:(id,minutes)=>provider?.captureStart(id,minutes)??deny(),
    isCurrent:scope=>provider?.startCurrent(scope)===true};
  const starter=createPopupFocusStarter({intent,journal,verifyMixed,now});
  const http=(identity,operation)=>getAuth().browserFocusSessionOperation(identity,structuredClone(operation));
  let currentPurpose=null;
  let scheduledLease=null;
  async function sessionOperation(identity,op,dispatch) {
    if (!identity || !uuid(identity.executor_id) || !/^MEMBER:[1-9][0-9]*$/.test(identity.owner_key) ||
        identity.authority!==focusOrigin().server_url) mismatch();
    const row=await journal.read('member:browser-popup-focus-intent:'+identity.executor_id),ref=row?.server_original;
    const scheduled=row?.schedule_plan!=null;
    if (!row || row.phase!=='RECEIVED' || !ref || ref.purpose!=='FOCUS_SESSION' || ref.initiation!==(scheduled?'SCHEDULE_START':row.binding.web_start?'WEB_START':'POPUP_START') ||
      ref.original_id==null || !uuid(ref.original_id) || !uuid(row.binding.request_id) ||
      row.binding.owner_user_id!==identity.owner_key.slice(7) || row.binding.executor_id!==identity.executor_id ||
      row.binding.server_url!==identity.authority || row.binding.extension_id!==getExtensionId() ||
      ref.owner_user_id!==row.binding.owner_user_id || ref.executor_id!==identity.executor_id || ref.installation_id!==identity.executor_id ||
      ref.server_url!==identity.authority || ref.extension_id!==getExtensionId() || !uuid(row.session_id) || ref.session_id!==row.session_id ||
      !uuid(row.command_id) || ref.command_id!==row.command_id || !uuid(row.snapshot) || ref.policy_snapshot_id!==row.snapshot ||
      ref.command_sha256!==row.command_sha256 || ref.snapshot_sha256!==row.snapshot_sha256 || ref.desired_revision!==row.revision ||
      ref.execute_before!==row.execute_before || ref.browser_owned!==false || ref.service_owned!==false || ref.profile_owned!==false) mismatch();
    if (!provider || typeof provider.captureSession!=='function') deny();
    const session=row.session_id, revision=row.revision, ex='/executors/'+identity.executor_id;
    const adapter=getAdapter(),root=await getRoot().current();
    if (root?.phase==='ACTIVE' && (!ownerMatches(root,identity)||root.session_id!==session)) mismatch();
    const rootOwn=ownerMatches(root,identity)&&root.session_id===session;
    const sessionPath='/sessions/'+session;
    const path=op?.path,body=op?.body,headers=op?.headers??{};
    const apply=op.kind==='original';
    const report=path===ex+'/reports' && body!==undefined;
    const reconcile=path===ex+'/reconcile' && body!==undefined;
    const end=path===sessionPath+'/end' && body!==undefined;
    const transition=path===sessionPath+'/pause'?'pause':path===sessionPath+'/resume'?'resume':null;
    const cleanup=end||reconcile||report&&body?.result==='RELEASED';
    const lease=await provider.captureSession(ref,cleanup?'cleanup':apply?'apply':'session');
    const current=()=>lease?.isCurrent()===true;
    if (!current()) deny();
    const send=(kind,extra={})=>dispatch({kind,session_id:session,...extra},current);
    const local=await adapter?.read('member:basic-focus-hold:'+session);
    const currentRevision=Number.isSafeInteger(local?.revision)&&local.revision>=revision&&
      local.owner_key===identity.owner_key&&local.executor_id===identity.executor_id&&local.policy_snapshot_id===ref.policy_snapshot_id
      ?local.revision:revision;
    const sameSession=s=>s?.session_id===session && s.owner_user_id===ref.owner_user_id && s.executor_id===ref.executor_id &&
      s.policy_snapshot_id===ref.policy_snapshot_id && s.time_accounting_mode===MODE && s.origin==='MEMBER' && s.source===(scheduled?'SCHEDULE':'MANUAL') &&
      (!scheduled||s.planned_end_at===row.schedule_plan.scheduled_end_at||s.execution_status==='ENDED') &&
      [currentRevision,currentRevision+1].includes(s.desired_revision);
    if (Object.keys(headers).some(k=>!(end||transition)||k!=='Idempotency-Key')) mismatch();
    if (op.kind==='identity')return {owner_key:identity.owner_key,executor_id:identity.executor_id};
    if(op.kind==='webEnd'){
      if(!rootOwn||op.session_id!==session||!uuid(op.operation_id)||op.operation_id===row.operation_id)mismatch();
      const receipt=await send('operation',{operation_id:op.operation_id});
      const state=await send('session');
      if(receipt.resource_id!==session||receipt.error||!['PENDING','SUCCEEDED'].includes(receipt.status)||
         !sameSession(state)||!['ENDING','ENDED'].includes(state.execution_status)||state.desired_revision!==currentRevision+1)mismatch();
      return;
    }
    if (apply) {
      if (op.session_id!==session || op.command_id!==row.command_id) mismatch();
      const guard=scheduled?scheduledLease:null;
      const authorized=()=>current()&&guard===scheduledLease&&guard?.sessionId===session&&
        (guard.running?guard.grant.remainingMs()>0:guard.grant.isCurrent());
      if(scheduled&&!authorized())deny();
      const original=scheduled?ref:await send('readback',{command_id:row.command_id});
      if (!equal(original,ref) || !current()) mismatch();
      if(row.mixed_sites){
        const state=await send('session');
        if(!sameSession(state))mismatch();
        if(state.execution_status==='STARTING'){
          if(typeof verifyMixed!=='function')deny();
          await verifyMixed(row.mixed_sites,identity);if(!current())deny();
        }
      }
      currentPurpose={original:structuredClone(ref),lease:scheduled?{isCurrent:authorized}:lease};return original;
    }
    if(op.kind!=='request')mismatch();
    if (path===sessionPath && body===undefined) {
      const state=await send('session');if (!sameSession(state)) mismatch();return state;
    }
    const validTransition=async c=>c?.session_id===session&&c.executor_id===identity.executor_id&&
      uuid(c.command_id)&&uuid(c.request_id)&&['PAUSE_FOCUS','RESUME_FOCUS'].includes(c.type)&&
      Number.isSafeInteger(c.desired_revision)&&c.desired_revision>=revision&&
      c.policy_snapshot_id===ref.policy_snapshot_id&&await digest(c.snapshot)===ref.snapshot_sha256;
    if(transition){
      const requestId=headers['Idempotency-Key'];
      if(!rootOwn||!equal(body,{})||!uuid(requestId))mismatch();
      const command=await send('basicTransition',{action:transition,request_id:requestId});
      if(!await validTransition(command)||command.request_id!==requestId||command.desired_revision!==currentRevision||
        command.type!==transition.toUpperCase()+'_FOCUS')mismatch();
      return command;
    }
    if(path===ex+'/basic-focus-transitions'&&body===undefined){
      if(!rootOwn||!adapter)mismatch();
      const response=await send('basicTransitions');
      if(!Array.isArray(response?.commands))mismatch();
      const commands=response.commands.filter(c=>c?.session_id===session);
      for(const command of commands)if(!await validTransition(command))mismatch();
      if(!current())deny();
      return {commands};
    }
    if(path===ex+'/basic-focus-transition-reports'&&body!==undefined){
      if(!rootOwn||!adapter||!uuid(body?.report_id)||!uuid(body?.command_id)||
        body.session_id!==session||body.executor_id!==identity.executor_id||
        body.policy_snapshot_id!==ref.policy_snapshot_id)mismatch();
      const pending=await adapter.read('member:outbox:'+body.report_id);
      if(!ownerMatches(pending,identity)||pending.acked!==false||pending.kind!=='BASIC_FOCUS_TRANSITION'||
        !equal(pending.body,body)||!await validTransition(pending.command)||
        pending.command.command_id!==body.command_id||pending.command.desired_revision!==body.desired_revision||
        body.result!==(pending.command.type==='PAUSE_FOCUS'?'PAUSED':'RESUMED'))mismatch();
      if(!current())deny();
      const result=await send('basicTransitionReport',{body:structuredClone(pending.body)});
      if(result?.session_id!==session||result.executor_id!==identity.executor_id||result.owner_user_id!==ref.owner_user_id||
        result.policy_snapshot_id!==ref.policy_snapshot_id||result.desired_revision!==body.desired_revision+1||
        result.execution_status!==(body.result==='PAUSED'?'PAUSED':'RUNNING'))mismatch();
      return result;
    }
    if (path===ex+'/commands' && body===undefined) {
      const result=await send('commands');if(!Array.isArray(result?.commands))mismatch();
      const commands=[];
      for (const c of result.commands.filter(c=>c.session_id===session)) {
        if (c.executor_id!==identity.executor_id || !uuid(c.command_id))mismatch();
        if (c.type==='APPLY_POLICY') {
          if (c.command_id!==ref.command_id || c.desired_revision!==revision || await digest(c)!==ref.command_sha256 ||
              await digest(c.snapshot)!==ref.snapshot_sha256 || !Array.isArray(c.snapshot?.sites) ||
              c.snapshot.sites.some(s=>!Array.isArray(s.feature_policies)||s.feature_policies.some(f=>f.enabled!==false)) ||
              !c.snapshot.content_policy || Object.values(c.snapshot.content_policy).some(f=>f?.enabled===true) ||
              c.native_transition_contract || c.document_transition_contract || c.dom_transition_contract) mismatch();
        } else if(c.type!=='RELEASE_POLICY' || !rootOwn || c.desired_revision!==currentRevision+1) mismatch();
        commands.push(c);
      }
      return {commands,next_cursor:result.next_cursor,server_time:result.server_time};
    }
    if (!adapter || !rootOwn || ![end,report,reconcile].some(Boolean)) mismatch();
    const saved=await adapter.read('member:focus-purpose:'+session);
    if (!saved || !equal(saved.original,ref) || saved.command_sha256!==ref.command_sha256 ||
        saved.original_sha256!==await digest(ref)) mismatch();
    if(end) {
      if (!uuid(headers['Idempotency-Key'])) mismatch();
      if(equal(body,{reason:'TIME_LIMIT'})){
        // The owner queue is already held by the transport. Read the validated
        // local storage snapshot without asking Auth to acquire that queue again.
        const bundle=await adapter.core?.store.bundle({includeBindings:false});
        if(local?.phase!=='RUNNING'||bundle?.a?.session_id!==session||bundle.a.owner_context!==identity.owner_key||
           bundle.a.executor_id!==identity.executor_id||bundle.a.snapshot_ref.policy_snapshot_id!==ref.policy_snapshot_id||
           bundle.a.session_status!=='ENDED'||bundle.a.end_origin!=='TIME_LIMIT'||bundle.state.journal.observed!=='RELEASED')mismatch();
      }else if(!equal(body,{})&&!equal(body,{reason:'APPLY_EXPIRED'}))mismatch();
      const key='member:http-intent:'+path+':'+await digest(body);
      if ((await adapter.read(key))?.id!==headers['Idempotency-Key']) mismatch();
      const result=await send('end',{body,request_id:headers['Idempotency-Key']});if (!sameSession(result)) mismatch();return result;
    }
    const id=report?body?.report_id:body?.local_actions?.[0]?.action_id;
    if (!uuid(id)) mismatch();
    const pending=await adapter.read('member:outbox:'+id);
    if (!ownerMatches(pending,identity)||pending.acked!==false||pending.kind!==(report?'REPORT':'LOCAL_END')||!equal(pending.body,body)) mismatch();
    if (report) {
      validateReport(body);
      if (body.session_id!==session||body.executor_id!==identity.executor_id) mismatch();
      if (body.command_id===ref.command_id && body.desired_revision===revision) {
        if(body.result==='RELEASED')mismatch();
      } else {
        const active=(await adapter.read('member:active-command'))?.command;
        if (!active || active.type!=='RELEASE_POLICY' || active.session_id!==session || active.executor_id!==identity.executor_id ||
          active.desired_revision!==currentRevision+1 || active.command_id!==body.command_id || body.desired_revision!==active.desired_revision) mismatch();
      }
    } else {
      const action=body.local_actions[0],local=await adapter.read('member:local-end:'+session);
      if (body.local_actions.length!==1 || local?.confirmed!==true || local.action_id!==id || action.type!=='END' ||
          action.session_id!==session || action.base_revision!==revision || action.original_command_id!==ref.command_id ||
          action.policy_snapshot_id!==ref.policy_snapshot_id || body.journal_summary?.session_id!==session ||
          body.journal_summary?.known_revision!==revision || body.journal_summary?.observed_state!=='RELEASED' ||
          action.report?.session_id!==session || action.report.executor_id!==identity.executor_id || action.report.desired_revision!==revision ||
          action.report.result!=='RELEASED' || action.report.rollback_confirmed!==true || !saved.released) mismatch();
      validateReport(action.report,{local:true});
    }
    if(!current())deny();
    // Existing Core owns exact payload generation, ambiguity, acknowledgement and durable retention.
    return send(report?'reports':'reconcile',{body:structuredClone(pending.body),scheduled});
  }
  const scopedTransport=Object.freeze({
    assertIdentity:identity=>http(identity,{kind:'identity'}),
    request:(identity,path,body,headers)=>http(identity,{kind:'request',path,body,headers})
  });
  const focusPurpose=Object.freeze({
    async read(ids) {
      const s=await getAuth().status();
      const identity={owner_key:'MEMBER:'+s.owner_user_id,executor_id:s.executor_id,authority:s.server_url};
      const original=await http(identity,{kind:'original',...ids});
      const proof=currentPurpose;
      if(!proof||!equal(proof.original,original))deny();
      return {original,isCurrent:()=>currentPurpose===proof&&proof.lease.isCurrent()===true};
    },
    verifyOriginal:async original=>Boolean(currentPurpose&&equal(currentPurpose.original,original)&&currentPurpose.lease.isCurrent()===true),
    isCurrent:original=>Boolean(currentPurpose&&currentPurpose.lease.isCurrent()===true&&equal(currentPurpose.original,original))
  });
  async function prepare(expected,hold,action,request) {
    if(provider.available()!==true)deny();
    if(!await readEndFence())deny();
    const identity={owner_key:'MEMBER:'+expected.owner_user_id,executor_id:expected.executor_id,authority:focusOrigin().server_url};
    const key='member:browser-popup-focus-intent:'+identity.executor_id;
    const row=await journal.read(key);
    if(row&&(row.binding?.owner_user_id!==expected.owner_user_id||row.binding.executor_id!==expected.executor_id||
      row.binding.extension_id!==getExtensionId()||row.binding.server_url!==identity.authority))mismatch();
    if(!row||row.phase!=='RECEIVED'||action!=='END'&&action!=='STATE'){
      const capability=await getAuth().browserFocusPreflight(expected);
      if(capability!=='SUPPORTED') {
        if(capability==='DISABLED')throw Error('BROWSER_FOCUS_DISABLED');
        deny();
      }
    }
    if(hold && (hold.action!==action||hold.requestId!==request||hold.unconfirmed))throw Error('USER_OPERATION_UNCONFIRMED');
    if(row) return {identity,key,row};
    await assertIdle(identity,{retireReleasedTransitions:true});
    return {identity,key,row:null};
  }
  async function assertIdle(identity,{retireReleasedTransitions=false}={}) {
    const guest=await inspectIdle(),ownerDb=await getOwnerDb(identity);
    const local=await ownerDb.load(),root=await getRoot().current();
    if(retireReleasedTransitions&&globalThis.FOCURVE_DEPLOYMENT?.contract==='TEAM_BETA_API_1'&&
       local?.session?.status==='ENDED'&&local.journal?.observed==='RELEASED'&&
       root?.phase==='RELEASED'&&root.session_id===local.session.session_id&&ownerMatches(root,identity)){
      const hold=await ownerDb.transaction('readonly',(tx,done)=>{
        const query=tx.objectStore('metadata').get('member:basic-focus-hold:'+root.session_id);
        query.onsuccess=()=>done(query.result);
      });
      if(hold&&['PAUSING','RESUMING'].includes(hold.phase)){
        const actor=await openAdapter();
        if(!actor||actor.preservedEndScope||!equal(await actor.identity(),identity))deny();
        const closed=await getAuth().browserFocusClosedSession(identity,root.session_id);
        await actor.verifyRelease();
        await actor.retireBasicTransitionReports(identity,closed);
      }
    }
    const pending=await ownerDb.transaction('readonly',(tx,done)=>{
      const cursor=tx.objectStore('metadata').openCursor();
      cursor.onsuccess=()=>{const c=cursor.result;if(!c){done(false);return;}const v=c.value;
        if(v.key==='member:start-intent'&&v.completed!==true || v.key?.startsWith('member:outbox:')&&v.acked!==true ||
           v.record_kind==='A1_BINDING'&&(v.resolution==='NONE'||v.cleanup_pending) ||
           v.record_kind==='A1_OPERATION'&&['ISSUED','IN_FLIGHT','IN_DOUBT'].includes(v.phase)){done(true);return;}
        c.continue();};
    });
    if(guest.active_session_id!==null || guest.pending_action_count!==0 || !Array.isArray(guest.owned_rule_ids) ||
      guest.owned_rule_ids.length!==0 || root&&root.phase!=='RELEASED' || pending ||
      local&&(!['ENDED','START_FAILED','INTERRUPTED'].includes(local.session?.status)||local.journal?.desired!=='RELEASED'||
        local.journal?.observed!=='RELEASED'))throw Error('CLEANUP_REQUIRED');
  }
  // Called within the existing auth actor. Only local stores and Chrome are read.
  async function inspectBrowserRecovery(expected,{requireClosed=false}={}) {
    if (!/^[1-9][0-9]*$/.test(expected?.owner_user_id) || !uuid(expected.executor_id) ||
        expected.server_url!==focusOrigin().server_url || expected.web_origin!==focusOrigin().web_origin ||
        typeof inspectRecoveryQueues!=='function' || typeof readUiHold!=='function') deny();
    const identity={owner_key:'MEMBER:'+expected.owner_user_id,executor_id:expected.executor_id,authority:expected.server_url};
    const safe=async()=>!opening && !getAdapter()?.preservedEndScope && !await readUiHold() &&
      await readEndFence()===true && !await journal.read('member:browser-popup-focus-intent:'+expected.executor_id);
    if (!await safe()) deny();
    await assertIdle(identity);
    const required=requireClosed?'CLOSED':true;
    if (await inspectRecoveryQueues(identity,{requireClosed})!==required || !await safe()) deny();
    return required;
  }
  const idle=()=>({local_status:'IDLE',session_id:null,server_confirmed_running:false,focus_start_available:true,focus_end_available:false});
  const view=status=>({...status,focus_start_available:false,focus_end_available:status.local_status==='PAUSED'||status.local_status==='RUNNING'&&status.server_confirmed_running===true});
  async function retire(actor,identity,key,row) {
    const terminal=await actor.request('/sessions/'+row.session_id);
    const root=await getRoot().current();
    if(terminal.execution_status!=='ENDED'||!terminal.policy_released_at||!ownerMatches(root,identity)||root.session_id!==row.session_id||
      root.phase!=='RELEASED'||(await actor.pendingOutbox(identity)).length)throw Error('SERVER_RELEASE_UNCONFIRMED');
    await actor.verifyRelease();
    await actor.retireBasicTransitionReports(identity,terminal);
    if(!row.schedule_plan)await onBasicReleased?.({owner_user_id:identity.owner_key.slice(7),executor_id:identity.executor_id,
      session_id:row.session_id,end_reason:terminal.end_reason,observed_at:terminal.policy_released_at});
    if(!await journal.remove(key,row))throw Error('USER_OPERATION_UNCONFIRMED');
    currentPurpose=null;
  }
  async function settleRejectedStart(key,row,expected,request,fence) {
    const binding=row?.binding;
    if(row?.phase!=='START_REJECTED'||row.rejection_code!=='ACTIVE_SESSION_EXISTS'||row.session_id||
       binding?.web_start||binding?.request_id!==request||!uuid(request)||
       binding.owner_user_id!==expected.owner_user_id||binding.executor_id!==expected.executor_id||
       binding.server_url!==focusOrigin().server_url||binding.extension_id!==getExtensionId()||
       typeof readUiHold!=='function'||!await readEndFence())return false;
    const current=()=>sameFence(fence);
    const hold=await readUiHold();
    if(!current()||hold&&!await clearRejectedStart?.(expected,request,current)||!current())return false;
    return journal.remove(key,row);
  }

  async function run(action,input,request,hold,mark,web) {
    const expected={owner_user_id:input.owner_user_id,executor_id:input.executor_id};
    const {identity,key,row}=await prepare(expected,hold,action,request);
    if(action==='STATE') {
      if (!row) return idle();
      if (row.phase!=='RECEIVED') return {local_status:'UNKNOWN',session_id:row.session_id??null,server_confirmed_running:false,focus_start_available:false,focus_end_available:false};
      const live=getAdapter();
      if(!live||live.preservedEndScope||!equal(await live.identity(),identity))
        return {local_status:'UNKNOWN',session_id:row.session_id,server_confirmed_running:false,focus_start_available:false,focus_end_available:false};
      const status=view(await live.status(true));
      if(['UNKNOWN','ENDED'].includes(status.local_status)&&status.session_id===row.session_id){
        const root=await getRoot().current();
        status.focus_end_available=ownerMatches(root,identity)&&root.session_id===row.session_id&&root.phase==='ACTIVE';
      }
      return status;
    }
    const actor=await openAdapter();if(!actor||actor.preservedEndScope||!equal(await actor.identity(),identity))deny();
    if(action==='START') {
      if(row&&(row.binding.request_id!==request||row.binding.minutes!==input.minutes))throw Error('START_INTENT_CONFLICT');
      if(opening)throw Error('USER_OPERATION_UNCONFIRMED');
      // Legacy snapshots have no independent-rule prerequisite. A mixed snapshot
      // checks the refreshed source and actual footprint before claiming its command.
      if(refreshAlways)await refreshAlways().catch(()=>{});
      if(typeof mark!=='function')deny(); await mark();
      const scope=Object.freeze({...expected,server_url:identity.authority,extension_id:getExtensionId(),transition_contracts:Object.freeze({}),
        ...(web?{web_start:Object.freeze({session_id:input.session_id,operation_id:input.operation_id})}:{})});
      const fence=getAuthFence();
      opening={scope,request,minutes:input.minutes,fence};
      try {
        const result=await getAuth().browserPopupFocusOnce(request,input.minutes,expected);
        if(!web&&result?.phase==='START_REJECTED'&&result.code==='ACTIVE_SESSION_EXISTS'){
          const rejected=await journal.read(key);
          if(!await settleRejectedStart(key,rejected,expected,request,fence))
            throw Error('USER_OPERATION_UNCONFIRMED');
          throw Error(result.code);
        }
      } finally {opening=null;}
      await actor.serial(()=>actor.tickInner());
      const status=await actor.status(true);
      if(status.local_status!=='RUNNING'||status.server_confirmed_running!==true)throw Error('USER_OPERATION_UNCONFIRMED');
      await onSessionChanged?.();
      return view(status);
    }
    if(['PAUSE','RESUME'].includes(action)){
      if(!row||row.phase!=='RECEIVED'||row.session_id!==input.session_id)mismatch();
      await actor.serial(async()=>{
        if(!web)await actor.request('/sessions/'+row.session_id+'/'+action.toLowerCase(),{},{'Idempotency-Key':request});
        await actor.applyBasicFocusTransition(row.session_id,request,action,verifyMixed,web?input.operation_id:null);
      });
      await onSessionChanged?.();
      return view(await actor.status(true));
    }
    if(action!=='END'||!row||row.phase!=='RECEIVED'||row.session_id!==input.session_id)mismatch();
    if(web)await http(identity,{kind:'webEnd',session_id:row.session_id,operation_id:input.operation_id});
    if(typeof mark!=='function')deny();await mark();
    if(web)await actor.serial(()=>actor.tickInner());
    else await actor.end(input.session_id);
    await retire(actor,identity,key,row);
    await onSessionChanged?.();
    return idle();
  }
  async function recover(hold) {
    const state=await getAuth().status();
    if(state.phase!=='LINKED'||!state.account_only||!uuid(state.executor_id))return false;
    const expected={owner_user_id:state.owner_user_id,executor_id:state.executor_id};
    const key='member:browser-popup-focus-intent:'+state.executor_id,row=await journal.read(key);
    if(row?.phase==='START_REJECTED'){
      if(!opening)await settleRejectedStart(key,row,expected,row.binding?.request_id,getAuthFence());
      return false;
    }
    const expiredWeb=hold?.action==='START'&&!hold.unconfirmed&&hold.owner_user_id===expected.owner_user_id&&
      hold.executor_id===expected.executor_id&&uuid(hold.session_id)&&uuid(hold.operation_id)&&uuid(hold.requestId)&&
      (!row||row.phase!=='RECEIVED'&&row.binding.request_id===hold.requestId&&row.binding.web_start?.session_id===hold.session_id&&
        row.binding.web_start.operation_id===hold.operation_id);
    if(globalThis.FOCURVE_DEPLOYMENT?.contract==='TEAM_BETA_API_1'&&expiredWeb){
      if(opening||!await readEndFence())return false;
      const minutes=row?.binding.minutes??1;
      const scope=Object.freeze({...expected,server_url:focusOrigin().server_url,extension_id:getExtensionId(),
        transition_contracts:Object.freeze({}),web_start:Object.freeze({session_id:hold.session_id,operation_id:hold.operation_id}),
        recover_unused_web_start:true});
      opening={scope,request:hold.requestId,minutes,fence:getAuthFence()};
      try {if(await getAuth().browserPopupFocusOnce(hold.requestId,minutes,expected))return true;}
      finally {opening=null;}
    }
    if(!row||row.schedule_plan||!['RECEIVED','CONSUMING'].includes(row.phase))return false;
    if(hold&&(hold.owner_user_id!==expected.owner_user_id||hold.executor_id!==expected.executor_id||hold.unconfirmed||
      !(hold.action==='START'&&hold.requestId===row.binding.request_id || hold.action==='END'&&hold.session_id===row.session_id)))deny();
    // Finishing a confirmed round does not depend on permission to start another.
    const action=hold?.action??(row.phase==='RECEIVED'?'STATE':'START');
    const {identity}=await prepare(expected,hold,action,hold?.requestId);
    const actor=await openAdapter();if(!actor||actor.preservedEndScope||!equal(await actor.identity(),identity))deny();
    if(row.phase==='CONSUMING'){
      if(opening)deny();
      const scope=Object.freeze({...expected,server_url:identity.authority,extension_id:getExtensionId(),transition_contracts:Object.freeze({}),
        ...(row.binding.web_start?{web_start:Object.freeze({...row.binding.web_start})}:{})});
      opening={scope,request:row.binding.request_id,minutes:row.binding.minutes,fence:getAuthFence()};
      try {await getAuth().browserPopupFocusOnce(row.binding.request_id,row.binding.minutes,expected);}finally{opening=null;}
    }
    await actor.serial(async()=>{
      const bundle=await actor.core?.bundle();
      const record=await actor.core?.basicFocusRecord(bundle);
      const pending=record?.report_id&&['PAUSING','RESUMING'].includes(record.phase)
        ?await actor.read('member:outbox:'+record.report_id):null;
      if(pending&&pending.acked===false&&bundle?.a.session_status!=='ENDED'){
        const action=record.phase==='PAUSING'?'PAUSE':'RESUME';
        await actor.applyBasicFocusTransition(row.session_id,pending.command.request_id,action,verifyMixed);
      }
      await actor.tickInner();
    });
    const status=await actor.status(true);
    if(status.session_id!==row.session_id)deny();
    if(status.local_status==='ENDED'){
      await retire(actor,identity,key,await journal.read(key));await onSessionChanged?.();return true;
    }
    return hold?.action==='START'&&status.local_status==='RUNNING'&&status.server_confirmed_running===true;
  }
  const perform=(action,input,request,hold,mark)=>run(action,input,request,hold,mark,false);
  function acceptWeb(action,input,request,hold,mark){
    if(!['START','PAUSE','RESUME','END'].includes(action)||!uuid(request)||!uuid(input?.session_id)||!uuid(input.operation_id))mismatch();
    return run(action,input,request,hold,mark,true);
  }
  function authorizeSchedule(identity,occurrence,session,command,resume=false){
    const fence=getAuthFence(),extensionId=getExtensionId();
    const isCurrent=()=>sameFence(fence)&&getExtensionId()===extensionId&&identity.authority===focusOrigin().server_url;
    return captureBrowserScheduleAuthorization({identity,occurrence,session,command,extensionId,isCurrent,resume,
      requestId:crypto.randomUUID(),
      read:(schedule,occurrenceId,input)=>getAuth().browserScheduleAuthorization(identity,schedule,occurrenceId,input)});
  }
  const scheduleKey=identity=>'member:browser-popup-focus-intent:'+identity.executor_id;
  async function scheduleActor(identity) {
    const actor=await openAdapter();
    if(!actor||actor.preservedEndScope||!equal(await actor.identity(),identity))deny();
    return actor;
  }
  async function scheduleRow(identity) {
    const row=await journal.read(scheduleKey(identity));
    if(!row?.schedule_plan)return null;
    if(row.binding.owner_user_id!==identity.owner_key.slice(7)||row.binding.executor_id!==identity.executor_id||
       row.binding.server_url!==identity.authority||row.binding.extension_id!==getExtensionId())mismatch();
    return row;
  }
  async function scheduleLease(identity,actor,row,observedState=null) {
    if(scheduledLease?.sessionId===row.session_id&&scheduledLease.boot===actor.core.boot&&
       (scheduledLease.running||scheduledLease.grant.isCurrent()))return scheduledLease;
    const state=observedState??await actor.request('/sessions/'+row.session_id);
    const running=state.execution_status==='RUNNING';
    if(!running&&state.execution_status!=='STARTING')deny();
    const command=row.schedule_original.command;
    const grant=await authorizeSchedule(identity,row.schedule_original.occurrence,row.schedule_original.session,command,running);
    if(!equal(grant.plan,row.schedule_plan)||!grant.isCurrent())mismatch();
    return scheduledLease={grant,sessionId:row.session_id,boot:actor.core.boot,running};
  }
  function verifyScheduledAdmission(plan,{session,clock}) {
    const lease=scheduledLease;
    if(!lease||clock.boot!==lease.boot||!lease.grant.isCurrent()||!equal(plan,lease.grant.plan)||
       session.session_id!==plan.session_id||session.member_admission?.command_id!==plan.command_id)return false;
    return {counterpartAt:lease.grant.serverAt(clock.mono)};
  }
  async function confirmScheduleStart(actor,row,lease) {
    const result=await actor.serial(()=>actor.tickInner(row.schedule_plan));
    lease.running=result.session_id===row.session_id&&result.local_status==='RUNNING'&&result.server_confirmed_running===true;
    return lease.running;
  }
  async function recoverScheduleStart(identity,row,{stillCurrent=()=>true,inspectRetirement=false}={}) {
    const actor=await scheduleActor(identity);
    const state=await actor.core.bundle();
    if(state?.a.session_id===row.session_id&&(state.a.session_status!=='STARTING'||state.a.intent==='END'))return false;
    if(!stillCurrent())return false;
    const remote=inspectRetirement?await actor.request('/sessions/'+row.session_id):null;
    if(remote?.execution_status==='RELEASE_UNVERIFIED'&&remote.last_error_code==='SCHEDULE_APPLY_UNVERIFIED'){
      await discardUnappliedSchedule(identity,actor,row,remote);
      return 'DISCARDED';
    }
    const lease=await scheduleLease(identity,actor,row,remote);
    if(lease.running||!stillCurrent()||!lease.grant.isCurrent())return false;
    return confirmScheduleStart(actor,row,lease);
  }
  async function discardUnappliedSchedule(identity,actor,row,remote) {
    const scope=row.schedule_original,plan=row.schedule_plan;
    if(row.phase!=='RECEIVED'||remote.execution_status!=='RELEASE_UNVERIFIED'||
       remote.last_error_code!=='SCHEDULE_APPLY_UNVERIFIED'||remote.record_status!=='PARTIAL'||
       remote.source!=='SCHEDULE'||remote.origin!=='MEMBER'||remote.time_accounting_mode!==MODE||
       remote.session_id!==row.session_id||row.session_id!==plan.session_id||
       remote.owner_user_id!==row.binding.owner_user_id||remote.executor_id!==identity.executor_id||
       remote.desired_revision!==row.revision||remote.policy_snapshot_id!==row.snapshot||
       remote.planned_end_at!==plan.scheduled_end_at||remote.started_at!=null||
       remote.ended_at!=null||remote.policy_released_at!=null||
       scope?.command?.command_id!==plan.command_id||scope.command.command_id!==row.command_id||
       scope.occurrence?.occurrence_id!==plan.occurrence_id||scope.occurrence.session_id!==row.session_id||
       scope.occurrence.schedule_id!==plan.schedule_id||scope.occurrence.schedule_version!==plan.schedule_version||
       scope.occurrence.scheduled_start_at!==plan.scheduled_start_at||scope.occurrence.scheduled_end_at!==plan.scheduled_end_at)deny();
    const fence=getAuthFence();
    const current=()=>sameFence(fence)&&getExtensionId()===row.binding.extension_id&&focusOrigin().server_url===identity.authority;
    await actor.serial(async()=>{
      if(!current()||!await readEndFence()||await readUiHold?.())deny();
      await assertIdle(identity);
      await actor.guardScheduleClaim(identity);
      const bundle=await actor.core.bundle();
      if(bundle?.a.session_id===row.session_id||await actor.core.env.db.byRequest(row.command_id)||
         (await actor.core.chrome.declarativeNetRequest.getSessionRules()).length)deny();
      if(!await readEndFence()||!equal(await actor.identity(),identity)||!current()||
         !await journal.remove(scheduleKey(identity),row))deny();
    });
    if(scheduledLease?.sessionId===row.session_id)scheduledLease=null;
    if(currentPurpose?.original.session_id===row.session_id)currentPurpose=null;
  }
  const scheduleExecution=Object.freeze({
    async canStart(identity) {
      if(opening||!await readEndFence()||await readUiHold?.()||await journal.read(scheduleKey(identity)))return false;
      const actor=await scheduleActor(identity);
      try {await assertIdle(identity,{retireReleasedTransitions:true});await actor.guardScheduleClaim(identity);}
      catch(error){
        if(['CLEANUP_REQUIRED','GUEST_OBLIGATION_EXISTS','ROOT_OBLIGATION_EXISTS','START_INTENT_CONFLICT'].includes(error.message))return false;
        throw error;
      }
      return true;
    },
    async apply(identity,claimed,grant) {
      if(!grant.isCurrent()||!await readEndFence())deny();
      const fence=getAuthFence();
      const actor=await scheduleActor(identity),{command,session,occurrence}=claimed,key=scheduleKey(identity);
      const binding={owner_user_id:session.owner_user_id,executor_id:identity.executor_id,
        extension_id:getExtensionId(),server_url:identity.authority,request_id:command.command_id};
      const row={phase:'RECEIVED',binding,session_id:session.session_id,command_id:command.command_id,
        snapshot:session.policy_snapshot_id,revision:command.desired_revision,execute_before:command.execute_before,
        command_sha256:await digest(command),snapshot_sha256:await digest(command.snapshot),schedule_plan:grant.plan,
        ...(command.snapshot.format_version==='1.3'?{mixed_sites:structuredClone(command.snapshot.sites)}:{}),
        schedule_original:{occurrence,session,command}};
      row.server_original={purpose:'FOCUS_SESSION',initiation:'SCHEDULE_START',original_id:occurrence.occurrence_id,
        ...binding,installation_id:identity.executor_id,session_id:row.session_id,command_id:row.command_id,
        policy_snapshot_id:row.snapshot,desired_revision:row.revision,execute_before:row.execute_before,
        command_sha256:row.command_sha256,snapshot_sha256:row.snapshot_sha256,
        browser_owned:false,service_owned:false,profile_owned:false};
      if(!grant.isCurrent()||!await journal.replace(key,null,row))deny();
      const lease=scheduledLease={grant,sessionId:row.session_id,boot:actor.core.boot,running:false};
      if(row.mixed_sites)await refreshAlways?.().catch(()=>{});
      try {
        if(!await confirmScheduleStart(actor,row,lease))deny();
      } catch (firstFailure) {
        const stillCurrent=()=>sameFence(fence);
        // A transient first APPLY can resume the single durable claim without waiting for the next poll.
        if(!stillCurrent()||!await readEndFence()||!equal(await scheduleRow(identity),{...row,key})||
           !stillCurrent()||scheduledLease!==lease)throw firstFailure;
        scheduledLease=null;
        if(row.mixed_sites)await refreshAlways?.().catch(()=>{});
        if(!await recoverScheduleStart(identity,row,{stillCurrent}).catch(()=>false))throw firstFailure;
      }
      await onSessionChanged?.();
    },
    async current(identity) {
      const row=await scheduleRow(identity);
      if(!row)return null;
      if(!scheduledLease?.running&&await recoverScheduleStart(identity,row,{inspectRetirement:true})==='DISCARDED')return null;
      return {session_id:row.session_id,scheduled_end_at:row.schedule_plan.scheduled_end_at};
    },
    async finish(identity,sessionId) {
      const row=await scheduleRow(identity);
      if(row?.session_id!==sessionId)return;
      const actor=await scheduleActor(identity);
      const b=await actor.core.bundle();
      if(b?.a.session_id!==sessionId)deny();
      const terminal=['ENDED','START_FAILED','INTERRUPTED'].includes(b.a.session_status);
      const deadline=await actor.read('member:schedule-deadline:'+sessionId);
      if(!terminal&&b.a.intent!=='END'&&deadline?.boot_epoch!==actor.core.boot)await scheduleLease(identity,actor,row);
      await actor.serial(async()=>{
        if(terminal){
          await actor.offlineEndInner(sessionId);
        }else {
          try{
            if(!await actor.enforceStoredScheduleDeadline(sessionId))return;
          }catch(error){
            if(error.message!=='SCHEDULE_DEADLINE_REVALIDATION_REQUIRED'||b.a.intent!=='END')throw error;
            const restored=await actor.verifyRelease();
            if(restored.a.session_id!==sessionId)throw error;
            await actor.offlineEndInner(sessionId);
          }
        }
        await actor.flush();
        await retire(actor,identity,scheduleKey(identity),row);
        scheduledLease=null;
        await onSessionChanged?.();
      });
    }
  });
  return Object.freeze({starter:Object.freeze({...starter,sessionOperation,coordinatedTransportCurrent}),scopedTransport,focusPurpose,perform,acceptWeb,recover,inspectBrowserRecovery,authorizeSchedule,
    scheduleExecution,verifyScheduledAdmission,
    available:()=>provider.available()===true});
}

