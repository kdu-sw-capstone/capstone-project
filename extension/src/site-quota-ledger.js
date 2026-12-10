
const keyPrefix='focurve.daily-quota:';
const dayMs=86400000;
const kstZone='Asia/Seoul';
const kstOffset=9*3600000;
const wallTime=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
const datePattern=/^\d{4}-\d{2}-\d{2}$/;
const include=(scope,host)=>host===scope.host||scope.include_subdomains&&host.endsWith('.'+scope.host);
const scopeKey=scope=>JSON.stringify([scope.host,scope.include_subdomains]);
const localDay=(zone,now)=>new Intl.DateTimeFormat('en-CA-u-ca-iso8601-nu-latn',{
 timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'
}).format(now);
const dateIndex=utc=>Math.floor((utc+kstOffset)/dayMs)*dayMs;
const unboundedStart=-Infinity,unboundedEnd=Infinity;

function dayBoundary(zone,now,date){
 if(zone===kstZone)return dateIndex(now)+dayMs-kstOffset;
 let low=now,high=now+2*dayMs;
 while(high-low>1){
  const mid=Math.floor((low+high)/2);
  if(localDay(zone,mid)===date)low=mid;else high=mid;
 }
 return high;
}

function preciseDate(value) {
 if(typeof value!=='string'||!datePattern.test(value))return NaN;
 const date=Date.parse(value+'T00:00:00.000Z');
 return Number.isFinite(date)&&new Date(date).toISOString().slice(0,10)===value?date:NaN;
}

function quotaSchedule(value){
 if(value===undefined)return null;
 const invalid=()=>{throw Error('INVALID_QUOTA_SCHEDULE');};
 if(!value||typeof value!=='object'||Array.isArray(value))invalid();
 const {weekdays,start_local,end_local,end_day_offset,timezone,start_date,end_date}=value;
 if(timezone!==kstZone||!Array.isArray(weekdays)||!weekdays.length||new Set(weekdays).size!==weekdays.length||
  !weekdays.every(day=>Number.isInteger(day)&&day>=1&&day<=7)||
  typeof start_local!=='string'||typeof end_local!=='string'||!wallTime.test(start_local)||!wallTime.test(end_local)||
  ![0,1].includes(end_day_offset)||(start_date===null)!==(end_date===null))invalid();
 const clock=hhmm=>(Number(hhmm.slice(0,2))*60+Number(hhmm.slice(3)))*60000;
 const start=clock(start_local),end=clock(end_local)+end_day_offset*dayMs;
 if(end<=start||end-start>dayMs)invalid();
 const from=start_date===null?unboundedStart:preciseDate(start_date);
 const until=end_date===null?unboundedEnd:preciseDate(end_date);
 if(!(from<=until))invalid();
 return {weekdays,start,end,from,until};
}

function interval(schedule,day){
 if(day<schedule.from||day>schedule.until||!schedule.weekdays.includes(new Date(day).getUTCDay()||7))return null;
 return [day+schedule.start-kstOffset,day+schedule.end-kstOffset];
}

function scheduleState(schedule,now){
 if(!schedule)return {active:true,boundary:null};
 const day=dateIndex(now);
 let active=false,boundary=Infinity;
 for(const anchor of [day-dayMs,day]){
  const bounds=interval(schedule,anchor);
  if(bounds&&bounds[0]<=now&&now<bounds[1]){
   active=true;boundary=bounds[1];
  }
 }
 const first=Math.max(schedule.from,day);
 for(let anchor=first;anchor<=schedule.until&&anchor<=first+7*dayMs;anchor+=dayMs){
  const bounds=interval(schedule,anchor);
  if(bounds&&bounds[0]>now){
   boundary=Math.min(boundary,bounds[0]);break;
  }
 }
 return {active,boundary:Number.isFinite(boundary)?boundary:null};
}

function* applicationIntervals(schedule,start,end){
 if(!schedule){yield [start,end,Infinity];return;}
 for(let anchor=dateIndex(start)-dayMs;anchor<=dateIndex(end-1);anchor+=dayMs){
  const bounds=interval(schedule,anchor);
  if(!bounds)continue;
  const from=Math.max(start,bounds[0]),to=Math.min(end,bounds[1]);
  if(to>from)yield [from,to,bounds[1]];
 }
}

