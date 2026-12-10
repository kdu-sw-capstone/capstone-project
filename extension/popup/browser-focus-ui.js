/* Ordinary Chrome uses the member executor for focus actions. */
(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const minutes = byId('focus-minutes'), start = byId('start-focus'), end = byId('request-end');
  const pause = byId('pause-resume-focus');
  const pauseDialog = byId('pause-dialog');
  let owner = null, visible = false, setup = false, epoch = 0, edited = false;
  let state = null, busy = '', error = '', saveError = '', saveRevision = 0;
  let polling = false, actionRevision = 0, lastPoll = 0;
  let reveal = false, arcAnimation, ringFrame;

  function handlesControls() {
    if (globalThis.FOCURVE_DEPLOYMENT?.accountMode === 'BROWSER') {
      const browserGuest = Number.isFinite(globalThis.FocurveDeploymentBinding?.browserGuestDeadline());
      return !browserGuest || siteSource !== 'guest';
    }
    const guestActive = focusSession && !['ENDED','INTERRUPTED','START_FAILED'].includes(focusSession.status);
    return Boolean(window.FocurveMemberUI?.memberMode && !guestActive);
  }
  function validMinutes() {
    const value = minutes.valueAsNumber;
    return Number.isInteger(value) && value >= 1 && value <= 180;
  }
  function running() {
    return state?.local_status === 'RUNNING' && state.server_confirmed_running === true;
  }
  function paused() {
    return state?.local_status === 'PAUSED';
  }
  const restingClock = () => ['REST','REST_PAUSED'].includes(state?.local_status);
  const betweenRounds = () => ['WAIT_NEXT','STARTING_NEXT'].includes(state?.local_status);
  const endingRound = () => busy!=='END'&&state?.local_status==='ENDING'&&state.cadence?.phase==='ENDING'&&
    state.cadence.index<state.cadence.cycles;
  const canResetRest = () => restingClock() || state?.local_status === 'WAIT_NEXT';
  const restKey = () => `${state.local_status}:${state.cadence?.index}`;
  function animateTimerRing(phase) {
    const ring = byId('focus-ring');
    const arc = ring.querySelector('.focus-dial-progress');
    if (ring.hidden || !arc) return;
    const elapsed = Number(byId('focus-card').style.getPropertyValue('--elapsed'));
    if (!visible || document.hidden) return;
    const offset = 100 - elapsed;
    const previous = ringFrame;
    ringFrame = {phase, offset};
    const changingPhase = previous && previous.phase !== phase && previous.offset < 100;
    if (!reveal && !changingPhase) return;
    reveal = false;
    arcAnimation?.cancel();
    arc.classList.remove('focus-dial-phase-change');
    if (!arc.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const empty = {strokeDashoffset:'100'};
    const current = {strokeDashoffset:String(offset)};
    if (!changingPhase && offset === 100) return;
    const frames = changingPhase ? [
      {strokeDashoffset:String(previous.offset), easing:'cubic-bezier(.42,0,.28,1)'},
      {...empty, offset:.7, easing:'cubic-bezier(.2,.7,.3,1)'},
      current
    ] : [{...empty, easing:'cubic-bezier(.2,.65,.35,1)'}, current];
    arc.classList.add('focus-dial-phase-change');
    const next = arc.animate(frames, {duration:changingPhase ? 840 : 900});
    arcAnimation = next;
    const clear = () => {
      if (arcAnimation !== next) return;
      arc.classList.remove('focus-dial-phase-change');
      arcAnimation = undefined;
    };
    next.onfinish = clear;
    next.oncancel = clear;
  }
  function updateTimer() {
    const presentation = byId('focus-card');
    if((restingClock()||betweenRounds())&&state.cadence){
      presentation.dataset.timerPhase = 'rest';
      const rest=state.cadence, isPaused=state.local_status==='REST_PAUSED'||betweenRounds();
      const duration=rest.rest_minutes*60000;
      window.FocurvePopupUI.renderRunningTimer({planned_end_at:new Date(rest.due_at).toISOString(),
        started_at:new Date(rest.due_at-duration).toISOString(),
        duration_minutes:rest.rest_minutes,remaining_ms:betweenRounds()?0:rest.rest_remaining_ms},
        state.local_status==='REST_PAUSED'?'휴식 일시정지':`${rest.rest_minutes}분 동안 휴식`,isPaused);
      animateTimerRing('REST');
      return;
    }
    if(endingRound()){
      presentation.dataset.timerPhase='focus';
      const duration=state.duration_minutes??state.cadence.focus_minutes;
      window.FocurvePopupUI.renderRunningTimer({...state,duration_minutes:duration,remaining_ms:0},
        `${duration}분 동안 집중`,true);
      animateTimerRing('FOCUS');
      return;
    }
    if (busy === 'END' || (!running() && !paused())) {
      byId('focus-ring').hidden = true;
      delete presentation.dataset.timerPhase;
      return;
    }
    presentation.dataset.timerPhase = 'focus';
    const label = Number.isFinite(state.duration_minutes) ? `${state.duration_minutes}분 동안 집중` : '집중 진행 중';
    window.FocurvePopupUI.renderRunningTimer(state, paused() ? '일시정지 중' : label, paused());
    animateTimerRing('FOCUS');
  }
  function render() {
    if (!handlesControls()) return;
    const canStart = state?.focus_start_available === true;
    const canEnd = state?.focus_end_available === true && Boolean(state.session_id);
    byId('focus-card').classList.toggle('focus-ending', busy === 'END');
    const resting = canResetRest() || state?.local_status==='STARTING_NEXT';
    const active = resting || running() || canEnd || Boolean(state?.mode==='COORDINATED'&&state.session_id);
    const dialog = byId('end-dialog');
    if (dialog.open && dialog.dataset.memberSession && dialog.dataset.memberSession !== state?.session_id) dialog.close();
    const intro = !setup && !active;
    byId('focus-intro').hidden = !intro;
    byId('focus-card').hidden = intro;
    byId('guest-focus-controls').classList.toggle('intro-visible', intro);
    byId('focus-page').setAttribute('aria-labelledby', intro ? 'focus-intro-title' : active ? 'focus-title' : 'page-title');
    byId('focus-title').hidden = !active;
    byId('focus-title').textContent = resting ?
      (state.local_status==='REST'?'휴식 중':'다음 집중 시작 확인 중') : running() ? '집중 진행 중' :
      state?.local_status==='PAUSED' ? '일시정지 중' : '집중 상태 확인 중';
    byId('focus-description').hidden = true;
    byId('focus-timer-label').hidden = true;
    byId('duration-label').hidden = active;
    byId('focus-cycle-settings').hidden = active;
    byId('focus-back').hidden = intro || active;
    minutes.disabled = active || busy === 'START' || busy === 'END';
    byId('focus-minus').disabled = minutes.disabled || minutes.valueAsNumber <= 1;
    byId('focus-plus').disabled = minutes.disabled || minutes.valueAsNumber >= 180;
    start.hidden = active;
    start.textContent = '집중 시작';
    start.disabled = active || !owner || !canStart || Boolean(busy) || Boolean(error) || !validMinutes();
    end.hidden = !active;
    end.disabled = !(canEnd||canResetRest()) || Boolean(busy) || Boolean(error);
    end.textContent = resting||running()||paused()||endingRound()?'초기화':'세션 종료';
    if(pause){
      pause.disabled = !owner || Boolean(busy) || Boolean(error) || Boolean(state?.basic_focus_transition) ||
        !(state?.mode==='COORDINATED'||state?.pause_resume==='SUPPORTED') || (!running()&&!paused()&&!restingClock());
      pause.hidden = false;
      pause.textContent = ['PAUSE','REST_PAUSE'].includes(busy) ? '일시정지 중…' : ['RESUME','REST_RESUME'].includes(busy) ? '재개 중…' :
        paused()||state?.local_status==='REST_PAUSED' ? '재개' : '일시정지';
    }
    if (pauseDialog.open) {
      const valid=pauseDialog.dataset.action==='PAUSE'
        ?running()&&!pause.disabled&&pauseDialog.dataset.session===state.session_id
        :canResetRest()&&!end.disabled&&pauseDialog.dataset.session===restKey();
      if(!valid)pauseDialog.close();
    }
    byId('end-focus').disabled = end.disabled;
    const messages = {START: '집중 시작을 확인하고 있어요.', END: '세션 종료를 확인하고 있어요.',
      PAUSE:'일시정지를 확인하고 있어요.',RESUME:'재개를 확인하고 있어요.'};
    const feedback = error || saveError || messages[busy] || messages[state?.basic_focus_transition] ||
      (restingClock() || paused() ? '집중 전용 제한 해제 · 상시 차단 유지' : resting ? '다음 집중으로 전환 중' :
        endingRound() ? '휴식으로 전환 중' :
      (!owner ? '대시보드 로그인 후 집중을 시작할 수 있어요.'
        : state?.recovery_reason==='FOCUS_RECOVERY_HOST_NOT_CONFIGURED' ? '이 세션을 복구할 프로그램이 이 브라우저에 연결되어 있지 않아요.'
        : !state ? '집중 상태를 확인하고 있어요.'
        : running() ? '집중 정책 적용 중' : canEnd ? '세션 적용 상태를 확인 중이에요.'
        : !canStart ? '현재 이 브라우저에서 집중을 시작할 수 없어요.'
        : !validMinutes() ? '집중 시간을 1~180분 사이의 정수로 입력해 주세요.' : ''));
    byId('focus-feedback').textContent = feedback;
    byId('refresh-focus').hidden = intro || !owner || !error;
    byId('refresh-focus').disabled = Boolean(busy);
    updateTimer();
  }
  async function request(action, silent = false) {
    if (!handlesControls() || !owner || busy || action === 'START' && start.disabled || action === 'END' && end.disabled) return;
    if (silent && polling) return;
    const current = epoch;
    const revision = silent ? actionRevision : ++actionRevision;
    const payload = {...owner};
    if (action === 'START') payload.minutes = minutes.valueAsNumber;
    if (action === 'PAUSE' || action === 'RESUME') {
      if (pause?.disabled || !state?.session_id) return;
      payload.session_id = state.session_id;
    }
    if (action === 'END') {
      const confirmed = byId('end-dialog').dataset.memberSession;
      if (!confirmed || confirmed !== state?.session_id) return;
      payload.session_id = confirmed;
    }
    if (silent) polling = true;
    else {
      busy = action;
      if (action !== 'STATE') error = '';
      render();
    }
    try {
      const request_id = crypto.randomUUID();
      const response = await chrome.runtime.sendMessage({type:'FOCURVE_MEMBER_FOCUS_' + action, request_id, payload});
      if (current !== epoch || revision !== actionRevision) return;
      if(action==='START'&&response?.request_id===request_id&&response.status==='ERROR'&&response.error?.code==='ACTIVE_SESSION_EXISTS'){
        error='이 계정에 진행 중이거나 종료 확인을 기다리는 집중 세션이 있어요. 기존 세션을 종료한 뒤 다시 시도해 주세요.';
        return;
      }
      const data = response?.data;
      if (response?.request_id !== request_id || response.status !== 'OK' ||
        typeof data?.focus_start_available !== 'boolean' || typeof data.focus_end_available !== 'boolean' ||
        typeof data.local_status !== 'string' ||
        (silent && state?.session_id && data.local_status === 'AUTH_HOLD')) throw Error('STATE_UNCONFIRMED');
      state = data;
      error = '';
    } catch {
      if (current !== epoch || revision !== actionRevision) return;
      if (silent) {
        if (state?.session_id && !error) error = '연결을 다시 확인하고 있어요.';
        return;
      }
      error = action === 'STATE' ? '집중 상태를 확인할 수 없어요.' :
        action === 'START' ? '집중 시작 여부를 확인하지 못했어요.' :
        action === 'END' ? '세션 종료 여부를 확인하지 못했어요.' : '집중 상태 변경을 확인하지 못했어요.';
    } finally {
      if (silent) polling = false;
      if (current === epoch && revision === actionRevision) {
        if (!silent) busy = '';
        render();
      }
    }
  }
  function sync(nextOwner, nextVisible, nextSetup) {
    setup = nextSetup;
    const changed = nextOwner?.owner_user_id !== owner?.owner_user_id || nextOwner?.executor_id !== owner?.executor_id;
    const entered = nextVisible && !visible;
    visible = nextVisible && handlesControls();
    if(entered||!visible){
      reveal=true;
      ringFrame=undefined;
    }
    if (changed) {
      epoch++;
      owner = nextOwner;
      edited = false;
      busy = error = saveError = '';
      state = null;
      ringFrame = undefined;
      if (handlesControls() || !nextOwner) minutes.value = 25;
      if (byId('end-dialog').open) byId('end-dialog').close();
      if (pauseDialog.open) pauseDialog.close();
      if (owner) {
        const current = epoch;
        window.FocurveFocusPreference.read(owner.owner_user_id).then(value => {
          if (current === epoch && handlesControls() && !edited) { minutes.value = value; render(); }
        }).catch(() => {
          if (current === epoch && !edited) { saveError = '저장한 집중 시간을 불러오지 못했어요.'; render(); }
        });
      }
    }
    render();
    if (visible && owner && (changed || entered)) void request('STATE');
  }
  function edit() {
    if (!handlesControls()) return;
    edited = true;
    saveError = '';
    const version = ++saveRevision, current = epoch;
    if (owner && validMinutes()) {
      window.FocurveFocusPreference.write(owner.owner_user_id, minutes.valueAsNumber).catch(() => {
        if (current === epoch && version === saveRevision) { saveError = '집중 시간 설정을 저장하지 못했어요.'; render(); }
      });
    }
    render();
  }
  minutes.addEventListener('input', edit);
  function openConfirm(action, key) {
    pauseDialog.dataset.action=action;
    pauseDialog.dataset.session=key;
    byId('pause-title').textContent=action==='CANCEL_REST'?'타이머를 초기화할까요?':
      action==='REST_PAUSE'?'휴식을 일시정지할까요?':'집중을 일시정지할까요?';
    byId('pause-description').textContent=action==='CANCEL_REST'?'현재 휴식과 남은 반복을 종료합니다.':
      action==='REST_PAUSE'?'휴식의 남은 시간이 유지됩니다.':'남은 시간은 유지되고, 집중 전용 사이트 제한은 해제됩니다.';
    byId('confirm-pause').textContent=action==='CANCEL_REST'?'초기화':'일시정지';
    pauseDialog.showModal();
  }
  pause?.addEventListener('click',()=>{
    if(pause.disabled||pauseDialog.open)return;
    if(state.local_status==='REST_PAUSED')void request('REST_RESUME');
    else if(state.local_status==='REST')openConfirm('REST_PAUSE',restKey());
    else if(paused())void request('RESUME');
    else if(running()&&state.session_id)openConfirm('PAUSE',state.session_id);
  });
  byId('keep-running').addEventListener('click',()=>pauseDialog.close());
  byId('confirm-pause').addEventListener('click',()=>{
    if (!pauseDialog.open) return;
    const action=pauseDialog.dataset.action;
    const confirmed=action==='PAUSE'?running()&&!pause.disabled&&pauseDialog.dataset.session===state.session_id:
      canResetRest()&&!end.disabled&&pauseDialog.dataset.session===restKey();
    pauseDialog.close();
    if(confirmed)void request(action);
  });
  setInterval(() => {
    if (!visible || document.hidden || !owner || busy || polling) return;
    const now = Date.now();
    const delay = state?.session_id || state?.cadence ? 1000 : 3000;
    if (now - lastPoll < delay) return;
    lastPoll = now;
    void request('STATE', true);
  }, 1000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&visible)render();});
  setInterval(() => { if (visible && !document.hidden && handlesControls() && (running()||state?.local_status==='REST')) updateTimer(); }, 1000);
  function confirmEnd() {
    if(handlesControls()&&owner&&canResetRest()&&!end.disabled&&!pauseDialog.open){
      openConfirm('CANCEL_REST',restKey());
      return;
    }
    if (!handlesControls() || !owner || !state?.focus_end_available || !state.session_id) return;
    const dialog = byId('end-dialog');
    dialog.dataset.memberSession = state.session_id;
    dialog.showModal();
  }
  byId('end-dialog').addEventListener('close', () => { delete byId('end-dialog').dataset.memberSession; });
  window.FocurveBrowserFocus = {sync, handlesControls, request, confirmEnd};
})();
