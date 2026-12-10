(() => {
  const notice = document.getElementById('ui-notice');
  const server = {value:FocurveDeploymentBinding.config().server_url,disabled:true};
  const web = {value:FocurveDeploymentBinding.config().web_origin,disabled:true};
  const check = document.getElementById('member-check');
  const info = document.getElementById('member-status');
  const preferences = document.getElementById('preferences');
  const accountLink = document.getElementById('account-connection');
  const nativeHelp = document.querySelector('a[href="../native-link/index.html"]');
  const browserMode = globalThis.FOCURVE_DEPLOYMENT?.accountMode === 'BROWSER';
  const ui = window.FocurveMemberUI = { blocked: true, memberMode: false };
  let busy = false, lastLoginNotice='';
  function showLoginNotice(text){
    if(text||notice.textContent===lastLoginNotice)notice.textContent=text;
    lastLoginNotice=text;
  }
  const labels = { UNREGISTERED: '계정이 연결되지 않았습니다.', REGISTERED: '설치 등록 완료 · 계정 연결 가능',
    LINK_PENDING: 'Web에서 로그인·승인 후 연결 상태를 확인해주세요.', REQUEST_UNCONFIRMED: '연결 요청 응답 미확인 · 만료까지 새 실행을 보류합니다.',
    REGISTRATION_UNCONFIRMED: '설치 등록 결과 미확인 · 서버 담당자 확인이 필요합니다.',
    AUTH_RECOVERY_REQUIRED: '인증 복구가 필요합니다. Web의 설치 연결 관리에서 확인해주세요.',
    REFRESHING: '회원 인증 상태를 다시 확인하고 있습니다.',
    VERIFYING: '토큰을 받았으며 실제 회원 정보를 확인 중입니다.',
    LINKED: '회원 연결 확인 완료 · 회원 실행 상태를 아래에서 확인해주세요.' };
  const errors = { INSTALLATION_EXISTS: '이 설치의 등록 증명을 확인할 수 없습니다.',
    INSTALLATION_NOT_READY: 'Chrome 확장의 초기화 상태를 확인해 주세요.',
    RELEASE_API_MISMATCH: '이 확장은 이전에 다른 FoCurve 주소에 연결됐습니다.',
    INVALID_CALLBACK: 'Server에 확장 주소 허용 등록이 필요합니다.',
    GUEST_SESSION_ACTIVE: '진행 중인 비회원 집중을 먼저 종료하고 차단 해제를 확인해주세요.',
    ACCOUNT_TRANSITION_ACTIVE: '기존 연결 상태부터 확인해주세요.', AUTH_SERVER_BOUND: '등록한 Server 주소를 유지해주세요.',
    INVALID_SERVER_CONFIG: 'Server·Web 주소를 확인해주세요. 외부 서버는 HTTPS가 필요합니다.',
    AUTH_RESPONSE_UNCONFIRMED: '서버 응답을 확인하지 못했습니다. 연결 상태를 다시 확인해주세요.',
    LINK_EXPIRED: '연결 요청이 만료되었거나 거절되었습니다. 필요하면 다시 연결해주세요.' };
  const errorText = code => errors[code] || '인증 또는 저장 상태 확인이 필요합니다. 서버와 연결 설정을 확인해주세요.';
  function renderEntry(data){
    accountLink.hidden=browserMode;
    if(browserMode){
      accountLink.textContent='대시보드';
      accountLink.href=new URL('/?view=dashboard',web.value).href;
      document.querySelector('#open-member strong').textContent='대시보드 열기';
      nativeHelp.hidden=true;
      check.hidden=true;
      info.hidden=true;
      preferences.querySelector('summary').textContent='화면 설정';
      document.getElementById('account-wait-note').hidden=true;
    }else{
      accountLink.textContent=data?.phase==='LINKED'?'회원 관리':'회원 연결';
      accountLink.href='../member-ui/popup.html';
    }
  }
  function render(data) { if(data&&!FocurveDeploymentBinding.stateMatches(data)){renderEntry(null);setSiteAccount(null);ui.blocked=true;ui.memberMode=false;info.textContent='이전 연결과 현재 설치의 설정이 달라요. 데이터를 지우거나 재연결하지 마세요.';document.querySelectorAll('.account-button').forEach(b=>{b.disabled=true;});return;}
    const valid = Boolean(data && Object.hasOwn(labels,data.phase) && typeof data.guest_start_allowed === 'boolean');
    ui.siteStatus = browserMode && !valid ? '확장의 계정 상태를 불러오지 못했습니다.' :
      browserMode && data?.phase === 'REGISTRATION_UNCONFIRMED' ? errorText(data.error) :
      browserMode && data?.phase === 'AUTH_RECOVERY_REQUIRED' ? '기존 계정 인증을 복구해야 사이트를 불러올 수 있습니다.' :
      browserMode && data?.phase === 'LINK_PENDING' ? '웹에서 로그인을 마치면 사이트가 표시됩니다.' : '';
    renderEntry(valid?data:null);
    window.FocurvePopupUI?.renderSites();
    const executionAvailable = valid && (data?.phase === 'LINKED' || Boolean(data?.owner_user_id && data?.executor_id
      && ['AUTH_RECOVERY_REQUIRED', 'REFRESHING', 'VERIFYING'].includes(data.phase)));
    ui.memberMode = executionAvailable;
    setSiteAccount(valid?data:null,{registeringGuest:browserMode&&data?.phase==='REGISTERING'&&!data.owner_user_id});
    const link = document.getElementById('member-web-link');
    link.removeAttribute('href');link.setAttribute('aria-disabled','true');
    if (executionAvailable) {
      try {
        const url = new URL(data.web_origin);
        if (url.username || url.password || url.search || url.hash || url.pathname !== '/'
          || url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname))) throw new Error('INVALID_WEB');
        link.href = url.origin + '/';link.setAttribute('aria-disabled','false');
      } catch {}
    }
    document.getElementById('member-focus-title').textContent = data?.phase === 'LINKED'
      ? '회원 집중은 Web에서 시작하세요' : '회원 연결 확인이 필요합니다';
    document.getElementById('member-focus-note').textContent = data?.phase === 'LINKED'
      ? 'Web에서 집중을 시작하고, 이 확장에서 실제 실행과 기록 전송 상태를 확인하세요.'
      : 'Web의 설치 연결 관리에서 인증 상태를 확인해주세요. 기존 실행의 종료·해제 확인은 계속 제공됩니다.';
    window.dispatchEvent(new CustomEvent('focurve-member-state', { detail: { linked: executionAvailable&&!data?.account_only } }));
    if (!data || !Object.hasOwn(labels, data.phase) || typeof data.guest_start_allowed !== 'boolean') {
      ui.blocked = true; info.textContent = '계정 연결 상태 미확인 · 상태를 다시 확인해주세요.';
    } else {
      ui.blocked = !data.guest_start_allowed || busy || executionAvailable;
      const browserLabels={UNREGISTERED:'로그인 전',REGISTERED:'로그인 전',LINK_PENDING:'웹에서 로그인을 마쳐 주세요.',LINKED:'로그인 완료'};
      info.textContent = (browserMode&&browserLabels[data.phase]||labels[data.phase]) + (data.error ? ' · ' + errorText(data.error) : '');

      if (!busy) { server.value = FocurveDeploymentBinding.config().server_url; web.value = FocurveDeploymentBinding.config().web_origin; }
      server.disabled = data.phase !== 'UNREGISTERED';
      web.disabled = !['UNREGISTERED', 'REGISTERED'].includes(data.phase);
      if (data.phase === 'LINKED') document.getElementById('page-subtitle').textContent = '';
    }
    document.querySelectorAll('.account-button').forEach(button => { button.disabled = busy || ui.blocked; });
    check.disabled = busy;
    window.FocurvePopupUI?.renderFocus();
  }
  async function request(type, payload) {
    const request_id = crypto.randomUUID();
    const observedVersion=version;
    const result = await chrome.runtime.sendMessage({ type, request_id, ...(payload ? { payload } : {}) });
    if (result?.request_id !== request_id || !['OK', 'ERROR'].includes(result.status)) throw new Error('AUTH_OPERATION_FAILED');
    if(observedVersion===version)render(result.data);
    if (result.status !== 'OK') throw new Error(result.error?.code || 'AUTH_OPERATION_FAILED');
    return observedVersion===version?result.data:null;
  }
  async function run(type, payload) {
    if(busy)return;
    busy = true; ui.blocked = true; check.disabled = true;
    document.querySelectorAll('.account-button').forEach(button => { button.disabled = true; });
    window.FocurvePopupUI?.renderFocus();
    info.textContent = '계정 연결 상태를 확인하고 있습니다…';
    try {
      await request(type,payload);
      showLoginNotice('');
    }
    catch (error) { showLoginNotice(errorText(error.message)); }
    finally { busy = false; try { await request('FOCURVE_AUTH_STATUS'); } catch { render(null); } }
  }
  document.querySelectorAll('.account-button').forEach(button => button.addEventListener('click', () => {
    if(browserMode)return;
    preferences.open = true;
    run('FOCURVE_AUTH_BEGIN', { server_url: server.value, web_origin: web.value });
  }));
  document.getElementById('member-focus-check').addEventListener('click',() => {preferences.open = true;document.getElementById('member-execution-check').click();});
  check.addEventListener('click', () => run('FOCURVE_AUTH_POLL'));
  let version=0;
  chrome.storage.onChanged?.addListener((changes,area)=>{
    if(area!=='local'||!changes.focurve_member_auth)return;
    const {oldValue,newValue}=changes.focurve_member_auth;
    if(['phase','owner_user_id','executor_id','server_url','web_origin'].every(key=>oldValue?.[key]===newValue?.[key]))return;
    const startingRegistration=newValue?.phase==='REGISTERING'&&(!oldValue||oldValue.phase==='UNREGISTERED');
    const finishingRegistration=oldValue?.phase==='REGISTERING'&&newValue?.phase==='REGISTERED'
      &&['executor_id','server_url','web_origin'].every(key=>oldValue[key]===newValue[key]);
    const registeringGuest=browserMode&&!oldValue?.owner_user_id&&!newValue?.owner_user_id
      &&(startingRegistration||finishingRegistration)&&FocurveDeploymentBinding.stateMatches(newValue);
    setSiteAccount(null,{registeringGuest});
    const current=++version, request_id=crypto.randomUUID();
    chrome.runtime.sendMessage({type:'FOCURVE_AUTH_STATUS',request_id}).then(result=>{
      if(current===version)render(result?.request_id===request_id&&result.status==='OK'?result.data:null);
    }).catch(()=>{if(current===version)render(null);});
  });
  if(browserMode){
    renderEntry(null);
    request('FOCURVE_AUTH_STATUS').catch(error=>{render(null);showLoginNotice(errorText(error.message));});
  }else run('FOCURVE_AUTH_STATUS');
})();
