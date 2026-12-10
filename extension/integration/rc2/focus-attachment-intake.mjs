import {connectYt03Watch} from '../../content/yt03-watch-connection.mjs';
import * as watchConnection from '../../content/yt03-watch-connection.mjs';
import {AdultCatalogStore} from './adult-catalog-store.mjs';
import {RuntimePackageIntake} from './runtime-package-intake.mjs';
import {canonical,digest} from '../../a1/contract.mjs';
import schema from '../../../contracts/additional-mvp/rc1/schema.json' with {type:'json'};
const copy=structuredClone,same=(a,b)=>canonical(a)===canonical(b),need=(x,c)=>{if(!x)throw Error(c);};
const freeze=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x);}return x;};
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);

/** RC2 source transport/persistence only. Uses existing E client opt-in status
 * guard and existing protected provider/A1 transaction. Does not initialize an
 * authority, approve a document/profile, reserve DOM effects, grant canApply,
 * manufacture a Receipt/report or reinterpret D06/Shorts/P4 effect authority.
 * verifyAttachment is the REQUIRED full adopted schema/policy/provenance guard;
 * inherited default false remains closed. Structural/hash checks do not replace it.
 * Private capture additions (focusRef/configRevision/requestId/serverUrl) must
 * come from the authenticated source composition; none is produced here.
 */