function scheduledDuration(schedule,start,end){
 let duration=0;
 for(const [from,to] of applicationIntervals(schedule,start,end))duration+=to-from;
 return duration;
}

function quotaLock(policy,schedule){
 const value=policy.quota_lock;
 if(value===undefined)return null;
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==2||
  !Number.isSafeInteger(value.duration_ms)||value.duration_ms<60000||value.duration_ms>dayMs||
  value.duration_ms%60000!==0||typeof value.repeat!=='boolean')throw Error('INVALID_QUOTA_LOCK');
 // Package refreshes renew authorization without resetting an existing cycle.
 // A new limit, schedule or lock starts a new cycle. A title edit keeps the current one.
 const signature=JSON.stringify([
  scopeKey(policy.scope),policy.daily_limit_ms,value.duration_ms,value.repeat,
  schedule&&[[...schedule.weekdays].sort(),schedule.start,schedule.end,schedule.from,schedule.until],
 ]);
 return {...value,signature};
}

function timedState(cycle,lock,now){
 if(cycle?.signature!==lock.signature)return {used:0,until:null,state:'CHARGING'};
 if(cycle.until===null)return {used:cycle.used,until:null,state:'CHARGING'};
 if(now<cycle.until)return {...cycle,state:'LOCKED'};
 if(!lock.repeat)return {used:cycle.used,until:null,state:'RELEASED'};
 return {used:0,until:null,state:'CHARGING'};
}

function timedObservation(entry,cycle,from,end,dayEnd){
 const {policy,schedule,lock}=entry;
 const before=timedState(cycle,lock,from);
 if(before.state==='RELEASED'||before.state==='LOCKED'&&(!lock.repeat||before.until>=end))return null;
 let used=before.state==='LOCKED'?0:before.used;
 for(const [start,stop,windowEnd] of applicationIntervals(schedule,Math.max(from,before.until??from),end)){
  const duration=stop-start;
  const remaining=policy.daily_limit_ms-used;
  if(duration>=remaining){
   const threshold=start+remaining;
   const until=Math.min(threshold+lock.duration_ms,windowEnd,dayEnd);
   return {cycle:{signature:lock.signature,used:policy.daily_limit_ms,until},reached:end<until};
  }
  used+=duration;
 }
 return used===before.used&&before.state==='CHARGING'?null:
  {cycle:{signature:lock.signature,used,until:null},reached:false};
}

export function quotaPolicies(pack,host){
 return (pack?.runtime_policies??[]).filter(p=>p.kind==='SITE_TIME'&&p.enabled===true&&
   Number.isSafeInteger(p.daily_limit_ms)&&p.daily_limit_ms>0&&(!host||include(p.scope,host)));
}

/** Local quota observations use the selected installation and owner. A
 * scheduled policy owns a Seoul day, even if a legacy policy uses another zone. */
