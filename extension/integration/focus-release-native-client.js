// Internal Worker client. The installation publishes its immutable host binding.
(() => {
 'use strict';
 const contract='FOCURVE_FOCUS_RELEASE_OBSERVATION_1';
 const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
 const immutable=name=>{
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,name);
  if(descriptor?.configurable===false&&descriptor.writable===false&&Object.isFrozen(descriptor.value))
   return descriptor.value;
 };
 const valid=binding=>Object.isFrozen(binding)&&binding?.extensionId===chrome.runtime.id&&
  uuid.test(binding.executorId)&&/^com\.focurve\.focus_expiry_[a-f0-9]{32}$/.test(binding.host);
 const legacy=immutable('FocurveExpiredFocusNativeBinding');
 const installed=immutable('FocurveExpiredFocusNativeBindings');
 const bindings=new Map();
 const executorsByHost=new Map();
 const entries=Array.isArray(installed)?installed:[];
 for(const binding of valid(legacy)?[legacy,...entries]:entries){
  if(!valid(binding))return;
  const existing=bindings.get(binding.executorId);
  const hostExecutor=executorsByHost.get(binding.host);
  if(existing&&existing.host!==binding.host)return;
  if(hostExecutor&&hostExecutor!==binding.executorId)return;
  bindings.set(binding.executorId,binding);
  executorsByHost.set(binding.host,binding.executorId);
 }
 if(!bindings.size)return;
 async function send(action,{owner,release,pending}){
  const binding=bindings.get(owner?.executor_id);
  if(!binding||release?.executor_id!==binding.executorId||
     owner?.session_id!==release.session_id||!uuid.test(release.session_id)||
     !uuid.test(release.recovery_operation_id))return false;
  const dnr=chrome.declarativeNetRequest;
  const [session,dynamic]=await Promise.all([dnr.getSessionRules(),dnr.getDynamicRules()]);
  const request={contract,action,owner,release,rules:{session,dynamic},...(action==='PUBLISH'?{pending}:{})};
  return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('FOCUS_RELEASE_NATIVE_TIMEOUT')),15000);
   try {
    chrome.runtime.sendNativeMessage(binding.host,request,response=>{
     clearTimeout(timer);
     if(chrome.runtime.lastError){reject(Error('FOCUS_RELEASE_NATIVE_UNAVAILABLE'));return;}
     resolve(response?.contract===contract&&response.action===action&&response.confirmed===true&&
       response.operation_id===release.recovery_operation_id);
    });
   } catch(error){clearTimeout(timer);reject(error);}
  });
 }
 Object.defineProperty(globalThis,'FocurveExpiredFocusReleaseObserver',{
  value:Object.freeze({hasBinding:executorId=>bindings.has(executorId),
   begin:request=>send('BEGIN',request),publish:request=>send('PUBLISH',request)}),
  configurable:false,writable:false
 });
})();
