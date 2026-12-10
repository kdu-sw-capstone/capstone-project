import {InstagramGrayscaleSession} from '../../content/instagram-grayscale.mjs';
import {boundContext,freezeCopy} from '../../content/local-evidence.mjs';
// DRAFT_NOT_ADOPTED, inactive local assembly only. No entry, store, issuer or ACK.
const need=(v,c)=>{if(!v)throw Error(c);};
const strict=fn=>{try{const v=fn();if(v&&typeof v.then==='function')Promise.resolve(v).catch(()=>{});return v===true;}catch{return false;}};
export function createGrayscaleSession(document,options={}){
 const {feature_id,original,pair,verifyPairing,ledger,owner_binding_id,binding_id,ig06Reservation,
  authorizeNavigation,onObservation,onInvalidated,localLifetime}=options;
 need(feature_id==='IG-06','IG06_FACTORY_FEATURE_REQUIRED');
 need(document&&pair?.document===document&&pair.session&&typeof verifyPairing==='function','IG06_FACTORY_PAIR_REQUIRED');
 const session=pair.session,owner={owner_binding_id,binding_id},hooks={...ig06Reservation};
 for(const name of ['getGeneration','verifyContext','reserve','verifyReservation','canCleanup','verifyCompletion'])need(typeof hooks[name]==='function','IG06_FACTORY_HOOK_REQUIRED');
 const epoch=()=>{try{const value=hooks.getGeneration();if(value&&typeof value.then==='function')Promise.resolve(value).catch(()=>{});return Number.isSafeInteger(value)&&value>0?value:null;}catch{return null;}};
 const generation=epoch();need(generation!==null,'IG06_FACTORY_GENERATION_REQUIRED');
 const context=boundContext(hooks.context,owner,generation),savedOriginal=freezeCopy(original);
 // The supplied verifier qualifies the opaque original and exact local pair.
 // Structural context checks above do not authenticate an issued/native source.
 const expected=Object.freeze({feature_id:'IG-06',original:savedOriginal,context,session,document});
 const current=()=>document.defaultView?.document===document&&pair.document===document&&pair.session===session
  &&epoch()===generation&&strict(()=>verifyPairing(expected))&&epoch()===generation
  &&document.defaultView?.document===document&&pair.document===document&&pair.session===session;
 need(current(),'IG06_FACTORY_PAIR_UNCONFIRMED');
 const content=new InstagramGrayscaleSession(document,{ledger,owner_binding_id,binding_id,
  ig06Reservation:{...hooks,context},canObserve:current,authorizeNavigation,onObservation,onInvalidated,localLifetime});
 // No automatic start. A delayed start must requalify before acquiring resources.
 return Object.freeze({start(){need(current(),'IG06_FACTORY_PAIR_UNCONFIRMED');return content.start();},
  scan:()=>content.scan(),stop:()=>content.stop(),close:()=>content.close(),release:()=>content.release(),
  evidenceSnapshot:()=>content.evidenceSnapshot(),quiescenceSnapshot:()=>content.quiescenceSnapshot(),
  completeReservation:(identity,proof)=>content.completeReservation(identity,proof)});
}
