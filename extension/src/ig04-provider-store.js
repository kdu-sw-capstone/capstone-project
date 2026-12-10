import {valid as validMember} from '../member-a1/contract.mjs';
import {validP1} from '../member-a1/p1.mjs';
import {canonical,digest} from '../a1/contract.mjs';
import {boundContext,freezeCopy} from '../content/local-evidence.mjs';

const copy = structuredClone;
const equal = (a,b) => canonical(a) === canonical(b);
const need = (ok,code) => { if (!ok) throw Error(code); };
const prefix = 'ig04:provider:';
const key = (kind,id) => prefix + kind + ':' + id;
const label = x => typeof x === 'string' && x.length > 0 && x.length <= 512;

/** Private persistence seam. Not an issuer, Wire endpoint or authenticated provider.
 * Caller must supply a synchronous trusted guard over this transaction's rows.
 * No default allow; no external await inside the transaction. All authority
 * transitions and this store's writes must share the same A1Store/database.
 */
export class IG04ProviderStore {
  #watchAdmissionFences=new Map();
  constructor(store,{guard}={}) {
    need(store && typeof store.atomic === 'function','IG04_STORE_REQUIRED');
    this.store=store; this.guard=guard ?? (()=>false);
  }

  /** Inactive YT03 private preimage storage, NOT an issued grant/public ACK.
   * The supplied purpose-specific guard must verify actual issued/native/profile
   * and current owner/generation in BOTH transactions. No default qualifier or
   * approval is created. A matching Content plan ID is returned only after exact
   * protected commit/readback; local DOM restoration never closes this duty.
   */
  async reserveWatchHide(id,expected,value,{signal=null}={}) {
    expected=copy(expected);need(label(id)&&expected,'YT03_HIDE_AUTHORITY_REQUIRED');
    const input=copy(value),uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
    const p=input?.plan,c=input?.context,i=p?.reservation_identity;
    need(input&&Object.keys(input).sort().join(',')==='context,issued,plan'&&input.issued?.key,'YT03_HIDE_INPUT_REQUIRED');
    boundContext(c,c.scope,c.scope?.generation);
    need(p&&Object.keys(p).sort().join(',')==='claim,document_instance_id,gate_id,generation,plan_id,properties,reservation_identity'
      &&[p.plan_id,p.gate_id,p.document_instance_id].every(uuid)&&p.generation===c.scope.generation
      &&typeof p.claim==='string'&&p.claim.length>0&&p.claim.length<=256,'YT03_HIDE_PLAN_INVALID');
    need(Array.isArray(p.properties)&&p.properties.length===2,'YT03_HIDE_PLAN_INVALID');
    for(const [n,prop]of p.properties.entries()){
      need(prop&&Object.keys(prop).sort().join(',')==='current,property,restore,target'&&prop.property===['display','inert'][n],'YT03_HIDE_PLAN_INVALID');
      for(const k of ['current','restore','target']){const v=prop[k];need(v&&Object.keys(v).sort().join(',')===(n===0?'priority,value':'value')
        &&(n===0?typeof v.value==='string'&&v.value.length<=4096&&['','important'].includes(v.priority):typeof v.value==='boolean'),'YT03_HIDE_PLAN_INVALID');}
    }
    need(equal(p.properties[0].target,{value:'none',priority:'important'})&&equal(p.properties[1].target,{value:true})
      &&i&&Object.keys(i).sort().join(',')==='context_sha256,gate_id,generation,operation_id,plan_id,plan_sha256'
      &&i.gate_id===p.gate_id&&i.plan_id===p.plan_id&&i.operation_id===c.operation_id&&i.generation===c.scope.generation,'YT03_HIDE_IDENTITY_MISMATCH');
    const {reservation_identity,...base}=p;
    need(i.context_sha256===await digest(c)&&i.plan_sha256===await digest({...base,context_sha256:i.context_sha256}),'YT03_HIDE_HASH_MISMATCH');
    const original={context:c,issued:input.issued,plan:p},sha256=await digest(original);
    const key='ig04:provider:yt03-hide:'+await digest([id,c.scope.binding_id,c.operation_id,p.plan_id]);
    const guard=this.guard,storage=this.store;
    const args={id,expected,purpose:'YT03_WATCH_HIDE_DRAFT',key,context:c,issued:input.issued,plan:p};
    const check=rows=>{
      need(this.guard===guard&&this.store===storage&&!signal?.aborted,'YT03_HIDE_CURRENT_UNCONFIRMED');
      this.authority(rows,id,expected);
      need(rows.some(row=>equal(row,input.issued)),'YT03_HIDE_ISSUED_CHANGED');
    };
    const saved=await this.atomic('yt03Hide:reserve',args,(rows,md)=>{
      check(rows);const old=rows.find(row=>row.key===key);
      if(old){need(old.version===1&&old.phase==='RESERVED'&&old.authorityId===id&&old.kind==='YT03_HIDE_DUTY_DRAFT_1'&&old.original_sha256===sha256&&equal(old.original,original)
        &&old.cleanup_pending===true,'YT03_HIDE_PLAN_CONFLICT');return old;}
      const row={key,kind:'YT03_HIDE_DUTY_DRAFT_1',version:1,authorityId:id,original,original_sha256:sha256,phase:'RESERVED',cleanup_pending:true};md.add(row);return row;
    });
    const restored=await this.atomic('yt03Hide:readback',args,(rows)=>{
      check(rows);const actual=rows.find(row=>row.key===key);need(equal(actual,saved),'YT03_HIDE_READBACK_UNCONFIRMED');return actual;
    });
    need(this.guard===guard&&this.store===storage&&!signal?.aborted,'YT03_HIDE_CURRENT_UNCONFIRMED');
    return Object.freeze({local_only:true,authority:false,plan_id:p.plan_id,record_key:key,record_sha256:restored.original_sha256,cleanup_pending:true});
  }

