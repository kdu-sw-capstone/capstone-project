import {prepareExploreFromStoredAttachment} from './attachment-session-connection.mjs';
import {freezeCopy,canonical} from '../../content/local-evidence.mjs';
import {BRIDGE,request,rootKey,same,strict,need,result} from './bridge-protocol-draft.mjs';
// Inactive document-realm library. No onMessage registration, bootstrap or host widening.
export class Ig03DocumentBridgeDraft {
 #closed=false;#epoch=1;#tail=Promise.resolve();#requests=new Map();#roots=new Map();
 constructor(document,{source={},resolveLocal,maxRequests=128}={}){need(document?.defaultView?.document===document&&typeof resolveLocal==='function','IG03_BRIDGE_LOCAL_DOCUMENT_REQUIRED');need(Number.isSafeInteger(maxRequests)&&maxRequests>0&&maxRequests<=128,'IG03_BRIDGE_LIMIT');Object.defineProperty(this,'document',{value:document});this.source={...source};this.resolveLocal=resolveLocal;this.maxRequests=maxRequests;}
 retire(reason='LIFETIME_CHANGED'){this.#closed=true;this.#epoch++;for(const root of this.#roots.values())try{root.handle?.close();}catch{root.cleanup_unknown=true;}return {local_only:true,future_dispatch_closed:true,cleanup_pending:this.#roots.size>0,reason};}
 qualify(r,sender){const cleanup=r.action==='RELEASE_LOCAL'||r.action==='QUERY_LOCAL'&&this.#closed,epoch=this.#epoch;
  need(strict(()=>this.source.verifyIncomingSync?.(r,sender)),'IG03_BRIDGE_SENDER_UNSUPPLIED');
  need((!this.#closed||cleanup)&&this.document.defaultView?.document===this.document,'IG03_BRIDGE_LOCAL_RETIRED');
  need(strict(()=>cleanup?this.source.verifyCleanupSync?.(r,sender):this.source.isCurrentSync?.(r,sender)),'IG03_BRIDGE_LOCAL_CURRENT');
  need(epoch===this.#epoch&&(!this.#closed||cleanup)&&this.document.defaultView?.document===this.document,'IG03_BRIDGE_LOCAL_RETIRED');return epoch;
 }
 handle(value,senderValue){if(value?.contract!==BRIDGE)return undefined;let r,sender,epoch;try{r=request(value);sender=freezeCopy(senderValue);epoch=this.qualify(r,sender);}catch(e){return Promise.reject(e);}
  const fingerprint=canonical(r),old=this.#requests.get(r.request_id);if(old){if(old.fingerprint!==fingerprint)return Promise.reject(Error('IG03_BRIDGE_REPLAY_CONFLICT'));return old.promise;}
  if(this.#requests.size>=this.maxRequests)return Promise.reject(Error('IG03_BRIDGE_CAPACITY'));
  const work=this.#tail.then(()=>this.perform(r,sender,epoch));this.#tail=work.catch(()=>{});this.#requests.set(r.request_id,{fingerprint,promise:work});return work;
 }
 async perform(r,sender,receivedEpoch){let root;try{
  need(receivedEpoch===this.#epoch,'IG03_BRIDGE_LOCAL_RETIRED');this.qualify(r,sender);
  // Must represent a genuine protected/one-use delivery claim, never sender identity alone.
  need(strict(()=>this.source.admitRequestSync?.(r,sender)),'IG03_BRIDGE_REPLAY_UNCONFIRMED');this.qualify(r,sender);
  const key=rootKey(r);
  if(r.action==='PREPARE'){
   need(![...this.#roots.values()].some(x=>x.request.scope.binding_id===r.scope.binding_id),'IG03_BRIDGE_BINDING_RETAINED');
   const local=await this.resolveLocal(r,this.document);this.qualify(r,sender);need(receivedEpoch===this.#epoch,'IG03_BRIDGE_LOCAL_RETIRED');
   need(local?.options?.document===this.document&&local.options.pair?.document===this.document&&local.options.pair.session,'IG03_BRIDGE_PAIR_UNSUPPLIED');
   const c=local.options.provider.capture(local.token);need(same(c.context,{scope:r.scope,operation_id:r.operation_id,semantic_sha256:r.semantic_sha256}),'IG03_BRIDGE_ISSUED_CONTEXT');
   root={request:r,local,handle:null,cleanup_unknown:false};this.#roots.set(key,root);
   root.handle=await prepareExploreFromStoredAttachment(local.token,local.options);
   this.qualify(r,sender);need(receivedEpoch===this.#epoch,'IG03_BRIDGE_LOCAL_RETIRED');return result(r,'LOCAL_RESULT',{prepared:true});
  }
  root=this.#roots.get(key);need(root?.handle,'IG03_BRIDGE_PREPARED_HANDLE_REQUIRED');this.qualify(r,sender);
  let value;if(r.action==='APPLY_LOCAL')value=root.handle.start();else if(r.action==='RELEASE_LOCAL')value=root.handle.release();else value=await root.handle.evidenceSnapshot();
  this.qualify(r,sender);need(receivedEpoch===this.#epoch,'IG03_BRIDGE_LOCAL_RETIRED');return result(r,'LOCAL_RESULT',value);
 }catch(error){if(root?.handle)try{root.handle.close();}catch{root.cleanup_unknown=true;}
  const code=/^[A-Z][A-Z0-9_]{0,63}$/.test(error?.message??'')?error.message:'IG03_BRIDGE_UNCONFIRMED';return result(r,'UNCONFIRMED',null,code);
 }}
}
