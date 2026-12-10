import { FeatureControls } from './features.mjs';
import { PageGate, inspectKeywords } from './keyword.mjs';
import {createKeywordContentAdapter} from './keyword-content-adapter.mjs';
import {AutoplaySession} from './autoplay.mjs';
import {inspectAdultDomain} from './adult-domain.mjs';
import {ClaimLedger} from './claim-ledger.mjs';
import {freezeCopy} from './local-evidence.mjs';
import {restrictionStyles} from '../ui/restriction.mjs';
import {MediaPausePlans} from './media-pause-plans.mjs';

// Caller must supply the Core-selected site's flags and validated frozen policy.
// This is not a message listener or a session implementation.
export class ContentController {
  constructor(document, onResult = () => {}) {
    this.document = document; this.onResult = onResult;
    this.features = new FeatureControls(document); this.gate = new PageGate(document);
    this.refresh = () => {
      if (!this.options || this.timer) return;
      this.timer = this.document.defaultView.setTimeout(() => {
        this.timer = null; this.scan(false);
      }, 0);
      if (this.options.keywords?.enabled) {
        this.document.defaultView.clearTimeout(this.keywordTimer);
        this.keywordTimer = this.document.defaultView.setTimeout(() => this.scan(), 500);
      }
    };
  }
  start(options) {
    if (this.options || this.additionalKeyword || this.additionalAutoplay || this.additionalAdult) throw new Error('CONTENT_ALREADY_ACTIVE');
    this.options = structuredClone(options);
    this.url = this.document.location.href;
    this.observer = new this.document.defaultView.MutationObserver(this.refresh);
    this.observer.observe(this.document.documentElement, { subtree: true, childList: true,
      characterData: true, attributes: true, attributeFilter: ['href','class','style','hidden','aria-checked'] });
    for (const event of ['popstate', 'hashchange', 'yt-navigate-finish']) this.document.defaultView.addEventListener(event, this.refresh);
    this.document.defaultView.navigation?.addEventListener('currententrychange', this.refresh);
    return this.scan();
  }
  // Private additional-policy entry only. Core must validate the original frozen
  // CONTENT and reserve effects before its existing authority callbacks allow.
  // This does not change D06/member wire, preflight or Server report semantics.
  startAdditionalKeyword(content, authority = {}) {
    if (this.options || this.additionalKeyword || this.additionalAutoplay || this.additionalAdult) throw new Error('CONTENT_ALREADY_ACTIVE');
    this.additionalKeyword = createKeywordContentAdapter(this.document, content, {...authority,
      onObservation: result => this.onResult([{feature:'keywords', ...result}])});
    return [{feature:'keywords', ...this.additionalKeyword.start()}];
  }
  inspectAdditionalKeyword() {
    return this.additionalKeyword?.inspect() ?? this.lastAdditionalKeyword ?? null;
  }
  startAdditionalAutoplay(content, authority = {}) {
    if (this.options || this.additionalKeyword || this.additionalAutoplay || this.additionalAdult) throw new Error('CONTENT_ALREADY_ACTIVE');
    const features=structuredClone(content?.features);
    if(content?.kind!=='CONTENT'||!Array.isArray(features)
      ||features.filter(f=>f?.feature_id==='YT-10').length!==1
      ||!features.some(f=>f?.feature_id==='YT-10'&&f.enabled===true&&f.required===true))throw Error('YT10_CONTENT_REQUIRED');
    const read=authority.canApply,current=()=>{try{const v=read?.();if(v&&typeof v.then==='function'){Promise.resolve(v).catch(()=>{});return false;}return v===true;}catch{return false;}};
    if(!current())throw Error('AUTOPLAY_AUTHORITY_UNCONFIRMED');
    this.additionalAutoplayPending=0;this.additionalAutoplayErrors=0;this.additionalAutoplayClosing=false;this.additionalAutoplayInvalidation=null;this.additionalAutoplayStartupError=null;this.additionalAutoplayObservation=null;
    const observe=result=>{
      this.additionalAutoplayObservation=structuredClone(result);this.additionalAutoplayPending++;let pending=false;
      try{const output=this.onResult([structuredClone(result)]);
        if(output&&typeof output.then==='function'){const p=Promise.resolve(output);pending=true;p.then(()=>{this.additionalAutoplayPending--;},()=>{this.additionalAutoplayErrors++;this.additionalAutoplayPending--;});}
      }catch{this.additionalAutoplayErrors++;}finally{if(!pending)this.additionalAutoplayPending--;}
    };
    this.additionalAutoplay=new AutoplaySession(this.document,{ledger:authority.ledger,
      owner_binding_id:authority.owner_binding_id,binding_id:authority.binding_id,canObserve:current,
      onObservation:observe,onInvalidated:r=>{this.additionalAutoplayInvalidation=structuredClone(r);}});
    try{return [this.additionalAutoplay.start()];}
    catch(error){this.additionalAutoplayStartupError='AUTOPLAY_START_FAILED';try{this.additionalAutoplay.stop();}catch{}throw error;}
  }
  inspectAdditionalAutoplay() {
    if(!this.additionalAutoplay)return this.lastAdditionalAutoplay??null;
    return structuredClone({local_only:true,native_verified:false,active:!this.additionalAutoplayClosing&&!this.additionalAutoplayInvalidation&&!this.additionalAutoplayStartupError,
      observation:this.additionalAutoplayObservation??null,invalidation:this.additionalAutoplayInvalidation,
      callbacks_pending:this.additionalAutoplayPending,callback_error_count:this.additionalAutoplayErrors,startup_error:this.additionalAutoplayStartupError,cleanup_pending:true});
  }
  async startAdditionalAdult(content, authority = {}) {
    if(this.options||this.additionalKeyword||this.additionalAutoplay||this.additionalAdult)throw Error('CONTENT_ALREADY_ACTIVE');
    this.additionalAdult=new AdultContentSession(this.document,content,authority,
      result=>this.onResult([{feature:'adult',...result}]));
    return [{feature:'adult',...await this.additionalAdult.start()}];
  }
  inspectAdditionalAdult() { return this.additionalAdult?.inspect()??this.lastAdditionalAdult??null; }
  releaseAdditionalAdult() {
    const session=this.additionalAdult;if(!session)return true;
    const cleanup=session.release();
    this.lastAdditionalAdult={...session.inspect(),cleanup};
    if(this.additionalAdult!==session)return false;
    const confirmed=cleanup.restored===true&&cleanup.cleanup_pending===false;
    if(confirmed)this.additionalAdult=null;
    return confirmed;
  }
  scan(inspectBody = true) {
    if (this.additionalAdult) return this.additionalAdult.scan().then(result=>[{feature:'adult',...result}]);
    if (this.additionalAutoplay) return [this.additionalAutoplay.scan()];
    if (this.additionalKeyword) return [{feature:'keywords', ...this.additionalKeyword.scan()}];
    if (!this.options) return [];
    // Disconnect while writing our own styles to avoid self-triggered observer loops.
    this.observer.disconnect();
    try {
      if (this.url !== this.document.location.href) {
        const featuresReleased = this.features.release(), gateReleased = this.gate.release();
        if (!featuresReleased || !gateReleased)
          return this.publish([{ feature: 'release', status: 'FAILED' }]);
        this.url = this.document.location.href; this.keywordBlocked = false;
        inspectBody = true;
      }
      const results = [];
      if (this.options.siteBlocked === true) {
        // Site BLOCK is owned by Core; no feature event or success claim here.
        return this.publish([{ feature: 'site', status: 'UNSUPPORTED' }]);
      }
      if (this.options.keywords?.enabled && (inspectBody || this.keywordBlocked)) {
        const keyword = this.keywordBlocked ? { blocked: true, status: 'SUPPORTED' }
          : inspectKeywords(this.document, this.options.keywords);
        if (keyword.blocked) {
          this.keywordBlocked = true;
          keyword.applied = this.gate.block();
          if (!keyword.applied) keyword.status = 'FAILED';
        }
        results.push({ feature: 'keywords', ...keyword });
      }
      if (!this.keywordBlocked) results.push(...this.features.apply(this.options.features ?? {}));
      return this.publish(results);
    } finally {
      if (this.options) this.observer.observe(this.document.documentElement, { subtree: true, childList: true,
        characterData: true, attributes: true, attributeFilter: ['href','class','style','hidden','aria-checked'] });
    }
  }
  publish(results) { this.onResult(results); return results; }
  // Local keyword-only cleanup selection. Core still owns scoped authority
  // and durable completion; this never releases a later/other feature handle.
  releaseAdditionalKeyword() {
    if (!this.additionalKeyword) return true;
    const cleanup = this.additionalKeyword.release();
    this.lastAdditionalKeyword = {...this.additionalKeyword.inspect(), cleanup};
    const confirmed = cleanup.restored === true && cleanup.cleanup_pending === false;
    if (confirmed) this.additionalKeyword = null;
    return confirmed;
  }
  release() {
    if (this.additionalAdult) return this.releaseAdditionalAdult();
    if (this.additionalAutoplay) {
      this.additionalAutoplayClosing=true;
      const cleanup=this.additionalAutoplay.release();
      const confirmed=cleanup.restored===true&&cleanup.cleanup_pending!==true&&this.additionalAutoplayPending===0;
      this.lastAdditionalAutoplay={...this.inspectAdditionalAutoplay(),active:false,cleanup,cleanup_pending:!confirmed};
      if(confirmed)this.additionalAutoplay=null;
      return confirmed;
    }
    if (this.additionalKeyword) return this.releaseAdditionalKeyword();
    this.observer?.disconnect();
    const window = this.document.defaultView;
    window.clearTimeout(this.timer); this.timer = null;
    window.clearTimeout(this.keywordTimer); this.keywordTimer = null;
    for (const event of ['popstate','hashchange','yt-navigate-finish']) window.removeEventListener(event, this.refresh);
    window.navigation?.removeEventListener('currententrychange', this.refresh);
    this.options = null; this.keywordBlocked = false;
    const features = this.features.release(), gate = this.gate.release();
    return features && gate;
  }
}

