
// Presentation-only. The Core composition retains sole action dispatch ownership.
// No capability/clock/owner is constructed here; all controls start disabled.
(() => {
 if(window.__focurveFocusPresentationLoaded)return;window.__focurveFocusPresentationLoaded=true;
 const panel=document.getElementById('member-execution-panel'),status=document.getElementById('member-execution-status'),pending=document.getElementById('focus-pending');
 const buttons=[...document.querySelectorAll('[data-focus-action]')];
 let terminal=false,linked=true,endPending=false;
 const labels={RUNNING:'집중 진행 중',PAUSED:'일시정지 · 제한 해제 확인',ENDED:'집중 종료 확인',UNKNOWN:'실행 상태 미확인 · 다시 확인해 주세요',PAUSING:'제한 해제 확인 중',RESUMING:'정책 재적용 확인 중',ENDING:'종료·해제 확인 중'};
 for(const button of buttons)button.addEventListener('click',event=>{
  if(button.disabled||!linked||terminal||endPending){event.stopImmediatePropagation();return;}
  const action=button.dataset.focusAction;
  if(!pending.hidden&&action!=='END'){event.stopImmediatePropagation();return;}
  endPending=action==='END';pending.hidden=false;
  status.textContent=labels[action==='PAUSE'?'PAUSING':action==='RESUME'?'RESUMING':'ENDING'];
  // END remains available only when the host already authorized that button.
  for(const other of buttons)if(other.dataset.focusAction!=='END'||endPending)other.disabled=true;
 },true);
 window.addEventListener('focurve-focus-state',event=>{
  if(!linked||terminal)return;
  const state=event.detail?.state;
  if(endPending&&state!=='ENDED'&&state!=='UNKNOWN')return;
  pending.hidden=true;endPending=false;terminal=state==='ENDED';
  status.textContent=labels[state]||labels.UNKNOWN;
  for(const button of buttons){button.disabled=true;if(button.dataset.focusAction==='PAUSE')button.hidden=state==='PAUSED';if(button.dataset.focusAction==='RESUME')button.hidden=state!=='PAUSED';}
  // A state event is display evidence, never authority to enable another command.
 });
 window.addEventListener('focurve-member-state',event=>{
  linked=event.detail?.linked===true;terminal=false;endPending=false;pending.hidden=true;
  for(const button of buttons)button.disabled=true;
  const timer=document.querySelector('.timer');if(timer)timer.textContent='--:--';
 });
 new MutationObserver(()=>{
  if(status.textContent.includes('未確認')||status.textContent.includes('미확인')){pending.hidden=true;endPending=false;for(const button of buttons)if(button.dataset.focusAction!=='END')button.disabled=true;}
 }).observe(status,{childList:true,subtree:true});
})();