  // Adopted direction, private declaration only. Opaque profile/issued/native
  // originals retain their producer's schema: the purpose guard must validate
  // their actual eligibility/profile/document meaning, never labels alone.
  #watchAdmissionSnapshot(rows,id,expected,d,now) {
    const authority=this.authority(rows,id,expected);
    const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x),hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
    need(d&&Object.keys(d).sort().join(',')==='artifact_sha256,attachment,context,execute_before,native_not_after,route_profile_sha256,sources','YT03_ADMISSION_DECLARATION');
    const c=boundContext(d.context,d.context?.scope,d.context?.scope?.generation),scope=c.scope;
    need(hash(d.artifact_sha256)&&hash(d.route_profile_sha256)&&d.sources
      &&Object.keys(d.sources).sort().join(',')==='issued,native,package,profile,selection','YT03_ADMISSION_DECLARATION');
    const snapshot={};
    for(const [name,ref]of Object.entries(d.sources)){
      // Native identity is already produced as a protected P1 sidecar. Read
      // that original directly; never copy it into a newly asserted wrapper or
      // interpret its Shorts execution authority as a YT03 grant. The separate
      // purpose guard still qualifies actual YT03 profile/issued/current source.
      if(name==='native'&&ref&&Object.keys(ref).sort().join(',')==='key,record_version,sha256'){
        need(ref.key==='a1:p1:NATIVE_BINDING_PROOF:'+scope.binding_id&&uuid(ref.record_version)&&hash(ref.sha256),'YT03_NATIVE_REFERENCE');
        const native=rows.find(r=>r.key===ref.key),b=rows.find(r=>r.key==='a1:binding:'+scope.binding_id),a=rows.find(r=>r.key==='a1:aggregate:'+scope.focus_ref?.session_id),fence=rows.find(r=>r.key==='a1:owner-fence');
        need(native?.record_kind==='NATIVE_BINDING_PROOF'&&validP1(native)&&native.phase==='ATTESTED'&&native.record_version===ref.record_version,'YT03_NATIVE_ORIGINAL_UNAVAILABLE');
        need(b?.record_kind==='A1_BINDING'&&validMember(b,'binding')&&a&&validMember(a,'aggregate')&&fence?.transitioning===false&&fence.owner_context===authority.owner
          &&native.owner_context===authority.owner&&b.scope?.owner_context===authority.owner&&a.owner_context===authority.owner
          &&native.executor_id===scope.executor_id&&b.scope.executor_id===scope.executor_id&&a.executor_id===scope.executor_id
          &&native.session_id===scope.focus_ref?.session_id&&b.scope.session_id===native.session_id&&a.session_id===native.session_id
          &&b.scope.binding_id===scope.binding_id&&b.scope.scope_epoch===scope.scope_epoch&&native.binding_id===scope.binding_id,'YT03_NATIVE_OWNER_SCOPE');
        need(b.ordinary_authority==='ACTIVE'&&b.readiness==='READY'&&b.resolution==='NONE'&&b.apply_closed===false
          &&typeof a.session_status==='string'&&a.intent!=='END'&&!['ENDED','START_FAILED','INTERRUPTED','PAUSED','PAUSING','UNKNOWN'].includes(a.session_status)
          &&!a.nr_first_failure&&!a.dp_first_failure,'YT03_NATIVE_NOT_CURRENT');
        need(native.fence_epoch===fence.epoch&&native.creation_boot===a.boot_epoch&&native.profile===a.profile_epoch
          &&native.generation===scope.generation&&a.generation===scope.generation
          &&native.document_id===scope.document_id&&b.scope.document_id===scope.document_id&&native.tab_id===scope.tab_id&&b.scope.tab_id===scope.tab_id
          &&native.frame_id===0&&b.scope.frame_id===0&&native.native_url_sha256===scope.url_sha256
          &&native.registration_epoch===b.registration_epoch&&native.content_instance===b.scope.content_instance_id
          &&native.snapshot_sha256===scope.focus_ref.snapshot_sha256&&equal(b.scope.snapshot_ref,a.snapshot_ref)
          &&b.scope.snapshot_ref?.policy_snapshot_id===scope.focus_ref.snapshot_id&&b.scope.snapshot_ref?.snapshot_format===scope.focus_ref.snapshot_format
          &&b.scope.snapshot_ref?.snapshot_sha256===scope.focus_ref.snapshot_sha256,'YT03_NATIVE_GENERATION_SCOPE');
        snapshot.native=native;snapshot.native_scope=copy(b.scope);continue;
      }
      need(ref&&Object.keys(ref).sort().join(',')==='localId,sha256,version'&&label(ref.localId)&&Number.isSafeInteger(ref.version)&&ref.version>0&&hash(ref.sha256),'YT03_ADMISSION_REFERENCE');
      const source=rows.find(r=>r.key===key('original',canonical([id,ref.localId])));
      need(source&&source.authorityId===id&&source.localId===ref.localId&&source.version===ref.version&&source.closedBy===null,'YT03_ADMISSION_SOURCE_UNAVAILABLE');snapshot[name]=source;
    }
    const ref=d.attachment;
    need(ref&&Object.keys(ref).sort().join(',')==='attachment_id,key,payload_sha256'&&uuid(ref.attachment_id)&&hash(ref.payload_sha256),'YT03_ADMISSION_ATTACHMENT');
    const attachment=rows.find(r=>r.key===ref.key),a=attachment?.original,selection=snapshot.selection.original,pack=snapshot.package.original;
    need(attachment?.version===2&&attachment.authorityId===id&&a?.format_version==='AMVP_FOCUS_ATTACHMENT_1'
      &&a.attachment_id===ref.attachment_id&&a.payload_sha256===ref.payload_sha256&&a.owner_binding_id===scope.owner_binding_id
      &&a.executor_id===scope.executor_id&&equal(a.focus_ref,scope.focus_ref),'YT03_ADMISSION_ATTACHMENT');
    const required=['negotiation_id','executor_id','result','capability_receipt_id','verified_artifact_sha256','verification_ref','selected','expires_at','selected_feature_ids','owner_binding_id','owner_epoch'];
    need(selection&&Object.keys(selection).length===required.length&&required.every(k=>Object.hasOwn(selection,k))
      &&selection.result==='SELECTED_VERIFIED'&&uuid(selection.negotiation_id)&&uuid(selection.capability_receipt_id)
      &&selection.owner_binding_id===scope.owner_binding_id&&selection.owner_epoch===scope.owner_epoch&&selection.executor_id===scope.executor_id
      &&selection.capability_receipt_id===a.capability_receipt_id&&selection.verified_artifact_sha256===d.artifact_sha256
      &&typeof selection.verification_ref==='string'&&selection.verification_ref.length>0&&selection.verification_ref.length<=120
      &&selection.selected?.ADDITIONAL_CONTENT==='AMVP_CONTENT_2'&&Array.isArray(selection.selected_feature_ids)
      &&selection.selected_feature_ids.includes('YT-03')&&selection.selected_feature_ids.length<=16
      &&new Set(selection.selected_feature_ids).size===selection.selected_feature_ids.length
      &&selection.selected_feature_ids.every(f=>/^(YT-0[1-9]|YT-10|IG-0[1-6])$/.test(f)),'YT03_ADMISSION_SELECTION');
    const streams={RUNTIME_POLICY:'AMVP_RUNTIME_PACKAGE_1',RUNTIME_USAGE:'AMVP_BROWSER_USAGE_2',RUNTIME_REPORT:'AMVP_RUNTIME_REPORT_1',ADDITIONAL_CONTENT:'AMVP_CONTENT_2',ADDITIONAL_EVENT:'AMVP_ACCESS_EVENT_1',FOCUS_CONTROL:'AMVP_FOCUS_CONTROL_1'};
    need(selection.selected&&typeof selection.selected==='object'&&!Array.isArray(selection.selected)
      &&Object.entries(selection.selected).every(([k,v])=>streams[k]===v),'YT03_ADMISSION_SELECTION');
    need(pack?.format_version==='AMVP_RUNTIME_PACKAGE_1'&&pack.owner_binding_id===scope.owner_binding_id&&pack.executor_id===scope.executor_id
      &&pack.package_id===scope.package_id&&pack.runtime_revision===scope.runtime_revision&&pack.next_focus_revision===a.config_revision
      &&pack.capability_receipt_id===a.capability_receipt_id&&equal(pack.focus_defaults,a.content)
      &&a.content?.features?.some(f=>f.feature_id==='YT-03'&&f.enabled===true&&f.required===true),'YT03_ADMISSION_PACKAGE');
    const instant=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(Date.parse(v)).toISOString()===v;
    need([selection.expires_at,d.execute_before,d.native_not_after].every(instant)&&typeof now==='function','YT03_ADMISSION_LIFETIME');
    const at=now();if(at&&typeof at.then==='function')Promise.resolve(at).catch(()=>{});need(Number.isSafeInteger(at)&&at>=0&&[selection.expires_at,d.execute_before,d.native_not_after].every(v=>at<Date.parse(v)),'YT03_ADMISSION_EXPIRED');
    snapshot.attachment=attachment;return snapshot;
  }
  async #watchAdmissionHashes(snapshot,d){
    for(const [name,ref]of Object.entries(d.sources))need(await digest(name==='native'&&ref.key?snapshot.native:snapshot[name].original)===ref.sha256,'YT03_ADMISSION_SOURCE_HASH');
    if(d.sources.native.key)need(await digest(snapshot.native_scope)===snapshot.native.scope_sha256,'YT03_NATIVE_SCOPE_HASH');
    const {payload_sha256,...body}=snapshot.attachment.original;need(await digest(body)===payload_sha256,'YT03_ADMISSION_ATTACHMENT_HASH');
  }
  async registerWatchAdmission(id,expected,viewId,value,{now}={}) {
    const d=freezeCopy(value),token=copy(expected);need(label(viewId)&&typeof now==='function','YT03_ADMISSION_INPUT');
    const storage=this.store,guard=this.guard,args={id,expected:token,viewId,declaration:d,purpose:'YT03_ADMISSION_ORIGINAL_VIEW'};
    const stable=()=>need(this.store===storage&&this.guard===guard,'YT03_ADMISSION_SOURCE_CHANGED');
    const snapshot=await this.atomic('yt03Admission:lookup',args,rows=>{stable();return this.#watchAdmissionSnapshot(rows,id,token,d,now);});
    await this.#watchAdmissionHashes(snapshot,d);stable();
    const k='ig04:provider:yt03-admission:'+canonical([id,viewId]);
    const body={key:k,kind:'YT03_ADMISSION_ORIGINAL_VIEW_1',version:1,authority:false,declaration:d,snapshot},row={...body,content_sha256:await digest(body)};
    await this.atomic('yt03Admission:register',args,(rows,md)=>{
      stable();need(equal(this.#watchAdmissionSnapshot(rows,id,token,d,now),snapshot),'YT03_ADMISSION_SOURCE_CHANGED');
      const old=rows.find(r=>r.key===k);if(old){need(equal(old,row),'YT03_ADMISSION_CONFLICT');return old;}md.add(row);return row;
    });
    return this.readWatchAdmission(id,token,viewId,{now});
  }
  async readWatchAdmission(id,expected,viewId,{now}={}) {
    const token=copy(expected);need(label(viewId)&&typeof now==='function','YT03_ADMISSION_INPUT');
    const storage=this.store,guard=this.guard,k='ig04:provider:yt03-admission:'+canonical([id,viewId]);
    const retire=()=>this.#watchAdmissionFences.set(k,(this.#watchAdmissionFences.get(k)??0n)+1n);
    try{
    const args={id,expected:token,viewId,purpose:'YT03_ADMISSION_ORIGINAL_VIEW'};
    const stable=()=>need(this.store===storage&&this.guard===guard,'YT03_ADMISSION_SOURCE_CHANGED');
    const load=rows=>{stable();const row=rows.find(r=>r.key===k);need(row?.kind==='YT03_ADMISSION_ORIGINAL_VIEW_1'&&row.version===1&&row.authority===false,'YT03_ADMISSION_UNAVAILABLE');
      need(equal(this.#watchAdmissionSnapshot(rows,id,token,row.declaration,now),row.snapshot),'YT03_ADMISSION_SOURCE_CHANGED');return row;};
    const row=await this.atomic('yt03Admission:read',args,load),{content_sha256,...body}=row;
    need(await digest(body)===content_sha256,'YT03_ADMISSION_VIEW_HASH');await this.#watchAdmissionHashes(row.snapshot,row.declaration);stable();
    const again=await this.atomic('yt03Admission:read',args,load);need(equal(again,row),'YT03_ADMISSION_SOURCE_CHANGED');
    const original=freezeCopy(row),fence=this.#watchAdmissionFences.get(k)??0n;let live=true;
    const isCurrent=()=>{if(!live||(this.#watchAdmissionFences.get(k)??0n)!==fence){live=false;return false;}try{
      stable();const at=now(),d=original.declaration,s=original.snapshot.selection.original;
      if(at&&typeof at.then==='function')Promise.resolve(at).catch(()=>{});
      need(Number.isSafeInteger(at)&&at>=0&&[s.expires_at,d.execute_before,d.native_not_after].every(v=>at<Date.parse(v)),'YT03_ADMISSION_EXPIRED');
      // Empty rows deliberately cannot be mistaken for a fresh protected read.
      // The qualified guard must check its actual live source/current token.
      const value=guard('yt03Admission:current',copy({...args,content_sha256,context:d.context,sources:d.sources}),[]);
      if(value&&typeof value.then==='function')Promise.resolve(value).catch(()=>{});
      stable();need(value===true,'YT03_ADMISSION_CURRENT_UNAVAILABLE');return true;
    }catch{live=false;retire();return false;}};
    need(isCurrent(),'YT03_ADMISSION_CURRENT_UNAVAILABLE');return Object.freeze({original,isCurrent});
    }catch(error){retire();throw error;}
  }
  async atomic(action,input,work) {
    // Freeze caller arguments before the first await/IDB callback.
    const args=copy(input);
    return this.store.atomic((tx,done,reject)=>{
      const md=tx.objectStore('metadata'),q=md.getAll();
      q.onsuccess=()=>{try{
        const rows=q.result;
        // A Promise is never treated as successful authentication.
        const verified=this.guard(action,copy(args),copy(rows));
        if(verified && typeof verified.then==='function')Promise.resolve(verified).catch(()=>{});
        need(verified===true,'IG04_PROVIDER_UNCONFIRMED');
        done(copy(work(rows,md,args)));
      }catch(e){reject(e);}};
    });
  }
  authority(rows,id,expected) {
    const a=rows.find(r=>r.key===key('authority',id));
    need(a && a.active,'IG04_AUTHORITY_CLOSED');
    const f=rows.find(r=>r.key==='a1:owner-fence');
    need(f && !f.transitioning && f.epoch===a.ownerFence && f.owner_context===a.owner,'IG04_OWNER_FENCE_CHANGED');
    need(equal(a.token,expected),'IG04_REVISION_CHANGED');
    return a;
  }
  // Local initialization only after trusted guard checks the current source.
  // Never use this to silently repair missing/corrupt storage after recovery.
  initialize(id,binding) {
    return this.atomic('initialize',{id,binding},(rows,md,{id,binding})=>{
      need(label(id),'IG04_INVALID_KEY');
      need(!rows.some(r=>r.key===key('authority',id)),'IG04_ALREADY_INITIALIZED');
      const f=rows.find(r=>r.key==='a1:owner-fence');
      need(f && !f.transitioning && label(f.epoch) && label(f.owner_context),'IG04_OWNER_FENCE_CHANGED');
      const a={key:key('authority',id),binding,owner:f.owner_context,ownerFence:f.epoch,
        token:{lifetime_ref:crypto.randomUUID(),revision:1},active:true};
      md.add(a);return a.token;
    });
  }
  // Revocation is permanent for this authority id. New authority uses a new id.
  // A->B->A binding transitions always advance revision; old tokens stay stale.
  transition(id,expected,binding,{revoke=false}={}) {
    return this.atomic('transition',{id,expected,binding,revoke},(rows,md,a)=>{
      // Allow retiring a row whose A1 fence has already changed. No effect rights.
      const row=rows.find(r=>r.key===key('authority',a.id));
      need(row && row.active && equal(row.token,a.expected),'IG04_REVISION_CHANGED');
      need(Number.isSafeInteger(row.token.revision+1),'IG04_REVISION_EXHAUSTED');
      const f=rows.find(r=>r.key==='a1:owner-fence');
      if(!a.revoke)need(f && !f.transitioning && f.epoch===row.ownerFence && f.owner_context===row.owner,'IG04_OWNER_FENCE_CHANGED');
      row.token.revision++; row.binding=a.binding; row.active=!a.revoke;md.put(row);return row.token;
    });
  }
  // Internal Server read result -> existing same-authority original rows.
  // The guard authenticates the carrier, eligibility and live source revision;
  // these structural/hash checks do not grant authority or continuous C5.
  async registerContentOriginals(id,expected,localIds,value,{now}={}) {
    const input=freezeCopy(value),ids=freezeCopy(localIds),token=copy(expected);
    need(ids&&Object.keys(ids).sort().join(',')==='profile,selection'&&label(ids.selection)&&label(ids.profile)&&ids.selection!==ids.profile,'YT03_CONTENT_IDS');
    need(input&&Object.keys(input).sort().join(',')==='approval,approvalOriginal,approvalRevision,approvalSha256,expiresAt,profileEvidenceJson,selectionJson'
      &&label(input.approval)&&Number.isSafeInteger(input.approvalRevision)&&input.approvalRevision>0
      &&typeof input.approvalOriginal==='string'&&/^[a-f0-9]{64}$/.test(input.approvalSha256),'YT03_CONTENT_INPUT');
    const parse=raw=>{need(typeof raw==='string','YT03_CONTENT_JSON');let v;try{v=JSON.parse(raw);}catch{throw Error('YT03_CONTENT_JSON');}need(v&&typeof v==='object'&&!Array.isArray(v),'YT03_CONTENT_JSON');return v;};
    const approval=parse(input.approvalOriginal),originals={selection:parse(input.selectionJson),profile:parse(input.profileEvidenceJson)};
    need(approval.approval===input.approval&&approval.expiresAt===input.expiresAt
      &&equal(approval.selection,originals.selection)&&equal(approval.evidence,originals.profile),'YT03_CONTENT_MISMATCH');
    const rawHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(input.approvalOriginal))),v=>v.toString(16).padStart(2,'0')).join('');
    need(rawHash===input.approvalSha256,'YT03_CONTENT_HASH');
    const hashes={selection:await digest(originals.selection),profile:await digest(originals.profile)};
    const storage=this.store,guard=this.guard,args={id,expected:token,localIds:ids,supplier:input,purpose:'YT03_CONTENT_ORIGINALS'};
    const check=rows=>{need(this.store===storage&&this.guard===guard,'YT03_CONTENT_SOURCE_CHANGED');this.authority(rows,id,token);
      const at=typeof now==='function'?now():null;if(at&&typeof at.then==='function')Promise.resolve(at).catch(()=>{});
      need(Number.isSafeInteger(at)&&at>=0&&Number.isFinite(Date.parse(input.expiresAt))&&at<Date.parse(input.expiresAt),'YT03_CONTENT_EXPIRED');};
    const saved=await this.atomic('yt03Admission:contentOriginals:register',args,(rows,md)=>{
      check(rows);const result={};
      // Validate BOTH prior rows before scheduling either write.
      for(const name of ['selection','profile']){const k=key('original',canonical([id,ids[name]])),old=rows.find(r=>r.key===k);
        if(old)need(old.authorityId===id&&old.localId===ids[name]&&old.version===1&&old.closedBy===null&&equal(old.original,originals[name]),'YT03_CONTENT_CONFLICT');
        result[name]=old??{key:k,authorityId:id,localId:ids[name],version:1,original:originals[name],closedBy:null};}
      for(const name of ['selection','profile'])if(!rows.some(r=>r.key===result[name].key))md.add(result[name]);return result;
    });
    await this.atomic('yt03Admission:contentOriginals:read',args,rows=>{check(rows);for(const name of ['selection','profile'])need(equal(rows.find(r=>r.key===saved[name].key),saved[name]),'YT03_CONTENT_READBACK');return true;});
    need(this.store===storage&&this.guard===guard,'YT03_CONTENT_SOURCE_CHANGED');
    return freezeCopy(Object.fromEntries(['selection','profile'].map(name=>[name,{localId:ids[name],version:saved[name].version,sha256:hashes[name]}])));
  }
  register(id,expected,localId,original) {
    return this.atomic('register',{id,expected,localId,original},(rows,md,a)=>{
      this.authority(rows,a.id,a.expected);need(label(a.localId),'IG04_INVALID_KEY');
      const k=key('original',canonical([a.id,a.localId])),prior=rows.find(r=>r.key===k);
      if(prior){need(equal(prior.original,a.original),'IG04_ORIGINAL_CONFLICT');return prior;}
      const r={key:k,authorityId:a.id,localId:a.localId,version:1,original:a.original,closedBy:null};md.add(r);return r;
    });
  }
  // Only supported mutation: verified hash/identity creation before dispatch.
  // Scope/provenance validation remains a trusted guard responsibility.
  finalizeIdentity(id,expected,localId,previousVersion,identity) {
    return this.atomic('finalizeIdentity',{id,expected,localId,previousVersion,identity},(rows,md,a)=>{
      this.authority(rows,a.id,a.expected);
      const r=rows.find(r=>r.key===key('original',canonical([a.id,a.localId])));
      need(r && !r.closedBy && r.version===a.previousVersion && r.original.identity===null && a.identity!==null,'IG04_ORIGINAL_CONFLICT');
      need(Number.isSafeInteger(r.version+1),'IG04_REVISION_EXHAUSTED');
      r.original.identity=a.identity;r.version++;md.put(r);return r;
    });
  }
  lookup(id,expected,localId) {
    return this.atomic('lookup',{id,expected,localId},(rows,_md,a)=>{
      this.authority(rows,a.id,a.expected);
      const r=rows.find(r=>r.key===key('original',canonical([a.id,a.localId])));
      need(r,'IG04_ORIGINAL_UNAVAILABLE');return {record:r,closure_fence:a.expected};
    });
  }
  // Returns committed INTERNAL result, not a public ACK/proof. Final native
  // postcheck and Content consumption checks remain integration requirements.
  close(id,expected,requestId,request,originalVersions) {
    return this.atomic('close',{id,expected,requestId,request,originalVersions},(rows,md,a)=>{
      this.authority(rows,a.id,a.expected);need(label(a.requestId),'IG04_INVALID_KEY');
      const k=key('closure',canonical([a.id,a.requestId])),prior=rows.find(r=>r.key===k);
      const input={request:a.request,originalVersions:a.originalVersions};
      if(prior){need(equal(prior.input,input),'IG04_REQUEST_CONFLICT');return prior;}
      need(Array.isArray(a.originalVersions) && a.originalVersions.length > 0 && new Set(a.originalVersions.map(x=>x.localId)).size===a.originalVersions.length,'IG04_ORIGINAL_CONFLICT');
      for(const v of a.originalVersions){
        const r=rows.find(r=>r.key===key('original',canonical([a.id,v.localId])));
        need(r && r.version===v.version && !r.closedBy,'IG04_ORIGINAL_CONFLICT');
        r.closedBy=k;md.put(r);
      }
      const result={key:k,input,closureRef:crypto.randomUUID(),authorityId:a.id,token:a.expected};md.add(result);return result;
    });
  }
  queryClosure(id,expected,requestId,request,originalVersions) {
    return this.atomic('queryClosure',{id,expected,requestId,request,originalVersions},(rows,_md,a)=>{
      this.authority(rows,a.id,a.expected);
      const r=rows.find(r=>r.key===key('closure',canonical([a.id,a.requestId])));
      need(r,'IG04_CLOSURE_UNCONFIRMED');
      need(equal(r.input,{request:a.request,originalVersions:a.originalVersions}),'IG04_REQUEST_CONFLICT');return r;
    });
  }
}
