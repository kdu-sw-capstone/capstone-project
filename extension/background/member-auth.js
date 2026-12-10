// D-09: background-only secrets and durable transitions. Never rewrite guest ownership/data.
(() => {
  const KEY = 'focurve_member_auth';
  // Worker-local write fence shared by every AuthStore instance. Identity reads
  // alone cannot cover an auth write starting while the DNR gate awaits IDB.
  let pendingWrites = 0, writeState = Object.freeze({ pending: false });
  let ownerWrites=0,ownerState=Object.freeze({pending:false});
  function beginOwnerChange(){
    ownerWrites++;ownerState=Object.freeze({pending:true});
    return ()=>{ownerWrites--;ownerState=Object.freeze({pending:ownerWrites>0});};
  }
  function validSiteFields(site) {
    if (!site || typeof site !== 'object') return false;
    const {block_timing,...fields} = site;
    return Object.keys(fields).sort().join(',') === 'access_policy,display_name,feature_policies,include_subdomains,purpose,url' &&
      (!Object.hasOwn(site,'block_timing') || (site.access_policy === 'BLOCK' && ['FOCUS','ALWAYS'].includes(block_timing)));
  }
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const focusCompletionConflicts = new Set([
    'FOCUS_OBSERVATION_BEFORE_ISSUE', 'FOCUS_COMMAND_EXPIRED', 'PENDING_DEPENDENCY',
    'RELEASE_UNCONFIRMED', 'SOURCE_CONFLICT', 'EXECUTION_EVIDENCE_REQUIRED',
    'BROWSER_FOCUS_START_EXPIRED', 'IDEMPOTENCY_CONFLICT'
  ]);
  async function reportFocusCompletionConflict(response) {
    const payload = await response.json().catch(() => null);
    const code = payload?.error?.code;
    console.warn('FOCURVE_FOCUS_COMPLETION_CONFLICT', 409,
      focusCompletionConflicts.has(code) ? code : 'UNRECOGNIZED_RESPONSE');
  }
  function focusServerMatches(record) {
    const deployment = globalThis.FOCURVE_DEPLOYMENT;
    const team = deployment?.contract === 'TEAM_BETA_API_1';
    if (!team && !deployment?.focusExecutorId) return record.server_url === 'https://localhost:18449/api/v1';
    if (deployment.accountMode !== 'BROWSER' ||
        (team ? !UUID.test(record.executor_id) : deployment.focusExecutorId !== record.executor_id)) return false;
    try {
      const pinned = globalThis.FocurveDeploymentBinding.config();
      return record.server_url === pinned.server_url && record.web_origin === pinned.web_origin;
    } catch { return false; }
  }
  const token = value => typeof value === 'string' && /^[A-Za-z0-9_-]{32,256}$/.test(value);
  const defaults = { server_url: 'http://127.0.0.1:8080/api/v1', web_origin: 'http://127.0.0.1:5173' };
  const guestAllowed = phase => ['UNREGISTERED', 'REGISTERED'].includes(phase);
  const browserLogin = Symbol('browser account');
  const teamRegistrationRetry = r => globalThis.FOCURVE_DEPLOYMENT?.contract === 'TEAM_BETA_API_1' &&
    browserRecord(r) && r.phase === 'REGISTRATION_UNCONFIRMED' && !r.owner_user_id &&
    !r.installation_proof && !r.recovery_mode && !r.browser_recovery && r.error !== 'INSTALLATION_EXISTS';
  const browserRecoveryContract = 'BROWSER_SAME_OWNER_REAUTH_1';
  function validMemberId(value) {
    if (typeof value!=='string' || !/^[1-9][0-9]{0,18}$/.test(value)) return false;
    const id=BigInt(value);
    return id<=9223372036854775807n && String(id)===value;
  }
  const browserRecord = r => r?.account_channel === 'BROWSER_LOGIN_1';
  const accountOnly = r => browserRecord(r) || Boolean(r?.account_attach);
  function address(value, api) {
    let url;
    try { url = new URL(value); } catch { throw new Error('INVALID_SERVER_CONFIG'); }
    if (url.username || url.password || url.search || url.hash || url.pathname !== (api ? '/api/v1' : '/') ||
        url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
      throw new Error('INVALID_SERVER_CONFIG');
    return api ? url.href : url.origin;
  }
  class AuthStore {
    static writeState() { return writeState; }
    static browserOwnerState() { return ownerState; }
    constructor(storage = globalThis.chrome.storage.local) { this.storage = storage; }
    async protect() {
      if (!this.storage.setAccessLevel) throw new Error('AUTH_STORAGE_UNAVAILABLE');
      await this.storage.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
    }
    async get() { await this.protect(); return (await this.storage.get(KEY))[KEY] || null; }
    async put(record) {
      pendingWrites++; writeState = Object.freeze({ pending: true });
      let endChange,refresh=false;
      try {
        await this.protect();
        if(globalThis.FocurveAlwaysSites){
          const prior=(await this.storage.get(KEY))[KEY];
          const owner=r=>browserRecord(r)&&!r.error&&!r.recovery_mode&&!r.browser_recovery&&['LINKED','REFRESHING','VERIFYING'].includes(r.phase)&&r.owner_user_id&&r.executor_id?
            JSON.stringify([r.owner_user_id,r.executor_id,r.server_url]):null;
          const wasHeld=prior?.browser_lease_held===true;
          // The marker comes only from the genuine current lease/readback below.
          // Never trust a caller that merely copied a previously held record.
          if (Object.hasOwn(record,'browser_lease_held')) {
            record={...record};
            delete record.browser_lease_held;
          }
          const exchange=prior?.browser_recovery?.exchange_sent===false && record.browser_recovery?.exchange_sent===true &&
            record.phase==='EXCHANGING' && browserRecord(prior) && browserRecord(record) &&
            prior.owner_user_id===record.owner_user_id && prior.executor_id===record.executor_id &&
            prior.web_origin===record.web_origin && prior.server_url===record.server_url &&
            token(prior.installation_proof) && prior.installation_proof===record.installation_proof;
          if (owner(prior)!==owner(record) || wasHeld || exchange) {
            endChange=beginOwnerChange();
            let retain=false;
            const uncertain=['AUTH_RESPONSE_UNCONFIRMED','RESPONSE_UNCONFIRMED'].includes(record.error);
            const expiredLink=record.browser_recovery?.exchange_sent===false && record.error==='LINK_EXPIRED';
            const awaitingApproval=record.browser_recovery?.exchange_sent===false &&
              ['REQUESTING','REQUEST_UNCONFIRMED','LINK_PENDING'].includes(record.phase) && (!record.error || uncertain);
            if ((owner(prior)||wasHeld) && browserRecord(record) && !record.recovery_mode &&
                ((record.phase==='AUTH_RECOVERY_REQUIRED' && (uncertain || expiredLink) && !record.browser_recovery?.exchange_sent) || awaitingApproval) &&
                token(prior.installation_proof) && prior.installation_proof===record.installation_proof &&
                ['owner_user_id','executor_id','server_url','web_origin'].every(key=>prior[key]&&prior[key]===record[key])) {
              try {
                retain=await globalThis.FocurveAlwaysSites.inspectRecovery({owner_user_id:record.owner_user_id,
                  executor_id:record.executor_id,server_url:record.server_url,web_origin:record.web_origin})===true;
              } catch {}
            }
            if(exchange){
              // Reauth has no authority to remove an existing lease. The normal
              // deadline owner must have retired it and verified the empty bank.
              const released=await globalThis.FocurveAlwaysSites.inspectRecovery(
                {owner_user_id:record.owner_user_id,executor_id:record.executor_id,
                 server_url:record.server_url,web_origin:record.web_origin},{requireClosed:true});
              if(released!=='CLOSED')throw Error('RECOVERY_WAIT_LEASE');
            }else if(retain)record={...record,browser_lease_held:true};
            else if(owner(prior)||wasHeld) await globalThis.FocurveAlwaysSites.logout();
            refresh=Boolean(owner(record));
          }
        }
        await globalThis.FocurveA1?.beforeAuthWrite(); await this.storage.set({ [KEY]: record });
        await globalThis.FocurveA1?.afterAuthWrite(record);
        if(refresh)queueMicrotask(()=>globalThis.FocurveAlwaysSites?.refresh().catch(()=>{}));
        return record;
      }
      finally { endChange?.();pendingWrites--; writeState = Object.freeze({ pending: pendingWrites > 0 }); }
    }
  }
  class MemberAuth {
    #browserFocusStart;
    #focusCredentialLeases = new WeakMap();
    constructor({ store, getInstallation, inspectIdle, callbackUri, clientVersion, openApproval,
      browserFocusStart, inspectBrowserRecovery, fetch = globalThis.fetch.bind(globalThis), crypto = globalThis.crypto, now = Date.now, timeoutMs = 10000 }) {
      this.#browserFocusStart = browserFocusStart;
      Object.assign(this, { store, getInstallation, inspectIdle, callbackUri, clientVersion, openApproval, inspectBrowserRecovery, fetch, crypto, now, timeoutMs });
      this.queue = Promise.resolve();
    }
    get accountAdmissionVersion() { return 1; }
    // Admission runs inside this existing actor's queue; never create a second actor.
    serial(fn, admission) { const result = this.queue.then(() => admission && admission !== browserLogin ? admission.run(fn, this) : fn()); this.queue = result.catch(() => {}); return result; }
    async load() {
      let record = await this.store.get();
      if (!record) return { phase: 'UNREGISTERED', ...defaults };
      const installation = await this.getInstallation();
      if (!UUID.test(record.executor_id) || record.executor_id !== installation.installation_id) throw new Error('AUTH_INSTALLATION_MISMATCH');
      address(record.server_url, true); address(record.web_origin, false);
      if (['REGISTERING', 'EXCHANGING', 'REFRESHING'].includes(record.phase)) {
        record = await this.store.put({ ...record, phase: record.phase === 'REGISTERING' ? 'REGISTRATION_UNCONFIRMED' : 'AUTH_RECOVERY_REQUIRED', error: 'RESPONSE_UNCONFIRMED' });
      }
      if (record.phase === 'REQUESTING') record = await this.store.put({ ...record, phase: record.recovery_mode === 'SAME_OWNER_RECOVERY_1_CANDIDATE' ? 'AUTH_RECOVERY_REQUIRED' : 'REQUEST_UNCONFIRMED', error: 'RESPONSE_UNCONFIRMED' });
      if (['LINK_PENDING', 'REQUEST_UNCONFIRMED'].includes(record.phase) && this.now() >= record.expires_at) {
        record = await this.store.put(record.browser_recovery || record.recovery_mode === 'SAME_OWNER_RECOVERY_1_CANDIDATE' ? { ...record, phase: 'AUTH_RECOVERY_REQUIRED', error: 'LINK_EXPIRED' } : this.registered(record, 'LINK_EXPIRED'));
      }
      return record;
    }
    registered(r, error = null) {
      // Keep only installation credentials after an unconsumed request expires/is denied.
      return { phase: 'REGISTERED', executor_id: r.executor_id, server_url: r.server_url,
        web_origin: r.web_origin, installation_proof: r.installation_proof, error,
        ...(r.account_attach ? {account_attach:r.account_attach} : {}),
        ...(browserRecord(r) ? {account_channel:r.account_channel} : {}),
        ...(accountOnly(r) && r.owner_user_id ? {owner_user_id:r.owner_user_id} : {}) };
    }
    publicState(r) {
      return { phase: r.phase, ...(accountOnly(r)?{account_only:true}:{}), recovery_pending: r.recovery_mode === 'SAME_OWNER_RECOVERY_1_CANDIDATE' && r.phase === 'LINK_PENDING' && !r.recovery_poll_attempted, guest_start_allowed: guestAllowed(r.phase), server_url: r.server_url,
        web_origin: r.web_origin, callback_uri: this.callbackUri, executor_id: r.executor_id || null,
        owner_user_id: r.owner_user_id || null, link_request_id: r.link_request_id || null,
        expires_at: r.expires_at ? new Date(r.expires_at).toISOString() : null, error: r.error || null };
    }
    status() { return this.serial(async () => this.publicState(await this.load())); }
    browserFocusPreflight(expected) {
      return this.serial(async()=>{
        const verify=r=>{
          globalThis.FocurveDeploymentBinding.assertInput(r);
          if (!browserRecord(r)||r.phase!=='LINKED'||r.error||r.recovery_mode||r.owner_user_id!==expected?.owner_user_id||
             r.executor_id!==expected?.executor_id||!focusServerMatches(r)||!token(r.installation_proof))
            throw Error('AUTH_OWNER_MISMATCH');
        };
        verify(await this.load());const r=await this.credentialRecord();verify(r);await this.confirmedOwnerId(r);
        const result=await this.request(r,'/capabilities',null,{Authorization:'Bearer '+r.access_token});
        const latest=await this.load();verify(latest);
        if (latest.access_token!==r.access_token || latest.installation_proof!==r.installation_proof) throw Error('AUTH_OWNER_MISMATCH');
        if(!Array.isArray(result?.items))throw Error('INSTALLATION_NOT_READY');
        const match=result.items.filter(x=>x.feature_code==='BROWSER_FOCUS_POPUP_ONCE');
        return match.length===1&&['SUPPORTED','DISABLED'].includes(match[0].status)?match[0].status:'UNAVAILABLE';
      });
    }
    browserPopupFocusOnce(requestId,minutes,expected) {
      const driver=this.#browserFocusStart;
      if (arguments.length!==3 || !UUID.test(requestId) || !Number.isInteger(minutes) || minutes<1 || minutes>180 ||
          !expected || Object.keys(expected).sort().join(',')!=='executor_id,owner_user_id' || !UUID.test(expected.executor_id) ||
          typeof expected.owner_user_id!=='string' || !/^[1-9][0-9]*$/.test(expected.owner_user_id))
        return Promise.reject(Error('INVALID_FOCUS_REQUEST'));
      if (!driver) return Promise.reject(Error('INSTALLATION_NOT_READY'));
      const {owner_user_id,executor_id}=expected;
      return this.serial(async()=>{
        const scope=driver.capture(requestId,minutes);
        if (!scope || !UUID.test(scope.executor_id) || typeof scope.owner_user_id!=='string' ||
            !/^[1-9][0-9]*$/.test(scope.owner_user_id) || !/^[a-p]{32}$/.test(scope.extension_id) ||
            scope.extension_id!==globalThis.chrome?.runtime?.id)
          throw Error('FOCUS_SCOPE_INVALID');
        if (scope.owner_user_id!==owner_user_id || scope.executor_id!==executor_id) throw Error('AUTH_OWNER_MISMATCH');
        const contracts=Object.freeze({...scope.transition_contracts});
        const versions={native_transition_contract:'NR01_1',document_transition_contract:'ND01_1',dom_transition_contract:'DP01_1'};
        if (!scope.transition_contracts || Object.entries(contracts).some(([key,value])=>!Object.hasOwn(versions,key)||versions[key]!==value) ||
            (contracts.document_transition_contract||contracts.dom_transition_contract)&&!contracts.native_transition_contract)
          throw Error('FOCUS_SCOPE_INVALID');
        const current=()=>{if (driver.isCurrent(scope)!==true) throw Error('INSTALLATION_NOT_READY');};
        function owner(r) {
          current(); globalThis.FocurveDeploymentBinding.assertInput(r);
          const expectedServer = globalThis.FOCURVE_DEPLOYMENT?.contract === 'TEAM_BETA_API_1'
            ? focusServerMatches(r) : r.server_url === 'https://localhost:18449/api/v1';
          if (!browserRecord(r) || r.phase!=='LINKED' || r.error || r.recovery_mode || !expectedServer || r.server_url!==scope.server_url ||
              r.owner_user_id!==scope.owner_user_id || r.executor_id!==scope.executor_id || !token(r.installation_proof))
            throw Error('AUTH_OWNER_MISMATCH');
        }
        current(); owner(await this.load()); const r=await this.credentialRecord(); owner(r);
        if (await this.confirmedOwnerId(r)!==scope.owner_user_id) throw Error('AUTH_OWNER_MISMATCH');
        let open=true;
        const assertRecord=async()=>{
          if (!open) throw Error('INSTALLATION_NOT_READY');
          const latest=await this.load(); owner(latest);
          if (!open || latest.access_token!==r.access_token || latest.installation_proof!==r.installation_proof ||
              latest.access_expires_at<=this.now() || globalThis.__memberA1?.auth===this && globalThis.__memberA1.preservedEndScope)
            throw Error('INSTALLATION_NOT_READY');
        };
        const dispatch=async(action,id,value)=>{
          await assertRecord();current();
          const send=async(path,body,headers)=>{
            let result;
            try { result=await this.request(r,path,body,headers); }
            catch(error) {
              if(action==='start'&&error.definitive===true&&error.status===409&&error.message==='ACTIVE_SESSION_EXISTS')
                await assertRecord();
              throw error;
            }
            await assertRecord();return result;
          };
          const headers={Authorization:'Bearer '+r.access_token};
          const base='/executors/'+scope.executor_id+'/commands';
          if (action==='commands') return send(base,null,headers);
          if (action==='operation' && scope.web_start?.operation_id===id && UUID.test(id)) return send('/operations/'+id,null,headers);
          if (action==='session' && UUID.test(id)) return send('/sessions/'+id,null,headers);
          headers['X-Installation-Proof']=r.installation_proof;
          if (action==='start' && !scope.web_start) return send('/sessions',{executor_id:scope.executor_id,duration_minutes:minutes,...contracts},
            {...headers,'Idempotency-Key':requestId,'X-Focurve-Focus-Mode':'POPUP_ONCE'});
          if (action==='readback' && UUID.test(id) && UUID.test(value))
            return send(base+'/'+id+'/browser-focus-ticket/readback',{session_id:value},headers);
          if (UUID.test(id) && (action==='claim' || action==='consume' && typeof value==='string' && /^[A-Za-z0-9_-]{43}$/.test(value)))
            return send(base+'/'+id+'/browser-focus-ticket/'+action,action==='claim'?{}:{nonce:value},headers);
          throw Error('INVALID_FOCUS_REQUEST');
        };
        try { current(); return await driver.run(scope,requestId,minutes,dispatch); }
        finally { open=false; }
      });
    }
    // Refresh before the writer captures its auth fence. Routine services
    // still refresh at 60 seconds; the extra margin covers a focus command.
    browserFocusPrepareCredential({owner_user_id, executor_id}) {
      return this.serial(async () => {
        const verify = record => {
          globalThis.FocurveDeploymentBinding.assertInput(record);
          if (!browserRecord(record) || record.phase !== 'LINKED' || record.error ||
              record.recovery_mode || record.browser_recovery || !focusServerMatches(record) ||
              !validMemberId(owner_user_id) || !UUID.test(executor_id) ||
              record.owner_user_id !== owner_user_id || record.executor_id !== executor_id ||
              !token(record.installation_proof) || globalThis.__memberA1?.preservedEndScope)
            throw Error('AUTH_OWNER_MISMATCH');
          return record;
        };
        const valid = verify(await this.refreshIfNeeded(verify(await this.load()), 90000));
        if (!(valid.access_expires_at > this.now() + 60000))
          throw Error('FOCUS_CREDENTIAL_WINDOW_UNCONFIRMED');
        return true;
      });
    }

    // The constructor-bound worker driver holds the session-specific reference.
    // The caller receives an opaque credential revision, never the E bearer.
    browserCoordinatedFocusRequest(handle, input) {
      const driver = this.#browserFocusStart;
      if (!handle || typeof handle !== 'object' || typeof driver?.coordinatedTransportCurrent !== 'function')
        return Promise.reject(Error('FOCUS_SOURCE_UNAVAILABLE'));
      const plan = structuredClone(input);
      const current = () => {
        if (driver.coordinatedTransportCurrent(handle, plan) !== true) throw Error('FOCUS_CURRENT_UNCONFIRMED');
      };
      const prepared = this.serial(async () => {
        const owner = record => {
          current(); globalThis.FocurveDeploymentBinding.assertInput(record);
          if (!browserRecord(record) || record.phase !== 'LINKED' || record.error || record.recovery_mode ||
              record.browser_recovery || !focusServerMatches(record) || record.owner_user_id !== plan.owner_user_id ||
              record.executor_id !== plan.executor_id || !UUID.test(plan.session_id) ||
              !token(record.installation_proof) || globalThis.__memberA1?.preservedEndScope)
            throw Error('AUTH_OWNER_MISMATCH');
        };
        if (globalThis.__memberA1?.preservedEndScope) throw Error('PRESERVED_END_ONLY');
        current();
        owner(await this.load());
        const record = await this.credentialRecord(); owner(record);
        let lease = this.#focusCredentialLeases.get(handle);
        if (!lease || lease.access !== record.access_token || lease.proof !== record.installation_proof) {
          if (await this.confirmedOwnerId(record) !== plan.owner_user_id) throw Error('AUTH_OWNER_MISMATCH');
          lease = {access:record.access_token, proof:record.installation_proof, id:this.crypto.randomUUID()};
          this.#focusCredentialLeases.set(handle,lease);
        }
        const sameCredential = async () => {
          const latest = await this.load();owner(latest);
          if (latest.access_token !== lease.access || latest.installation_proof !== lease.proof ||
              latest.access_expires_at <= this.now()) throw Error('FOCUS_CREDENTIAL_CHANGED');
        };
        await sameCredential();current();
        const identity = {owner_key:'MEMBER:'+plan.owner_user_id, executor_id:plan.executor_id, credential_id:lease.id};
        if (plan.kind === 'credentials') return identity;
        if (plan.credential?.credential_id !== lease.id || plan.credential.owner_key !== identity.owner_key ||
            plan.credential.executor_id !== identity.executor_id) throw Error('FOCUS_CREDENTIAL_CHANGED');
        const base = '/amvp/focus/' + plan.session_id;
        let path;
        if (plan.kind === 'state') path = base + '/state';
        else if (plan.kind === 'issued' && ['START','PAUSE','RESUME','END'].includes(plan.action))
          path = base + '/issued/' + plan.action;
        else if (plan.kind === 'completion' && UUID.test(plan.operation_id) && typeof plan.body === 'string')
          path = base + '/operations/' + plan.operation_id + '/completion';
        else if (plan.kind === 'ready' && UUID.test(plan.operation_id) &&
                 Number.isSafeInteger(plan.generation) && plan.generation > 0&&UUID.test(plan.fence)&&
                 /^[a-f0-9]{64}$/.test(plan.frozen_sha256))
          path = base + '/preparation/ready/' + plan.operation_id;
        else throw Error('INVALID_FOCUS_REQUEST');
        const post = plan.kind === 'completion' || plan.kind === 'ready';
        const perform = async () => {
          const signal = AbortSignal.timeout(this.timeoutMs);
          const response = await this.fetch(record.server_url + path, {
            method:post ? 'POST' : 'GET', headers:{Authorization:'Bearer '+lease.access,
              ...(plan.kind==='issued'&&plan.action==='START'&&plan.offer===true ? {'X-Focurve-Start-Delivery':'offer'} : {}),
              ...(plan.kind==='issued'&&plan.clock===true&&['PAUSE','RESUME','END'].includes(plan.action)
                ? {'X-Focurve-Control-Clock':'1'} : {}),
              ...(plan.kind==='completion' ? {'Content-Type':'application/json'} : {}),
              ...(plan.kind==='ready' ? {'X-Focurve-Focus-Generation':String(plan.generation),
                'X-Focurve-Writer-Fence':plan.fence,'X-Focurve-Focus-Policy-Sha256':plan.frozen_sha256,
                ...(['admit','read-admission','retire','decline'].includes(plan.phase)?{'X-Focurve-Start-Phase':plan.phase}:{}),
                ...(plan.phase==='decline'&&/^[a-f0-9]{64}$/.test(plan.command_sha256)
                  ?{'X-Focurve-Start-Document-Sha256':plan.command_sha256}:{})} : {})},
            ...(plan.kind==='completion' ? {body:plan.body} : {}),
            credentials:'omit', redirect:'error', cache:'no-store', signal
          });
          const isJson = response.headers.get('content-type')?.split(';',1)[0].trim() === 'application/json';
          if (plan.kind === 'completion' && response.status === 409 && isJson)
            await reportFocusCompletionConflict(response);
          if (response.status !== (plan.kind==='ready'?202:200) || !isJson)
            throw Error('FOCUS_RESPONSE_UNCONFIRMED');
          return response.json();
        };
        // Snapshot the lease under serialization. While the state request is
        // in flight, allow commands to use the credential queue.
        if (plan.kind === 'state') return async () => {
          await sameCredential();
          const result = await perform();
          return this.serial(async () => {
            await sameCredential();
            current();
            return result;
          });
        };
        const result = await perform();
        await sameCredential();
        current();
        return result;
      });
      return plan.kind === 'state' ? prepared.then(read => read()) : prepared;
    }
    // The protected approval source supplies the current offer. Only this worker
    // can send it using the linked installation's E bearer.
    browserFocusCapabilitySelection(identity, input, isCurrent) {
      return this.#browserFocusSetupRequest(identity, input, isCurrent, false);
    }
    async browserFocusApprovedSelection(identity,isCurrent) {
      const owner=structuredClone(identity);
      const selection=await this.#browserFocusSetupRequest(owner,null,isCurrent,false,null,true);
      if(selection?.result!=='SELECTED_VERIFIED'||selection.executor_id!==owner.executor_id||
        selection.selected?.FOCUS_CONTROL!=='AMVP_FOCUS_CONTROL_1'||!UUID.test(selection.owner_binding_id)||
        !UUID.test(selection.capability_receipt_id)||!(Date.parse(selection.expires_at)>this.now()))
        throw Error('FOCUS_CAPABILITY_UNCONFIRMED');
      return {owner_user_id:owner.owner_user_id,selection};
    }
    async browserFocusPreparation(identity, expected, isCurrent, endOperation = null) {
      const owner = structuredClone(identity);
      const selection = structuredClone(expected);
      const prepared = await this.#browserFocusSetupRequest(owner, null, isCurrent, true);
      if (prepared?.session_id !== owner.session_id || prepared.executor_id !== owner.executor_id ||
          prepared.owner_binding_id !== selection?.owner_binding_id || prepared.owner_epoch !== selection?.owner_epoch ||
          prepared.capability_receipt_id !== selection?.capability_receipt_id ||
          !Number.isSafeInteger(prepared.generation) || prepared.generation <= 0 ||
          !(Date.parse(prepared.expires_at) <= Date.parse(selection?.expires_at)) ||
          (Date.parse(prepared.expires_at) <= this.now() && !UUID.test(endOperation ?? '')) ||
          typeof prepared.frozen_json !== 'string')
        throw Error('FOCUS_PREPARATION_SCOPE_MISMATCH');
      const bytes = new TextEncoder().encode(prepared.frozen_json);
      const digest = Array.from(new Uint8Array(await this.crypto.subtle.digest('SHA-256', bytes)),
        byte => byte.toString(16).padStart(2,'0')).join('');
      if (prepared.frozen_sha256 !== digest || JSON.parse(prepared.frozen_json)?.focus_ref?.session_id !== owner.session_id ||
          isCurrent() !== true)
        throw Error('FOCUS_PREPARATION_CHANGED');
      return Object.freeze(prepared);
    }
    browserFocusIssuedEnd(identity, isCurrent) {
      return this.#browserFocusSetupRequest(identity, null, isCurrent, true, null, false, false, true);
    }
    async browserFocusReserveExpiredRelease(owner, isCurrent) {
      const release=await this.#browserFocusSetupRequest(owner,null,isCurrent,false,null,false,true);
      const issued=release?.issued;
      if(release?.session_id!==owner.session_id||release.executor_id!==owner.executor_id||
         !UUID.test(release.owner_binding_id)||!UUID.test(release.writer_fence_id)||
         !UUID.test(release.obligation_id)||!UUID.test(release.recovery_operation_id)||
         !Number.isSafeInteger(release.owner_epoch)||release.owner_epoch<=0||
         !Number.isSafeInteger(release.focus_generation)||release.focus_generation<=0||
         issued?.stream!=='FOCUS_CONTROL'||issued.schema_version!=='AMVP_FOCUS_CONTROL_1'||
         issued.executor_id!==release.executor_id||issued.owner_binding_id!==release.owner_binding_id||
         issued.owner_epoch!==release.owner_epoch||!UUID.test(issued.capability_receipt_id)||
         issued.command?.action!=='END'||issued.command.operation_id!==release.recovery_operation_id||
         issued.command.focus_ref?.session_id!==release.session_id||
         !(Date.parse(issued.execute_before)<=this.now()))
        throw Error('FOCUS_RELEASE_UNCONFIRMED');
      return Object.freeze(release);
    }
    async browserFocusRecoveryConfirmation(owner, result, isCurrent) {
      const scope=structuredClone(result);
      if(scope?.kind!=='FOCUS_SESSION_RELEASE_CONFIRMED'||scope.session_id!==owner.session_id||
         scope.executor_id!==owner.executor_id||!UUID.test(scope.recovery_operation_id)||
         !Number.isSafeInteger(scope.focus_generation)||scope.focus_generation<=0)
        throw Error('FOCUS_RELEASE_UNCONFIRMED');
      const receipt=await this.#browserFocusSetupRequest(owner,null,isCurrent,false,scope.recovery_operation_id);
      if(receipt?.projected!==true||receipt.session_id!==scope.session_id||
         receipt.operation_id!==scope.recovery_operation_id||receipt.generation!==scope.focus_generation)
        throw Error('FOCUS_RELEASE_UNCONFIRMED');
      return Object.freeze(receipt);
    }
    async browserFocusPublishRecovery(owner, pending, isCurrent) {
      const {observation,result}=structuredClone(pending);
      const scope=JSON.parse(result);
      if(scope?.kind!=='FOCUS_SESSION_RELEASE_CONFIRMED'||scope.session_id!==owner.session_id||
         scope.executor_id!==owner.executor_id||!UUID.test(scope.recovery_operation_id)||typeof observation!=='string')
        throw Error('FOCUS_RELEASE_UNCONFIRMED');
      const stored=await this.#browserFocusSetupRequest(owner,{observation,result},isCurrent,false,
        scope.recovery_operation_id);
      return stored?.stored===true&&stored.session_id===scope.session_id&&stored.operation_id===scope.recovery_operation_id;
    }
    browserRetiredFocusCleanup(identity, isCurrent) {
      return this.#browserFocusSetupRequest(identity, null, isCurrent, true, null, false, false, false, true);
    }
    async #retiredLocalRecord(ownerId) {
      const record=await this.store.get();
      const executor=(await this.getInstallation())?.installation_id;
      if (!browserRecord(record) || record.phase!=='AUTH_RECOVERY_REQUIRED' ||
          !['RESPONSE_UNCONFIRMED','AUTH_RESPONSE_UNCONFIRMED'].includes(record.error) ||
          record.browser_recovery || record.recovery_mode || globalThis.__memberA1?.preservedEndScope ||
          !validMemberId(ownerId) || record.owner_user_id!==ownerId || !UUID.test(executor) ||
          record.executor_id!==executor || !token(record.installation_proof) || !focusServerMatches(record))
        throw Error('FOCUS_RETIRED_NOT_AVAILABLE');
      globalThis.FocurveDeploymentBinding.assertInput(record);
      return record;
    }
    browserRetiredLocalOwner(ownerId) {
      return this.serial(async()=>{
        const r=await this.#retiredLocalRecord(ownerId);
        return {owner_user_id:ownerId,executor_id:r.executor_id,server_url:r.server_url};
      });
    }
    browserRedeemRetiredCleanup(scope,approvalId,verifier,current) {
      return this.serial(async()=>{
        const r=await this.#retiredLocalRecord(scope.owner_user_id);
        if (!current() || r.executor_id!==scope.executor_id || !UUID.test(scope.session_id) ||
            !UUID.test(scope.writer_fence_id) || !UUID.test(approvalId) || !/^[A-Za-z0-9_-]{43}$/.test(verifier))
          throw Error('FOCUS_RETIRED_NOT_AVAILABLE');
        const response=await this.fetch(r.server_url+'/extension-installations/'+r.executor_id+'/focus-cleanup/redeem',{
          method:'POST',credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(this.timeoutMs),
          headers:{'Content-Type':'application/json','X-Installation-Proof':r.installation_proof},
          body:JSON.stringify({approval_id:approvalId,code_verifier:verifier})
        });
        if (response.status!==200 || response.headers.get('content-type')?.split(';',1)[0].trim()!=='application/json')
          throw Error('FOCUS_CLEANUP_APPROVAL_UNCONFIRMED');
        const intent=await response.json(), after=await this.#retiredLocalRecord(scope.owner_user_id);
        if (!current() || after.installation_proof!==r.installation_proof || after.executor_id!==r.executor_id ||
            intent?.contract!=='FOCURVE_COORDINATED_RETIRED_CLEANUP_1' || intent.owner_user_id!==r.owner_user_id ||
            intent.executor_id!==r.executor_id || intent.focus_ref?.session_id!==scope.session_id ||
            intent.writer_fence_id!==scope.writer_fence_id)throw Error('FOCUS_RETIRED_SCOPE_UNCONFIRMED');
        return intent;
      });
    }
    #browserFocusSetupRequest(identity, input, isCurrent, preparation, recoveryOperation, readApproval=false,
      reserveExpiredRelease=false, readIssuedEnd=false, retiredCleanup=false) {
      const plan = structuredClone(identity);
      const offer = structuredClone(input);
      const current = record => {
        if (isCurrent() !== true) throw Error('FOCUS_CURRENT_UNCONFIRMED');
        globalThis.FocurveDeploymentBinding.assertInput(record);
        if (!browserRecord(record) || record.phase !== 'LINKED' || record.error || record.recovery_mode ||
            record.browser_recovery || globalThis.__memberA1?.preservedEndScope ||
            !focusServerMatches(record) ||
            !validMemberId(plan.owner_user_id) || record.owner_user_id !== plan.owner_user_id ||
            !UUID.test(plan.executor_id) || record.executor_id !== plan.executor_id ||
            (!readApproval&&(preparation || recoveryOperation || reserveExpiredRelease
              ? !UUID.test(plan.session_id) : offer?.executor_id !== plan.executor_id)) ||
            !token(record.installation_proof))
          throw Error('AUTH_OWNER_MISMATCH');
      };
      return this.serial(async () => {
        current(await this.load());
        const record = await this.credentialRecord();
        current(record);
        if (await this.confirmedOwnerId(record) !== plan.owner_user_id) throw Error('AUTH_OWNER_MISMATCH');
        const sameCredential = async () => {
          const latest = await this.load();
          current(latest);
          if (latest.access_token !== record.access_token || latest.installation_proof !== record.installation_proof ||
              latest.access_expires_at <= this.now()) throw Error('FOCUS_CREDENTIAL_CHANGED');
        };
        await sameCredential();
        let path='/amvp/capabilities/negotiations';
        if(readApproval)path='/amvp/capabilities/focus/'+plan.executor_id;
        if(preparation)path='/amvp/focus/'+plan.session_id+(readIssuedEnd?'/issued/END':'/preparation');
        if(reserveExpiredRelease)path='/amvp/focus/'+plan.session_id+'/expired-release';
        if(recoveryOperation)path='/amvp/focus/'+plan.session_id+'/operations/'+recoveryOperation+
          (offer ? '/expired-observation' : '/expired-recovery');
        if(retiredCleanup)path='/extension-installations/'+plan.executor_id+'/focus-cleanup';
        const negotiation=!readApproval&&!preparation&&!recoveryOperation&&!reserveExpiredRelease;
        const hasBody=negotiation||Boolean(recoveryOperation&&offer);
        const response = await this.fetch(record.server_url + path, {
          method:preparation ? 'GET' : 'POST', headers:{Authorization:'Bearer '+record.access_token,
            ...(hasBody ? {'Content-Type':'application/json'} : {})},
          ...(hasBody ? {body:JSON.stringify(offer)} : {}), credentials:'omit', redirect:'error', cache:'no-store',
          signal:AbortSignal.timeout(this.timeoutMs)
        });
        if (retiredCleanup && response.status === 204) { await sameCredential(); return null; }
        if (response.status !== 200 || response.headers.get('content-type')?.split(';', 1)[0].trim() !== 'application/json')
          throw Error(recoveryOperation || reserveExpiredRelease ? 'FOCUS_RELEASE_UNCONFIRMED' :
            preparation ? 'FOCUS_PREPARATION_UNCONFIRMED' : 'FOCUS_CAPABILITY_UNCONFIRMED');
        const selection = await response.json();
        await sameCredential();
        return selection;
      });
    }
    // Worker-only transport: a constructor-bound driver selects an operation from the durable
    // session and journal originals. It never receives the token or installation proof.
    browserPopupCoordinatedFocus(expected,action,requestId) {
      return this.serial(async()=>{
        const check=record=>{
          globalThis.FocurveDeploymentBinding.assertInput(record);
          if(!browserRecord(record)||record.phase!=='LINKED'||record.error||record.recovery_mode||
             record.owner_user_id!==expected.owner_user_id||record.executor_id!==expected.executor_id||
             !focusServerMatches(record))throw Error('AUTH_OWNER_MISMATCH');
        };
        check(await this.load());
        const record=await this.credentialRecord();check(record);
        if(await this.confirmedOwnerId(record)!==expected.owner_user_id)throw Error('AUTH_OWNER_MISMATCH');
        const request=async(path,options={})=>{
          const current=await this.load();check(current);
          if(current.access_token!==record.access_token||current.access_expires_at<=this.now())
            throw Error('FOCUS_CURRENT_UNCONFIRMED');
          return this.fetch(record.server_url+path,{...options,headers:{...options.headers,
            Authorization:'Bearer '+record.access_token},credentials:'omit',redirect:'error',
            cache:'no-store',signal:AbortSignal.timeout(this.timeoutMs)});
        };
        if(action==='START'){
          if(!UUID.test(requestId)||!Number.isInteger(expected.minutes)||expected.minutes<1||expected.minutes>180||
             !token(record.installation_proof))throw Error('INVALID_FOCUS_REQUEST');
          const accepted=await request('/sessions',{method:'POST',headers:{'Content-Type':'application/json',
            'Idempotency-Key':requestId,'X-Focurve-Focus-Mode':'POPUP_COORDINATED',
            'X-Installation-Proof':record.installation_proof},
            body:JSON.stringify({executor_id:expected.executor_id,duration_minutes:expected.minutes})});
          if(!accepted.ok)throw Error('FOCUS_PREPARATION_UNCONFIRMED');
          const session=await accepted.json();
          if(session.execution_mode!=='COORDINATED'||session.executor_id!==expected.executor_id||
             !UUID.test(session.session_id)||!UUID.test(session.operation_id))throw Error('FOCUS_SCOPE_MISMATCH');
          check(await this.load());
          return {session,operationId:session.operation_id};
        }
        const response=await request('/sessions/current');
        if(!response.ok)throw Error('FOCUS_CURRENT_UNCONFIRMED');
        const raw=await response.text(),session=raw?JSON.parse(raw):null;
        if(session?.execution_mode!=='COORDINATED')return null;
        if(!UUID.test(session.session_id)||session.executor_id!==expected.executor_id)
          throw Error('FOCUS_SCOPE_MISMATCH');
        const base='/amvp/focus/'+session.session_id;
        const stateResponse=await request(base+'/state');
        const state=stateResponse.ok?await stateResponse.json():null;
        if(state&&state.focus_ref?.session_id!==session.session_id)throw Error('FOCUS_SCOPE_MISMATCH');
        check(await this.load());
        if(action==='STATE')return {session,state};
        const allowed={PAUSE:['RUNNING'],RESUME:['PAUSED'],END:['RUNNING','PAUSED','UNKNOWN']};
        const pendingState={PAUSE:'PAUSING',RESUME:'RESUMING',END:'ENDING'};
        if(expected.session_id!==session.session_id||!allowed[action]?.includes(state?.state))
          throw Error('SESSION_CHANGED');
        const context=JSON.parse(stateResponse.headers.get('X-Focurve-Control-Context')??'null');
        const tag=stateResponse.headers.get('ETag');
        if(!context||context.executor_id!==expected.executor_id||
           !Number.isSafeInteger(context.version)||tag!=='"'+context.version+'"')throw Error('FOCUS_SCOPE_MISMATCH');
        // The cadence persists its END identifier before sending. If the response
        // is lost it can wake the same browser operation after a worker restart.
        const timedEnd=action==='END'&&expected.end_reason==='TIME_LIMIT';
        if(timedEnd&&!UUID.test(requestId))throw Error('INVALID_FOCUS_REQUEST');
        const operationId=timedEnd?requestId:this.crypto.randomUUID(),focusRef=state.focus_ref;
        const envelope={stream:'FOCUS_CONTROL',schema_version:'AMVP_FOCUS_CONTROL_1',
          request_id:this.crypto.randomUUID(),owner_binding_id:context.owner_binding_id,executor_id:context.executor_id,
          owner_epoch:context.owner_epoch,capability_receipt_id:context.capability_receipt_id,
          execute_before:context.execute_before,command:{operation_id:operationId,focus_ref:focusRef,action,
            expected_version:context.version,attachment_id:context.attachment_id,duration_minutes:null}};
        const accepted=await request(base+'/commands',{method:'POST',headers:{'Content-Type':'application/json',
          'If-Match':tag,'Idempotency-Key':requestId,
          ...(action==='END'?{'X-Focurve-End-Reason':expected.end_reason??'USER_END'}:{})},body:JSON.stringify(envelope)});
        if(accepted.status!==202)throw Error('FOCUS_RELEASE_UNCONFIRMED');
        const pending=await accepted.json();
        if(pending.operation_id!==operationId||pending.state!==pendingState[action]||
           pending.focus_ref?.session_id!==session.session_id)throw Error('FOCUS_RELEASE_UNCONFIRMED');
        return {session,state:pending,operationId};
      });
    }
    browserFocusClosedSession(identity,sessionId) {
      if(globalThis.FOCURVE_DEPLOYMENT?.contract!=='TEAM_BETA_API_1'||!UUID.test(sessionId))
        return Promise.reject(Error('INVALID_FOCUS_REQUEST'));
      return this.serial(async()=>{
        const verify=r=>{
          globalThis.FocurveDeploymentBinding.assertInput(r);
          if(!browserRecord(r)||r.phase!=='LINKED'||r.error||r.recovery_mode||!focusServerMatches(r)||
             r.server_url!==identity.authority||r.executor_id!==identity.executor_id||
             'MEMBER:'+r.owner_user_id!==identity.owner_key)throw Error('AUTH_OWNER_MISMATCH');
        };
        verify(await this.load());
        const r=await this.credentialRecord();verify(r);
        await this.confirmedOwnerId(r);
        const closed=await this.request(r,'/sessions/'+sessionId,null,{Authorization:'Bearer '+r.access_token});
        const latest=await this.load();verify(latest);
        if(latest.access_token!==r.access_token||closed?.execution_status!=='ENDED'||closed.session_id!==sessionId||
           closed.executor_id!==r.executor_id||closed.owner_user_id!==r.owner_user_id||!closed.policy_released_at)
          throw Error('SERVER_RELEASE_UNCONFIRMED');
        return closed;
      });
    }
    browserScheduleAuthorization(identity,scheduleId,occurrenceId,input) {
      if(!UUID.test(scheduleId)||!UUID.test(occurrenceId)||!input||
        Object.keys(input).sort().join(',')!=='command_id,request_id,session_id'||
        ![input.command_id,input.request_id,input.session_id].every(value=>UUID.test(value)))
        return Promise.reject(Error('INVALID_FOCUS_REQUEST'));
      return this.#browserScheduleRequest(identity,'/schedules/'+scheduleId+'/occurrences/'+occurrenceId+'/browser-authorization',input);
    }
    browserScheduleSync(identity) {
      return this.#browserScheduleRequest(identity,'/schedules/browser-sync',{});
    }
    browserScheduleClaim(identity,input) {
      if(!input||Object.keys(input).sort().join(',')!=='schedule_id,scheduled_start_at,version'||
        !UUID.test(input.schedule_id)||!Number.isSafeInteger(input.version)||input.version<1||
        typeof input.scheduled_start_at!=='string'||!Number.isFinite(Date.parse(input.scheduled_start_at))||
        new Date(input.scheduled_start_at).toISOString()!==input.scheduled_start_at)
        return Promise.reject(Error('INVALID_FOCUS_REQUEST'));
      return this.#browserScheduleRequest(identity,'/schedule-occurrences/browser-claim',input);
    }
    #browserScheduleRequest(identity,path,input) {
      const scope=structuredClone(identity),body=structuredClone(input);
      return this.serial(async()=>{
        const check=r=>{
          globalThis.FocurveDeploymentBinding.assertInput(r);
          if(!browserRecord(r)||r.phase!=='LINKED'||r.recovery_mode||r.error||!focusServerMatches(r)||
             'MEMBER:'+r.owner_user_id!==scope.owner_key||r.executor_id!==scope.executor_id||
             r.server_url!==scope.authority||!token(r.installation_proof)||
             globalThis.__memberA1?.auth===this&&globalThis.__memberA1.preservedEndScope)
            throw Error('AUTH_OWNER_MISMATCH');
        };
        check(await this.load());
        const record=await this.credentialRecord();
        check(record);
        await this.confirmedOwnerId(record);
        const current=async()=>{
          const latest=await this.load();
          check(latest);
          if(latest.access_token!==record.access_token||latest.installation_proof!==record.installation_proof)
            throw Error('AUTH_OWNER_MISMATCH');
        };
        await current();
        const grant=await this.request(record,path,body,{Authorization:'Bearer '+record.access_token,
          'X-Installation-Proof':record.installation_proof});
        await current();
        return grant;
      });
    }
    browserFocusSessionOperation(identity,operation) {
      const driver=this.#browserFocusStart;
      if (!driver || typeof driver.sessionOperation!=='function') return Promise.reject(Error('INSTALLATION_NOT_READY'));
      return this.serial(async()=>{
        const check=r=>{
          globalThis.FocurveDeploymentBinding.assertInput(r);
          if (!browserRecord(r)||r.phase!=='LINKED'||r.recovery_mode||r.error||!focusServerMatches(r)||
             'MEMBER:'+r.owner_user_id!==identity.owner_key||r.executor_id!==identity.executor_id||r.server_url!==identity.authority||
             !token(r.installation_proof)||globalThis.__memberA1?.auth===this&&globalThis.__memberA1.preservedEndScope)
            throw Error('AUTH_OWNER_MISMATCH');
        };
        check(await this.load());const record=await this.credentialRecord();check(record);
        await this.confirmedOwnerId(record);
        let open=true;
        const dispatch=async(plan,guard)=>{
          if (!open) throw Error('INSTALLATION_NOT_READY');
          const latest=await this.load();check(latest);
          if (!open||latest.access_token!==record.access_token||latest.installation_proof!==record.installation_proof||
             latest.access_expires_at<=this.now()||guard()!==true) throw Error('INSTALLATION_NOT_READY');
          const headers={Authorization:'Bearer '+record.access_token},base='/executors/'+record.executor_id;
          if (!UUID.test(plan.session_id)) throw Error('INVALID_FOCUS_REQUEST');
          let path,body=null;
          switch(plan.kind) {
            case 'session': path='/sessions/'+plan.session_id;break;
            case 'operation':
              if(!UUID.test(plan.operation_id))throw Error('INVALID_FOCUS_REQUEST');
              path='/operations/'+plan.operation_id;break;
            case 'commands': path=base+'/commands';break;
            case 'basicTransitions': path=base+'/basic-focus-transitions';break;
            case 'basicTransition':
              if(!['pause','resume'].includes(plan.action)||!UUID.test(plan.request_id))throw Error('INVALID_FOCUS_REQUEST');
              path='/sessions/'+plan.session_id+'/'+plan.action;headers['Idempotency-Key']=plan.request_id;body={};break;
            case 'basicTransitionReport':
              path=base+'/basic-focus-transition-reports';body=plan.body;break;
            case 'readback':
              if (!UUID.test(plan.command_id)) throw Error('INVALID_FOCUS_REQUEST');
              path=base+'/commands/'+plan.command_id+'/browser-focus-ticket/readback';body={session_id:plan.session_id};
              headers['X-Installation-Proof']=record.installation_proof;break;
            case 'end':
              if (!UUID.test(plan.request_id)) throw Error('INVALID_FOCUS_REQUEST');
              path='/sessions/'+plan.session_id+'/end';headers['Idempotency-Key']=plan.request_id;body=plan.body;break;
            case 'reports': case 'reconcile': path=base+'/'+plan.kind;body=plan.body;break;
            default:throw Error('INVALID_FOCUS_REQUEST');
          }
          if(plan.scheduled===true&&['reports','reconcile'].includes(plan.kind))
            headers['X-Installation-Proof']=record.installation_proof;
          const result=await this.request(record,path,body,headers);check(await this.load());
          if (!open||guard()!==true) throw Error('FOCUS_RESPONSE_UNCONFIRMED');
          return result;
        };
        try {return await driver.sessionOperation(identity,operation,dispatch);}
        finally {open=false;}
      });
    }
    // Replaying an observed visit after END reads the original bytes captured by this installation.
    browserRecordedSites(identity,path,input,signal) {
      const batch=path==='/events/batch',field=batch?'events':'event_ids';
      if(!batch&&path!=='/events/status'||!Array.isArray(input?.[field])||Object.keys(input).length!==1||
          input[field].length<1||input[field].length>100)return Promise.reject(Error('INVALID_EVENT_CONTRACT'));
      const data=structuredClone(input),scope={owner_key:identity.owner_key,executor_id:identity.executor_id,authority:identity.authority};
      return this.serial(async()=>{
        const check=r=>{
          globalThis.FocurveDeploymentBinding.assertInput(r);
          if(!browserRecord(r)||r.phase!=='LINKED'||r.error||r.recovery_mode||!focusServerMatches(r)||
            r.server_url!==scope.authority||'MEMBER:'+r.owner_user_id!==scope.owner_key||r.executor_id!==scope.executor_id||
            globalThis.__memberA1?.auth===this&&globalThis.__memberA1.preservedEndScope)throw Error('MEMBER_OWNER_CHANGED');
        };
        check(await this.load());const r=await this.credentialRecord();check(r);await this.confirmedOwnerId(r);
        const suffix=await globalThis.MemberA1Contract.digest(scope);
        const store=new FocurveMemberExecution.MemberAccessStore({name:'member-a1-site-access:'+suffix});
        const originals=await store.originals(scope.owner_key,scope.executor_id,scope.authority);
        const byId=new Map(originals.map(row=>[row.event_id,row])),seen=new Set();
        for(const item of data[field]){
          const id=batch?item?.event_id:item,original=byId.get(id);
          if(!UUID.test(id)||seen.has(id)||!original||original.review_required)throw Error('SITE_EVENT_UNCONFIRMED');
          const event=globalThis.FocurveMemberEvents.validate(JSON.parse(original.body));
          if(event.event_id!==id||event.executor_id!==scope.executor_id||!['RECORDED_ACCESS','BLOCKED_SITE_ACCESS'].includes(event.event_type)||
             batch&&JSON.stringify(item)!==original.body)throw Error('SITE_EVENT_UNCONFIRMED');
          seen.add(id);
        }
        const current=async()=>{const latest=await this.load();check(latest);if(latest.access_token!==r.access_token||
          latest.access_expires_at<=this.now())throw Error('MEMBER_OWNER_CHANGED');};
        await current();
        const result=await this.fetch(scope.authority+path,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+r.access_token},
          body:JSON.stringify(data),signal,redirect:'error',credentials:'omit',cache:'no-store'});
        await current();return result;
      });
    }
    guardGuestStart(operation) { return this.serial(async () => {
      if (!guestAllowed((await this.load()).phase)) throw new Error('ACCOUNT_TRANSITION_ACTIVE');
      return operation();
    }); }
    async request(r, path, body, headers = {}, method = body == null ? 'GET' : 'POST') {
      const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const result = await this.fetch(r.server_url + path, { method,
          headers: { 'Content-Type': 'application/json', ...headers }, ...(body == null ? {} : { body: JSON.stringify(body) }),
          credentials: 'omit', redirect: 'error', cache: 'no-store', signal: controller.signal });
        if (!result.ok) {
          let code; try { code = (await result.json()).error?.code; } catch {}
          const known = ['INSTALLATION_EXISTS', 'INVALID_CALLBACK', 'INVALID_INSTALLATION', 'INVALID_STATE', 'LINK_EXPIRED',
            'INVALID_GRANT', 'TOKEN_REUSE', 'IDENTITY_ALREADY_LINKED', 'GUEST_SESSION_ACTIVE', 'ACTIVE_SESSION_EXISTS',
            'EXECUTION_EVIDENCE_REQUIRED', 'RELEASE_UNCONFIRMED', 'FOCUS_OBSERVATION_BEFORE_ISSUE', 'INVALID_TOKEN', 'UNAUTHENTICATED',
            'SITE_NOT_FOUND','VERSION_CONFLICT','SITE_SCOPE_CONFLICT','INVALID_SITE_URL','VALIDATION_FAILED','INVALID_POLICY_COMBINATION','IDEMPOTENCY_CONFLICT'];
          const error = new Error(known.includes(code) ? code : 'AUTH_HTTP_' + result.status);
          error.status = result.status;
          error.definitive = result.status >= 400 && result.status < 500;
          throw error;
        }
        if (method === 'DELETE') {
          if (result.status !== 204) throw Error('RESPONSE_UNCONFIRMED');
          return null;
        }
        return await result.json();
      } catch (error) {
        if (error.definitive) throw error;
        throw new Error('AUTH_RESPONSE_UNCONFIRMED');
      } finally { clearTimeout(timer); }
    }
    random() {
      return btoa(String.fromCharCode(...this.crypto.getRandomValues(new Uint8Array(32)))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
    }
    async evidence(r) {
      const observation = await this.inspectIdle();
      if (!observation || observation.active_session_id !== null || !Array.isArray(observation.owned_rule_ids) ||
          observation.owned_rule_ids.length || observation.pending_action_count !== 0) throw new Error('GUEST_SESSION_ACTIVE');
      const result = await this.request(r, '/extension-link-requests/' + r.link_request_id + '/evidence', {
        observation_id: this.crypto.randomUUID(), link_request_id: r.link_request_id, owner_context: 'GUEST:' + r.executor_id,
        transition: 'LINK_PENDING', active_session_id: null, owned_rule_ids: [], pending_action_count: 0,
        observed_at: new Date(this.now()).toISOString() }, { 'X-Installation-Proof': r.installation_proof });
      if (result.accepted !== true) throw new Error('INVALID_AUTH_RESPONSE');
    }
    async checkBrowserRecovery(r, owner, requireClosed=false) {
      if (!validMemberId(owner) || !browserRecord(r) || r.recovery_mode || r.owner_user_id !== owner || !token(r.installation_proof) ||
          !token(r.access_token) || !UUID.test(r.executor_id) || globalThis.__memberA1?.preservedEndScope)
        throw Error('RECOVERY_NOT_ADMISSIBLE');
      globalThis.FocurveDeploymentBinding.assertInput(r);
      if (!this.inspectBrowserRecovery) throw Error('RECOVERY_OBLIGATION_UNCONFIRMED');
      const result=await this.inspectBrowserRecovery({owner_user_id:owner,executor_id:r.executor_id,
        server_url:r.server_url,web_origin:r.web_origin},{requireClosed});
      if(requireClosed && result!=='CLOSED')throw Error('RECOVERY_WAIT_LEASE');
      if(!requireClosed && result!==true)throw Error('RECOVERY_OBLIGATION_UNCONFIRMED');
      if((await this.getInstallation())?.installation_id!==r.executor_id)throw Error('AUTH_INSTALLATION_MISMATCH');
    }
    async registerInstallation(r) {
      if (r.installation_proof) return r;
      const team = globalThis.FOCURVE_DEPLOYMENT?.contract === 'TEAM_BETA_API_1' && browserRecord(r);
      const registrationProof = team ? r.pending_registration_proof ?? this.random() : undefined;
      r = await this.store.put({ ...r, phase: 'REGISTERING', error: null,
        ...(team ? {pending_registration_proof:registrationProof} : {}) });
      try {
        const result = await this.request(r, '/extension-installations', {
          executor_id:r.executor_id, client_version:this.clientVersion,
          ...(team ? {registration_proof:registrationProof} : {})
        });
        if (result.executor_id !== r.executor_id || !token(result.installation_proof)) throw new Error('INVALID_AUTH_RESPONSE');
        const {pending_registration_proof:unused, ...registered} = r;
        r = await this.store.put({ ...registered, phase:'REGISTERED', installation_proof:result.installation_proof });
      } catch (error) {
        await this.store.put({ ...r, phase: error.definitive && error.message !== 'INSTALLATION_EXISTS' ? 'UNREGISTERED' : 'REGISTRATION_UNCONFIRMED', error: error.message }); throw error;
      }
      return r;
    }
    browserRegister(config) { return this.serial(async () => {
      if (globalThis.FOCURVE_DEPLOYMENT?.contract !== 'TEAM_BETA_API_1')
        throw Error('INSTALLATION_CONFIGURATION_REQUIRED');
      globalThis.FocurveDeploymentBinding.assertInput(config);
      const r = await this.load();
      if (r.executor_id) globalThis.FocurveDeploymentBinding.assertInput(r);
      if ((!guestAllowed(r.phase) && !teamRegistrationRetry(r)) || r.installation_proof) return this.publicState(r);
      const installation = await this.getInstallation();
      return this.publicState(await this.registerInstallation({
        ...r, ...config, executor_id: installation.installation_id, account_channel: 'BROWSER_LOGIN_1'
      }));
    }, browserLogin); }
    begin(config, admission, webOwner) { return this.serial(async () => {
      // Pin before loading or writing any existing auth state. No recovery/replay.
      globalThis.FocurveDeploymentBinding.assertInput(config);
      let r = await this.load();
      const browser = admission === browserLogin;
      const recovering = browser && webOwner !== undefined && browserRecord(r) &&
        r.phase === 'AUTH_RECOVERY_REQUIRED' && r.owner_user_id === webOwner;
      if (r.browser_recovery && (!browser || !webOwner || r.browser_recovery.exchange_sent))
        throw Error('RECOVERY_NOT_ADMISSIBLE');
      if (webOwner !== undefined) {
        if (!browser || !validMemberId(webOwner) || r.owner_user_id && r.owner_user_id !== webOwner)
          throw new Error('AUTH_OWNER_MISMATCH');
        if (r.executor_id) globalThis.FocurveDeploymentBinding.assertInput(r);
        if (browserRecord(r) && r.phase === 'LINKED') return this.publicState(r);
        if (browserRecord(r) && r.phase === 'LINK_PENDING' && r.pending_browser_owner === webOwner && !r.recovery_mode) {
          if (r.browser_recovery) await this.checkBrowserRecovery(r, webOwner);
          await this.evidence(r);
          return this.publicState(r);
        }
      }
      const renewNativeLogin = browser && this.nativeAccount(r) && r.phase === 'LINKED' && !r.error;
      if (browser && r.phase === 'REGISTRATION_UNCONFIRMED' && r.error === 'INSTALLATION_EXISTS')
        throw new Error('INSTALLATION_EXISTS');
      if (!guestAllowed(r.phase) && !(browser && teamRegistrationRetry(r)) && !renewNativeLogin && !recovering)
        throw new Error('ACCOUNT_TRANSITION_ACTIVE');
      if(accountOnly(r) && !admission) throw new Error('ACCOUNT_ADMISSION_REQUIRED');
      if(browser && (r.recovery_mode || r.account_attach && !browserRecord(r) && !this.nativeAccount(r))) throw new Error('ACCOUNT_TRANSITION_ACTIVE');
      const server_url = address(config?.server_url || r.server_url, true), web_origin = address(config?.web_origin || r.web_origin, false);
      if (r.installation_proof && r.server_url !== server_url) throw new Error('AUTH_SERVER_BOUND');
      if (recovering) await this.checkBrowserRecovery(r, webOwner);
      const idle = await this.inspectIdle();
      if (idle.active_session_id !== null || idle.owned_rule_ids.length || idle.pending_action_count !== 0) throw new Error('GUEST_SESSION_ACTIVE');
      const installation = await this.getInstallation();
      if(recovering && installation?.installation_id!==r.executor_id)throw Error('AUTH_INSTALLATION_MISMATCH');
      r = { ...r, server_url, web_origin, executor_id: installation.installation_id,
        ...(browser ? {account_channel:'BROWSER_LOGIN_1'} : {}) };
      r = await this.registerInstallation(r);
      const verifier = this.random(), state = this.random();
      const hash = new Uint8Array(await this.crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
      let recovery;
      if (recovering) {
        const digest = await this.crypto.subtle.digest('SHA-256', new TextEncoder().encode(r.access_token));
        recovery = {owner_user_id:webOwner,previous_access_sha256:Array.from(new Uint8Array(digest),
          byte => byte.toString(16).padStart(2,'0')).join('')};
      }
      if(recovering && (await this.getInstallation())?.installation_id!==r.executor_id)throw Error('AUTH_INSTALLATION_MISMATCH');
      const challenge = btoa(String.fromCharCode(...hash)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
      r = await this.store.put({ ...r, phase: 'REQUESTING', verifier, state, expires_at: this.now() + 300000, error: null,
        ...(webOwner ? {pending_browser_owner:webOwner} : {}),
        ...(recovering ? {browser_recovery:{exchange_sent:false}} : {}) });
      try {
        const result = await this.request(r, '/extension-link-requests', { executor_id: r.executor_id,
          code_challenge: challenge, state, callback_uri: this.callbackUri, ...(recovering ? {browser_recovery:recovery} : {}) }, { 'X-Installation-Proof': r.installation_proof });
        if (recovering && result.browser_recovery !== browserRecoveryContract) throw Error('RECOVERY_UNCONFIRMED');
        const expires = Date.parse(result.expires_at);
        if (!UUID.test(result.link_request_id) || !Number.isFinite(expires) || expires <= this.now() || expires > this.now() + 305000 ||
            result.verification_uri !== web_origin + '/#link?id=' + result.link_request_id) throw new Error('INVALID_AUTH_RESPONSE');
        r = await this.store.put({ ...r, phase: 'LINK_PENDING', link_request_id: result.link_request_id, expires_at: expires });
        if (recovering) await this.checkBrowserRecovery(r, webOwner);
        await this.evidence(r);
        if (!webOwner) await this.openApproval(result.verification_uri);
        return this.publicState(r);
      } catch (error) {
        if (r.phase === 'REQUESTING') await this.store.put(error.definitive && !recovering ? this.registered(r, error.message) : { ...r, phase: 'REQUEST_UNCONFIRMED', error: error.message });
        // A known pending request remains recoverable by fresh evidence/claim; no silent success.
        else if(!r.browser_recovery) await this.store.put({ ...r, error: error.message });
        throw error;
      }
    }, admission); }
    poll(admission, expectedLinkId) { return this.serial(async () => {
      let r = await this.load();
      if(accountOnly(r)&&!admission)throw Error('ACCOUNT_ADMISSION_REQUIRED');
      if (r.browser_recovery && (admission !== browserLogin || !expectedLinkId)) throw Error('RECOVERY_NOT_ADMISSIBLE');
      if(admission === browserLogin){
        this.checkBrowserRecord(r);
        if(expectedLinkId && r.link_request_id !== expectedLinkId) throw new Error('INVALID_STATE');
        if(r.phase === 'LINKED' && browserRecord(r))return this.publicState(r);
        if (r.browser_recovery && !r.browser_recovery.exchange_sent)
          await this.checkBrowserRecovery(r, r.pending_browser_owner);
        if(r.phase !== 'LINK_PENDING' || r.recovery_mode || r.browser_recovery?.exchange_sent)throw Error('ACCOUNT_TRANSITION_ACTIVE');
      }
      if (r.phase === 'LINK_PENDING' && r.recovery_mode === 'SAME_OWNER_RECOVERY_1_CANDIDATE') throw new Error('RECOVERY_EXPLICIT_POLL_REQUIRED');
      if (r.phase === 'LINKED') {
        try { return this.publicState(await this.verifyOwner(await this.refreshIfNeeded(r))); }
        catch (error) {
          const latest = await this.store.get();
          if (latest.phase !== 'VERIFYING' || error.message !== 'AUTH_RESPONSE_UNCONFIRMED')
            await this.store.put({ ...latest, phase:'AUTH_RECOVERY_REQUIRED', error:error.message });
          throw error;
        }
      }
      if (r.phase === 'VERIFYING') return this.publicState(await this.verifyOwner(r));
      if (r.phase !== 'LINK_PENDING') return this.publicState(r);
      try {
        if (r.browser_recovery) await this.checkBrowserRecovery(r, r.pending_browser_owner, true);
        await this.evidence(r);
        const result = await this.request(r, '/extension-link-requests/' + r.link_request_id + '/claim', { state: r.state }, { 'X-Installation-Proof': r.installation_proof });
        if (result.status === 'PENDING') return this.publicState(r);
        if (result.status !== 'APPROVED' || result.state !== r.state || !token(result.code)) throw new Error('INVALID_AUTH_RESPONSE');
        if (r.browser_recovery) await this.checkBrowserRecovery(r, r.pending_browser_owner, true);
        r = await this.store.put({ ...r, phase: 'EXCHANGING', error: null,
          ...(r.browser_recovery ? {browser_recovery:{exchange_sent:true}} : {}),
          ...(admission === browserLogin ? {account_channel:'BROWSER_LOGIN_1'} : {}) });
        const tokens = await this.request(r, '/extension-tokens', { link_request_id: r.link_request_id, code: result.code, code_verifier: r.verifier }, { 'X-Installation-Proof': r.installation_proof });
        r = await this.saveTokens(r, tokens);
        return this.publicState(await this.verifyOwner(r));
      } catch (error) {
        // A pending approval keeps its owner/lease while waiting. In particular
        // writing a generic error here would retire the lease via AuthStore.
        if (r.browser_recovery && r.phase==='LINK_PENDING') throw error;
        if (r.phase === 'EXCHANGING') await this.store.put({ ...r, phase: 'AUTH_RECOVERY_REQUIRED', error: error.message });
        else if (error.message === 'LINK_EXPIRED' && !r.browser_recovery) await this.store.put(this.registered(r, error.message));
        else await this.store.put({ ...r, error: error.message });
        throw error;
      }
    }, admission); }
    async saveTokens(r, result) {
      if (!token(result.access_token) || !token(result.refresh_token) || !Number.isSafeInteger(result.expires_in) || result.expires_in < 1 || result.expires_in > 900) throw new Error('INVALID_AUTH_RESPONSE');
      const saved = { ...r, phase: 'VERIFYING', access_token: result.access_token, refresh_token: result.refresh_token,
        access_expires_at: this.now() + result.expires_in * 1000, error: null };
      delete saved.verifier; delete saved.state;
      return this.store.put(saved);
    }
    async confirmedOwnerId(r) {
      const user = await this.request(r, '/auth/me', null, { Authorization: 'Bearer ' + r.access_token });
      if (typeof user.user_id !== 'string' || !/^[1-9][0-9]*$/.test(user.user_id) ||
          r.owner_user_id && r.owner_user_id !== user.user_id || r.pending_browser_owner && r.pending_browser_owner !== user.user_id)
        throw new Error('AUTH_OWNER_MISMATCH');
      await this.reportBrowserBuild(r, user.user_id);
      return user.user_id;
    }
    async reportBrowserBuild(record, owner) {
      const digest = globalThis.FOCURVE_DEPLOYMENT?.buildDigest;
      if (!browserRecord(record) || record.recovery_mode || !record.installation_proof ||
          !/^[a-f0-9]{64}$/.test(digest ?? '')) return;
      const key = [record.executor_id, owner, this.clientVersion, digest].join('/');
      if (this.reportedBuild === key || (this.buildRetry?.key === key && this.now() < this.buildRetry.after)) return;
      this.buildRetry = {key, after: this.now() + 30000};
      try {
        const result = await this.request(record, '/extension-installations/' + record.executor_id + '/build-report',
          {client_version: this.clientVersion, artifact_sha256: digest},
          {Authorization: 'Bearer ' + record.access_token, 'X-Installation-Proof': record.installation_proof});
        if (result?.client_version === this.clientVersion) this.reportedBuild = key;
      } catch {
        // A failed version report can retry on the next owner check without signing the member out.
      }
    }
    async verifyOwner(r) {
      const owner = await this.confirmedOwnerId(r);
      if (r.browser_recovery) await this.checkBrowserRecovery(r, owner);
      const linked = {...r,phase:'LINKED',owner_user_id:owner,error:null};
      delete linked.browser_recovery;
      const saved = await this.store.put(linked);
      if (accountOnly(saved)) globalThis.FocurveForegroundUsage?.connected({
        phase:saved.phase, account_only:true, owner_user_id:saved.owner_user_id,
        executor_id:saved.executor_id, web_origin:saved.web_origin
      });
      return saved;
    }
    async refreshIfNeeded(r, lead = 60000) {
      if (this.now() >= r.access_expires_at - lead) {
        if (browserRecord(r) && globalThis.FOCURVE_DEPLOYMENT?.contract === 'TEAM_BETA_API_1') {
          await this.checkRefreshTransport(r);
        }
        r = await this.store.put({ ...r, phase: 'REFRESHING', error: null });
        try {
          const result = await this.request(r, '/extension-tokens/refresh', { refresh_token: r.refresh_token });
          r = await this.saveTokens(r, result);
          r = await this.verifyOwner(r);
        } catch (error) {
          // A lost read-only owner check can be retried with the durably saved
          // replacement. A lost refresh response must never replay that token.
          if (r.phase !== 'VERIFYING' || error.message !== 'AUTH_RESPONSE_UNCONFIRMED')
            await this.store.put({ ...r, phase:'AUTH_RECOVERY_REQUIRED', error:error.message });
          throw error;
        }
      }
      return r;
    }
    // A sleeping Chrome can wake offline with an expired access token. Check
    // the pinned API with a side-effect-free request before touching its
    // single-use refresh token. A lost POST must still use ordinary reauth.
    async checkRefreshTransport(record) {
      globalThis.FocurveDeploymentBinding.assertInput(record);
      if (!focusServerMatches(record) || !validMemberId(record.owner_user_id)) throw Error('AUTH_OWNER_MISMATCH');
      const response = await this.fetch(record.server_url + '/auth/me', {
        method:'GET', credentials:'omit',redirect:'error',cache:'no-store',
        headers:{Authorization:'Bearer '+record.access_token},signal:AbortSignal.timeout(this.timeoutMs)
      });
      if (response.headers.get('content-type')?.split(';',1)[0].trim() !== 'application/json')
        throw Error('AUTH_REFRESH_TRANSPORT_UNCONFIRMED');
      const result=await response.json();
      if (response.status === 200 && result?.user_id === record.owner_user_id) return;
      if (response.status === 401 && ['UNAUTHENTICATED','INVALID_TOKEN'].includes(result?.error?.code)) return;
      throw Error('AUTH_REFRESH_TRANSPORT_UNCONFIRMED');
    }
    async credentialRecord() {
      // End-only operation must never resend an uncertain refresh token, even
      // through an unrelated background collector sharing this auth instance.
      if (globalThis.__memberA1?.auth === this && globalThis.__memberA1.preservedEndScope) throw new Error('PRESERVED_END_ONLY');
      let r = await this.load();
      if (r.phase === 'VERIFYING') r = await this.verifyOwner(r);
      if (r.phase !== 'LINKED') throw new Error('MEMBER_AUTH_REQUIRED');
      r = await this.refreshIfNeeded(r);
      return r;
    }
    credentials() { return this.serial(async () => {
      if (globalThis.__memberA1?.auth === this && globalThis.__memberA1.preservedEndScope) throw Error('PRESERVED_END_ONLY');
      if(accountOnly(await this.store.get()))throw Error('ACCOUNT_ADMISSION_REQUIRED');
      const r = await this.credentialRecord();
      return { owner_key: 'MEMBER:' + r.owner_user_id, executor_id: r.executor_id, access_token: r.access_token };
    }); }
    browserRecordReservationUsage(owner,policy,sample) {
      return this.withSiteOwner(owner,browserLogin,record=>{
        if(record.web_origin!==owner.web_origin||!UUID.test(policy)) throw Error('AUTH_OWNER_MISMATCH');
        return this.request(record,'/amvp/site-time-policies/'+policy+'/usage',sample,
          {Authorization:'Bearer '+record.access_token,'X-Installation-Proof':record.installation_proof});
      });
    }
    withSiteOwner(expected, admission, operation) {
      if(admission!==browserLogin && typeof admission?.run!=='function')return Promise.reject(Error('ACCOUNT_ADMISSION_REQUIRED'));
      return this.serial(async () => {
        if (!expected || !/^[1-9][0-9]*$/.test(expected.owner_user_id) || !UUID.test(expected.executor_id)) throw new Error('INVALID_SITE_PAGE_INPUT');
        const owner = r => {
          if(admission===browserLogin && !browserRecord(r))throw Error('ACCOUNT_ADMISSION_REQUIRED');
          if (r.phase !== 'LINKED' || r.owner_user_id !== expected.owner_user_id || r.executor_id !== expected.executor_id) throw new Error('AUTH_OWNER_MISMATCH');
          globalThis.FocurveDeploymentBinding.assertInput(r);
        };
        // Share original credential refresh, recovery and preserved-END fences.
        owner(await this.load());
        let r = await this.credentialRecord(); owner(r);
        if(admission===browserLogin)await this.confirmedOwnerId(r);
        else r=await this.verifyOwner(r);
        owner(r);
        const result = await operation(r);
        owner(await this.load());
        return result;
      }, admission);
    }
    browserRuntimePolicyCredentials(identity) {
      const expected = structuredClone(identity);
      return this.withSiteOwner(expected, browserLogin, async record => {
        if(!focusServerMatches(record)||record.server_url!==expected.server_url||
          record.error||record.recovery_mode||record.browser_recovery)
          throw Error('RUNTIME_PACKAGE_CREDENTIAL_SCOPE');
        return { owner_key:'MEMBER:'+record.owner_user_id, executor_id:record.executor_id,
          access_token:record.access_token };
      });
    }
    browserGuestImportRequest(identity, path, body, method, requestId) {
      const expected = structuredClone(identity);
      const createsBatch = method === 'POST' && path === '/guest-imports' &&
        body?.source_installation_id === expected?.executor_id;
      const item = typeof path === 'string' ? path.split('/') : [];
      const submitsItem = method === 'PUT' && item.length === 5 && item[0] === '' &&
        item[1] === 'guest-imports' && UUID.test(item[2]) && item[3] === 'items' &&
        UUID.test(item[4]) && body?.source_item_id === item[4];
      const readsBatches = method === 'GET' && body == null &&
        /^\/guest-imports\?limit=100(?:&cursor=[\w-]{1,2048})?$/.test(path);
      if (!UUID.test(requestId) || !(createsBatch || submitsItem || readsBatches))
        return Promise.reject(Error('INVALID_IMPORT_REQUEST'));
      return this.withSiteOwner(expected, browserLogin, async record => {
        if (!focusServerMatches(record) || record.server_url !== expected.server_url ||
            record.web_origin !== expected.web_origin || record.error || record.recovery_mode || record.browser_recovery)
          throw Error('IMPORT_UNAVAILABLE');
        return this.request(record, path, body, {
          Authorization: 'Bearer ' + record.access_token,
          'Idempotency-Key': requestId
        }, method);
      });
    }
    accountSitePage(input, admission) {
      const expected = structuredClone(input);
      if (expected?.cursor != null && (typeof expected.cursor !== 'string' || !expected.cursor || expected.cursor.length > 2048))
        return Promise.reject(Error('INVALID_SITE_PAGE_INPUT'));
      return this.withSiteOwner(expected, admission, async r => {
        const params = new URLSearchParams({ limit: '100' });
        if (expected.cursor != null) params.set('cursor', expected.cursor);
        const page = await this.request(r, '/sites?' + params, null, { Authorization: 'Bearer ' + r.access_token });
        if (!Array.isArray(page?.items) || typeof page.has_more !== 'boolean' ||
            (page.has_more ? typeof page.next_cursor !== 'string' || !page.next_cursor : page.next_cursor !== null)) throw new Error('INVALID_SITE_PAGE');
        return { items: page.items, has_more: page.has_more, next_cursor: page.next_cursor };
      });
    }
    browserCreateSite(input, requestId) {
      const expected = structuredClone(input);
      const site = expected?.site;
      if (!UUID.test(requestId) || !validSiteFields(site)) return Promise.reject(Error('INVALID_SITE'));
      return this.withSiteOwner(expected, browserLogin, async r => {
        const saved = await this.request(r, '/sites', site, {
          Authorization: 'Bearer ' + r.access_token, 'Idempotency-Key': requestId
        });
        if (typeof saved?.site_id !== 'string' || !saved.site_id || typeof saved.canonical_host !== 'string' ||
            !saved.canonical_host || saved.purpose !== site.purpose || saved.access_policy !== site.access_policy ||
            (site.block_timing && saved.block_timing !== site.block_timing))
          throw Error('RESPONSE_UNCONFIRMED');
        return {site_id:saved.site_id,canonical_host:saved.canonical_host};
      });
    }
    browserUpdateSite(input, requestId) {
      const expected = structuredClone(input);
      const {site_id, expected_version, site} = expected ?? {};
      if (!UUID.test(requestId) || typeof site_id !== 'string' || !/^[1-9][0-9]{0,18}$/.test(site_id) ||
          !Number.isSafeInteger(expected_version) || expected_version < 1 ||
          !validSiteFields(site) ||
          typeof site.url !== 'string' || !Array.isArray(site.feature_policies)) return Promise.reject(Error('INVALID_SITE'));
      let host;
      try { host = new URL(site.url.includes('://') ? site.url : 'https://' + site.url).hostname.toLowerCase().replace(/\.$/, ''); }
      catch { return Promise.reject(Error('INVALID_SITE_URL')); }
      const features = list => Array.isArray(list) && list.every(f => typeof f?.feature_code === 'string' && typeof f.enabled === 'boolean')
        ? JSON.stringify(list.map(f => [f.feature_code, f.enabled]).sort()) : null;
      const intended = features(site.feature_policies);
      if (intended === null) return Promise.reject(Error('INVALID_SITE'));
      function matches(saved) {
        return saved?.site_id === site_id && Number.isSafeInteger(saved.version) && saved.version > expected_version &&
          saved.canonical_host === host && saved.display_name === site.display_name && saved.purpose === site.purpose &&
          saved.access_policy === site.access_policy && saved.include_subdomains === site.include_subdomains &&
          features(saved.feature_policies) === intended && (!site.block_timing || saved.block_timing === site.block_timing);
      }
      return this.withSiteOwner(expected, browserLogin, async r => {
        const path = '/sites/' + site_id;
        const auth = {Authorization:'Bearer ' + r.access_token};
        const saved = await this.request(r, path, site, {...auth, 'If-Match':'"' + expected_version + '"', 'Idempotency-Key':requestId}, 'PATCH');
        if (!matches(saved)) throw Error('RESPONSE_UNCONFIRMED');
        const observed = await this.request(r, path, null, auth);
        if (!matches(observed) || observed.version < saved.version) throw Error('RESPONSE_UNCONFIRMED');
        return {site_id, canonical_host:observed.canonical_host, version:observed.version};
      });
    }
    browserDeleteSite(input, requestId) {
      const expected = structuredClone(input);
      const { site_id, expected_version } = expected ?? {};
      if (!UUID.test(requestId) || typeof site_id !== 'string' || !/^[1-9][0-9]{0,18}$/.test(site_id) ||
          !Number.isSafeInteger(expected_version) || expected_version < 1) return Promise.reject(Error('INVALID_SITE'));
      return this.withSiteOwner(expected, browserLogin, async r => {
        const path = '/sites/' + site_id;
        const auth = { Authorization: 'Bearer ' + r.access_token };
        await this.request(r, path, null, {...auth, 'If-Match': '"' + expected_version + '"', 'Idempotency-Key': requestId}, 'DELETE');
        try { await this.request(r, path, null, auth); }
        catch (error) {
          if (error.status === 404 && error.message === 'SITE_NOT_FOUND') return {site_id, deleted:true};
          throw error;
        }
        throw Error('RESPONSE_UNCONFIRMED');
      });
    }
    nativeAccount(r) {
      const old=r?.account_attach;
      return Boolean(!browserRecord(r) && old && !old.cancelled && old.executor_id===r.executor_id &&
        /^[a-p]{32}$/.test(old.extension_id) && this.callbackUri==='chrome-extension://'+old.extension_id+'/popup/popup.html');
    }
    checkBrowserRecord(r) {
      if(!browserRecord(r) && !this.nativeAccount(r)) throw Error('ACCOUNT_ADMISSION_REQUIRED');
      globalThis.FocurveDeploymentBinding.assertInput(r);
    }
    browserStatus() { return this.serial(async()=>{
      const r=await this.load(),s=this.publicState(r);
      if(r.executor_id)globalThis.FocurveDeploymentBinding.assertInput(r);
      // A native-only link needs a new web approval before browser-only reads.
      if(this.nativeAccount(r)&&r.phase==='LINKED'&&!r.error)
        return {...s,phase:'REGISTERED',owner_user_id:null,guest_start_allowed:true,link_request_id:null,expires_at:null};
      if(!browserRecord(r)&&!this.nativeAccount(r)&&!guestAllowed(r.phase))
        return {...s,phase:'AUTH_RECOVERY_REQUIRED',guest_start_allowed:false,owner_user_id:null};
      return s;
    }); }
    browserBegin(config) { return this.begin(config,browserLogin); }
    async browserPrepare(config, ownerId) {
      const state = await this.begin(config, browserLogin, ownerId);
      if (state.phase === 'LINKED') return this.browserConnection(ownerId);
      return {link_request_id:state.link_request_id};
    }
    browserSignOut(ownerId) { return this.serial(async () => {
      let r = await this.load();
      if (guestAllowed(r.phase)) return {linked:false,executor_id:r.signed_out_owner === ownerId ? r.executor_id : null};
      if (!browserRecord(r) || r.phase !== 'LINKED' || r.owner_user_id !== ownerId || r.recovery_mode)
        throw Error('AUTH_OWNER_MISMATCH');
      globalThis.FocurveDeploymentBinding.assertInput(r);
      const idle = await this.inspectIdle();
      if (idle?.active_session_id !== null || !Array.isArray(idle.owned_rule_ids) || idle.owned_rule_ids.length || idle.pending_action_count !== 0)
        throw Error('GUEST_SESSION_ACTIVE');
      r = await this.credentialRecord();
      await this.confirmedOwnerId(r);
      const done=beginOwnerChange();
      try{
      await globalThis.FocurveAlwaysSites?.logout();
      const response = await this.fetch(r.server_url+'/extension-installations/'+r.executor_id+'/connection', {
        method:'DELETE',headers:{Authorization:'Bearer '+r.access_token},credentials:'omit',redirect:'error',cache:'no-store',
        signal:AbortSignal.timeout(this.timeoutMs)
      });
      if (response.status !== 204) throw Error('DISCONNECT_UNCONFIRMED');
      const cleared = this.registered(r);
      delete cleared.owner_user_id;
      delete cleared.account_attach;
      await this.store.put({...cleared,signed_out_owner:ownerId});
      return {linked:false,executor_id:r.executor_id};
      }finally{done();}
    }); }
    browserClaim(id) { return this.poll(browserLogin,id); }
    browserSites(input) { return this.accountSitePage(input,browserLogin); }
    browserSiteCatalogue(owner) {
      return this.withSiteOwner(owner,browserLogin,r=>this.request(r,'/executors/'+r.executor_id+'/site-policy/catalogue',{},
        {Authorization:'Bearer '+r.access_token,'X-Installation-Proof':r.installation_proof}));
    }
    browserVisitScope(owner) {
      return this.withSiteOwner(owner,browserLogin,async r=>{
        const capabilities=await this.request(r,'/capabilities',null,{Authorization:'Bearer '+r.access_token});
        if(!capabilities?.items?.some(x=>x.feature_code==='BROWSER_SESSIONLESS_VISITS'&&x.status==='SUPPORTED'))return null;
        return this.request(r,'/executors/'+r.executor_id+'/sessionless-visits/scope',{},
          {Authorization:'Bearer '+r.access_token,'X-Installation-Proof':r.installation_proof});
      });
    }
    browserForegroundUsageCollection(owner) {
      return this.withSiteOwner(owner,browserLogin,r=>this.request(r,'/statistics/foreground-site-usage/collection',null,
        {Authorization:'Bearer '+r.access_token}));
    }
    browserRecordForegroundUsage(owner,observation) {
      return this.withSiteOwner(owner,browserLogin,r=>this.request(r,'/executors/'+r.executor_id+'/foreground-site-usage',observation,
        {Authorization:'Bearer '+r.access_token,'X-Installation-Proof':r.installation_proof}));
    }
    browserSubmitConfirmedUsage(owner,batch) {
      return this.withSiteOwner(owner,browserLogin,r=>{
        if(r.web_origin!==owner.web_origin || batch?.executor_id!==r.executor_id) throw Error('AUTH_OWNER_MISMATCH');
        return this.request(r,'/amvp/usage/batch',batch,{Authorization:'Bearer '+r.access_token});
      });
    }
    browserConfirmedUsageStatus(owner,query) {
      return this.withSiteOwner(owner,browserLogin,r=>{
        if(r.web_origin!==owner.web_origin) throw Error('AUTH_OWNER_MISMATCH');
        return this.request(r,'/amvp/usage/status',query,{Authorization:'Bearer '+r.access_token});
      });
    }
    browserRecordVisit(owner,visit) {
      return this.withSiteOwner(owner,browserLogin,r=>this.request(r,'/executors/'+r.executor_id+'/sessionless-visits',visit,
        {Authorization:'Bearer '+r.access_token,'X-Installation-Proof':r.installation_proof}));
    }
    browserVisitReceipt(owner,visit) {
      return this.withSiteOwner(owner,browserLogin,r=>this.request(r,'/executors/'+r.executor_id+'/sessionless-visits/receipt',visit,
        {Authorization:'Bearer '+r.access_token,'X-Installation-Proof':r.installation_proof}));
    }
    browserConnection(ownerId) { return this.serial(async () => {
      const matches = record => browserRecord(record) && record.phase === 'LINKED' && record.owner_user_id === ownerId;
      let current = await this.load();
      if (browserRecord(current) && current.phase === 'VERIFYING' && !current.recovery_mode &&
          (current.owner_user_id ?? current.pending_browser_owner) === ownerId) {
        globalThis.FocurveDeploymentBinding.assertInput(current);
        current = await this.verifyOwner(current);
      }
      if (!matches(current)) return {linked:false,executor_id:null};
      globalThis.FocurveDeploymentBinding.assertInput(current);
      let credential;
      try {
        credential = await this.credentialRecord();
      } catch (error) {
        const recovery = await this.load();
        // Signal the same-owner recovery flow after a durable refresh failure.
        if (['AUTH_RESPONSE_UNCONFIRMED', 'INVALID_GRANT'].includes(error.message) &&
            browserRecord(recovery) && recovery.phase === 'AUTH_RECOVERY_REQUIRED' &&
            recovery.owner_user_id === ownerId && recovery.executor_id === current.executor_id &&
            recovery.server_url === current.server_url && recovery.web_origin === current.web_origin)
          return {linked:false,executor_id:null};
        throw error;
      }
      if (!matches(credential) || current.executor_id !== credential.executor_id) throw Error('AUTH_OWNER_MISMATCH');
      await this.confirmedOwnerId(credential);
      const latest = await this.load();
      globalThis.FocurveDeploymentBinding.assertInput(latest);
      if (!matches(latest) || latest.executor_id !== credential.executor_id || latest.access_token !== credential.access_token)
        throw Error('AUTH_OWNER_MISMATCH');
      return {linked:true,executor_id:latest.executor_id};
    }); }
  }
  globalThis.FocurveMemberAuth = Object.freeze({ MemberAuth, AuthStore });
})();
