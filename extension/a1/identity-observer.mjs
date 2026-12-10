// Offline candidate only. No product install, DOM writes, transport or policy authority.
import {shortsTargets} from '../content/shorts.mjs';
export function observeIdentity(document){
 const w=document.defaultView,token=crypto.randomUUID(),ids=new WeakMap(),baseline=new Map(),events=[];let seq=0,closed=false,incomplete=null;const maxNodes=2048,maxSamples=128;let firstSignal=null,subscriber=null,subscriptionUsed=false;
 function deliver(){const callback=subscriber;if(!callback||!firstSignal||closed)return;subscriber=null;try{const result=callback(firstSignal);Promise.resolve(result).catch(()=>{});}catch{}}
 function subscribeFirstExposure(target,callback){if(closed||target!==document||typeof callback!=='function'||subscriptionUsed)throw Error('SIGNAL_SUBSCRIPTION_INVALID');subscriptionUsed=true;subscriber=callback;deliver();return ()=>{subscriber=null;};}
 const id=e=>{if(!ids.has(e))ids.set(e,++seq);return ids.get(e);};
 const state=e=>({id:id(e),connected:e.isConnected,display:e.style.getPropertyValue('display'),priority:e.style.getPropertyPriority('display'),inert:e.inert===true,computedDisplay:w.getComputedStyle(e).display,computedVisibility:w.getComputedStyle(e).visibility});
 const restricted=s=>s.computedDisplay==='none'&&s.inert;
 const visible=s=>s.connected&&s.computedDisplay!=='none'&&!['hidden','collapse'].includes(s.computedVisibility);
 const targets=[...shortsTargets(document)];if(!targets.length||targets.length>maxNodes)incomplete='BASELINE_UNAVAILABLE';
 if(!incomplete)for(const e of targets){const s=state(e);baseline.set(e,s);if(!restricted(s))incomplete='BASELINE_NOT_FULLY_RESTRICTED';}
 function sample(kind){if(closed)return;if(events.length>=maxSamples){incomplete='SAMPLE_LIMIT';stop();return;}const current=[...shortsTargets(document)];if(current.length+baseline.size>maxNodes){incomplete='NODE_LIMIT';stop();return;}
  const currentSet=new Set(current),old=[...baseline].map(([e,b])=>({...state(e),baseline:b,currentTarget:currentSet.has(e)}));const unseen=current.filter(e=>!baseline.has(e)).map(state);
  const lost=old.filter(s=>visible(s)),fresh=unseen.filter(s=>visible(s));events.push({n:events.length,kind,wall:Date.now(),mono:w.performance.now(),old,unseen,classification:incomplete?'UNOBSERVABLE':lost.length&&fresh.length?'MIXED':lost.length?'BASELINE_OBJECT_VISIBLE':fresh.length?'NONBASELINE_OBJECT_VISIBLE':'NO_OBSERVED_EXPOSURE'});
  const observed=events.at(-1);if(!firstSignal&&['BASELINE_OBJECT_VISIBLE','NONBASELINE_OBJECT_VISIBLE','MIXED'].includes(observed.classification)){firstSignal=Object.freeze({document,kind:'FIRST_EXPOSURE',at:observed.wall,classification:observed.classification,observationToken:token,sampleIndex:observed.n,authorityGranted:false,meaning:'COMPUTED_DOM_CANDIDATE_ONLY_NOT_PAINT_OWNERSHIP_OR_PRODUCT_FAILURE'});deliver();}
 }
 const observer=new w.MutationObserver(()=>sample('MUTATION'));const event=e=>sample('EVENT_'+e.type);const names=['popstate','hashchange','pagehide','yt-navigate-start','yt-navigate-finish'];const installed=[];let navigation=null,navInstalled=false,observerDetached=false;
 const detach=()=>{if(!observerDetached)try{observer.disconnect();observerDetached=true;}catch{}for(let i=installed.length-1;i>=0;i--)try{w.removeEventListener(installed[i],event,true);installed.splice(i,1);}catch{}if(navInstalled)try{navigation.removeEventListener('currententrychange',event);navInstalled=false;}catch{}return !observerDetached||installed.length>0||navInstalled;};
 const setupFailure=error=>{closed=true;const cleanupPending=detach();if(cleanupPending){const failure=new Error('OBSERVATION_SETUP_CLEANUP_PENDING',{cause:error});failure.retryCleanup=stop;throw failure;}throw error;};
 try{observer.observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['style','inert','hidden','class','href','selected','aria-selected','aria-pressed']});for(const n of names){w.addEventListener(n,event,true);installed.push(n);}navigation=w.navigation;if(navigation){navigation.addEventListener('currententrychange',event);navInstalled=true;}}catch(error){setupFailure(error);}
 function stop(){closed=true;subscriber=null;const cleanupPending=detach();return {token,incomplete,cleanupPending,baselineCount:baseline.size,events,limits:'Object identity is local to this document/observer. Not ownership, original pre-effect attributes, actual paint, trusted receiver epoch or RELEASE causality. Document destruction/missed callback can be unobservable. No automatic cross-process binding.'};}
 try{sample('BASELINE');}catch(error){setupFailure(error);}return Object.freeze({sample:()=>sample('READ'),stop,subscribeFirstExposure});
}