export class FocusAttachmentIntake extends RuntimePackageIntake {
 constructor({verifyAttachment=async()=>false,catalogStore=null,...options}={}){super({...options,verifyPackage:verifyAttachment});this.catalogStore=catalogStore;}
 check(t,c){super.check(t,c);need(c.serverUrl===this.client.baseUrl,'FOCUS_ATTACHMENT_SERVER_CHANGED');}
 async verify(t,c,value){
  const required=schema.$defs.FocusAttachment.required;
  need(value&&Object.keys(value).length===required.length&&required.every(k=>Object.hasOwn(value,k))
   &&value.format_version==='AMVP_FOCUS_ATTACHMENT_1'&&uuid(value.attachment_id)
   &&value.owner_binding_id===c.binding.binding_id&&value.executor_id===c.binding.executor_id
   &&value.capability_receipt_id===c.capabilityReceiptId&&same(value.focus_ref,c.focusRef)
   &&value.config_revision===c.configRevision,'FOCUS_ATTACHMENT_SCOPE_MISMATCH');
  const {payload_sha256,...body}=value;need(await digest(body)===payload_sha256,'FOCUS_ATTACHMENT_HASH_MISMATCH');this.check(t,c);
  need(await this.verifyPackage(t,copy(c),copy(value))===true,'FOCUS_ATTACHMENT_VERIFIER_UNAVAILABLE');this.check(t,c);
  let finalCheck=()=>this.check(t,c);
  // Reuse the frozen policy's exact artifact, never the catalog's latest pointer.
  // This is an additional source requirement, not a replacement for full proof.
  if(value.content?.adult?.enabled===true){
   need(this.catalogStore instanceof AdultCatalogStore,'FOCUS_ADULT_CATALOG_UNAVAILABLE');
   const catalog=this.catalogStore,scope=catalog.context(t);
   need(scope.owner_key===c.binding.owner_key,'FOCUS_ADULT_CATALOG_OWNER_MISMATCH');
   const artifact=await catalog.read(t,copy(value.content.adult));this.check(t,c);
   catalog.current(t,scope);
   finalCheck=()=>{need(this.catalogStore===catalog,'FOCUS_ADULT_CATALOG_CHANGED');catalog.qualified(t,scope,artifact);this.check(t,c);};
  }
  return finalCheck;
 }
 async credential(t,c){const value=copy(await this.client.credentials());this.check(t,c);need(value.owner_key===c.binding.owner_key&&value.executor_id===c.binding.executor_id,'FOCUS_ATTACHMENT_CREDENTIAL_SCOPE');return value;}
 async intent(t,c,request,requestId){
  const required=schema.$defs.FocusAttachmentRequest.required,ref=schema.$defs.FocusRef.required;
  need(uuid(requestId)&&c.requestId===requestId&&request&&Object.keys(request).length===required.length&&required.every(k=>Object.hasOwn(request,k))
   &&request.executor_id===c.binding.executor_id&&Number.isSafeInteger(request.config_revision)&&request.config_revision>0&&request.config_revision===c.configRevision
   &&request.focus_ref&&Object.keys(request.focus_ref).length===ref.length&&ref.every(k=>Object.hasOwn(request.focus_ref,k))&&same(request.focus_ref,c.focusRef),'FOCUS_ATTACHMENT_REQUEST_SCOPE');
  const intent=freeze({request,requestId,serverUrl:c.serverUrl,binding:c.binding,capabilityReceiptId:c.capabilityReceiptId,
   deadline:c.deadline,authorityTokenSha256:await digest(c.token)});this.check(t,c);return intent;
 }
 state(t,c,intent,mode,original=null,checkLink=()=>{}){
  const localId=c.sourceLocalId,key='amvp:focus-attachment-source:'+canonical([c.authorityId,localId]);
  return this.scoped(t,c).atomic('focusAttachment:'+mode,{id:c.authorityId,expected:c.token,localId,intent,original},(rows,md,a)=>{
   // The existing provider guard and owner/fence checks execute in this SAME transaction.
   checkLink(mode==='response'?a.original:null,rows);
   const prior=rows.find(r=>r.key===key);
   if(!prior){need(mode==='prepare','FOCUS_ATTACHMENT_ORIGINAL_UNAVAILABLE');this.check(t,c);
    const state={key,authorityId:c.authorityId,localId,version:1,intent:a.intent,original:null};md.add(state);return state;}
   need(prior.authorityId===c.authorityId&&prior.localId===localId&&same(prior.intent,a.intent),'FOCUS_ATTACHMENT_REQUEST_CONFLICT');
   need(prior.version===1&&prior.original===null||prior.version===2&&prior.original!==null&&typeof prior.original==='object','FOCUS_ATTACHMENT_STORAGE_UNCONFIRMED');
   if(mode==='response'){
    if(prior.version===2)need(same(prior.original,a.original),'FOCUS_ATTACHMENT_ORIGINAL_CONFLICT');
    else {this.check(t,c);prior.original=a.original;prior.version=2;md.put(prior);}
   }
   if(mode==='read')need(prior.version===2,'FOCUS_ATTACHMENT_ORIGINAL_UNAVAILABLE');
   this.check(t,c);return prior;
  });
 }
 async captureAttachment(t,input,requestId){return this.#captureAttachment(t,input,requestId);}
 async #captureAttachment(t,input,requestId,checkLink=()=>{}){
  const request=freeze(copy(input)),c=freeze(copy(this.capture(t)));this.check(t,c);
  const intent=await this.intent(t,c,request,requestId),credential=await this.credential(t,c);
  const pending=await this.state(t,c,intent,'prepare',null,checkLink);this.check(t,c);checkLink();
  // Recover a committed response without issuing another HTTP request. A v2
  // record with a missing original is corrupt, never a reason to refetch/backfill.
  if(pending.version===2){need(same(await this.credential(t,c),credential),'FOCUS_ATTACHMENT_CREDENTIAL_CHANGED');const finalCheck=await this.verify(t,c,pending.original);need(same(await this.credential(t,c),credential),'FOCUS_ATTACHMENT_CREDENTIAL_CHANGED');finalCheck();checkLink(pending.original);return freeze(copy(pending));}
  need(same(await this.credential(t,c),credential),'FOCUS_ATTACHMENT_CREDENTIAL_CHANGED');this.check(t,c);checkLink();
  const original=freeze(copy(await this.client.request('/amvp/focus-attachments',credential,JSON.stringify(request),{'Idempotency-Key':requestId},
   {expectedStatus:201,expectedContentType:'application/json'})));this.check(t,c);
  await this.verify(t,c,original);checkLink(original);need(same(await this.credential(t,c),credential),'FOCUS_ATTACHMENT_CREDENTIAL_CHANGED');this.check(t,c);
  const record=await this.state(t,c,intent,'response',original,checkLink);this.check(t,c);if(original.content?.adult?.enabled===true){const finalCheck=await this.verify(t,c,record.original);need(same(await this.credential(t,c),credential),'FOCUS_ATTACHMENT_CREDENTIAL_CHANGED');finalCheck();}this.check(t,c);checkLink(record.original);return freeze(copy(record));
 }

