import {createGrayscaleSession} from '../integration/ig06/grayscale-session-factory.mjs';
import {freezeCopy,canonical} from './local-evidence.mjs';
// Inactive internal policy consumer only. No authenticated transport or issuer.
// The caller receives its original cleanup handle BEFORE any listener/start.
const need=(value,code)=>{if(!value)throw Error(code);};
export async function prepareIg06Grayscale(document,attachment,{admit,ledger,onObservation,onInvalidated,localLifetime}={}){
 need(typeof admit==='function','TRUSTED_IG06_ADMISSION_UNAVAILABLE');
 for(const callback of [onObservation,onInvalidated])need(callback===undefined||typeof callback==='function','INVALID_IG06_OBSERVER');
 const original=freezeCopy(attachment),content=original?.content;
 need(original?.format_version==='AMVP_FOCUS_ATTACHMENT_1'&&content?.kind==='CONTENT','FOCUS_ATTACHMENT_REQUIRED');
 need(Array.isArray(content.features)&&content.features.length>0
  &&['keyword','adult','blur'].every(key=>content[key]?.enabled===false),'IG06_ONLY_CONNECTION');
 const ids=new Set();
 for(const feature of content.features){
  need(feature&&typeof feature.feature_id==='string'&&typeof feature.enabled==='boolean'&&feature.required===true&&!ids.has(feature.feature_id),'INVALID_FEATURE_SET');
  ids.add(feature.feature_id);need(!feature.enabled||feature.feature_id==='IG-06','IG06_ONLY_CONNECTION');
 }
 need(content.features.some(feature=>feature.feature_id==='IG-06'&&feature.enabled),'IG06_DISABLED');
 const href=document?.location?.href,url=new URL(href);
 const sameDocument=()=>document.defaultView?.document===document&&document.defaultView.top===document.defaultView&&document.location.href===href;
 need(sameDocument()&&url.protocol==='https:'&&['instagram.com','www.instagram.com'].includes(url.hostname)&&!url.port&&!url.username&&!url.password,'IG06_DOCUMENT_REQUIRED');
 // Full issued/native/profile/currentness and durable pre-effect hooks are
 // external. Protected source storage alone never satisfies this admission.
 const admission=await admit(original,document);
 need(sameDocument()&&admission?.original===original&&admission.document===document
  &&admission.owner_binding_id===original.owner_binding_id&&typeof admission.verifyPairing==='function','IG06_ADMISSION_REJECTED');
 const verify=admission.verifyPairing,pair=admission.pair;
 const current=expected=>{
  if(!sameDocument()||admission.verifyPairing!==verify||admission.pair!==pair
   ||expected.document!==document||canonical(expected.original)!==canonical(original))return false;
  let result;try{result=verify(expected);if(result&&typeof result.then==='function')Promise.resolve(result).catch(()=>{});}catch{return false;}
  return result===true&&sameDocument()&&admission.verifyPairing===verify&&admission.pair===pair;
 };
 let callbackErrors=0,delivering=false,retired=false;
 const notify=callback=>value=>{
  if(!callback||delivering)return;
  delivering=true;
  try{const result=callback(structuredClone(value));if(result&&typeof result.then==='function')Promise.resolve(result).catch(()=>{callbackErrors++;});}
  catch{callbackErrors++;}finally{delivering=false;}
 };
 const session=createGrayscaleSession(document,{feature_id:'IG-06',original,pair,verifyPairing:current,
  ledger,owner_binding_id:original.owner_binding_id,binding_id:admission.binding_id,
  ig06Reservation:admission.ig06Reservation,onObservation:notify(onObservation),onInvalidated:notify(onInvalidated),localLifetime});
 return Object.freeze({original,
  start:()=>{need(!retired,'IG06_CONNECTION_RETIRED');return session.start();},
  scan:()=>retired?null:session.scan(),
  stop:()=>{retired=true;return session.stop();},close:()=>{retired=true;return session.close();},release:()=>{retired=true;return session.release();},
  evidenceSnapshot:()=>session.evidenceSnapshot(),quiescenceSnapshot:()=>{retired=true;return session.quiescenceSnapshot();},
  completeReservation:(identity,proof)=>session.completeReservation(identity,proof),
  inspect:()=>({local_only:true,native_verified:false,callback_error_count:callbackErrors,retired})});
}
