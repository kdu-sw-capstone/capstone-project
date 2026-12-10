(() => {
  const panel = document.getElementById('member-execution-panel');
  const info = document.getElementById('member-execution-status');
  const check = document.getElementById('member-execution-check');
  const end = document.getElementById('member-execution-end');
  let sessionId = null,memberEpoch=0,memberLinked=!panel.hidden,stateSequence=0,controlGeneration=0;
  const labels = { IDLE: '진행 중인 회원 집중이 없습니다. Web에서 시작할 수 있습니다.',
    RUNNING: '회원 집중 정책 적용 확인 완료', RECOVERY_REQUIRED: '실행 복구 확인이 필요합니다. 자동 재적용은 보류했습니다.',
    UNCONFIRMED: '실행 또는 Server 응답 미확인 · 종료·해제 상태를 다시 확인해주세요.',
    RELEASED: '회원 집중 종료 · 해제 확인 완료', UNLINKED: '회원 계정 연결부터 확인해주세요.' };
  async function run(type) {
    if(!memberLinked||panel.hidden)return;
    if(focusBusy&&['DEV_MEMBER_EXECUTION_STATE','MEMBER_FOCUS_STATE'].includes(type))return;
    if(type==='DEV_MEMBER_EXECUTION_STATE'&&focusButtons.length)type='MEMBER_FOCUS_STATE';
    const epoch=memberEpoch,sequence=++stateSequence,control=controlGeneration;let expectedSession=sessionId;
    const current=()=>memberLinked&&!panel.hidden&&epoch===memberEpoch&&sequence===stateSequence
      &&control===controlGeneration&&sessionId===expectedSession;
    check.disabled = end.disabled = true;
    try {
      const request_id = crypto.randomUUID();
      const result = await chrome.runtime.sendMessage({ type, request_id, payload: { session_id: sessionId } });
      if(!current())return;
      if (result?.request_id !== request_id || result.status !== 'OK') throw new Error('Unconfirmed');
      if(type==='MEMBER_FOCUS_STATE'){
        const state=result.data?.state,next=state?.focus_ref?.session_id;
        if(result.data?.kind!=='COORDINATED_FOCUS'||typeof next!=='string'||!next)throw new Error('Unconfirmed');
        if(sessionId!==next)focusSequence++;sessionId=next;expectedSession=next;end.hidden=true;
        window.dispatchEvent(new CustomEvent('focurve-focus-state',{detail:state}));return;
      }
      if(!labels[result.data?.status])throw new Error('Unconfirmed');
      if(sessionId!==result.data.session_id)focusSequence++;
      sessionId = result.data.session_id; expectedSession=sessionId; info.textContent = labels[result.data.status] + (result.data.access_error === 'ACCESS_STORAGE_UNCONFIRMED' ? (['RELEASED','IDLE'].includes(result.data.status) ? ' · 이전 수집 저장 오류로 일부 기록이 누락될 수 있습니다.' : result.data.capture_release_confirmed ? ' · 수집 저장 오류로 수집 중단·차단 해제 확인. 회원 집중 종료를 눌러 종료를 확정해주세요.' : ' · 수집 저장 오류 · 종료·차단 해제 확인이 필요합니다.') : result.data.access_error === 'ACCESS_DELIVERY_STORAGE_UNCONFIRMED' ? ' · 기록 전송 저장 오류: 저장 공간 확인 후 전송 재확인' : result.data.access_error ? ' · 행동 기록 수집/전송 미확인' : result.data.access_pending ? ' · 행동 기록 전송 대기' : '');
      end.hidden = !sessionId || result.data.status === 'RELEASED';
    } catch { if(current())info.textContent = labels.UNCONFIRMED; }
    finally { if(current()){check.disabled = false; end.disabled = !sessionId;} }
  }
  // Opt-in controls provided by the coordinated-focus screen; legacy member
  // session controls keep their existing behavior. No buttons are auto-enabled.
  let focusBusy=false,focusSequence=0;const focusPending=new Set();
  const focusButtons=[...document.querySelectorAll('[data-focus-action]')];
  for(const button of focusButtons)button.addEventListener('click',async()=>{
    const action=button.dataset.focusAction;if((focusBusy&&action!=='END')||!memberLinked||panel.hidden||!sessionId)return;const epoch=memberEpoch,requestedSession=sessionId,sequence=++focusSequence;
    // A control retires all older reads, including their errors/finalizers.
    stateSequence++;controlGeneration++;focusPending.add(sequence);focusBusy=true;
    const current=()=>memberLinked&&!panel.hidden&&epoch===memberEpoch&&sessionId===requestedSession&&sequence===focusSequence;
    try{
      const request_id=crypto.randomUUID();
      const response=await chrome.runtime.sendMessage({type:'MEMBER_FOCUS_CONTROL',request_id,payload:{action,session_id:requestedSession}});
      if(!current())return;
      if(response?.request_id!==request_id||response.status!=='OK'||response.data?.kind!=='COORDINATED_FOCUS'
        ||response.data.state?.focus_ref?.session_id!==sessionId)throw Error('Unconfirmed');
      // This is a coordinated result, never mapped to legacy RUNNING/RELEASED.
      if(current())window.dispatchEvent(new CustomEvent('focurve-focus-state',{detail:response.data.state}));
    }catch{if(current())info.textContent=labels.UNCONFIRMED;}
    finally{focusPending.delete(sequence);focusBusy=focusPending.size>0;
      if(memberLinked&&!panel.hidden&&epoch===memberEpoch&&sessionId===requestedSession&&!focusBusy)check.disabled=false;
    }
  });
  check.addEventListener('click', () => run('DEV_MEMBER_EXECUTION_STATE'));
  end.addEventListener('click', () => {
    if (confirm('회원 집중을 종료하고 사이트 제한을 해제할까요?')) run('DEV_MEMBER_EXECUTION_END');
  });
  window.addEventListener('focurve-member-state', event => {
    // Every link notification retires old UI work, including unlink/relink to
    // another account with the same displayed session id. Durable Core is untouched.
    memberEpoch++;stateSequence++;focusSequence++;controlGeneration++;sessionId=null;
    focusPending.clear();focusBusy=false;memberLinked=event.detail?.linked===true;
    panel.hidden=!memberLinked;end.hidden=true;end.disabled=true;check.disabled=!memberLinked;
    if(memberLinked)return run('DEV_MEMBER_EXECUTION_STATE');
    info.textContent=labels.UNLINKED;
  });
})();
