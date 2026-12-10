import {equal,uuid} from '../member-a1/protocol.mjs';

export const scheduleSyncAlarm='focurve-browser-schedule-sync';
const startAlarm='focurve-browser-schedule-start';
const endPrefix='focurve-browser-schedule-end:';
const storageKey='focurve-browser-schedule-armed';
const error=()=>{throw Error('BROWSER_SCHEDULE_UNCONFIRMED');};
const time=value=>{
  const n=Date.parse(value);
  if(!Number.isSafeInteger(n)||typeof value!=='string'||new Date(n).toISOString()!==value)error();
  return n;
};
const scope=record=>record?.phase==='LINKED'&&record.account_only===true&&!record.error&&!record.recovery_pending&&
  /^[1-9][0-9]*$/.test(record.owner_user_id)&&uuid(record.executor_id)
  ?{owner_key:'MEMBER:'+record.owner_user_id,executor_id:record.executor_id,authority:record.server_url}:null;

export function createBrowserScheduleWorker({chrome,auth,runtime,execution,locks,now=Date.now}) {
  let tail=Promise.resolve();
  const available=()=>['current','canStart','apply','finish'].every(name=>typeof execution?.[name]==='function');
  const queue=operation=>{
    const next=tail.then(()=>locks.request('focurve-user-ui-operation',{ifAvailable:true},lock=>lock?operation():null));
    tail=next.catch(()=>{});
    return next;
  };
  const currentOwner=async owner=>{if(!equal(owner,scope(await auth.status())))error();};
  const arm=async (name,delay)=>chrome.alarms.create(name,{when:now()+Math.max(1000,delay)});
  const future=window=>({schedule_id:window.schedule_id,version:window.version,scheduled_start_at:window.scheduled_start_at});
  const windows=reply=>{
    if(!Array.isArray(reply?.windows)||reply.windows.length>100)error();
    const ids=new Set();
    return reply.windows.map(item=>{
      if(!uuid(item?.schedule_id)||ids.has(item.schedule_id)||!Number.isSafeInteger(item.version)||item.version<1)error();
      ids.add(item.schedule_id);
      const start=time(item.scheduled_start_at),end=time(item.scheduled_end_at);
      if(end-start<60_000||end-start>10_800_000||(end-start)%60_000!==0)error();
      return {...future(item),scheduled_end_at:item.scheduled_end_at,start,end};
    }).sort((a,b)=>a.start-b.start||a.schedule_id.localeCompare(b.schedule_id));
  };
  async function finishReleased(owner,sessionId){
    await execution.finish(owner,sessionId);
    await currentOwner(owner);
    const active=await execution.current(owner);
    await currentOwner(owner);
    return active===null;
  }
  // The next refresh acquires the operation lock only after release has settled.
  const refreshAfterRelease=released=>released===true?refresh():null;
  const refresh=()=>queue(async()=>{
    const owner=scope(await auth.status());
    if(!owner||!available()){
      await chrome.alarms.clear(startAlarm);
      await chrome.storage.session.remove(storageKey);
      return null;
    }
    const reply=await auth.browserScheduleSync(owner);
    await currentOwner(owner);
    if(reply?.executor_id!==owner.executor_id)error();
    const observed=time(reply.observed_at),items=windows(reply);
    const stored=(await chrome.storage.session.get(storageKey))[storageKey];
    const armed=equal(stored?.owner,owner)&&Array.isArray(stored.windows)?stored.windows:[];
    const next=items.filter(item=>item.start>observed);
    const due=items.filter(item=>item.start<=observed&&item.end-observed>=60_000&&
      armed.some(candidate=>equal(candidate,future(item))));
    // Only an occurrence observed earlier in this opened Chrome may start late.
    // storage.session survives Worker suspension and clears when Chrome closes.
    await chrome.storage.session.set({[storageKey]:{owner,windows:[...due,...next].map(future)}});
    await currentOwner(owner);
    const active=await execution.current(owner);
    await currentOwner(owner);
    let retry=false,settled=null;
    if(active){
      if(!uuid(active.session_id))error();
      const deadline=time(active.scheduled_end_at);
      if(deadline<=observed){
        if(await finishReleased(owner,active.session_id)&&due.length)return true;
      }else await arm(endPrefix+active.session_id,deadline-observed);
      retry=due.length>0;
    }else{
      const candidate=due[0];
      if(candidate){
        if(await execution.canStart(owner,candidate)!==true)retry=true;
        else{
          await currentOwner(owner);
          const claimed=await auth.browserScheduleClaim(owner,future(candidate));
          await currentOwner(owner);
          if(claimed?.state==='STARTING'){
            if(claimed.occurrence?.schedule_id!==candidate.schedule_id||
              claimed.occurrence?.scheduled_start_at!==candidate.scheduled_start_at||
              claimed.occurrence?.scheduled_end_at!==candidate.scheduled_end_at||
              claimed.occurrence?.schedule_version!==candidate.version)error();
            const grant=await runtime.authorizeSchedule(owner,claimed.occurrence,claimed.session,claimed.command);
            await currentOwner(owner);
            if(grant.isCurrent()!==true)error();
            await arm(endPrefix+grant.plan.session_id,grant.remainingMs());
            await currentOwner(owner);
            if(grant.isCurrent()!==true)error();
            await execution.apply(owner,claimed,grant);
            settled=candidate;
          }else if(claimed?.state==='WAITING_CONFLICT'||claimed?.state==='PENDING')retry=true;
          else if(['SKIPPED','ALREADY_ISSUED'].includes(claimed?.state))settled=candidate;
          else error();
        }
      }
    }
    if(settled){
      await currentOwner(owner);
      await chrome.storage.session.set({[storageKey]:{owner,windows:[...due,...next].filter(item=>item!==settled).map(future)}});
      retry ||= due.some(item=>item!==settled);
    }
    if(retry||next.length)await arm(startAlarm,retry?30_000:next[0].start-observed);
    else await chrome.alarms.clear(startAlarm);
    return null;
  }).then(refreshAfterRelease);
  function onAlarm(alarm) {
    if([scheduleSyncAlarm,startAlarm].includes(alarm.name))return refresh();
    if(!alarm.name.startsWith(endPrefix)||!available())return null;
    const sessionId=alarm.name.slice(endPrefix.length);
    if(!uuid(sessionId))return null;
    return queue(async()=>{
      const owner=scope(await auth.status());
      if(!owner)return null;
      const active=await execution.current(owner);
      await currentOwner(owner);
      if(active?.session_id!==sessionId)return null;
      // The protected executor rechecks its admitted deadline and proof.
      // An old, early or mismatched Chrome alarm never authorizes release.
      return finishReleased(owner,sessionId);
    }).then(refreshAfterRelease);
  }
  async function start() {
    if(!await chrome.alarms.get(scheduleSyncAlarm))await chrome.alarms.create(scheduleSyncAlarm,{periodInMinutes:1});
    return refresh();
  }
  return Object.freeze({available,start,refresh,onAlarm});
}
