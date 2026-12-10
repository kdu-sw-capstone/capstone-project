/* Product-only native handshake. No AI observer, storage or service control. */
(function(root){
 'use strict';
 function create(env){
  let busy=false;
  function inspect(){
   const c=env.config;
   if(!c||c.contract!=='FOCURVE_NATIVE_LINK_CONFIG_1'||!/^[a-f0-9]{32}$/.test(c.installationId??'')||c.extensionId!==env.extensionId||c.host!=='com.focurve.install_'+c.installationId||!Number.isFinite(Date.parse(c.notAfterUTC)))return {state:'CONFIGURATION_REQUIRED',canConnect:false};
   return Date.parse(c.notAfterUTC)<=env.now()?{state:'SCOPE_EXPIRED',canConnect:false}:{state:'AVAILABLE',canConnect:true};
  }
  async function connect(){
   if(busy)throw Error('NATIVE_LINK_BUSY');
   const c=env.config,check=inspect();
   if(!check.canConnect)throw Error(check.state==='SCOPE_EXPIRED'?'NATIVE_LINK_SCOPE_EXPIRED':'NATIVE_LINK_CONFIGURATION_REQUIRED');
   busy=true;let timer;
   try{
    const nonce=env.nonce();if(!/^[a-f0-9]{32}$/.test(nonce))throw Error('NATIVE_NONCE_INVALID');
    const request={contract:'FOCURVE_NATIVE_LINK_1',operation:'HELLO',installationId:c.installationId,extensionId:c.extensionId,nonce};
    const result=await Promise.race([env.send(c.host,request),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('NATIVE_LINK_TIMEOUT')),env.timeoutMs??8000);})]);
    if(env.now()>=Date.parse(c.notAfterUTC)||result?.contract!==request.contract||result?.state!=='CONNECTED'||result?.nonce!==nonce||result?.installationId!==c.installationId||result?.extensionId!==c.extensionId||result?.capability!=='LINK_ONLY_NO_SERVICE_CONTROL')throw Error('NATIVE_REPLY_UNCONFIRMED');
    return {state:'CONNECTED',servicesReady:false};
   }finally{clearTimeout(timer);busy=false;}
  }
  return Object.freeze({connect,inspect});
 }
 const configFields=['contract','installationId','extensionId','host','userSid','chromeExecutable','chromeSHA256','notAfterUTC','observationHostPath','observationHostSHA256','bindingSHA256'];
 const replyFields=['contract','installationId','extensionId','origin','userSid','nativePID','callerChromePID','callerChromeCreatedMs','chromeExecutable','chromeSHA256','observedAtMs','profileIdentity','ownsBrowser','ownsProfile','ownsService','executionAuthorized','nonce','capability','observationHostPath','observationHostSHA256','bindingSHA256'];
 function exactFields(value,fields){
  return value!==null&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===fields.length&&fields.every(field=>Object.hasOwn(value,field));
 }
 function windowsFile(value,name){
  return typeof value==='string'&&/^[a-z]:\\/i.test(value)&&!/[\/\x00-\x1f]/.test(value)&&
   value.slice(3).split('\\').every(part=>part&&!/[<>:"|?*]/.test(part)&&!/[. ]$/.test(part))&&
   value.toLowerCase().endsWith('\\'+name);
 }
 function createObservation(env){
  const c=Object.freeze({...env.config});
  const expiry=Date.parse(c.notAfterUTC),timeoutMs=8000;
  let busy=false;
  function inspect(){
   if(!exactFields(c,configFields)||c.contract!=='FOCURVE_EXISTING_BROWSER_OBSERVATION_CONFIG_1'||
      !/^[a-f0-9]{32}$/.test(c.installationId)||!/^[a-p]{32}$/.test(c.extensionId)||c.extensionId!==env.extensionId||
      c.host!=='com.focurve.observe_'+c.installationId||!/^S-1-[0-9]+(?:-[0-9]+)+$/.test(c.userSid)||
      !windowsFile(c.chromeExecutable,'chrome.exe')||!windowsFile(c.observationHostPath,'focurve.observe.exe')||
      ![c.chromeSHA256,c.observationHostSHA256,c.bindingSHA256].every(hash=>typeof hash==='string'&&/^[a-f0-9]{64}$/.test(hash))||
      typeof c.notAfterUTC!=='string'||!/(?:Z|[+-]\d\d:\d\d)$/.test(c.notAfterUTC)||!Number.isFinite(expiry))return {state:'CONFIGURATION_REQUIRED',canConnect:false};
   return env.now()>=expiry?{state:'SCOPE_EXPIRED',canConnect:false}:{state:'AVAILABLE',canConnect:true};
  }
  async function observe(){
   if(busy)throw Error('NATIVE_LINK_BUSY');
   const check=inspect();
   if(!check.canConnect)throw Error(check.state==='SCOPE_EXPIRED'?'NATIVE_LINK_SCOPE_EXPIRED':'NATIVE_LINK_CONFIGURATION_REQUIRED');
   busy=true;let timer;
   try{
    const started=env.now(),nonce=env.nonce();
    if(!/^[a-f0-9]{32}$/.test(nonce))throw Error('NATIVE_NONCE_INVALID');
    const request={contract:'FOCURVE_NATIVE_LINK_1',operation:'HELLO',installationId:c.installationId,extensionId:c.extensionId,nonce};
    const r=await Promise.race([env.send(c.host,request),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('NATIVE_LINK_TIMEOUT')),timeoutMs);})]);
    const finished=env.now();
    if(!exactFields(r,replyFields)||r.contract!=='FOCURVE_EXISTING_BROWSER_OBSERVATION_DRAFT_1'||
       r.capability!=='OBSERVATION_ONLY_NO_EXECUTION'||r.profileIdentity!=='UNPROVEN'||
       [r.ownsBrowser,r.ownsProfile,r.ownsService,r.executionAuthorized].some(value=>value!==false)||
       r.nonce!==nonce||r.origin!=='chrome-extension://'+c.extensionId+'/'||
       !['installationId','extensionId','userSid','chromeSHA256','observationHostSHA256','bindingSHA256'].every(key=>r[key]===c[key])||
       !['chromeExecutable','observationHostPath'].every(key=>typeof r[key]==='string'&&r[key].toLowerCase()===c[key].toLowerCase())||
       ![r.nativePID,r.callerChromePID,r.callerChromeCreatedMs,r.observedAtMs].every(value=>Number.isSafeInteger(value)&&value>0)||
       r.nativePID===r.callerChromePID||r.callerChromeCreatedMs>r.observedAtMs||r.observedAtMs<started||
       r.observedAtMs>finished||finished>=expiry||finished-started>timeoutMs)throw Error('NATIVE_REPLY_UNCONFIRMED');
    return {state:'OBSERVED',servicesReady:false,executionAuthorized:false};
   }finally{clearTimeout(timer);busy=false;}
  }
  return Object.freeze({inspect,observe});
 }
 const api=Object.freeze({create,createObservation});if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.FocurveNativeLink=api;
})(typeof globalThis!=='undefined'?globalThis:this);
