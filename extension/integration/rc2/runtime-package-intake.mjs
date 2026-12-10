import {MemberExecutionClient} from '../../src/member-execution-client.js';
import {canonical,digest} from '../../a1/contract.mjs';
import {IG04ProviderStore} from '../../src/ig04-provider-store.js';
import {alwaysInternalIds} from '../../content/always-internal-ids.mjs';
import schema from '../../../contracts/additional-mvp/rc1/schema.json' with {type:'json'};
const clone=structuredClone,same=(a,b)=>canonical(a)===canonical(b),need=(x,c)=>{if(!x)throw Error(c);};
const freeze=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x);}return x;};
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
 &&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const strict=x=>{if(x&&typeof x.then==='function')Promise.resolve(x).catch(()=>{});return x===true;};
/** Existing Server RuntimePackage CURRENT getter -> existing protected original
 * store, not another auth/issued-operation adapter. No policy application, new
 * release operation/generation/reason/clock/provenance or authority issuance.
 * verifyPackage must supply the existing full policy/contract verification;
 * carrier/hash checks below are NOT a replacement for that authoritative guard.
 * Store originals historically; endpoint CURRENT is an observation, not an
 * atomic current-policy lease or C5 proof. No current pointer is invented.
 */
export class RuntimePackageIntake {
 constructor({client,providerStore,capture=()=>null,isCurrent=()=>false,verifyPackage=async()=>false,now=Date.now}={}){
  need(client instanceof MemberExecutionClient&&providerStore instanceof IG04ProviderStore,'RUNTIME_PACKAGE_DEPENDENCIES_REQUIRED');
  Object.assign(this,{client,providerStore,capture,isCurrent,verifyPackage,now});
 }
 check(t,c){need(c&&c.binding&&typeof c.sourceLocalId==='string'&&typeof c.authorityId==='string'&&c.token
  &&Number.isSafeInteger(c.deadline)&&Number.isSafeInteger(this.now())&&this.now()<c.deadline
  &&(!c.contentAuthorization||Date.parse(c.contentAuthorization.selection?.expires_at)>this.now())
  &&same(this.capture(t),c)&&strict(this.isCurrent(t,clone(c))),'RUNTIME_PACKAGE_CURRENT_UNCONFIRMED');}
 scoped(t,c){return new IG04ProviderStore(this.providerStore.store,{guard:(action,input,rows)=>{
  this.check(t,c);need(this.providerStore.authority(rows,c.authorityId,c.token).owner===c.binding.owner_key,'RUNTIME_PACKAGE_OWNER_MISMATCH');
  const allowed=strict(this.providerStore.guard(action,input,rows));this.check(t,c);return allowed;
 }});}
 async verify(t,c,value){
  need(value&&Object.keys(value).length===schema.$defs.RuntimePackage.required.length&&schema.$defs.RuntimePackage.required.every(k=>Object.hasOwn(value,k))
   &&value.contract_revision==='AMVP-CONTRACT-20261029-RC2'&&value.format_version==='AMVP_RUNTIME_PACKAGE_1'&&value.stream==='RUNTIME_POLICY'
   &&value.owner_binding_id===c.binding.binding_id&&value.executor_id===c.binding.executor_id&&value.capability_receipt_id===c.capabilityReceiptId,'RUNTIME_PACKAGE_SCOPE_MISMATCH');
  const {payload_sha256,...body}=value;need(await digest(body)===payload_sha256,'RUNTIME_PACKAGE_HASH_MISMATCH');this.check(t,c);
  need(await this.verifyPackage(t,clone(c),clone(value))===true,'RUNTIME_PACKAGE_VERIFIER_UNAVAILABLE');this.check(t,c);
 }
 // Protected capture may include the exact offer and selection from an existing
 // approval. A current package read also supports an already recorded Receipt.
 async #negotiate(t,c,credential){
  const {offer,selection}=c.contentAuthorization;
  need(c.serverUrl===this.client.baseUrl
   &&exact(offer,schema.$defs.CapabilityOffer.required)&&exact(selection,schema.$defs.CapabilitySelection.required)
   &&offer.executor_id===c.binding.executor_id&&selection.executor_id===c.binding.executor_id
   &&selection.owner_binding_id===c.binding.binding_id&&selection.owner_epoch===c.binding.owner_epoch
   &&selection.capability_receipt_id===c.capabilityReceiptId&&selection.result==='SELECTED_VERIFIED'
   &&selection.negotiation_id===offer.negotiation_id&&selection.verified_artifact_sha256===offer.artifact_sha256
   &&!Object.hasOwn(offer.supported??{},'FOCUS_CONTROL')
   &&['RUNTIME_POLICY','ADDITIONAL_CONTENT'].every(stream=>{
    const version=selection.selected?.[stream],supported=offer.supported?.[stream];
    return typeof version==='string'&&Array.isArray(supported)&&supported.includes(version);
   }),'RUNTIME_PACKAGE_CAPABILITY_SCOPE');
  const received=await this.client.request('/amvp/capabilities/negotiations',credential,JSON.stringify(offer),{},
   {expectedStatus:200,expectedContentType:'application/json'});
  this.check(t,c);
  need(same(received,selection),'RUNTIME_PACKAGE_CAPABILITY_UNCONFIRMED');
  const current=await this.client.credentials();this.check(t,c);
  need(same(current,credential),'RUNTIME_PACKAGE_CREDENTIAL_CHANGED');
 }
 async captureCurrentPackage(t){
  const c=freeze(clone(this.capture(t)));this.check(t,c);
  const credential=clone(await this.client.credentials());this.check(t,c);
  need(credential.owner_key===c.binding.owner_key&&credential.executor_id===c.binding.executor_id,'RUNTIME_PACKAGE_CREDENTIAL_SCOPE');
  if(c.contentAuthorization)await this.#negotiate(t,c,credential);
  const value=freeze(clone(await this.client.request('/amvp/runtime-packages/current?executor_id='+encodeURIComponent(c.binding.executor_id)+'&quota_schedule=1&quota_lock=1',credential,undefined,{},
   {expectedStatus:200,expectedContentType:'application/json'})));this.check(t,c);await this.verify(t,c,value);
  const after=clone(await this.client.credentials());this.check(t,c);need(same(after,credential),'RUNTIME_PACKAGE_CREDENTIAL_CHANGED');
  const record=await this.scoped(t,c).register(c.authorityId,c.token,c.sourceLocalId,value);this.check(t,c);
  need(record.version===1&&record.closedBy===null&&same(record.original,value),'RUNTIME_PACKAGE_ORIGINAL_CONFLICT');
  return freeze(clone(record));
 }
 async readStoredPackage(t,expected){
  const c=freeze(clone(this.capture(t))),e=clone(expected);this.check(t,c);
  const {record}=await this.scoped(t,c).lookup(c.authorityId,c.token,c.sourceLocalId);this.check(t,c);
  need(record.version===e.localVersion&&record.closedBy===null&&record.original.package_id===e.packageId&&record.original.payload_sha256===e.payloadSha256,'RUNTIME_PACKAGE_ORIGINAL_CONFLICT');
  await this.verify(t,c,record.original);return freeze(clone(record));
 }
}

