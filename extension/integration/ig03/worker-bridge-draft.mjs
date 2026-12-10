import {IG04ProviderStore} from '../../src/ig04-provider-store.js';
import {freezeCopy,localDigest} from '../../content/local-evidence.mjs';
import {request,same,strict,need,targetMatches,resultMatches} from './bridge-protocol-draft.mjs';
// Inactive library: no runtime listener/sendMessage implementation or authority.
export class Ig03WorkerBridgeDraft {
 #retired=false;
 constructor({store,source={},transport={}}={}){need(store instanceof IG04ProviderStore,'IG03_BRIDGE_STORE_REQUIRED');this.store=store;this.source={...source};this.transport={...transport};}
 retire(){this.#retired=true;}
 allowed(r,target){const cleanup=r.action==='RELEASE_LOCAL'||r.action==='QUERY_LOCAL'&&this.#retired;
  need(targetMatches(r,target)&&(!this.#retired||cleanup),'IG03_BRIDGE_TARGET_CURRENT');
  need(strict(()=>cleanup?this.source.verifyCleanupSync?.(r,target):this.source.isCurrentSync?.(r,target)),'IG03_BRIDGE_TARGET_CURRENT');
  need(!this.#retired||cleanup,'IG03_BRIDGE_TARGET_CURRENT');return cleanup;}
 async dispatch(value,targetValue){const r=request(value),target=freezeCopy(targetValue);need(typeof this.transport.send==='function','IG03_BRIDGE_TRANSPORT_REQUIRED');this.allowed(r,target);
  const fingerprint=await localDigest({request:r,target}),key='amvp:draft:ig03-bridge:'+r.request_id;
  const row=await this.store.atomic('ig03BridgeDraft:dispatch',{key,request:r,target,purpose:'IG03_BRIDGE_LOCAL_DRAFT'},(rows,md)=>{
   const cleanup=this.allowed(r,target);need(strict(()=>this.source.verifyIssuedSync?.(r,target,rows,{cleanup})),'IG03_BRIDGE_ISSUED_UNSUPPLIED');this.allowed(r,target);
   const old=rows.find(x=>x.key===key);if(old){need(old.fingerprint===fingerprint&&same(old.request,r)&&same(old.target,target),'IG03_BRIDGE_REQUEST_CONFLICT');need(old.phase==='RESULT_STORED'&&old.reply,'IG03_BRIDGE_OUTCOME_UNCONFIRMED');return old;}
   const saved={key,contract:'IG03_BRIDGE_DUTY_DRAFT_1',request:r,target,fingerprint,phase:'DISPATCHING',cleanup_pending:true,reply:null,reply_sender:null};md.add(saved);return saved;
  });this.allowed(r,target);
  if(row.phase==='RESULT_STORED'){need(resultMatches(r,row.reply)&&strict(()=>this.source.verifyResultSync?.(r,target,row.reply,row.reply_sender)),'IG03_BRIDGE_RESULT_UNCONFIRMED');this.allowed(r,target);return freezeCopy(row.reply);}
  const delivery=await this.transport.send(r,target),reply=freezeCopy(delivery?.reply),sender=freezeCopy(delivery?.sender);this.allowed(r,target);
  need(resultMatches(r,reply)&&strict(()=>this.source.verifyResultSync?.(r,target,reply,sender)),'IG03_BRIDGE_RESULT_UNCONFIRMED');this.allowed(r,target);
  const committed=await this.store.atomic('ig03BridgeDraft:result',{key,request:r,target,reply,purpose:'IG03_BRIDGE_LOCAL_DRAFT'},(rows,md)=>{
   this.allowed(r,target);need(strict(()=>this.source.verifyResultSync?.(r,target,reply,sender)),'IG03_BRIDGE_RESULT_UNCONFIRMED');this.allowed(r,target);
   const current=rows.find(x=>x.key===key);need(current&&same(current,row),'IG03_BRIDGE_DUTY_CHANGED');current.reply=reply;current.reply_sender=sender;current.phase='RESULT_STORED';md.put(current);return current;
  });this.allowed(r,target);return freezeCopy(committed.reply);
 }
 async readDuty(value){const r=request(value),key='amvp:draft:ig03-bridge:'+r.request_id;return this.store.atomic('ig03BridgeDraft:read',{key,request:r,purpose:'IG03_BRIDGE_LOCAL_DRAFT'},(rows)=>{
  need(strict(()=>this.source.canReadDutySync?.(r,rows)),'IG03_BRIDGE_READ_UNSUPPLIED');const row=rows.find(x=>x.key===key);need(row&&same(row.request,r),'IG03_BRIDGE_DUTY_UNAVAILABLE');return row;
 });}
}