 /** Connect the existing protected RuntimePackage producer to the existing
  * attachment issuer/store. No new config, revision, focus ref or authority is
  * derived. readStoredPackage is historical lookup, not a latest-policy lease;
  * both supplied qualified source contexts still own currentness and issuance.
  */
 async captureFromStoredPackage(t,{packageIntake,packageExpected,request,requestId}={}){
  need(packageIntake instanceof RuntimePackageIntake&&packageIntake!==this
   &&packageIntake.client===this.client&&packageIntake.providerStore===this.providerStore,'FOCUS_PACKAGE_SOURCE_REQUIRED');
  const input=freeze(copy(request)),expected=freeze(copy(packageExpected));
  const c=freeze(copy(this.capture(t))),pc=freeze(copy(packageIntake.capture(t)));
  const fixed={client:this.client,store:this.providerStore,capture:this.capture,check:this.check,verify:this.verifyPackage,current:this.isCurrent,now:this.now,
   pcapture:packageIntake.capture,pcheck:packageIntake.check,pread:packageIntake.readStoredPackage,pverify:packageIntake.verifyPackage,pcurrent:packageIntake.isCurrent,pnow:packageIntake.now};
  const current=()=>{
   need(this.client===fixed.client&&this.providerStore===fixed.store&&this.capture===fixed.capture&&this.check===fixed.check&&this.verifyPackage===fixed.verify&&this.isCurrent===fixed.current&&this.now===fixed.now
    &&packageIntake.client===fixed.client&&packageIntake.providerStore===fixed.store&&packageIntake.capture===fixed.pcapture
    &&packageIntake.check===fixed.pcheck&&packageIntake.readStoredPackage===fixed.pread&&packageIntake.verifyPackage===fixed.pverify&&packageIntake.isCurrent===fixed.pcurrent&&packageIntake.now===fixed.pnow,'FOCUS_PACKAGE_SOURCE_CHANGED');
   fixed.check.call(this,t,c);fixed.pcheck.call(packageIntake,t,pc);
  };
  current();const stored=await packageIntake.readStoredPackage(t,expected);current();const pack=stored.original;
  need(pack.focus_defaults?.kind==='CONTENT'&&pack.owner_binding_id===c.binding.binding_id&&pack.executor_id===c.binding.executor_id
   &&pack.capability_receipt_id===c.capabilityReceiptId&&pack.next_focus_revision===input.config_revision
   &&pack.next_focus_revision===c.configRevision,'FOCUS_PACKAGE_REQUEST_MISMATCH');
  const checkLink=(original,rows=null)=>{
   current();if(rows){
    fixed.store.authority(rows,pc.authorityId,pc.token);
    need(rows.some(row=>same(row,stored)),'FOCUS_PACKAGE_ORIGINAL_CHANGED');
   }if(original)need(original.owner_binding_id===pack.owner_binding_id&&original.executor_id===pack.executor_id
    &&original.capability_receipt_id===pack.capability_receipt_id&&original.config_revision===pack.next_focus_revision
    &&same(original.content,pack.focus_defaults),'FOCUS_PACKAGE_CONTENT_MISMATCH');
  };
  // The existing importer still owns request/response/schema/hash validation,
  // protected transaction, immutable retry and reply-loss recovery. Link checks
  // run before its response write and on replay; no alternate importer is built.
  const result=await this.#captureAttachment(t,input,requestId,checkLink);checkLink(result.original);return result;
 }
 async readStoredAttachment(t,input,requestId,expected){
  const request=freeze(copy(input)),e=copy(expected),c=freeze(copy(this.capture(t)));this.check(t,c);
  const intent=await this.intent(t,c,request,requestId),credential=await this.credential(t,c),record=await this.state(t,c,intent,'read');this.check(t,c);
  need(e&&e.localVersion===2&&record.original.attachment_id===e.attachmentId&&record.original.payload_sha256===e.payloadSha256,'FOCUS_ATTACHMENT_ORIGINAL_CONFLICT');
  const finalCheck=await this.verify(t,c,record.original);need(same(await this.credential(t,c),credential),'FOCUS_ATTACHMENT_CREDENTIAL_CHANGED');finalCheck();return freeze(copy(record));
 }
 /** Explicit inactive caller, not a listener/issuer. Reuse the protected v2
  * original and the existing YT03 consumer; never refetch, map a legacy code,
  * or convert local observations into issued ACK/RELEASE evidence. The caller's
  * existing admit must independently bind issued/document/profile authority and
  * persist its intent. This method does not claim per-target durable reservation.
  */
 async connectStoredYt03Watch(t,{request,requestId,expected,document,admit,ledger,onObservation,yt03Reservation,admissionView}={}){
  need(typeof admit==='function','TRUSTED_WATCH_ADMISSION_UNAVAILABLE');
  need(yt03Reservation===undefined||watchConnection.YT03_RESERVATION_CONTRACT==='YT03_HIDE_RESERVATION_DRAFT_1','YT03_RESERVATION_CONSUMER_UNAVAILABLE');
  need(document?.defaultView?.document===document,'WATCH_DOCUMENT_REQUIRED');
  const href=document.location.href,methods={capture:this.capture,check:this.check,read:this.readStoredAttachment};
  const c=freeze(copy(this.capture(t)));this.check(t,c);
  const current=()=>{
   need(this.capture===methods.capture&&this.check===methods.check&&this.readStoredAttachment===methods.read,'WATCH_SOURCE_REPLACED');
   need(document.defaultView?.document===document&&document.location.href===href,'WATCH_DOCUMENT_CHANGED');
   methods.check.call(this,t,c);
  };
  const record=await this.readStoredAttachment(t,request,requestId,expected);current();
  const viewRef=admissionView===undefined?null:freeze(copy(admissionView)),provider=this.providerStore,readViewMethod=provider.readWatchAdmission,clock=this.now;
  const viewNow=()=>{need(this.now===clock,'WATCH_ADMISSION_SOURCE_CHANGED');return clock.call(this);};
  const readView=async()=>{
   need(viewRef&&Object.keys(viewRef).sort().join(',')==='authorityId,token,viewId'&&this.providerStore===provider
    &&provider.readWatchAdmission===readViewMethod&&typeof readViewMethod==='function','WATCH_ADMISSION_SOURCE_CHANGED');
   const lease=await readViewMethod.call(provider,viewRef.authorityId,viewRef.token,viewRef.viewId,{now:viewNow});current();
   need(same(lease.original.snapshot.attachment,record)&&lease.original.declaration.context.scope.owner_binding_id===record.original.owner_binding_id
    &&lease.original.declaration.context.scope.executor_id===record.original.executor_id
    &&same(lease.original.declaration.context.scope.focus_ref,record.original.focus_ref),'WATCH_ADMISSION_ORIGINAL_MISMATCH');
   if(yt03Reservation!==undefined)need(same(yt03Reservation.context,lease.original.declaration.context),'WATCH_ADMISSION_RESERVATION_MISMATCH');
   need(lease.isCurrent()===true,'WATCH_ADMISSION_STALE');return lease;
  };
  let viewLease=viewRef?await readView():null;current();
  // The existing connector enforces YT03-only, freezes a complete clone, checks
  // the actual watch Document and calls this wrapper before any local effects.
  const handle=await connectYt03Watch(document,record.original,{ledger,onObservation,yt03Reservation,
   admit:async(original,doc)=>{
    current();need(doc===document&&same(original,record.original),'WATCH_SOURCE_ORIGINAL_CHANGED');
    const admission=await admit(original,doc,record,viewLease?.original??null);current();
    if(viewRef){const refreshed=await readView();need(viewLease.isCurrent()===true&&same(refreshed.original,viewLease.original),'WATCH_ADMISSION_STALE');viewLease=refreshed;}
    need(admission?.original===original&&admission.document===document
     &&admission.owner_binding_id===record.original.owner_binding_id&&typeof admission.isCurrent==='function','WATCH_ADMISSION_REJECTED');
    if(viewLease)need(admission.binding_id===viewLease.original.declaration.context.scope.binding_id,'WATCH_ADMISSION_BINDING_MISMATCH');
    const check=admission.isCurrent;
    return {...admission,isCurrent:(value,actual)=>{
     try{current();if(viewLease&&(this.providerStore!==provider||provider.readWatchAdmission!==readViewMethod||!viewLease.isCurrent()))return false;if(value!==original||actual!==document||admission.isCurrent!==check)return false;
      const result=check(value,actual);if(result&&typeof result.then==='function')Promise.resolve(result).catch(()=>{});
      current();return result===true&&admission.isCurrent===check&&(!viewLease||viewLease.isCurrent());
     }catch{return false;}
    }};
   }});
  // Effects may already exist after connector startup. Retirement now must stop
  // observation without throwing away the only same-instance cleanup handle.
  let stopFailed=false;
  try{current();}catch{try{handle.invalidate('AUTHORITY_REVOKED');}catch{stopFailed=true;}}
  if(!stopFailed)return handle;
  // Retain every original lifecycle function, including the retryable release.
  // Add only bounded local diagnostics; never expose the raw exception or make
  // a failed disconnect count as restoration/ACK. inspect's debt is unchanged.
  return Object.freeze({...handle,inspect:()=>({...handle.inspect(),
   connection_failure:{code:'WATCH_INVALIDATION_UNCONFIRMED',local_only:true}})});
 }

}