// Internal OPTION10 consumer only. Core supplies exact frozen-catalog matching,
// durable plan reservation and independent original-scope cleanup permission.
// No issuer, Worker receiver, media effect, PageGate or Server proof is added.
class AdultContentSession {
  #doc;#ledger;#policy;#authority;#claim;#url;#notify;
  #noticeSource=null;#notice=null;#lastNotice=null;#bodyPlan=null;#bodyTarget=null;
  #releasing=false;#cleaningNotice=false;
  #media=null;
  #started=false;#retired=false;#work=null;#queued=false;#listeners=[];#observer=null;#observerPending=false;
  #callbacks=0;#errors=0;#result={status:'UNCONFIRMED',blocked:false,applied_local:false};
  constructor(document,content,authority,notify){
    const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,p=content?.adult;
    const hosts=rows=>Array.isArray(rows)&&rows.every(r=>r&&typeof r.host==='string'&&r.host.length<=253
      &&r.host===r.host.toLowerCase()&&r.host.includes('.')&&r.host.split('.').every(x=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x))&&typeof r.include_subdomains==='boolean');
    if(content?.kind!=='CONTENT'||p?.scope!=='FOCUS_FROZEN'||typeof p.enabled!=='boolean'||!hosts(p.exceptions)||!hosts(p.custom_hosts)
      ||p.enabled&&(typeof p.artifact_id!=='string'||!p.artifact_id||!/^[a-f0-9]{64}$/.test(p.artifact_sha256)))throw Error('INVALID_ADULT_POLICY');
    if(!(authority.ledger instanceof ClaimLedger)||![authority.owner_binding_id,authority.binding_id].every(v=>typeof v==='string'&&uuid.test(v)))throw Error('INVALID_ADULT_SCOPE');
    this.#doc=document;this.#ledger=authority.ledger;this.#policy=freezeCopy(p);this.#authority=Object.freeze({...authority});this.#notify=notify;
    // DRAFT/NOT_ADOPTED separate purpose. Existing ADULT_HIDE grants never
    // enable notice insertion. Incomplete or absent suppliers leave it OFF.
    if(['reserve','canApply','canCleanup'].every(k=>typeof authority.notice?.[k]==='function'))this.#noticeSource=Object.freeze({...authority.notice});
    this.#claim=JSON.stringify(['ADULT',authority.owner_binding_id,authority.binding_id,crypto.randomUUID()]);
  }
  #context(plan=null){return Object.freeze({purpose:'ADULT_HIDE',owner_binding_id:this.#authority.owner_binding_id,binding_id:this.#authority.binding_id,claim:this.#claim,plan_id:plan?.plan_id??null});}
  #strict(value){if(value!==true){try{if(value&&typeof value.then==='function')Promise.resolve(value).catch(()=>{});}catch{}return false;}return true;}
  #current(plan=null){
    if(this.#retired)return false;
    try{
      const native=()=>this.#doc.defaultView?.document===this.#doc&&this.#doc.location.href===this.#url&&!this.#retired;
      if(!native()||!this.#strict(this.#authority.canApply?.(this.#context(plan)))||!native()){this.stop();return false;}
      return true;
    }catch{this.stop();return false;}
  }
  #cleanup(){try{return this.#strict(this.#authority.canCleanup?.(this.#context()));}catch{return false;}}
  #remove(entry){
    entry.removed=false;
    try{entry.target.removeEventListener(entry.type,entry.callback);if(!entry.installing)entry.removed=true;}catch{}
  }
  #listen(target,type,callback){
    if(!this.#current())return;
    const entry={target,type,callback,installing:true,removed:false};this.#listeners.push(entry);
    try{target.addEventListener(type,callback);}finally{entry.installing=false;entry.removed=false;if(this.#retired)this.#remove(entry);}
  }
  #disconnect(){if(this.#observerPending&&this.#observer){try{this.#observer.disconnect();this.#observerPending=false;}catch{}}}
  #schedule=()=>{
    if(this.#retired||this.#queued)return;
    this.#queued=true;queueMicrotask(()=>{this.#queued=false;if(!this.#retired)this.scan();});
  };
  async start(){
    if(this.#started)throw Error('ADULT_ALREADY_STARTED');this.#started=true;this.#url=this.#doc.location.href;
    if(this.#doc.defaultView?.top!==this.#doc.defaultView||!/^https?:$/.test(this.#doc.location.protocol)||!this.#current())throw Error('ADULT_AUTHORITY_UNCONFIRMED');
    try{
      this.#listen(this.#doc.defaultView,'pagehide',()=>this.stop());
      for(const name of ['popstate','hashchange','yt-navigate-finish'])this.#listen(this.#doc.defaultView,name,this.#schedule);
      if(this.#doc.defaultView.navigation)this.#listen(this.#doc.defaultView.navigation,'currententrychange',this.#schedule);
      if(this.#current()){
        this.#observerPending=true;this.#observer=new this.#doc.defaultView.MutationObserver(this.#schedule);
        if(this.#current())this.#observer.observe(this.#doc.documentElement,{subtree:true,childList:true});
        if(this.#retired)this.#disconnect();
      }
      return await this.scan();
    }catch{this.#result={status:'FAILED',blocked:false,applied_local:false};this.stop();return this.inspect();}
  }
  scan(){
    if(this.#work)return this.#work;
    // Queue before calling suppliers, so synchronous callbacks cannot reenter a
    // second scan. Release retains this in-flight original until it settles.
    this.#work=Promise.resolve().then(()=>this.#scan()).finally(()=>{this.#work=null;});
    return this.#work;
  }
  async #scan(){
    try{
      if(!this.#current())return this.inspect();
      const match=host=>{
        const result=this.#authority.matchCatalog?.(host);
        if(typeof result!=='boolean'){try{if(result&&typeof result.then==='function')Promise.resolve(result).catch(()=>{});}catch{}throw Error('CATALOG_UNCONFIRMED');}
        return result;
      };
      // Qualify the supplied catalog even for an adult-only exception. An
      // exception is not proof that a missing catalog is a usable feature.
      const listed=this.#policy.enabled?match(this.#doc.location.hostname):false;
      const decision=inspectAdultDomain(this.#doc.location.hostname,this.#policy,()=>listed);
      if(!this.#current())return this.inspect();
      this.#result={...decision,applied_local:false};
      if(decision.status!=='SUPPORTED')return this.#publish();
      if(!decision.blocked){
        if(this.#ledger.inspect(this.#claim).remaining_targets){
          if(!this.#cleanup()||!this.#ledger.release(this.#claim).restored)this.#result.status='FAILED';
        }
        this.#cleanNotice();
        return this.#publish();
      }
      const element=this.#doc.body;
      if(!element)throw Error('ADULT_TARGET_UNCONFIRMED');
      if(this.#ledger.isHiddenBy(this.#claim,element)){this.#result.applied_local=true;await this.#scanMedia();await this.#showNotice();return this.#publish();}
      const plan=this.#ledger.planHide(this.#claim,element),context=this.#context(plan);
      const reserved=await this.#authority.reserveHide?.(plan,context);
      if(reserved!==true||!this.#current(plan)||this.#doc.body!==element||element.ownerDocument!==this.#doc||!element.isConnected)throw Error('ADULT_RESERVATION_UNCONFIRMED');
      const applied=this.#ledger.applyHidePlan(plan,element,()=>this.#current(plan)&&this.#doc.body===element);
      this.#result.applied_local=applied===true&&this.#current(plan)&&this.#ledger.isHiddenBy(this.#claim,element,plan);
      if(!this.#result.applied_local)this.#result.status='FAILED';
      else{this.#bodyPlan=plan;this.#bodyTarget=element;await this.#scanMedia();await this.#showNotice();}
      return this.#publish();
    }catch{this.#result={status:'FAILED',blocked:false,applied_local:false};return this.#publish();}
  }
  async #scanMedia(){
    const source=this.#authority.media;
    // DRAFT distinct purpose, default OFF. No raw pause fallback or private
    // media ledger synthesized from a body-hide permission.
    if(!this.#media&&source?.plans instanceof MediaPausePlans&&['reserveResources','verifyResourcesSync','reservePause','commitPauseDispatch',
      'verifyPauseDispatchSync','recordPauseObservation','canApply','canCleanup'].every(k=>typeof source[k]==='function')){
      const bodyPlan=this.#bodyPlan,target=this.#bodyTarget;
      this.#media=new AdultMediaConsumer(this.#doc,source,{owner_binding_id:this.#authority.owner_binding_id,binding_id:this.#authority.binding_id,body_plan_id:bodyPlan.plan_id},
        ()=>this.#bodyPlan===bodyPlan&&this.#doc.body===target&&this.#current(bodyPlan)&&this.#ledger.isHiddenBy(this.#claim,target));
    }
    await this.#media?.scan();
  }
  #noticeContext(attempt){return Object.freeze({purpose:'ADULT_NOTICE',owner_binding_id:this.#authority.owner_binding_id,binding_id:this.#authority.binding_id,
    claim:attempt.plan.claim,plan_id:attempt.plan.plan_id,body_plan_id:attempt.plan.body_plan_id});}
  #noticeBaseCurrent(attempt){
    try{return this.#notice===attempt&&this.#doc.documentElement===attempt.parent&&attempt.plan.body_plan_id===this.#bodyPlan?.plan_id
      &&this.#bodyTarget===this.#doc.body&&this.#current(this.#bodyPlan)&&this.#ledger.isHiddenBy(this.#claim,this.#bodyTarget)
      &&this.#doc.defaultView?.document===this.#doc&&this.#doc.location.href===this.#url&&this.#doc.documentElement===attempt.parent;}catch{return false;}
  }
  #noticeCurrent(attempt){
    try{return this.#noticeBaseCurrent(attempt)&&this.#strict(this.#noticeSource.canApply(this.#noticeContext(attempt)))&&this.#noticeBaseCurrent(attempt);}catch{return false;}
  }
  async #showNotice(){
    if(!this.#noticeSource)return;
    if(this.#notice)return; // Same original is never reserved/inserted again.
    const plan=freezeCopy({plan_id:crypto.randomUUID(),claim:JSON.stringify(['ADULT_NOTICE',this.#authority.owner_binding_id,this.#authority.binding_id,crypto.randomUUID()]),
      body_plan_id:this.#bodyPlan.plan_id,effect:'INSERT_OWN_NOTICE',template_id:'ADULT_RESTRICTION_LOCAL_V1',parent:'DOCUMENT_ELEMENT',original:{connected:false}});
    const a={plan,parent:this.#doc.documentElement,node:null,pending:true,state:'RESERVING'};this.#notice=a;
    try{
      // Core's reservation callback authenticates the distinct notice purpose.
      // Effect permission is checked only AFTER durable ACK, never used as the
      // admission condition for obtaining that reservation in the first place.
      if(!this.#noticeBaseCurrent(a))throw Error('NOTICE_AUTHORITY_UNCONFIRMED');
      const ack=await this.#noticeSource.reserve(plan,this.#noticeContext(a));
      if(ack!==true||!this.#noticeCurrent(a))throw Error('NOTICE_RESERVATION_UNCONFIRMED');
      // Allocate no visible DOM before the exact plan's durable ACK. Store the
      // own node reference BEFORE any append that can mutate and then throw.
      const node=this.#doc.createElement('aside');a.node=node;
      node.dataset.focurveRestriction='adult';node.setAttribute('role','status');node.setAttribute('aria-label','FOCURVE 페이지 제한 안내');
      node.style.cssText='position:fixed;inset:0;z-index:2147483647;overflow:auto;display:block!important';
      const root=node.attachShadow?node.attachShadow({mode:'open'}):node;
      const style=this.#doc.createElement('style');style.textContent=restrictionStyles;
      const main=this.#doc.createElement('section');main.className='fc-restriction';
      const brand=this.#doc.createElement('p');brand.className='fc-brand';brand.textContent='FOCURVE';
      const copy=this.#doc.createElement('p');copy.className='fc-reason';copy.textContent='현재 집중 정책에 따른 페이지 제한 안내입니다. 해제 상태는 확장에서 확인해 주세요.';
      main.append(brand,copy);root.append(style,main);
      if(!this.#noticeCurrent(a)||node.ownerDocument!==this.#doc||node.parentNode)throw Error('NOTICE_TARGET_CHANGED');
      a.state='INSERTING';a.parent.append(node);
      if(!this.#noticeCurrent(a)||node.ownerDocument!==this.#doc||node.parentNode!==a.parent||!node.isConnected
        ||this.#doc.defaultView.getComputedStyle(node).display==='none')throw Error('NOTICE_UNCONFIRMED');
      a.state='VISIBLE_LOCAL';
    }catch{a.state='UNCONFIRMED';}
    finally{a.pending=false;if(this.#retired)this.#cleanNotice();}
  }
  #cleanNotice(){
    const a=this.#notice;if(!a)return true;
    if(this.#cleaningNotice)return false;
    this.#cleaningNotice=true;
    try{
      if(a.pending||!this.#strict(this.#noticeSource.canCleanup(this.#noticeContext(a))))return false;
      if(a.node){
        if(a.node.ownerDocument!==this.#doc)return false;
        a.node.remove();
        if(a.node.parentNode||a.node.isConnected||a.node.ownerDocument!==this.#doc)return false;
      }
      // Remove only the original own reference; never query/remove another
      // owner's UI or turn local cleanup into a Core closure acknowledgement.
      this.#lastNotice={enabled:true,state:'REMOVED_LOCAL',visible_local:false,cleanup_pending:false};
      if(this.#notice===a)this.#notice=null;
      return true;
    }catch{return false;}finally{this.#cleaningNotice=false;}
  }
  #publish(){
    const result=this.inspect();this.#callbacks++;let pending=false;
    try{const output=this.#notify(result);if(output&&typeof output.then==='function'){pending=true;Promise.resolve(output).then(()=>{this.#callbacks--;},()=>{this.#errors++;this.#callbacks--;});}}
    catch{this.#errors++;}finally{if(!pending)this.#callbacks--;}
    return this.inspect();
  }
  stop(){this.#retired=true;this.#media?.retire();this.#disconnect();for(const entry of this.#listeners)if(!entry.removed)this.#remove(entry);}
  #localPending(){return this.#ledger.inspect(this.#claim).remaining_targets>0||!!this.#notice||!!this.#work||this.#queued||!!this.#callbacks||!!this.#errors
    ||this.#listeners.some(e=>!e.removed)||this.#observerPending||this.#media?.snapshot().cleanup_pending===true;}
  inspect(){
    const own=this.#ledger.inspect(this.#claim),listeners=this.#listeners.filter(e=>!e.removed).length;
    const a=this.#notice;let visible=false;
    try{visible=!!a?.node&&a.node.ownerDocument===this.#doc&&this.#doc.defaultView?.document===this.#doc&&a.node.parentNode===a.parent&&a.node.isConnected
      &&this.#doc.defaultView.getComputedStyle(a.node).display!=='none'&&this.#doc.defaultView.getComputedStyle(a.node).visibility!=='hidden';}catch{}
    const notice=a?{enabled:true,state:a.state,visible_local:visible,reservation_pending:a.pending,cleanup_pending:true}
      :this.#lastNotice??{enabled:!!this.#noticeSource,state:this.#noticeSource?'NOT_STARTED':'OFF',visible_local:false,cleanup_pending:false};
    return structuredClone({...this.#result,local_only:true,native_verified:false,core_connected:false,coverage:this.#media?'BODY_HIDE_WITH_DRAFT_MEDIA':this.#noticeSource?'BODY_HIDE_WITH_DRAFT_NOTICE':'BODY_HIDE_ONLY',notice,
      media:this.#media?.snapshot()??{enabled:false,cleanup_pending:false},active:this.#started&&!this.#retired,
      remaining_targets:own.remaining_targets,scan_in_progress:!!this.#work,scan_scheduled:this.#queued,callbacks_pending:this.#callbacks,callback_error_count:this.#errors,
      listeners_pending:listeners,observer_pending:this.#observerPending,release_in_progress:this.#releasing,notice_cleanup_in_progress:this.#cleaningNotice,
      cleanup_pending:this.#localPending()||this.#releasing||this.#cleaningNotice});
  }
  release(){
    if(this.#releasing)return {restored:false,remaining_targets:this.#ledger.inspect(this.#claim).remaining_targets,error_count:0,cleanup_pending:true,local_only:true,native_verified:false};
    this.#releasing=true;
    try{
    this.stop();let result={restored:false,remaining_targets:this.#ledger.inspect(this.#claim).remaining_targets,error_count:0};
    if(this.#cleanup())result=this.#ledger.release(this.#claim);
    this.#cleanNotice();
    this.#media?.release();
    const pending=this.#localPending();
    return {...result,restored:result.restored===true&&!pending,cleanup_pending:pending||result.restored!==true,local_only:true,native_verified:false};
    }finally{this.#releasing=false;}
  }
}

// OPTION10 PAGE_GATE media composition. Reuses the existing same-document
// MediaPausePlans algorithm unchanged; IG01 purpose/issued authority is NOT
// reused. All callbacks below are DRAFT_NOT_ADOPTED qualified Core suppliers.
class AdultMediaConsumer {
  #doc;#source;#base;#plans;#resources;#receipt;#initial=null;#initialPending=false;#admitted=false;
  #closed=false;#installing=false;#removing=false;#listener='NOT_ATTEMPTED';#releasing=false;
  #records=[];#pending=new Map();#latest=new WeakMap();#cleanup=null;#timeout;#initialAbort=new AbortController();
  constructor(document,source,scope,base){
    this.#doc=document;this.#source=Object.freeze({...source});this.#base=base;this.#plans=source.plans;this.#timeout=source.timeoutMs??5000;
    if(!Number.isSafeInteger(this.#timeout)||this.#timeout<=0)throw Error('ADULT_MEDIA_TIMEOUT_INVALID');
    this.#resources=freezeCopy({...scope,purpose:'ADULT_MEDIA_RESOURCES',instance_id:crypto.randomUUID(),
      claim:JSON.stringify(['ADULT_MEDIA',scope.owner_binding_id,scope.binding_id,crypto.randomUUID()]),resources:{play_listener:{event:'play',capture:true}}});
  }
  #strict(value){if(value===true)return true;try{if(value&&typeof value.then==='function')Promise.resolve(value).catch(()=>{});}catch{}return false;}
  #current(input=this.#resources){
    if(this.#closed)return false;
    try{if(this.#base()&&!this.#closed&&this.#strict(this.#source.canApply(input))&&!this.#closed&&this.#base())return true;}catch{}
    this.retire();return false;
  }
  #target(element){return element?.ownerDocument===this.#doc&&element.isConnected&&this.#doc.body?.contains(element)
    &&element.matches('video,audio')&&!element.closest('[data-focurve-restriction],[data-focurve-ui]');}
  #play=event=>{if(this.#admitted&&this.#listener==='ATTACHED'&&this.#current()&&this.#target(event.target))this.#queue(event.target);};
  async #start(){
    this.#initialPending=true;this.#listener='RESERVING';
    const timer=setTimeout(()=>{this.#closed=true;this.#initialAbort.abort();this.retire();},this.#timeout);timer.unref?.();
    try{
      // The reservation supplier authenticates the distinct resource purpose.
      if(this.#closed||!this.#base())throw Error('ADULT_MEDIA_SCOPE_UNCONFIRMED');
      this.#receipt=freezeCopy(await this.#source.reserveResources(this.#resources,{signal:this.#initialAbort.signal}));
      if(this.#closed||!this.#base()||!this.#strict(this.#source.verifyResourcesSync(this.#resources,this.#receipt))||!this.#current())throw Error('ADULT_MEDIA_INITIAL_UNCONFIRMED');
      this.#admitted=true;this.#installing=true;this.#listener='UNCONFIRMED';
      try{this.#doc.addEventListener('play',this.#play,true);}finally{this.#installing=false;this.#listener='UNCONFIRMED';if(this.#closed)this.#remove();}
      if(!this.#current())throw Error('ADULT_MEDIA_RETIRED_DURING_INSTALL');
      this.#listener='ATTACHED';
    }catch{this.retire();}finally{clearTimeout(timer);this.#initialPending=false;}
  }
  async scan(){
    this.#initial??=this.#start();await this.#initial;
    if(!this.#admitted||this.#listener!=='ATTACHED'||!this.#current())return;
    const tasks=[];for(const element of this.#doc.querySelectorAll('video,audio'))if(this.#target(element))tasks.push(this.#queue(element));
    await Promise.all(tasks);
  }
  #queue(element){
    if(this.#pending.has(element))return this.#pending.get(element).task;
    const prior=this.#latest.get(element);
    // An uncertain dispatch is never replayed. A later user play may get a NEW
    // plan only after a positively observed previous local pause, not an ERROR.
    if(prior&&(prior.observation?.result?.result!=='PAUSED_LOCAL'||element.paused===true))return;
    if(!this.#current()||!this.#target(element))return;
    let plan;try{plan=this.#plans.planPause(this.#resources.claim,element);}catch{return;}
    const input=freezeCopy({purpose:'ADULT_MEDIA_PAUSE',instance_id:this.#resources.instance_id,owner_binding_id:this.#resources.owner_binding_id,
      binding_id:this.#resources.binding_id,body_plan_id:this.#resources.body_plan_id,plan});
    const record={input,element,state:'PENDING',cancelled:false,pending:true,controller:new AbortController(),observation:null,observation_state:'NOT_ATTEMPTED'};
    this.#records.push(record);this.#latest.set(element,record);this.#pending.set(element,record);
    // Resource/scope readiness admits persistence; pause capability becomes
    // meaningful only AFTER its DISPATCHING commit is independently verified.
    const admitted=()=>!record.cancelled&&this.#current()&&this.#target(element)&&!record.cancelled;
    const current=()=>admitted()&&this.#current(input)&&admitted();
    const timer=setTimeout(()=>{record.cancelled=true;record.state='TIMEOUT';record.controller.abort();},this.#timeout);timer.unref?.();
    record.task=(async()=>{
      try{
        const receipt=freezeCopy(await this.#source.reservePause(input,{signal:record.controller.signal}));
        if(!admitted()){record.state='CANCELLED';return;}
        const dispatch=freezeCopy(await this.#source.commitPauseDispatch(input,receipt,{signal:record.controller.signal}));
        if(!admitted()||!this.#strict(this.#source.verifyPauseDispatchSync(input,receipt,dispatch))||!current()){record.state='DENIED';return;}
        const result=this.#plans.applyPausePlan(plan,element,current);
        record.observation=freezeCopy({result,local_only:true,native_verified:false});record.state=result===false?'DENIED':'OBSERVED_LOCAL';
      }catch{record.state='UNCONFIRMED';}
      finally{
        clearTimeout(timer);record.observation??=freezeCopy({result:record.state,local_only:true,native_verified:false});record.observation_state='UNCONFIRMED';
        try{await this.#source.recordPauseObservation(input,record.observation);record.observation_state='REPLY_OBSERVED_LOCAL';}catch{}
        record.pending=false;if(this.#pending.get(element)===record)this.#pending.delete(element);
      }
    })();return record.task;
  }
  #remove(){
    if(this.#removing)return false;
    if(['NOT_ATTEMPTED','REMOVED','RESERVING'].includes(this.#listener)&&!this.#installing)return true;
    this.#removing=true;this.#listener='UNCONFIRMED';
    try{this.#doc.removeEventListener('play',this.#play,true);if(!this.#installing)this.#listener='REMOVED';}catch{}finally{this.#removing=false;}
    return this.#listener==='REMOVED';
  }
  retire(){
    this.#closed=true;this.#initialAbort.abort();
    this.#plans.observeOwnCleanup(this.#resources.claim,()=>false); // Own tombstone only; never shared suspend().
    for(const r of this.#records){r.cancelled=true;r.controller.abort();}this.#remove();
  }
  #removed(){return !this.#installing&&!this.#removing&&['NOT_ATTEMPTED','RESERVING','REMOVED'].includes(this.#listener);}
  release(){
    if(this.#releasing)return;
    this.#releasing=true;
    try{
      this.retire();if(this.#cleanup?.local_cleanup_observed)return;
      if(this.#initialPending||this.#records.some(r=>r.pending)||!this.#removed()||!this.#strict(this.#source.canCleanup(this.#resources)))return;
      this.#cleanup=this.#plans.observeOwnCleanup(this.#resources.claim,()=>this.#removed()&&!this.#initialPending&&!this.#records.some(r=>r.pending)
        &&this.#strict(this.#source.canCleanup(this.#resources)));
    }catch{}finally{this.#releasing=false;}
  }
  snapshot(){return freezeCopy({enabled:true,local_only:true,native_verified:false,retired:this.#closed,instance_id:this.#resources.instance_id,
    resource_state:this.#listener,resources_pending:this.#initialPending,own_resources_removed_local:this.#removed(),callbacks_pending:this.#records.filter(r=>r.pending).length,
    local_cleanup_observed:this.#cleanup?.local_cleanup_observed===true,cleanup_observation:this.#cleanup,cleanup_pending:true,
    // No closure supplier exists here. Even complete local cleanup keeps the
    // original durable reservation UNKNOWN; never play/unmute/seek on release.
    records:this.#records.map(r=>({input:r.input,state:r.state,callback_pending:r.pending,observation:r.observation,observation_state:r.observation_state})),
    pause_ledger:this.#plans.snapshot(this.#resources.claim)});}
}
