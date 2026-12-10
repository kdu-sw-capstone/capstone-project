const storageKey = 'focurve-browser-focus-cadence';
export const cadenceAlarm = 'focurve-browser-focus-cadence';
const bounded = (n, max) => Number.isInteger(n) && n >= 1 && n <= max;
const active = plan => plan && plan.phase !== 'DONE';
const sameOwner = (plan, owner) => plan?.owner_user_id === owner.owner_user_id &&
  plan?.executor_id === owner.executor_id && plan?.server_url === owner.server_url;

// Advance only after the authenticated Chrome receipt for the preceding phase.
// The alarm may wake a suspended worker; persisted deadlines do not depend on an open tab.
export function createBrowserFocusCadence({chrome, locks, auth, control, startBasic, now = Date.now,
  schedule = setTimeout, cancel = clearTimeout}) {
  const storage = chrome.storage.local;
  let timer, armedAt;
  let scheduleVersion = 0;
  let updates = Promise.resolve();
  const update = task => {
    const next = updates.then(task);
    updates = next.catch(() => {});
    return next;
  };
  const read = async () => (await storage.get(storageKey))[storageKey] ?? null;
  const linkedOwner = value => {
    if (value.phase !== 'LINKED' || value.account_only !== true || value.error || value.recovery_pending)
      throw Error('MEMBER_AUTH_REQUIRED');
    return {owner_user_id:value.owner_user_id,executor_id:value.executor_id,server_url:value.server_url};
  };
  const owner = async () => linkedOwner(await auth.status());
  async function disarm() {
    cancel(timer);
    armedAt = undefined;
    await chrome.alarms.clear(cadenceAlarm);
  }
  function save(plan, retryAt = plan?.due_at) {
    const version = ++scheduleVersion;
    return update(async () => {
      if (plan) await storage.set({[storageKey]:plan});
      if (!Number.isFinite(retryAt)) return disarm();
      const when = Math.max(now()+50,retryAt);
      // Replacing the named alarm keeps a browser-owned retry if a wake cannot
      // read auth, loses the cadence lock, or the worker sleeps before saving.
      await chrome.alarms.create(cadenceAlarm,{when,periodInMinutes:1});
      cancel(timer);
      armedAt = when;
      timer = schedule(() => { if (version===scheduleVersion) void advance().catch(report); },when-now());
      return version;
    });
  }
  const report = error => console.warn('FOCUS_CADENCE_UNCONFIRMED',error.message);
  async function finishEnd(account, plan, issue) {
    const request={...account,session_id:plan.session_id,operation_id:plan.end_operation_id,action:'END'};
    try {
      if(issue){
        const issued=await auth.browserPopupCoordinatedFocus({...account,session_id:plan.session_id,end_reason:'TIME_LIMIT'},'END',plan.end_operation_id);
        if(issued?.operationId!==plan.end_operation_id)throw Error('FOCUS_END_UNCONFIRMED');
      }
      return await control().wake(request);
    } catch (error) {
      const latest=await read();
      // A request can outlast both the in-memory timer and the browser alarm
      // while this lock is held. Arm the next attempt after the failed request.
      if(sameOwner(latest,account)&&latest.phase==='ENDING'&&latest.session_id===plan.session_id
        &&latest.end_operation_id===plan.end_operation_id)
        await save(latest,Math.max(now()+5000,latest.next_end_renewal_at??0));
      throw error;
    }
  }
  async function confirmed(input, configuration, state, observedAt) {
    const account = await owner();
    if (input.owner_user_id !== account.owner_user_id || input.executor_id !== account.executor_id) return;
    const observed = Date.parse(observedAt);
    if (!Number.isFinite(observed)) return;
    const previous = await read();
    const plan = sameOwner(previous,account) ? previous : null;
    if (plan?.last_operation === input.operation_id) return;
    const base = {last_operation:input.operation_id};
    if (input.action === 'START') {
      const nextRound = plan?.phase === 'STARTING_NEXT' && plan.next_session_id === input.session_id;
      // A single coordinated round still needs an END alarm; only basic
      // rounds delegate time-limit enforcement to the original session core.
      const minimumCycles = input.mode === 'BASIC' ? 2 : 1;
      if (!nextRound && (active(plan) || !configuration?.enabled || !bounded(configuration.focus_minutes,180) ||
        !bounded(configuration.rest_minutes,180) || !bounded(configuration.cycles,12) ||
        configuration.cycles < minimumCycles || !Number.isFinite(state.remaining_ms) && input.mode !== 'BASIC')) return;
      const settings = nextRound ? plan.settings : structuredClone(configuration);
      await save({...account,...base,settings,session_id:input.session_id,
        goal_session_id:nextRound?(plan.goal_session_id??plan.session_id):input.session_id,index:nextRound?plan.index+1:1,
        phase:'FOCUS',mode:nextRound?plan.mode:input.mode,
        due_at:(nextRound?plan.mode:input.mode)==='BASIC'?null:observed+state.remaining_ms});
      return;
    }
    if (!active(plan) || plan.session_id !== input.session_id || (plan.mode==='BASIC')!==(input.mode==='BASIC')) return;
    if (input.action === 'PAUSE') {
      await save({...plan,...base,phase:'PAUSED',due_at:null,end_operation_id:null});
    } else if (input.action === 'RESUME') {
      await save({...plan,...base,phase:'FOCUS',due_at:observed+state.remaining_ms,end_operation_id:null});
    } else if (input.action === 'END') {
      const restUntil = observed + plan.settings.rest_minutes*60000;
      const limit = Date.parse(plan.settings.deadline_at);
      const automatic=plan.mode==='BASIC'?input.end_reason==='TIME_LIMIT':
        plan.phase==='ENDING' && (!plan.end_operation_id || plan.end_operation_id===input.operation_id && plan.automatic_end!==false);
      const rest = automatic && plan.index < plan.settings.cycles &&
        (input.recovered !== true || restUntil > now()) &&
        (!Number.isFinite(limit) || restUntil < limit);
      await save({...plan,...base,phase:rest?'REST':'DONE',due_at:rest?restUntil:null,
        next_request_id:rest?crypto.randomUUID():null,next_session_id:null});
    }
  }
  async function advance(action='TICK', expected=null) {
    return locks.request('focurve-focus-cadence',{ifAvailable:!['REST_PAUSE','REST_RESUME','CANCEL'].includes(action)},async lock=>{
      if (!lock) return null;
      const version = scheduleVersion;
      await updates;
      const plan = await read(), identity = await auth.status();
      if (action==='TICK' && version!==scheduleVersion) return null;
      const signedOut = identity?.phase==='REGISTERED' || identity?.phase==='UNREGISTERED';
      const changedOwner = identity?.phase==='LINKED' && identity.account_only===true &&
        !identity.error && !identity.recovery_pending && !sameOwner(plan,identity);
      if (action==='TICK' && (!active(plan) || signedOut || changedOwner)) {
        return update(async () => { if (version===scheduleVersion) await disarm(); });
      }
      const account = linkedOwner(identity);
      if (!active(plan) || !sameOwner(plan,account) || expected &&
        (expected.owner_user_id!==account.owner_user_id || expected.executor_id!==account.executor_id)) return null;
      if (action==='CANCEL') {
        if (!['REST','REST_PAUSED','WAIT_NEXT'].includes(plan.phase)) return null;
        await save({...plan,phase:'DONE',due_at:null});
        return null;
      }
      if(action==='REST_PAUSE'){
        const remaining=plan.due_at-now();
        if(plan.phase!=='REST'||remaining<=0)return null;
        await save({...plan,phase:'REST_PAUSED',rest_remaining_ms:remaining,due_at:null});
        return null;
      }
      if(action==='REST_RESUME'){
        if(plan.phase!=='REST_PAUSED')return null;
        const dueAt=now()+plan.rest_remaining_ms,limit=Date.parse(plan.settings.deadline_at);
        const expired=Number.isFinite(limit)&&dueAt>=limit;
        await save({...plan,phase:expired?'DONE':'REST',due_at:expired?null:dueAt,rest_remaining_ms:null});
        return null;
      }
      if(plan.phase==='REST_PAUSED')return null;
      if (plan.phase==='PAUSED') return null;
      if (plan.due_at && now()<plan.due_at) { await save(plan);return null; }
      if(plan.mode==='BASIC'){
        if(!['REST','STARTING_NEXT'].includes(plan.phase)||typeof startBasic!=='function')return null;
        const limit=Date.parse(plan.settings.deadline_at);
        if(Number.isFinite(limit)&&now()>=limit){await save({...plan,phase:'DONE',due_at:null});return null;}
        await save({...plan,phase:'STARTING_NEXT',due_at:null},now()+5000);
        const session=await startBasic(account,plan.next_request_id,plan.settings.focus_minutes);
        if(!session?.session_id)return null;
        await save({...plan,phase:'STARTING_NEXT',next_session_id:session.session_id,due_at:null},now()+5000);
        return confirmed({...account,action:'START',session_id:session.session_id,operation_id:plan.next_request_id,mode:'BASIC'},
          plan.settings,{},new Date(now()).toISOString());
      }
      if (plan.phase==='FOCUS' || plan.phase==='ENDING') {
        // Arm a retry before crossing the network. Chrome may suspend this worker
        // at any await, including after the server accepts or projects the END.
        const retryAt=now()+5000;
        const tickVersion=await save(plan,retryAt);
        const existing=await auth.browserPopupCoordinatedFocus(account,'STATE');
        if(tickVersion!==scheduleVersion)return null;
        if (existing?.session?.session_id!==plan.session_id) {
          if (!existing && plan.phase==='ENDING' && plan.end_operation_id) {
            return control().wake({...account,session_id:plan.session_id,operation_id:plan.end_operation_id,action:'END'});
          }
          await save({...plan,phase:'DONE',due_at:null});
          return null;
        }
        const state=existing.state;
        if (state?.state==='PAUSED') {
          await save({...plan,phase:'PAUSED',due_at:null,end_operation_id:null});
          return null;
        }
        if (state?.state==='ENDING' && plan.phase==='ENDING' && state.operation_id &&
            state.operation_id!==plan.end_operation_id && state.operation_id!==plan.replaces_end_operation_id) {
          // Only the authenticated state of this same owner, executor and
          // session may identify a pending manual END. Wake its exact ID.
          const manual={...plan,end_operation_id:state.operation_id,automatic_end:false,
            replaces_end_operation_id:null,next_end_renewal_at:null,end_renewal_delay_ms:null};
          await save(manual,retryAt);
          return finishEnd(account,manual,false);
        }
        // Retry only the expired timed END owned by this cadence. A manual
        // stop or a different operation keeps its original authority.
        const expired=plan.phase==='ENDING'&&state?.state==='UNKNOWN'
          &&state.last_error_code==='FOCUS_COMMAND_EXPIRED'&&!!plan.end_operation_id;
        if(expired&&plan.automatic_end!==false&&
          [plan.end_operation_id,plan.replaces_end_operation_id].includes(state.operation_id)){
          const renew=state.operation_id===plan.end_operation_id;
          // Ticks, alarms and worker restarts can arrive before the persisted
          // deadline. An old plan with a replacement ID has already retried.
          const migrated=plan.replaces_end_operation_id&&!Number.isFinite(plan.next_end_renewal_at);
          if(migrated||plan.next_end_renewal_at>now()){
            const when=migrated?now()+120000:plan.next_end_renewal_at;
            await save({...plan,next_end_renewal_at:when},when);
            return null;
          }
          // Give the issued END a chance to publish its actual receipt before
          // asking for a replacement. A callback may save REST/DONE and still
          // return undefined or lose the final reply.
          try{
            const replayed=await control().wake({...account,session_id:plan.session_id,operation_id:state.operation_id,action:'END'});
            if(replayed)return replayed;
          }catch{ /* Recheck the durable phase and owner below. */ }
          const latest=await read();
          if(!sameOwner(latest,account)||latest.phase!=='ENDING'||latest.session_id!==plan.session_id||
              latest.end_operation_id!==plan.end_operation_id||latest.last_operation!==plan.last_operation)return null;
          // Retry the same proposed UUID when acceptance is unknown. Mint a
          // new one only once the server identifies that UUID as expired.
          const operation=renew?crypto.randomUUID():plan.end_operation_id;
          const delay=Math.min(900000,Math.max(120000,2*(plan.end_renewal_delay_ms??0)));
          const retry={...plan,end_operation_id:operation,replaces_end_operation_id:state.operation_id,
            end_renewal_delay_ms:delay,next_end_renewal_at:now()+delay};
          await save(retry,retry.next_end_renewal_at);
          return finishEnd(account,retry,true);
        }
        const pending=state?.state==='ENDING'||expired;
        const retained=plan.end_operation_id ?? (pending ? state.operation_id : null);
        if (!retained && state?.state!=='RUNNING') throw Error('FOCUS_END_UNCONFIRMED');
        const operation=retained ?? crypto.randomUUID();
        const automatic=plan.end_operation_id ? plan.automatic_end!==false : !retained;
        const ending={...plan,phase:'ENDING',due_at:null,end_operation_id:operation,automatic_end:automatic};
        await save(ending,retryAt);
        return finishEnd(account,ending,state?.state==='RUNNING');
      }
      const limit = Date.parse(plan.settings.deadline_at);
      if (Number.isFinite(limit) && now()>=limit) {await save({...plan,phase:'DONE',due_at:null});return null;}
      // WAIT_NEXT is retained for plans persisted by earlier versions.
      const starting={...plan,phase:'STARTING_NEXT',due_at:null};
      await save(starting,now()+5000);
      const issued=await auth.browserPopupCoordinatedFocus({...account,minutes:plan.settings.focus_minutes},'START',plan.next_request_id);
      if (!issued?.session?.session_id || !issued.operationId) throw Error('FOCUS_START_UNCONFIRMED');
      await save({...starting,next_session_id:issued.session.session_id},now()+5000);
      try {
        return await control().wake({...account,session_id:issued.session.session_id,operation_id:issued.operationId,action:'START'});
      } catch(error) {
        if(error?.message!=='FOCUS_START_RETIRED')throw error;
        const latest=await read();
        if(sameOwner(latest,account)&&latest.phase==='STARTING_NEXT'&&
           latest.next_session_id===issued.session.session_id&&latest.next_request_id===plan.next_request_id)
          await save({...latest,phase:'DONE',due_at:null});
        return null;
      }
    });
  }
  async function status(expected) {
    const account=await owner(), plan=await read();
    if (!active(plan) || !sameOwner(plan,account) ||
      expected.owner_user_id!==account.owner_user_id || expected.executor_id!==account.executor_id) return null;
    return {phase:plan.phase,index:plan.index,cycles:plan.settings.cycles,due_at:plan.due_at,
      session_id:plan.session_id,goal_session_id:plan.goal_session_id??plan.session_id,
      focus_minutes:plan.settings.focus_minutes,rest_minutes:plan.settings.rest_minutes,
      ...(plan.phase==='REST_PAUSED'?{rest_remaining_ms:plan.rest_remaining_ms}:{})};
  }
  chrome.alarms.onAlarm.addListener(alarm=>{
    if(alarm.name!==cadenceAlarm || alarm.scheduledTime < armedAt)return;
    void advance().catch(report);
  });
  return Object.freeze({confirmed,advance,status});
}
