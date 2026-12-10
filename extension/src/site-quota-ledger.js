
const keyPrefix='focurve.daily-quota:';
const dayMs=86400000;
const include=(scope,host)=>host===scope.host||scope.include_subdomains&&host.endsWith('.'+scope.host);
const scopeKey=scope=>JSON.stringify([scope.host,scope.include_subdomains]);
const localDay=(zone,now)=>new Intl.DateTimeFormat('en-CA-u-ca-iso8601-nu-latn',{
 timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'
}).format(now);

function dayBoundary(zone,now,date){
 let low=now,high=now+2*dayMs;
 while(high-low>1){
  const mid=Math.floor((low+high)/2);
  if(localDay(zone,mid)===date)low=mid;else high=mid;
 }
 return high;
}

export function quotaPolicies(pack,host){
 return (pack?.runtime_policies??[]).filter(p=>p.kind==='SITE_TIME'&&p.enabled===true&&
   Number.isSafeInteger(p.daily_limit_ms)&&p.daily_limit_ms>0&&(!host||include(p.scope,host)));
}

/** One local ledger per linked owner and installation. The foreground observer
 * passes elapsed intervals and time changes never merge two local days. */
export function createSiteQuotaLedger(storage,locks){
 const read=async key=>(await storage.get(key))[key];
 const key=pack=>keyPrefix+pack.owner_binding_id+':'+pack.executor_id;
 async function plan(pack,now){
  const policies=quotaPolicies(pack);
  if(!policies.length)return {boundary:null,blocked:[]};
  const date=localDay(pack.timezone,now),record=await read(key(pack));
  const totals=record?.timezone===pack.timezone&&record?.date===date?record.totals:{};
  return {boundary:dayBoundary(pack.timezone,now,date),
   blocked:policies.filter(p=>(totals[scopeKey(p.scope)]??0)>=p.daily_limit_ms).map(p=>p.scope)};
 }
 async function record(pack,host,start,end,isCurrent){
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||end<=start||end-start>40000)return false;
  const policies=quotaPolicies(pack,host);
  if(!policies.length)return false;
  const id=key(pack),zone=pack.timezone;
  return locks.request(id,async()=>{
   if(!isCurrent())return false;
   const stored=await read(id);
   if(!isCurrent())return false;
   const date=localDay(zone,end-1);
   if(stored?.timezone===zone&&stored.date>date)return false;
   const same=stored?.timezone===zone&&stored.date===date;
   const totals=same?{...stored.totals}:{};
   let from=Math.max(start,same?stored.lastEnd:0);
   if(from>=end)return false;
   const first=localDay(zone,from);
   if(first!==date)from=dayBoundary(zone,from,first);
   let reached=false;
   for(const p of policies){
    const k=scopeKey(p.scope),before=totals[k]??0,after=Math.min(2*dayMs,before+end-from);
    totals[k]=after;reached||=before<p.daily_limit_ms&&after>=p.daily_limit_ms;
   }
   if(!isCurrent())return false;
   await storage.set({[id]:{timezone:zone,date,lastEnd:end,totals}});
   return reached&&isCurrent();
  });
 }
 return {plan,record};
}
