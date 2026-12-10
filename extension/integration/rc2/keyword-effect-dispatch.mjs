import {FocusAttachmentIntake} from './focus-attachment-intake.mjs';
import {canonical,digest} from '../../a1/contract.mjs';
const copy=structuredClone,same=(a,b)=>canonical(a)===canonical(b),need=(x,c)=>{if(!x)throw Error(c);};
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const strict=x=>{if(x&&typeof x.then==='function')Promise.resolve(x).catch(()=>{});return x===true;};
const freeze=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x);}return x;};
const controllerOwners=new WeakMap();

/** Trusted LOCAL composition of already accepted Content authority inputs.
 * No authority is issued: the upstream keyword-qualified canApply/navigation
 * providers AND the existing store's purpose-specific guard must authorize.
 * Missing sources deny. A SourceIntake record is never an effect grant.
 * This is not authenticated Worker IPC, Native attestation or C5 remote revoke.
 * Observations retain local_only/native_verified flags; they are NOT RPT evidence.
 */
export class KeywordEffectDispatch {
 #live=new Map();#authority;#controller;
 constructor({intake,controller,authority={},capture=()=>null,isCurrent=()=>false,now=Date.now}={}){
  need(intake instanceof FocusAttachmentIntake&&typeof controller?.startAdditionalKeyword==='function','KEYWORD_DISPATCH_DEPENDENCIES');
  this.intake=intake;this.provider=intake.providerStore;this.#controller=controller;
  // Consume existing authority callbacks; never manufacture a true provider.
  this.#authority={...authority};Object.assign(this,{capture,isCurrent,now});
 }
 context(t){const c=freeze(copy(this.capture(t)));need(c&&typeof c==='object'&&!Array.isArray(c)&&Number.isSafeInteger(c.deadline),'KEYWORD_CONTEXT_UNCONFIRMED');this.current(t,c);return c;}
 current(t,c){need(Number.isSafeInteger(this.now())&&this.now()<c.deadline&&same(this.capture(t),c)&&strict(this.isCurrent(t,copy(c))),'KEYWORD_CONTEXT_UNCONFIRMED');}
 permission(t,c){try{this.current(t,c);return strict(this.#authority.canApply?.());}catch{return false;}}
 ready(){need(typeof this.#controller.releaseAdditionalKeyword==='function','KEYWORD_SCOPED_CLEANUP_REQUIRED');}
 key(id){need(uuid(id),'KEYWORD_OBLIGATION_ID_INVALID');return 'amvp:keyword-obligation:'+id;}
 transaction(action,t,c,id,work,{cleanup=false,sourceContext=null}={}){
  const key=this.key(id);
  return this.provider.atomic('keywordEffect:'+action,{key,context:c,owner_binding_id:this.#authority.owner_binding_id,binding_id:this.#authority.binding_id},(rows,md)=>{
   // This guard is a distinct keyword storage action, not an alias for a P4 or
   // Shorts grant. Real source/guard composition is still REQUIRED and absent.
   const row=rows.find(r=>r.key===key)??null;
   if(!cleanup){
    this.current(t,c);const sc=sourceContext??row?.input.sourceContext;
    this.intake.check(t,sc);this.provider.authority(rows,sc.authorityId,sc.token);
   }
   return work(row,rows,md,key);
  });
 }
 async prepare(t,id,sourceRequest,sourceRequestId,sourceExpected){
  this.ready();const request=freeze(copy(sourceRequest)),expected=freeze(copy(sourceExpected)),c=this.context(t),sourceContext=freeze(copy(this.intake.capture(t)));
  need(this.permission(t,c),'KEYWORD_EFFECT_AUTHORITY_UNAVAILABLE');
  const source=freeze(copy(await this.intake.readStoredAttachment(t,request,sourceRequestId,expected)));this.current(t,c);
  need(uuid(this.#authority.binding_id)&&this.#authority.owner_binding_id===source.original.owner_binding_id,'KEYWORD_EFFECT_SCOPE_MISMATCH');
  this.intake.check(t,sourceContext);
  const input=freeze({source,sourceContext,sourceRequest:request,sourceRequestId,sourceExpected:expected,context:c,
   owner_binding_id:this.#authority.owner_binding_id,binding_id:this.#authority.binding_id});
  const row=await this.transaction('prepare',t,c,id,(old,rows,md,key)=>{
   need(rows.some(r=>same(r,source)),'KEYWORD_SOURCE_CHANGED');need(this.permission(t,c),'KEYWORD_EFFECT_AUTHORITY_UNAVAILABLE');
   if(old){need(same(old.input,input),'KEYWORD_OBLIGATION_CONFLICT');return old;}
   const row={key,version:1,input,phase:'PREPARED',cleanup_pending:true,observations:[]};md.add(row);return row;
  },{sourceContext});this.current(t,c);return freeze(copy(row));
 }
 async dispatch(t,id){
  this.ready();const c=this.context(t);
  const prepared=await this.read(t,id);
  const verified=await this.intake.readStoredAttachment(t,prepared.input.sourceRequest,prepared.input.sourceRequestId,prepared.input.sourceExpected);
  need(same(verified,prepared.input.source),'KEYWORD_SOURCE_CHANGED');this.current(t,c);
  const row=await this.transaction('begin',t,c,id,(row,rows,md)=>{
   need(row&&row.phase==='PREPARED'&&same(row.input.context,c),'KEYWORD_DISPATCH_REPLAY_OR_SCOPE');
   need(row.input.binding_id===this.#authority.binding_id&&row.input.owner_binding_id===this.#authority.owner_binding_id&&rows.some(r=>same(r,row.input.source)),'KEYWORD_SOURCE_CHANGED');
   need(!controllerOwners.has(this.#controller)&&this.permission(t,c),'KEYWORD_EFFECT_AUTHORITY_UNAVAILABLE');
   row.phase='DISPATCHING';row.version++;md.put(row);return row;
  });
  // A lost commit reply never reaches this point. DISPATCHING is deliberately
  // not replayable after restart; the durable cleanup obligation remains.
  this.current(t,c);need(this.permission(t,c),'KEYWORD_EFFECT_AUTHORITY_UNAVAILABLE');
  need(!controllerOwners.has(this.#controller),'KEYWORD_CONTROLLER_ALREADY_BOUND');
  const live={t,c,id,input:row.input,armed:true,handle:null,result:null,release:null,releaseAttempt:0,releaseRecorded:false};this.#live.set(id,live);controllerOwners.set(this.#controller,live);
  const allowed=()=>{try{this.intake.check(t,live.input.sourceContext);return live.armed&&this.#live.get(id)===live&&controllerOwners.get(this.#controller)===live&&this.permission(t,c);}catch{return false;}};
  const authority={ledger:this.#authority.ledger,owner_binding_id:this.#authority.owner_binding_id,binding_id:this.#authority.binding_id,
   canApply:allowed,authorizeNavigation:change=>allowed()&&strict(this.#authority.authorizeNavigation?.(change))};
  let result;
  try{
   // No await between final current/permission checks and the existing consumer.
   this.current(t,c);need(allowed(),'KEYWORD_EFFECT_AUTHORITY_UNAVAILABLE');
   result=this.#controller.startAdditionalKeyword(row.input.source.original.content,authority);
   if(result&&typeof result.then==='function'){Promise.resolve(result).catch(()=>{});throw Error('KEYWORD_ASYNC_DISPATCH_UNSUPPORTED');}
  }catch(error){live.handle=this.#controller.additionalKeyword??null;live.armed=false;throw error;}
  live.handle=this.#controller.additionalKeyword??null;live.result=freeze(copy(result));
  await this.#record(t,id,'RESULT',live.result,live);this.current(t,c);return freeze(copy(live.result));
 }
 async #record(t,id,kind,original,live,attempt=0){
  need(this.#live.get(id)===live&&live.t===t,'KEYWORD_OBSERVATION_BINDING_UNAVAILABLE');
  const observation=freeze({kind,attempt,original:copy(original)}),sha256=await digest(observation);
  return this.transaction('observe'+kind,t,live.c,id,(row,_rows,md)=>{
   need(row&&same(row.input,live.input),'KEYWORD_OBLIGATION_CONFLICT');
   const old=row.observations.find(o=>o.observation.kind===kind&&o.observation.attempt===attempt);
   if(old){need(old.sha256===sha256&&same(old.observation,observation),'KEYWORD_OBSERVATION_CONFLICT');return old;}
   const entry={observation,sha256,report_status:'UNMAPPED_LOCAL_ONLY'};row.observations.push(entry);row.version++;
   // Neither local success nor a hash closes the cleanup obligation.
   row.phase=kind==='RELEASE'?'RELEASE_OBSERVED_UNVERIFIED':'RESULT_OBSERVED_LOCAL';md.put(row);return entry;
  },{cleanup:kind==='RELEASE'});
 }
 async release(t,id){
  const live=this.#live.get(id);need(live&&live.t===t&&controllerOwners.get(this.#controller)===live,'KEYWORD_CLEANUP_BINDING_UNAVAILABLE');
  live.armed=false;this.ready();
  // Cleanup of an already owned local claim is separate from new apply rights.
  // This private object pairing is NOT cross-realm/Native cleanup authority.
  // A failed/pending cleanup may retry on the SAME handle after its original
  // observation is confirmed stored. If the commit reply was lost, first
  // recover that exact attempt; never replace it with a newer observation.
  if(!live.release||(live.releaseRecorded&&live.release.returned!==true)){
   need(live.handle&&this.#controller.additionalKeyword===live.handle,'KEYWORD_CLEANUP_BINDING_CHANGED');
   const returned=this.#controller.releaseAdditionalKeyword();
   if(returned&&typeof returned.then==='function')Promise.resolve(returned).catch(()=>{});
   need(!returned||typeof returned.then!=='function','KEYWORD_ASYNC_CLEANUP_UNSUPPORTED');
   live.release=freeze(copy({returned,inspection:this.#controller.inspectAdditionalKeyword()}));
   live.releaseAttempt++;live.releaseRecorded=false;
  }
  const attempt=live.releaseAttempt,original=live.release;
  await this.#record(t,id,'RELEASE',original,live,attempt);
  if(live.releaseAttempt===attempt&&live.release===original)live.releaseRecorded=true;
  return freeze(copy(original));
 }
 async read(t,id){
  const c=this.context(t),row=await this.transaction('read',t,c,id,row=>{need(row&&same(row.input.context,c)&&row.input.binding_id===this.#authority.binding_id&&row.input.owner_binding_id===this.#authority.owner_binding_id,'KEYWORD_OBLIGATION_UNAVAILABLE');return row;});
  this.current(t,c);this.intake.check(t,row.input.sourceContext);return freeze(copy(row));
 }
 // No conversion to RuntimeReport exists here. The existing RPT producer needs
 // its actual issued/current/evidence mapping; a local observation is not it.
}
