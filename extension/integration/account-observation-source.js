// Background-only dependency for the account caller. No runtime message listener or service controls.
(() => {
 'use strict';
 const origin='https://localhost:18449',api=origin+'/api/v1',maxAge=15000;
 const attemptKeys=['attempt_id','extension_id','executor_id','observation_nonce'];
 const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
 const sha=/^[0-9a-f]{64}$/;
 const serviceKeys=['Origin','ObservedUtc','ProcessId','ProcessCreatedUtc','LeafSha256','JarSha256','JavaSha256'];
 const pinKeys=['JavaSha256','JarSha256','LeafSha256'];
 const peerKeys=['contract','installationId','extensionId','origin','userSid','nativePID','callerChromePID','callerChromeCreatedMs','chromeExecutable','chromeSHA256','observedAtMs','profileIdentity','ownsBrowser','ownsProfile','ownsService','executionAuthorized'];
 const sourceKeys=['kind','authority',...attemptKeys,'installation_id','server_origin','expires_at_ms','native_record_sha256','deployment_record_sha256'];
 function need(value){if(!value)throw Error('ACCOUNT_OBSERVATION_UNCONFIRMED');}
 const integer=n=>Number.isSafeInteger(n)&&n>0;
 const exact=(obj,keys)=>obj!==null&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k));
 const same=(a,b)=>a===b||Boolean(a&&b&&typeof a==='object'&&typeof b==='object'&&exact(a,Object.keys(b))&&Object.keys(b).every(k=>same(a[k],b[k])));
 function utc(text){
  need(typeof text==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,7})?(?:Z|\+00:00)$/.test(text));
  const value=Date.parse(text);need(integer(value));return value;
 }
 async function verifyBytes(encoded,hash,record){
  need(typeof encoded==='string'&&encoded.length<=16384&&typeof hash==='string'&&sha.test(hash));
  const raw=atob(encoded);need(btoa(raw)===encoded);
  const bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
  need(digest===hash&&same(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)),record));
 }
 function verifyPeer(row,c,started,received){
  need(exact(row,peerKeys)&&row.contract==='FOCURVE_EXISTING_BROWSER_OBSERVATION_DRAFT_1'&&row.origin==='chrome-extension://'+c.extensionId+'/'&&
   row.userSid===c.userSid&&row.extensionId===c.extensionId&&row.installationId===c.installationId&&row.chromeSHA256===c.chromeSHA256&&
   typeof row.chromeExecutable==='string'&&row.chromeExecutable.toLowerCase()===c.chromeExecutable.toLowerCase()&&
   row.profileIdentity==='UNPROVEN'&&['ownsBrowser','ownsProfile','ownsService','executionAuthorized'].every(k=>row[k]===false)&&
   [row.nativePID,row.callerChromePID,row.callerChromeCreatedMs,row.observedAtMs].every(integer)&&row.nativePID!==row.callerChromePID&&
   row.callerChromeCreatedMs<=row.observedAtMs&&started<=row.observedAtMs&&row.observedAtMs<=received);
 }
 function create({nativeConfig,serviceConfig,getInstallation}){
  const c=Object.freeze({...nativeConfig}),p=Object.freeze({...serviceConfig});
  const runtime=chrome.runtime,clock=()=>Date.now();
  const worker=runtime.getManifest().background?.service_worker;
  need(typeof worker==='string'&&worker&&typeof document==='undefined'&&globalThis.registration?.scope?.startsWith(runtime.getURL('/'))&&globalThis.location?.href===runtime.getURL(worker));
  const handshake=FocurveNativeLink.createObservation({config:c,extensionId:runtime.id,now:clock});
  const executors=new Map(),usedNonces=new Set();
  let active=null;
  function pinned(){
   const deployment=FocurveDeploymentBinding.config();
   return handshake.inspect().canConnect&&same(nativeConfig,c)&&same(serviceConfig,p)&&runtime.id===c.extensionId&&
    runtime.getURL('/')==='chrome-extension://'+c.extensionId+'/'&&
    exact(p,['contract','origin','api','accountBindingSHA256',...pinKeys,'notAfterUTC'])&&p.contract==='FOCURVE_ACCOUNT_OBSERVATION_CONFIG_1'&&
    p.origin===origin&&p.api===api&&deployment.server_url===api&&deployment.web_origin===origin&&
    [...pinKeys,'accountBindingSHA256'].every(k=>typeof p[k]==='string'&&sha.test(p[k]))&&utc(p.notAfterUTC)>clock();
  }
  function current(entry){
   if(!entry||entry!==active)return false;
   const now=clock();
   let matches=false;try{matches=pinned();}catch{}
   if(now<entry.last||now>=entry.until||!matches){retire(entry);return false;}
   entry.last=now;return true;
  }
  function retire(entry){
   if(!entry||entry!==active)return;
   active=null;entry.bundle=null;entry.reading=null;clearTimeout(entry.timer);entry.abort.abort();
  }
  function open(expected){
   need(exact(expected,attemptKeys)&&pinned()&&expected.extension_id===runtime.id&&typeof getInstallation==='function'&&
    ['attempt_id','executor_id'].every(k=>typeof expected[k]==='string'&&uuid.test(expected[k])&&expected[k]!=='00000000-0000-0000-0000-000000000000')&&
    typeof expected.observation_nonce==='string'&&/^[0-9a-f]{32}$/.test(expected.observation_nonce)&&!usedNonces.has(expected.observation_nonce));
   const executor=executors.get(expected.attempt_id);
   need(!executor||executor===expected.executor_id);
   const identity=Object.freeze({...expected});
   executors.set(identity.attempt_id,identity.executor_id);
   usedNonces.add(identity.observation_nonce);
   retire(active);
   const token=Object.freeze({}),started=clock(),until=Math.min(started+maxAge,utc(p.notAfterUTC),Date.parse(c.notAfterUTC));
   const entry={token,expected:identity,started,last:started,until,abort:new AbortController(),bundle:null,reading:null};
   active=entry;entry.timer=setTimeout(()=>retire(entry),Math.max(0,until-started));return token;
  }
  function request(entry,q){
   return new Promise((resolve,reject)=>{
    const abort=()=>reject(Error('ACCOUNT_OBSERVATION_RETIRED'));
    entry.abort.signal.addEventListener('abort',abort,{once:true});
    runtime.sendNativeMessage(c.host,q,reply=>{
     const failed=Boolean(runtime.lastError);
     entry.abort.signal.removeEventListener('abort',abort);
     if(failed||!current(entry))abort();else resolve(reply);
    });
   });
  }
  async function capture(entry){
   need(current(entry)&&(await getInstallation())?.installation_id===entry.expected.executor_id&&current(entry));
   const q={contract:'ACCOUNT_SERVICE_OBSERVATION_1',...entry.expected,installation_id:c.installationId};
   const b=await request(entry,q),received=clock();
   need(current(entry)&&exact(b,['source','native_record','deployment_record','native_record_utf8','deployment_record_utf8']));
   const s=b.source,n=b.native_record,d=b.deployment_record;
   need(exact(s,sourceKeys)&&s.kind==='ACCOUNT_ATTACH_SOURCE_DRAFT_1'&&s.authority===false&&s.server_origin===origin&&
    attemptKeys.every(k=>s[k]===q[k])&&s.installation_id===q.installation_id&&integer(s.expires_at_ms)&&s.expires_at_ms>received&&
    s.expires_at_ms<=utc(p.notAfterUTC)&&s.expires_at_ms<=Date.parse(c.notAfterUTC));
   need(exact(n,['request','before','after','observationHostPath','observationHostSHA256','bindingSHA256'])&&same(n.request,q)&&
    typeof n.observationHostPath==='string'&&n.observationHostPath.toLowerCase()===c.observationHostPath.toLowerCase()&&
    n.observationHostSHA256===c.observationHostSHA256&&n.bindingSHA256===c.bindingSHA256);
   verifyPeer(n.before,c,entry.started,received);verifyPeer(n.after,c,entry.started,received);
   need(peerKeys.filter(k=>k!=='observedAtMs').every(k=>n.before[k]===n.after[k])&&s.expires_at_ms<=n.before.observedAtMs+maxAge);
   need(exact(d,['request','binding_sha256','service'])&&same(d.request,q)&&d.binding_sha256===p.accountBindingSHA256);
   const service=d.service;
   need(exact(service,serviceKeys)&&service.Origin===origin&&integer(service.ProcessId)&&service.ProcessId!==n.before.nativePID&&
    service.ProcessId!==n.before.callerChromePID&&pinKeys.every(k=>typeof service[k]==='string'&&service[k].toLowerCase()===p[k]));
   const serviceAt=utc(service.ObservedUtc);
   need(utc(service.ProcessCreatedUtc)<=serviceAt&&n.before.observedAtMs<=serviceAt&&serviceAt<=n.after.observedAtMs);
   await Promise.all([verifyBytes(b.native_record_utf8,s.native_record_sha256,n),verifyBytes(b.deployment_record_utf8,s.deployment_record_sha256,d)]);
   need(current(entry)&&(await getInstallation())?.installation_id===s.executor_id&&current(entry));
   entry.until=Math.min(entry.until,s.expires_at_ms);
   clearTimeout(entry.timer);entry.timer=setTimeout(()=>retire(entry),Math.max(0,entry.until-clock()));
   entry.bundle=b;
   return Object.freeze({original:Object.freeze({...s}),isCurrent:()=>current(entry)&&entry.bundle!==null});
  }
  function isCurrent(token,original){return current(active)&&active.token===token&&!!active.bundle&&same(original,active.bundle.source);}
  async function read(token){
   const entry=active;
   need(current(entry)&&entry.token===token);
   if(!entry.reading)entry.reading=capture(entry).catch(()=>{retire(entry);throw Error('ACCOUNT_OBSERVATION_UNCONFIRMED');});
   return entry.reading;
  }
  async function verifyOriginal(original,token){
   if(!isCurrent(token,original))return false;
   const b=active.bundle;
   try{
    await Promise.all([verifyBytes(b.native_record_utf8,original.native_record_sha256,b.native_record),verifyBytes(b.deployment_record_utf8,original.deployment_record_sha256,b.deployment_record)]);
    return (await getInstallation())?.installation_id===original.executor_id&&isCurrent(token,original);
   }catch{return false;}
  }
  function cancel(token){
   if(active?.token===token)retire(active);
  }
  return Object.freeze({open,read,isCurrent,verifyOriginal,cancel});
 }
 globalThis.FocurveAccountObservation=Object.freeze({create});
})();
