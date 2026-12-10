import {BlurSession} from './blur-session.mjs';
import {LocalBlurClassifier} from './blur-classifier.mjs';
const base=()=>({local_only:true,native_verified:false,core_connected:false});
// Private CONTENT.blur consumer. Caller owns a verified packaged classifier and
// must authenticate frozen scope/reserve BEFORE canApply returns strict true.
// No model download/load, authority issuance, wire dispatch or Server ACK here.
export function createBlurContentAdapter(document,content,options={}){
 const policy=structuredClone(content?.blur),keys=['enabled','sensitivity','model_profile_id','profile_sha256','scope'];
 if(content?.kind!=='CONTENT'||!policy||Object.keys(policy).length!==keys.length||keys.some(k=>!Object.hasOwn(policy,k))
  ||typeof policy.enabled!=='boolean'||policy.sensitivity!=='HIGH'||policy.scope!=='FOCUS_FROZEN'
  ||policy.enabled&&(typeof policy.model_profile_id!=='string'||!policy.model_profile_id||!/^[a-f0-9]{64}$/.test(policy.profile_sha256)))throw Error('INVALID_BLUR_POLICY');
 const classifier=options.classifier,canApply=typeof options.canApply==='function'?options.canApply:()=>false;
 let session,started=false;
 return Object.freeze({
  start(){
   if(started)throw Error('BLUR_ALREADY_STARTED');
   if(!policy.enabled){started=true;return {...base(),status:'DISABLED',cleanup_pending:false};}
   let current;try{current=canApply();if(current&&typeof current.then==='function')Promise.resolve(current).catch(()=>{});}catch{}
   if(current!==true)throw Error('BLUR_AUTHORITY_UNCONFIRMED');
   if(!(classifier instanceof LocalBlurClassifier))throw Error('LOCAL_CLASSIFIER_REQUIRED');
   const model=classifier.inspect(),profile=classifier.profileSnapshot();
   if(model.ready!==true||profile.id!==policy.model_profile_id||profile.sha256!==policy.profile_sha256||profile.level!==policy.sensitivity)throw Error('BLUR_MODEL_PROFILE_UNCONFIRMED');
   // Keep the exact instance for pending decode/kernel work and cleanup retries.
   session=new BlurSession(document,{profile:{id:policy.model_profile_id,sha256:policy.profile_sha256,level:policy.sensitivity},
    canApply,classify:(canvas,args)=>classifier.classify(canvas,args),selectImage:options.selectImage,
    canAnalyze:options.canAnalyze,timeoutMs:options.timeoutMs,maxTargets:options.maxTargets});
   started=true;return session.start();
  },
  inspect:()=>session?.inspect()??{...base(),active:false,cleanup_pending:false,status:policy.enabled?'NOT_STARTED':'DISABLED'},
  inspectImage:image=>session?.inspectImage(image)??{status:'NOT_TARGETED',revealed:false,stale:false},
  scan:()=>session?.scan(),retry:()=>session?.retry(),invalidate:()=>session?.invalidate(),
  release:()=>session?.release()??{...base(),restored:true,cleanup_pending:false},
  // Borrowed model lifetime belongs to its owner, not an individual DOM session.
 });
}
