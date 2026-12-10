import {installDocumentCoordinator} from '../execution/document-coordinator.mjs';
import {A1Core} from './core.mjs';
export function installMemberWorker(env){const core=new A1Core(env,{shortsDocumentGate:true,documentRetirement:true,limitedProduct11:true,segmentedStorageProfile:env.segmentedStorageProfile??false,p1:true,d1b5:true,nd01:env.documentTransitionContract==='ND01_1',dp01:env.domTransitionContract==='DP01_1',nr01:env.nativeTransitionContract==='NR01_1'});
 const runtime=env.chrome.runtime;runtime.onMessage.addListener((m,s,reply)=>{
 if(m?.type==='D06_MEMBER_P1_ATTEST'){core.ready.then(()=>core.p1.receive(m,s)).then(reply,()=>reply({status:'REJECTED'}));return true;}
 if(m?.type==='D06_MEMBER_A1_STORAGE'){
  const composition=env.ig01StorageComposition;
  // No injection: retain the ordinary path, including its original arguments.
  if(composition===undefined){core.ready.then(()=>core.registry.handle(m,s)).then(reply,()=>reply(null));return true;}
  let request,sender;try{request=structuredClone(m);sender=structuredClone(s);}catch{reply(null);return true;}
  const handleStorage=composition?.handleStorage;
  core.ready.then(()=>{
   if(typeof handleStorage!=='function'||env.ig01StorageComposition!==composition||composition.handleStorage!==handleStorage)throw Error('IG01_COMPOSITION_UNCONFIRMED');
   const selected=handleStorage.call(composition,request,sender);
   // Only an immediate undefined is unclaimed. A claimed rejection/unknown
   // response never falls through to a second registry operation.
   if(selected===undefined)return core.registry.handle(request,sender);
   return Promise.resolve(selected).then(value=>{
    if(env.ig01StorageComposition!==composition||composition.handleStorage!==handleStorage)throw Error('IG01_COMPOSITION_CHANGED');
    return value;
   });
  }).then(reply,()=>reply(null));return true;}});
 if(env.experimentalDocumentCoordinator===true){
  core.documentCoordinator=installDocumentCoordinator(core,env.chrome,{excludedDocument:d=>globalThis.FocurveSafetyNavigation?.document(d),excludedTab:id=>globalThis.FocurveSafetyNavigation?.tab(id),onFailure:code=>console.error('FOCURVE_DOCUMENT_COORDINATOR_UNCONFIRMED',code)});
 }else{
 env.chrome.webNavigation.onBeforeNavigate.addListener(d=>{if(!globalThis.FocurveSafetyNavigation?.document(d))core.navigation(d).catch(()=>{});});
 env.chrome.webNavigation.onDOMContentLoaded.addListener(d=>{if(!globalThis.FocurveSafetyNavigation?.document(d))core.nativeDocumentReady(d);});
 env.chrome.webNavigation.onCommitted.addListener(d=>{if(!globalThis.FocurveSafetyNavigation?.document(d)&&d.frameId===0)core.requestCheck();});
 env.chrome.webNavigation.onHistoryStateUpdated.addListener(d=>{if(!globalThis.FocurveSafetyNavigation?.document(d))core.serial(()=>core.navigation(d,{sameUrlHistory:true})).catch(()=>{});});
 // Native COMPLETE is only a recheck signal, never document/authentication proof.
 env.chrome.tabs.onUpdated.addListener((tabId,change)=>{if(change.status==='complete'&&!globalThis.FocurveSafetyNavigation?.tab(tabId))core.requestCheck();});
 }
 env.chrome.alarms.onAlarm.addListener(a=>{if(a.name==='focurve-member-a1-check')core.requestCheck();});
 env.chrome.runtime.onStartup.addListener(()=>{core.startupObserved=true;core.profileStartup().catch(()=>{});});core.watchReady=true;
 return core;}
