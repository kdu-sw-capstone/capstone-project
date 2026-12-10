import {FocusAttachmentIntake} from '../rc2/focus-attachment-intake.mjs';
import {Ig03ConcealReservationProvider} from './conceal-reservation-provider.mjs';
import {createExploreSession} from './explore-session-factory.mjs';
import {freezeCopy,canonical} from '../../content/local-evidence.mjs';
const need=(v,c)=>{if(!v)throw Error(c);},same=(a,b)=>canonical(a)===canonical(b);
const strict=fn=>{try{const v=fn();if(v&&typeof v.then==='function')Promise.resolve(v).catch(()=>{});return v===true;}catch{return false;}};
// Inactive DRAFT caller assembly, not authenticated Worker transport or issuance.
// CaptureAttachment remains the existing upstream producer. Never fetch/backfill
// a missing source here: consume the exact stored original only, without auto-start.
export async function prepareExploreFromStoredAttachment(t,{intake,provider,request,requestId,expected,
 document,pair,original,verifyPairing,ledger,onObservation,onInvalidated,authorizeNavigation,localLifetime}={}){
 need(intake instanceof FocusAttachmentIntake&&provider instanceof Ig03ConcealReservationProvider,'IG03_CONNECTION_DEPENDENCIES');
 need(pair?.document===document&&pair.session&&typeof verifyPairing==='function','IG03_CONNECTION_PAIR_REQUIRED');
 const fixedPair=Object.freeze({document:pair.document,session:pair.session});
 const pairCurrent=()=>pair.document===fixedPair.document&&pair.session===fixedPair.session&&document.defaultView?.document===document;
 need(pairCurrent(),'IG03_ATTACHMENT_PAIR_CHANGED');
 const savedRequest=freezeCopy(request),savedExpected=freezeCopy(expected),savedOriginal=freezeCopy(original);
 const captured=intake.capture(t);if(captured&&typeof captured.then==='function'){Promise.resolve(captured).catch(()=>{});throw Error('IG03_ATTACHMENT_CAPTURE_ASYNC');}
 const sourceContext=freezeCopy(captured);intake.check(t,sourceContext);
 const record=freezeCopy(await intake.readStoredAttachment(t,savedRequest,requestId,savedExpected));intake.check(t,sourceContext);need(pairCurrent(),'IG03_ATTACHMENT_PAIR_CHANGED');
 const selected=record.original.content?.features?.filter(f=>f.feature_id==='IG-03');
 need(record.version===2&&selected?.length===1&&selected[0].enabled===true&&selected[0].required===true,'IG03_FROZEN_SELECTION_REQUIRED');
 const source=provider.capture(t),scope=source.context.scope;
 need(same(source.original,savedOriginal)&&scope.owner_binding_id===record.original.owner_binding_id&&scope.executor_id===record.original.executor_id
  &&same(scope.focus_ref,record.original.focus_ref),'IG03_ATTACHMENT_ISSUED_SCOPE');
 // Source policy is not an effect grant. Actual issued/pair verifier must bind
 // this exact attachment original/hash and original operation to the local pair.
 const qualify=e=>{try{if(!pairCurrent())return false;intake.check(t,sourceContext);provider.current(t,provider.binding(t));
  const allowed=strict(()=>verifyPairing(e,record));intake.check(t,sourceContext);provider.current(t,provider.binding(t));return allowed&&pairCurrent();
 }catch{return false;}};
 const hooks=await provider.attach(t,savedOriginal,fixedPair);intake.check(t,sourceContext);need(pairCurrent(),'IG03_ATTACHMENT_PAIR_CHANGED');
 need(same(hooks.context,source.context),'IG03_ATTACHMENT_CONTEXT_CHANGED');
 const handle=createExploreSession(document,{feature_id:'IG-03',original:savedOriginal,pair:fixedPair,verifyPairing:qualify,ledger,
  owner_binding_id:scope.owner_binding_id,binding_id:scope.binding_id,ig03Reservation:hooks,
  onObservation,onInvalidated,authorizeNavigation,localLifetime});
 need(pairCurrent(),'IG03_ATTACHMENT_PAIR_CHANGED');
 return handle;
}