/** Worker entry for the protected supplier attached by the installed build. */
export function createMemberRuntimePackageIntake({auth, source, origin, ownerFence, fetch}) {
 const checkSource=()=>source&&Object.isFrozen(source)&&
  [source.resolve,source.capture,source.isCurrent,source.verifyPackage].every(method=>typeof method==='function');
 need(checkSource(),'RUNTIME_PACKAGE_SOURCE_UNAVAILABLE');
 return async function sync() {
  const fence=ownerFence();
  const current=()=>checkSource()&&ownerFence()===fence&&fence?.pending===false;
  if(!current())return null;
  const status=await auth.status();
  if(!current()||status.phase!=='LINKED'||status.account_only!==true||status.server_url!==origin)return null;
  const owner=Object.freeze({owner_user_id:status.owner_user_id,executor_id:status.executor_id,server_url:origin});
  const scope=await source.resolve(owner);
  if(!scope||!current())return null;
  const capture=()=>source.capture(owner,scope);
  const captured=capture();
  if(!captured||captured.serverUrl!==origin||
    captured.binding?.executor_id!==owner.executor_id||captured.binding?.owner_key!=='MEMBER:'+owner.owner_user_id)return null;
  const client=new MemberExecutionClient({baseUrl:origin,fetch,getCredentials:()=>auth.browserRuntimePolicyCredentials(owner)});
  const intake=new RuntimePackageIntake({client,providerStore:scope.providerStore,capture,
   isCurrent:(_scope,c)=>current()&&source.isCurrent(owner,scope,c)===true,
   verifyPackage:(_scope,c,pack)=>source.verifyPackage(owner,scope,c,pack)});
  return intake.captureCurrentPackage(scope);
 };
}

/** Read-only receipt observation for a release-pinned grayscale installation.
 * The returned package is not an effect grant or a current-policy lease.
 */
