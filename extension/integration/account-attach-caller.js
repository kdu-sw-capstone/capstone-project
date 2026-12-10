(() => {
'use strict';
const copy=structuredClone,need=(v,c)=>{if(!v)throw Error(c);};
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const strict=fn=>{try{const v=fn();if(v&&typeof v.then==='function')Promise.resolve(v).catch(()=>{});return v===true;}catch{return false;}};
const freeze=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x);}return x;};
const same=(a,b)=>['attempt_id','extension_id','executor_id'].every(k=>a?.[k]===b?.[k]);
const route=(url,options,origin)=>{
 const u=new URL(url);need(u.origin===origin&&!u.username&&!u.password&&!u.hash,'ACCOUNT_ROUTE_DENIED');
 const path=u.pathname,method=options?.method;
 const params=u.searchParams,site=method==='GET'&&u.pathname==='/api/v1/sites'&&params.getAll('limit').length===1&&params.get('limit')==='100'&&params.getAll('cursor').length<=1&&[...params.keys()].every(k=>['limit','cursor'].includes(k))&&(!params.has('cursor')||params.get('cursor').length>0&&params.get('cursor').length<=2048);
 const allowed=site||!u.search&&(method==='GET'&&path==='/api/v1/auth/me'||method==='POST'&&['/api/v1/extension-installations','/api/v1/extension-link-requests','/api/v1/extension-tokens','/api/v1/extension-tokens/refresh'].includes(path)
  ||method==='POST'&&/^\/api\/v1\/extension-link-requests\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\/(?:evidence|claim)$/.test(path));
 need(allowed&&options.credentials==='omit'&&options.redirect==='error','ACCOUNT_ROUTE_DENIED');
};
// Inactive composition. Supply __memberIntegration.auth, never another MemberAuth.
class AccountAttachCaller {
 #actor;#source;#clock;#verify;#cancelled=new Set();
 constructor({actor,source,verifyOriginal,now=Date.now}){
  need(actor?.accountAdmissionVersion===1&&typeof actor.begin==='function'&&typeof actor.poll==='function','ACCOUNT_EXISTING_ACTOR_REQUIRED');
  need(source&&['open','read','isCurrent','cancel'].every(k=>typeof source[k]==='function'),'ACCOUNT_ATTACH_SOURCE_REQUIRED');
  this.#actor=actor;this.#source=source;this.#clock=now;this.#verify=verifyOriginal??((a,t)=>source.verifyOriginal?.(a,t)??false);
 }
 #admission(token,expected,operation){
  const e=freeze(copy(expected)),self=this;
  need(e&&uuid.test(e.attempt_id)&&/^[a-p]{32}$/.test(e.extension_id)&&uuid.test(e.executor_id)&&/^[a-f0-9]{32}$/.test(e.observation_nonce),'ACCOUNT_ATTEMPT_INVALID');
  return {run:async(fn,actor)=>{
   const source=self.#source,read=source.read,current=source.isCurrent,lease=await read.call(source,token),a=freeze(copy(lease?.original));
   need(a&&a.kind==='ACCOUNT_ATTACH_SOURCE_DRAFT_1'&&a.authority===false&&typeof lease.isCurrent==='function','ACCOUNT_ATTACH_UNVERIFIED');
   need(same(a,e)&&a.observation_nonce===e.observation_nonce,'ACCOUNT_ATTEMPT_MISMATCH');
   need(a.server_origin==='https://localhost:18449'&&/^[a-f0-9]{64}$/.test(a.native_record_sha256)&&/^[a-f0-9]{64}$/.test(a.deployment_record_sha256),'ACCOUNT_DEPLOYMENT_REQUIRED');
   let last=self.#clock();
   const check=()=>{
    need(!self.#cancelled.has(e.attempt_id),'ACCOUNT_ATTEMPT_CANCELLED');
    const now=self.#clock();need(Number.isSafeInteger(now)&&Number.isSafeInteger(a.expires_at_ms)&&now>=last&&now<a.expires_at_ms,'ACCOUNT_ATTACH_EXPIRED');last=now;
    need(self.#source===source&&source.read===read&&source.isCurrent===current&&strict(()=>lease.isCurrent())&&strict(()=>current.call(source,token,a)),'ACCOUNT_ATTACH_CURRENT');
    globalThis.FocurveDeploymentBinding.assertInput({server_url:a.server_origin+'/api/v1',web_origin:a.server_origin});
   };
   check();need(await self.#verify(copy(a),token)===true,'ACCOUNT_PROTECTED_ORIGINAL_UNVERIFIED');check();
   need(actor===self.#actor&&actor.callbackUri==='chrome-extension://'+e.extension_id+'/popup/popup.html','ACCOUNT_CALLBACK_MISMATCH');
   const prior={store:actor.store,fetch:actor.fetch,getInstallation:actor.getInstallation,openApproval:actor.openApproval};
   need(prior.store&&typeof prior.store.get==='function'&&typeof prior.store.put==='function'&&typeof prior.getInstallation==='function'&&typeof actor.inspectIdle==='function'&&typeof prior.openApproval==='function','ACCOUNT_ORIGINAL_GUARDS_REQUIRED');
   const saved=await prior.store.get();check();
   if(operation!=='begin')need(saved&&same(saved.account_attach,e)&&saved.account_attach.cancelled!==true,'ACCOUNT_ATTEMPT_MISMATCH');
   else need(!saved?.account_attach?.cancelled||saved.account_attach.attempt_id!==e.attempt_id,'ACCOUNT_ATTEMPT_CANCELLED');
   // Only this actor's queued operation sees these dependencies. Its original
   // PKCE, idle, installation, owner and interrupted-write recovery remain intact.
   actor.getInstallation=async()=>{check();const i=await prior.getInstallation.call(actor);check();need(i.installation_id===e.executor_id,'ACCOUNT_INSTALLATION_MISMATCH');return i;};
   actor.fetch=async(url,options)=>{check();route(url,options,a.server_origin);const response=await prior.fetch.call(actor,url,options);check();return {ok:response.ok,status:response.status,json:async()=>{check();const body=await response.json();check();return body;}};};
   actor.openApproval=async url=>{check();need(url===a.server_origin+'/#link?id='+((await prior.store.get())?.link_request_id),'ACCOUNT_APPROVAL_ORIGIN');check();await prior.openApproval.call(actor,url);check();};
   actor.store={get:()=>prior.store.get(),put:async record=>{
    // Recovery-only writes must survive admission expiry/retirement. Never
    // admit a successful transition or invent lost installation/token results.
    try{check();}catch(error){need(record.error&&['UNREGISTERED','REGISTERED','REGISTRATION_UNCONFIRMED','REQUEST_UNCONFIRMED','AUTH_RECOVERY_REQUIRED','LINK_PENDING'].includes(record.phase),'ACCOUNT_RECOVERY_WRITE_DENIED');}
    const value={...record,account_attach:{...e,cancelled:self.#cancelled.has(e.attempt_id)}};
    const result=await prior.store.put(value);check();return result;
   }};
   try{const result=await fn();check();return result;}finally{Object.assign(actor,prior);}
  }};
 }
 async #call(expected,operation,input){
  const e=freeze(copy(expected));
  if(operation==='sites')need(input?.executor_id===e.executor_id,'ACCOUNT_INSTALLATION_MISMATCH');
  // Queue before opening a source: restart/status/claim share actor ordering.
  const admission={run:async(fn,actor)=>{
   let token,entered=false;
   try{
    token=await this.#source.open(e);
    return await this.#admission(token,e,operation).run(()=>{entered=true;return fn();},actor);
   }catch(error){
    if(!entered&&operation!=='sites')throw Error('INSTALLATION_NOT_READY',{cause:error});
    throw error;
   }finally{if(token)await this.#source.cancel(token);}
  }};
  if(operation==='begin')return this.#actor.begin({server_url:'https://localhost:18449/api/v1',web_origin:'https://localhost:18449'},admission);
  if(operation==='claim')return this.#actor.poll(admission);
  return this.#actor.accountSitePage(input,admission);
 }
 begin(expected){return this.#call(expected,'begin');}
 claim(expected){return this.#call(expected,'claim');}
 readSites(expected,input){return this.#call(expected,'sites',copy(input));}
 cancel(attemptId){
  need(uuid.test(attemptId),'ACCOUNT_ATTEMPT_INVALID');this.#cancelled.add(attemptId);
  return this.#actor.serial(async()=>{const r=await this.#actor.store.get();if(r?.account_attach?.attempt_id===attemptId)await this.#actor.store.put({...r,account_attach:{...r.account_attach,cancelled:true}});});
 }
 // No START/tick/END/credentials/service-ready method; no initializeMemberA1.
}

globalThis.FocurveAccountAttach=Object.freeze({AccountAttachCaller});
})();