export function createSiteQuotaLedger(storage,locks){
 const read=async key=>(await storage.get(key))[key];
 const key=pack=>keyPrefix+pack.owner_binding_id+':'+pack.executor_id;
 function groups(pack,host){
  const byZone=new Map();
  for(const policy of quotaPolicies(pack,host)){
   const schedule=quotaSchedule(policy.quota_schedule),lock=quotaLock(policy,schedule);
   const zone=schedule||lock?kstZone:pack.timezone;
   if(!byZone.has(zone))byZone.set(zone,[]);
   byZone.get(zone).push({policy,schedule,lock});
  }
  return [...byZone].map(([zone,entries])=>({zone,entries,
   id:key(pack)+(zone===pack.timezone?'':':'+zone)}));
 }
 async function dayTotals(group,now){
  const date=localDay(group.zone,now),record=await read(group.id);
  const today=record?.timezone===group.zone&&record?.date===date?record:null;
  return {date,totals:today?.totals??{},cycles:today?.cycles??{}};
 }
 async function plan(pack,now){
  let boundary=Infinity;
  const blocked=[],timedCutoffs=[],dailyBlocked=[];
  let dailyBoundary=Infinity;
  for(const group of groups(pack)){
   const {date,totals,cycles}=await dayTotals(group,now);
   const midnight=dayBoundary(group.zone,now,date);
   boundary=Math.min(boundary,midnight);
   for(const {policy,schedule,lock} of group.entries){
    const state=scheduleState(schedule,now);
    if(state.boundary!==null)boundary=Math.min(boundary,state.boundary);
    if(!lock)dailyBoundary=Math.min(dailyBoundary,midnight,state.boundary??Infinity);
    if(!state.active)continue;
    if(lock){
     const cycle=timedState(cycles[policy.policy_id],lock,now);
     if(cycle.state==='LOCKED'){
      blocked.push(policy.scope);
      timedCutoffs.push({scope:policy.scope,until:cycle.until});
      boundary=Math.min(boundary,cycle.until);
     }
    }else if((totals[scopeKey(policy.scope)]??0)>=policy.daily_limit_ms){
     blocked.push(policy.scope);dailyBlocked.push(policy.scope);
    }
   }
  }
  return {boundary:Number.isFinite(boundary)?boundary:null,blocked,
   ...(timedCutoffs.length?{timedCutoffs,dailyBlocked,dailyBoundary:Number.isFinite(dailyBoundary)?dailyBoundary:null}:{})};
 }
 async function usage(pack,now){
  const rows=[];
  for(const group of groups(pack)){
   const {date,totals,cycles}=await dayTotals(group,now);
   for(const {policy:{policy_id,version,scope,daily_limit_ms},schedule,lock} of group.entries){
    const active=scheduleState(schedule,now).active;
    const cycle=lock?timedState(cycles[policy_id],lock,now):null;
    const used_ms=cycle?.used??totals[scopeKey(scope)]??0;
    rows.push({policy_id,version,date,timezone:group.zone,scope,used_ms,daily_limit_ms,
     remaining_ms:Math.max(0,daily_limit_ms-used_ms),in_schedule:active,
     ...(cycle?{lock_mode:'TIMED',lock_state:cycle.state,locked_until_ms:active?cycle.until:null,repeat:lock.repeat}:{})});
   }
  }
  return rows;
 }
 async function record(pack,host,start,end,isCurrent){
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||end<=start||end-start>40000)return false;
  const selected=groups(pack,host);
  if(!selected.length)return false;
  return locks.request(key(pack),async()=>{
   const updated={};
   let reached=false;
   for(const group of selected){
    if(!isCurrent())return false;
    const {id,zone,entries}=group,stored=await read(id);
    if(!isCurrent())return false;
    const date=localDay(zone,end-1);
    if(stored?.timezone===zone&&stored.date>date)continue;
    const same=stored?.timezone===zone&&stored.date===date;
    const totals=same?{...stored.totals}:{};
    const cycles=same?{...stored.cycles}:{};
    let from=Math.max(start,same?stored.lastEnd:0);
    if(from>=end)continue;
    const first=localDay(zone,from);
    if(first!==date)from=dayBoundary(zone,from,first);
    const durations=new Map();
    let changed=false;
    const dayEnd=entries.some(entry=>entry.lock)?dayBoundary(zone,from,date):null;
    for(const entry of entries){
     const {policy,schedule,lock}=entry;
     if(lock){
      const result=timedObservation(entry,cycles[policy.policy_id],from,end,dayEnd);
      if(result){cycles[policy.policy_id]=result.cycle;reached||=result.reached;changed=true;}
      continue;
     }
     const scope=scopeKey(policy.scope),duration=scheduledDuration(schedule,from,end);
     if(duration>0)durations.set(scope,Math.max(duration,durations.get(scope)??0));
     const before=totals[scope]??0;
     reached||=before<policy.daily_limit_ms&&before+duration>=policy.daily_limit_ms;
    }
    if(!durations.size&&!changed)continue;
    for(const [scope,duration] of durations)totals[scope]=Math.min(2*dayMs,(totals[scope]??0)+duration);
    updated[id]={timezone:zone,date,lastEnd:end,totals,...(Object.keys(cycles).length?{cycles}:{})};
   }
   if(!isCurrent())return false;
   if(Object.keys(updated).length)await storage.set(updated);
   return reached&&isCurrent();
  });
 }
 return {plan,record,usage};
}