export function createInstalledGrayscaleSync({auth, origin, selection, automaticExecutor, automaticHome=false, automaticInternal=false, ownerFence, observe, fetch}) {
 const approved=selection==null?null:freeze(clone(selection));
 const validExecutor=value=>typeof value==='string'&&/^[0-9a-f-]{36}$/.test(value);
 const contract='AMVP-CONTRACT-20261029-RC2';
 const supportedInternal=[...alwaysInternalIds,'YT-01','YT-09'].sort();
 const previousInternal=supportedInternal.filter(id=>id!=='IG-07');
 const validSelection=(expected,executor)=>exact(expected,schema.$defs.CapabilitySelection.required)&&expected.result==='SELECTED_VERIFIED'
  &&same(expected.selected,{RUNTIME_POLICY:'AMVP_RUNTIME_PACKAGE_1',ADDITIONAL_CONTENT:'AMVP_CONTENT_2'})
  &&(same(expected.selected_feature_ids,['YT-09'])||
     !approved&&automaticHome&&same(expected.selected_feature_ids,['YT-01','YT-09'])||
     !approved&&automaticInternal&&(same(expected.selected_feature_ids,supportedInternal)
       ||same(expected.selected_feature_ids,previousInternal)))&&expected.executor_id===executor
  &&Date.parse(expected.expires_at)>Date.now();
 need(approved?validSelection(approved,approved.executor_id):validExecutor(automaticExecutor)||typeof automaticExecutor==='function','RUNTIME_PACKAGE_CAPABILITY_SCOPE');
 const offer=approved==null?null:freeze({contract_revision:contract,executor_id:approved.executor_id,negotiation_id:approved.negotiation_id,
  artifact_sha256:approved.verified_artifact_sha256,feature_registry_version:'AMVP_FEATURES_1',
  supported:{RUNTIME_POLICY:['AMVP_RUNTIME_PACKAGE_1'],ADDITIONAL_CONTENT:['AMVP_CONTENT_2']},supported_feature_ids:['YT-09']});
 return async function sync() {
  const fence=ownerFence();
  let expected=approved;
  const current=()=>fence?.pending===false&&ownerFence()===fence&&(!expected||Date.parse(expected.expires_at)>Date.now());
  if(!current())return null;
  const status=await auth.status();
  if(!current()||status.phase!=='LINKED')return null;
  const executor=approved?.executor_id??(typeof automaticExecutor==='function'?await automaticExecutor():automaticExecutor);
  if(!current()||!validExecutor(executor)||status.account_only!==true||status.server_url!==origin||
     status.executor_id!==executor||!status.owner_user_id)return null;
  const owner=Object.freeze({owner_user_id:status.owner_user_id,executor_id:status.executor_id,server_url:origin});
  const client=new MemberExecutionClient({baseUrl:origin,fetch,getCredentials:()=>auth.browserRuntimePolicyCredentials(owner)});
  const credentials=clone(await client.credentials());
  need(current()&&credentials.owner_key==='MEMBER:'+owner.owner_user_id&&credentials.executor_id===owner.executor_id,
   'RUNTIME_PACKAGE_CREDENTIAL_SCOPE');
  const json={expectedStatus:200,expectedContentType:'application/json'};
  const negotiated=offer
   ?await client.request('/amvp/capabilities/negotiations',credentials,JSON.stringify(offer),{},json)
   :await client.request('/amvp/capabilities/grayscale/'+encodeURIComponent(executor),credentials,null,{},
      {...json,method:'POST'});
  need(current()&&validSelection(negotiated,executor)&&(!offer||same(negotiated,approved)),
   'RUNTIME_PACKAGE_CAPABILITY_UNCONFIRMED');
  expected=freeze(clone(negotiated));
  let value;
  try {
   value=await client.request('/amvp/runtime-packages/current?executor_id='+encodeURIComponent(owner.executor_id)+'&quota_schedule=1&quota_lock=1',
    credentials,undefined,{},json);
  }catch(error){
   if(error.status===404&&current()){
    const latest=await client.credentials();
    need(current()&&same(credentials,latest),'RUNTIME_PACKAGE_CREDENTIAL_CHANGED');
    return {package:null};
   }
   throw error;
  }
  need(current()&&exact(value,schema.$defs.RuntimePackage.required)&&value.contract_revision===contract
   &&value.format_version===expected.selected.RUNTIME_POLICY&&value.stream==='RUNTIME_POLICY'
   &&value.executor_id===owner.executor_id&&value.owner_binding_id===expected.owner_binding_id
   &&value.capability_receipt_id===expected.capability_receipt_id,'RUNTIME_PACKAGE_SCOPE_MISMATCH');
  const {payload_sha256,...body}=value;
  need(await digest(body)===payload_sha256,'RUNTIME_PACKAGE_HASH_MISMATCH');
  need(expected.selected_feature_ids.includes('IG-07')||!value.focus_defaults?.features?.some(f=>f.feature_id==='IG-07'&&f.enabled),
   'RUNTIME_PACKAGE_CAPABILITY_SCOPE');
  const latest=await client.credentials();
  need(current()&&same(credentials,latest),'RUNTIME_PACKAGE_CREDENTIAL_CHANGED');
  await observe(owner,freeze(clone(value)),current);
  return current()?{package:value}:null;
 };
}
