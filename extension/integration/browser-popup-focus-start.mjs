import {authorizeCommand, MODE, uuid, equal} from '../member-a1/protocol.mjs';
import {digest} from '../member-a1/contract.mjs';

// The worker binds each explicit popup start or already-issued web start to its own request.
// The journal is held in existing Core metadata, not popup storage. Only the owning recovery flow may retire it.
export function popupStartJournal(db) {
  return {
    read: key=>db.transaction('readonly',(tx,done)=>{
      const req=tx.objectStore('metadata').get(key);
      req.onsuccess=()=>done(req.result??null);
    }),
    remove: (key,expected)=>db.transaction('readwrite',(tx,done)=>{
      const store=tx.objectStore('metadata'),req=store.get(key);
      req.onsuccess=()=>{if(!equal(req.result??null,expected)){done(false);return;}store.delete(key);done(true);};
    }),
    replace: (key,expected,next)=>db.transaction('readwrite',(tx,done)=>{
      const store=tx.objectStore('metadata'), req=store.get(key);
      req.onsuccess=()=>{
        if (!equal(req.result??null,expected)) {done(false);return;}
        store.put({...next,key});done(true);
      };
    })
  };
}

export function createPopupFocusStarter({intent,journal,verifyMixed,now=Date.now}) {
  function current(scope) {
    if (intent.isCurrent(scope)!==true) throw Error('INSTALLATION_NOT_READY');
  }
  function sessionMatches(row,scope,minutes) {
    return row?.owner_user_id===scope.owner_user_id && row.executor_id===scope.executor_id &&
      row.duration_minutes===minutes && row.source==='MANUAL' && row.origin==='MEMBER' &&
      row.execution_status==='STARTING' && row.time_accounting_mode===MODE && uuid(row.session_id) &&
      uuid(row.policy_snapshot_id) && Number.isSafeInteger(row.desired_revision) && row.desired_revision>0 &&
      ['native_transition_contract','document_transition_contract','dom_transition_contract'].every(key=>row[key]===scope.transition_contracts[key]);
  }
  return Object.freeze({
    capture:(request,minutes)=>intent.capture(request,minutes),
    isCurrent:scope=>intent.isCurrent(scope),
    async run(scope,requestId,minutes,dispatch) {
      current(scope);
      const key='member:browser-popup-focus-intent:'+scope.executor_id;
      const binding={request_id:requestId,minutes,owner_user_id:scope.owner_user_id,executor_id:scope.executor_id,
        extension_id:scope.extension_id,server_url:scope.server_url,transition_contracts:{...scope.transition_contracts}};
      const web=scope.web_start;
      if(web){
        if(!uuid(web.session_id)||!uuid(web.operation_id))throw Error('FOCUS_SCOPE_INVALID');
        binding.web_start={session_id:web.session_id,operation_id:web.operation_id};
      }
      let row=await journal.read(key);current(scope);
      async function advance(next) {
        current(scope);
        const replacement={...row,...next,key,binding};
        if (!await journal.replace(key,row,replacement)) throw Error('START_INTENT_CONFLICT');
        row=replacement;current(scope);
      }
      if(scope.recover_unused_web_start===true){
        if(!web||row&&(row.phase==='RECEIVED'||!equal(row.binding,binding)))return false;
        const operation=await dispatch('operation',web.operation_id);current(scope);
        if(operation?.resource_id!==web.session_id||operation.status!=='FAILED'||
          operation.error!=='BROWSER_FOCUS_START_EXPIRED')return false;
        const session=await dispatch('session',web.session_id);current(scope);
        if(session?.session_id!==web.session_id||session.owner_user_id!==scope.owner_user_id||
          session.executor_id!==scope.executor_id||session.execution_status!=='START_FAILED'||
          session.last_error_code!=='BROWSER_FOCUS_START_EXPIRED'||session.started_at!=null)return false;
        return !row||await journal.remove(key,row);
      }
      if (!row) await advance({phase:'START_REQUESTED'});
      else if (!equal(row.binding,binding)) throw Error('START_INTENT_CONFLICT');
      async function storeOriginal(original) {
        const expected={purpose:'FOCUS_SESSION',initiation:web?'WEB_START':'POPUP_START',original_id:original?.original_id,
          server_url:scope.server_url,owner_user_id:scope.owner_user_id,executor_id:scope.executor_id,installation_id:scope.executor_id,
          extension_id:scope.extension_id,session_id:row.session_id,command_id:row.command_id,desired_revision:row.revision,
          policy_snapshot_id:row.snapshot,command_sha256:row.command_sha256,snapshot_sha256:row.snapshot_sha256,
          execute_before:row.execute_before,browser_owned:false,service_owned:false,profile_owned:false};
        if (!uuid(expected.original_id) || !equal(original,expected)) throw Error('FOCUS_ORIGINAL_UNCONFIRMED');
        await advance({phase:'RECEIVED',server_original:expected});
        return {phase:'SERVER_ORIGINAL_RECEIVED',session_id:row.session_id};
      }
      if (row.phase==='CONSUMING') {
        try {
          const original=await dispatch('readback',row.command_id,row.session_id);
          current(scope); return await storeOriginal(original);
        } catch { throw Error('FOCUS_TICKET_OUTCOME_UNCONFIRMED'); }
      }
      if (row.phase==='RECEIVED') return {phase:'SERVER_ORIGINAL_RECEIVED',session_id:row.session_id};
      if (!['START_REQUESTED','SESSION_RECEIVED','COMMAND_BOUND'].includes(row.phase)) throw Error('START_INTENT_CONFLICT');
      if (row.phase==='START_REQUESTED') {
        let started;
        if(web){
          const operation=await dispatch('operation',web.operation_id);current(scope);
          if(operation?.resource_id!==web.session_id||operation.error||operation.status!=='PENDING')throw Error('FOCUS_SESSION_CHANGED');
          started=await dispatch('session',web.session_id);current(scope);
          if(started?.session_id!==web.session_id)throw Error('FOCUS_SESSION_CHANGED');
        }else {
          try { started=await dispatch('start'); }
          catch(error) {
            if(error.definitive!==true||error.status!==409||error.message!=='ACTIVE_SESSION_EXISTS')throw error;
            current(scope);
            await advance({phase:'START_REJECTED',rejection_code:error.message});
            return {phase:'START_REJECTED',code:error.message};
          }
        }
        current(scope);
        const operationId=web?.operation_id??started?.operation_id;
        if (!sessionMatches(started,scope,minutes) || !uuid(operationId)) throw Error('FOCUS_SESSION_CHANGED');
        await advance({phase:'SESSION_RECEIVED',session_id:started.session_id,snapshot:started.policy_snapshot_id,
          revision:started.desired_revision,operation_id:operationId});
      }
      const session=await dispatch('session',row.session_id);current(scope);
      if (!sessionMatches(session,scope,minutes) || session.session_id!==row.session_id ||
          session.policy_snapshot_id!==row.snapshot || session.desired_revision!==row.revision) throw Error('FOCUS_SESSION_CHANGED');
      const response=await dispatch('commands');current(scope);
      if (!Array.isArray(response?.commands)) throw Error('FOCUS_COMMAND_UNCONFIRMED');
      const matches=response.commands.filter(c=>c.session_id===row.session_id && c.type==='APPLY_POLICY' && c.desired_revision===row.revision);
      if (matches.length!==1) throw Error('FOCUS_COMMAND_UNCONFIRMED');
      const command=matches[0];
      authorizeCommand(command,session,{owner_key:'MEMBER:'+scope.owner_user_id,executor_id:scope.executor_id},now());
      const commandHash=await digest(command),snapshotHash=await digest(command.snapshot);current(scope);
      const mixed=command.snapshot.format_version==='1.3';
      if(mixed){
        if(typeof verifyMixed!=='function')throw Error('ALWAYS_COVERAGE_UNCONFIRMED');
        await verifyMixed(command.snapshot.sites,{owner_key:'MEMBER:'+scope.owner_user_id,executor_id:scope.executor_id});current(scope);
      }
      if (row.phase==='SESSION_RECEIVED') await advance({phase:'COMMAND_BOUND',command_id:command.command_id,command_sha256:commandHash,
        snapshot_sha256:snapshotHash,execute_before:command.execute_before,...(mixed?{mixed_sites:structuredClone(command.snapshot.sites)}:{})});
      else if (row.command_id!==command.command_id || row.command_sha256!==commandHash ||
               row.snapshot_sha256!==snapshotHash || row.execute_before!==command.execute_before) throw Error('FOCUS_COMMAND_CHANGED');
      const claim=await dispatch('claim',row.command_id);current(scope);
      if (typeof claim?.nonce!=='string' || !/^[A-Za-z0-9_-]{43}$/.test(claim.nonce) || Date.parse(row.execute_before)<=now())
        throw Error('FOCUS_TICKET_UNCONFIRMED');
      await advance({phase:'CONSUMING'});
      const original=await dispatch('consume',row.command_id,claim.nonce);current(scope);
      if (Date.parse(row.execute_before)<=now()) throw Error('FOCUS_ORIGINAL_UNCONFIRMED');
      return storeOriginal(original);
    }
  });
}

