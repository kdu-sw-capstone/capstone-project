/* UI presentation: existing popup.js and Core own operations and storage. */
(() => {
 const $=id=>document.getElementById(id);
 const initialPage='focus';
 let page=initialPage, previousStatus=null, preparing=false, currentHost=null, currentSite=null, focusSetup=true, settingsReturn=initialPage;
 const terminal=status=>['ENDED','INTERRUPTED','START_FAILED'].includes(status);
 function navigate(next){
  if(!['current','focus','sites','result','settings','help'].includes(next))return;
  if(next==='settings'&&page!=='settings'&&page!=='help')settingsReturn=page;
  page=next;for(const section of document.querySelectorAll('.page'))section.hidden=section.id!==`${next}-page`;
  $('open-settings').setAttribute('aria-label',$('open-member').hasAttribute('href')?'웹 대시보드 열기':next==='settings'?'설정 닫기':'설정 열기');
  $('main-tabs').hidden=false;
  for(const button of $('main-tabs').querySelectorAll('[data-page]')){if(button.dataset.page===next)button.setAttribute('aria-current','page');else button.removeAttribute('aria-current');}
  $('page-title').textContent=({current:'현재 사이트',focus:'집중 관리',sites:$('site-editor').hidden?'사이트 관리':editTarget?'사이트 설정 변경':'사이트 추가',access:'로컬 기록',result:'집중 결과',settings:'설정',help:'연결 문제 도움'})[next];
  $('page-subtitle').textContent=window.FocurveMemberUI?.memberMode&&next==='result'?'보존된 비회원 자료':'';
  $('page-title').focus({preventScroll:true});
  if(window.FocurveBrowserFocus)renderFocus();
  if(next==='access')refreshAccess.click();
  if(next==='sites'&&siteSource==='member')loadSites();
  else scheduleMemberRefresh();
 }
 function editor(open){if(open){blockTiming=editTarget?.block_timing??'FOCUS';if(!editTarget)saveSite.textContent='추가';}if(open&&page!=='sites')navigate('sites');$('site-editor').hidden=!open;$('site-list-panel').hidden=open;$('site-search').parentElement.hidden=true;syncChoices();if(page==='sites')$('page-title').textContent=open?(editTarget?'사이트 설정 변경':'사이트 추가'):'사이트 관리';}
 let siteCategory=null;
 function renderSiteCategories(){
  const group=$('site-category-summary'),counts={FOCUS:0,DISTRACTION:0,GENERAL:0};
  group.hidden=!sitesVerified||!siteItems.length;
  for(const s of siteItems)if(Object.hasOwn(counts,s.purpose))counts[s.purpose]++;
  if(siteCategory&&!counts[siteCategory])siteCategory=null;
  for(const button of group.children){
   const category=button.dataset.siteCategory;
   button.textContent=labels[category]+' '+counts[category]+'개';
   button.disabled=!counts[category];
   button.setAttribute('aria-pressed',String(category===siteCategory));
  }
  if(siteCategory)[...siteList.children].forEach((row,i)=>{if(siteItems[i]?.purpose!==siteCategory)row.hidden=true;});
 }
 $('site-category-summary').addEventListener('click',event=>{
  const category=event.target.closest('[data-site-category]')?.dataset.siteCategory;
  if(category){siteCategory=siteCategory===category?null:category;renderSites();}
 });
 function summary(){if(!sitesVerified&&!focusSession){$('policy-summary').textContent='사이트 설정 조회 결과 미확인. 사이트 관리에서 다시 확인해주세요.';return;}const items=focusVerified&&focusSession&&!terminal(focusSession.status)?focusSession.snapshot?.sites:siteItems; if(!Array.isArray(items)){$('policy-summary').textContent='세션 정책을 확인하지 못했습니다.';return;} const counts={BLOCK:0,ALLOW:0,RECORD:0};for(const s of items)if(Object.hasOwn(counts,s.access_policy))counts[s.access_policy]++;$('policy-summary').textContent=`${items===siteItems?'적용할 설정':'현재 세션의 고정된 설정'}\n사이트 차단 ${counts.BLOCK}개 · 허용 ${counts.ALLOW}개 · 기록 ${counts.RECORD}개\n설정 변경은 다음 세션부터 적용됩니다.`;}
 function renderSites(){
  if(window.FocurveBrowserFocus)renderFocus();
  const term=$('site-search').value.trim().toLowerCase();
  [...siteList.children].forEach((row,i)=>{const s=siteItems[i];row.hidden=Boolean(s&&term&&!`${s.display_name} ${s.canonical_host}`.toLowerCase().includes(term));});
  const note=$('guest-sites-note'),webSites=$('web-account-sites');
  if(webSites){
   note.hidden=siteSource!=='guest';
   webSites.removeAttribute('href');
   if(!note.hidden&&globalThis.FOCURVE_DEPLOYMENT?.accountMode!=='BROWSER'){
    try{webSites.href=new URL('/?view=sites',FocurveDeploymentBinding.config().web_origin).href;}
    catch{/* A guest installation can run without a configured web deployment. */}
   }
   webSites.hidden=!webSites.hasAttribute('href');
  }
  $('site-count').hidden=sitesVerified;$('site-count').textContent=!sitesVerified?(window.FocurveMemberUI?.siteStatus || '사이트 목록 확인 필요'):siteItems.length?`저장된 사이트 ${siteItems.length}개`:'등록된 사이트 없음';renderSiteCategories();summary();renderCurrent();
 }
 function renderRecords(){const ok=accessData&&(accessData.query||accessData.session_id===focusSession?.session_id);$('recent-result').textContent=ok&&accessData.quarantined_count?`기존 이벤트 ${accessData.quarantined_count}건의 계약 오류 확인 필요 · 원본 보존`:ok?`수집 상태: 부분 확인 · 전체 수집 미확인\n${accessData.producer_evidence?`Root FEATURE 출처 확인 ${accessData.producer_evidence.root_feature.verified_events}건 · 기타 출처 미확인\n`:''}${accessData.query?'선택 조건의 비회원 ':''}접근 ${accessData.total_access}회 · 반복 ${accessData.repeat_access}회\n${accessData.items.slice(0,3).map(e=>`${e.payload.target_host} · ${e.event_type==='BLOCKED_FEATURE_ACCESS'?'Shorts 제한':e.event_type==='BLOCKED_SITE_ACCESS'?'차단':'기록'}`).join('\n')||'저장된 접근 기록이 없습니다.'}`:'기록 조회 결과 미확인. 로컬 기록에서 다시 확인해주세요.';}
 function formatFocusTime(seconds){return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(value=>String(value).padStart(2,'0')).join(':');}
 const browserFocus=globalThis.FOCURVE_DEPLOYMENT?.accountMode==='BROWSER';
 function renderFocus(){
  const status=focusSession?.status, active=focusSession&&!terminal(status), running=focusVerified&&!focusBusy&&status==='RUNNING';
  const member=Boolean(window.FocurveMemberUI?.memberMode);
  $('refresh-focus').hidden=focusVerified&&status!=='UNKNOWN';
  const controller=window.FocurveBrowserFocus;
  const popupMember=controller?.handlesControls?.()===true;
  $('member-focus-guide').hidden=popupMember||!member;
  $('guest-focus-controls').hidden=!popupMember&&member&&!active;
  $('guest-cycle-note').textContent=popupMember
    ? '현재 회원 세션은 휴식 없이 한 번 실행됩니다.'
    : '현재 비회원 세션은 휴식 없이 한 번 실행됩니다.';
  if(controller)controller.sync(siteOwner,page==='focus',focusSetup);
  if(popupMember){
   $('main-tabs').setAttribute('aria-label','FOCURVE 메뉴');
   return;
  }
  delete $('focus-card').dataset.timerPhase;
  $('focus-page').setAttribute('aria-labelledby',member?'member-focus-title':!active&&!focusBusy&&!focusSetup?'focus-intro-title':'focus-title');
  if(page==='focus')$('page-subtitle').textContent=member?'보존된 비회원 자료':'';
  $('main-tabs').setAttribute('aria-label',member?'회원 실행 및 비회원 자료 관리':'비회원 관리');
  const intro=!active&&!focusBusy&&!focusSetup;
  $('focus-intro').hidden=!intro;$('focus-card').hidden=intro;
  $('focus-back').hidden=intro||Boolean(active)||focusBusy;
  $('guest-focus-controls').classList.toggle('intro-visible',intro);
  const starting=focusBusy&&Boolean(pendingStart)&&!active;
  $('focus-ring').hidden=!(running||starting);
  $('focus-timer-label').hidden=!starting;
  $('focus-timer-label').textContent=starting?'시작 확인 중':'';
  if(starting){
   $('focus-card').style.setProperty('--elapsed','0');
   $('focus-countdown').textContent=formatFocusTime(pendingStart.minutes*60);
  }
  $('duration-label').hidden=Boolean(active)||focusBusy;
  $('focus-cycle-settings').hidden=Boolean(active)||focusBusy;
  $('focus-plus').disabled=focusMinutes.valueAsNumber>=Number(focusMinutes.max);
  $('focus-minus').disabled=focusMinutes.valueAsNumber<=Number(focusMinutes.min);
  startFocus.hidden=Boolean(active)||focusBusy;startFocus.disabled=!focusVerified||focusBusy||Boolean(active)||Boolean(window.FocurveMemberUI?.blocked);
  $('request-end').hidden=!focusVerified||status!=='RUNNING'||focusBusy;$('request-end').textContent=status==='UNKNOWN'?'세션 종료·해제 요청':['RUNNING','NATIVE_VERIFYING','EFFECT_VERIFYING'].includes(status)?'세션 종료':'차단 해제 다시 확인';endFocus.disabled=!focusVerified||focusBusy||status!=='RUNNING';$('request-end').disabled=endFocus.disabled;
  $('focus-title').hidden=intro||(focusVerified&&!active&&!focusBusy);$('focus-title').textContent=!focusVerified?'실제 상태를 확인해주세요':focusBusy?'처리 결과 확인 중':running?'집중 진행 중':active?(status==='EFFECT_VERIFYING'?'새 제어 대상 확인 중':status==='NATIVE_VERIFYING'?'문서·복원 확인 중':focusStates[status]||'결과 확인 필요'):'집중 설정';
  $('focus-description').textContent=running?'시작할 때 저장된 정책으로 집중하고 있습니다.':!focusVerified?'상태 다시 확인 후 집중을 시작할 수 있습니다.':focusBusy?'정책 적용·해제 확인이 끝날 때까지 기다려주세요.':'확장 적용 확인 후 집중이 시작됩니다.';
  $('focus-feedback').textContent=!focusVerified?'집중 시작 전에 실제 상태를 다시 확인해주세요.':focusBusy?'정책 적용·해제 결과 확인 중…':status==='UNKNOWN'?'집중 상태가 아직 확인되지 않았습니다. 실제 적용·해제 상태를 다시 확인해주세요.':status==='START_FAILED'&&!preparing?'집중 시작 실패 · 차단 해제 확인 완료':status==='INTERRUPTED'&&!preparing?'집중 중단 · 차단 해제 확인 완료':'';
  if(focusActionError)$('focus-feedback').textContent+=($('focus-feedback').textContent?'\n':'')+focusActionError;
  document.getElementById('focus-description').hidden=false;
  if(running)renderRunningTimer(focusSession, '집중 진행 중 · 1/1회차');
  if(focusVerified&&!focusBusy&&terminal(status)&&!preparing&&['RUNNING','ENDING','UNKNOWN'].includes(previousStatus)&&page==='focus'){
   navigate('result');$('result-title').textContent=status==='ENDED'?'집중 결과가 저장되었습니다':status==='INTERRUPTED'?'집중이 중단되었습니다':'집중 시작에 실패했습니다';const ms=focusSession.active_duration_ms;$('session-summary').textContent=`${Number.isFinite(ms)?`확인된 집중 시간 ${Math.floor(ms/60000)}분 ${Math.floor(ms/1000)%60}초`:'집중 시간 미확인'}\n차단 해제 확인 완료`;
  }
  if(focusVerified&&!focusBusy)previousStatus=status;summary();
 }
 function renderRunningTimer(session, title, paused = false) {
  const start = Date.parse(session.started_at);
  const end = Date.parse(session.planned_end_at);
  const duration = paused ? session.duration_minutes * 60000 : end - start;
  const remaining = paused ? session.remaining_ms : end - Date.now();
  const valid = Number.isFinite(duration) && duration > 0 && Number.isFinite(remaining) &&
   (!paused || (remaining >= 0 && remaining <= duration));
  const description = $('focus-description');
  $('focus-title').textContent = title;
  $('focus-ring').hidden = !valid;
  if (!valid) {
   description.textContent = '남은 시간을 확인하고 있어요.';
   description.hidden = false;
   return;
  }
  const seconds = Math.max(0, Math.ceil(remaining / 1000));
  const elapsed = Math.min(100, Math.max(0, (duration - remaining) * 100 / duration));
  $('focus-card').style.setProperty('--elapsed', String(elapsed));
  $('focus-countdown').textContent = formatFocusTime(seconds);
  description.hidden = paused || seconds > 0;
  if (!description.hidden) description.textContent = '집중 시간이 끝났습니다. 실제 차단 해제를 확인하고 있습니다.';
 }
 window.FocurvePopupUI={editor,getBlockTiming:()=>blockTiming,showSavedCategory(category){if(siteCategory)siteCategory=category;},renderSites,renderFocus,renderRunningTimer,renderRecords,syncChoices,sitesFailed:(retained=false)=>{$('site-count').hidden=false;$('site-count').textContent=retained?'마지막으로 확인한 목록입니다. 다시 불러오는 중이에요.':'사이트 목록 조회 실패 · 다시 확인해 주세요.';},openSites:()=>navigate('sites')};
 document.querySelectorAll('[data-page]').forEach(b=>b.addEventListener('click',()=>navigate(b.dataset.page)));
 $('add-site').addEventListener('click',()=>{if(siteBusy||siteSource==='pending')return;if(siteSource==='member'&&!canManageMemberSites()){openMemberSiteSettings();return;}stopEditing();editor(true);$('site-url').focus();});$('site-search').addEventListener('input',renderSites);
 $('request-end').addEventListener('click',()=>{
  if(endFocus.disabled)return;
  if(window.FocurveBrowserFocus?.handlesControls())window.FocurveBrowserFocus.confirmEnd();
  else $('end-dialog').showModal();
 });$('continue-focus').addEventListener('click',()=>$('end-dialog').close());endFocus.addEventListener('click',()=>$('end-dialog').close());
 startFocus.addEventListener('click',()=>{preparing=false;});$('next-session').addEventListener('click',()=>{preparing=true;navigate('focus');renderFocus();});
 function radioKeyboard(group){group.addEventListener('keydown',event=>{if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key))return;const buttons=[...group.querySelectorAll('[role=radio]')].filter(button=>!button.disabled);if(!buttons.length)return;event.preventDefault();let index=buttons.indexOf(document.activeElement);index=event.key==='Home'?0:event.key==='End'?buttons.length-1:(index+(['ArrowRight','ArrowDown'].includes(event.key)?1:-1)+buttons.length)%buttons.length;buttons[index].click();buttons[index].focus();});}
 let blockTiming='FOCUS';
 const timingOptions=$('site-block-timing-options');
 function syncBlockTiming(){
  const field=$('site-block-timing');
  field.hidden=purpose.value!=='DISTRACTION'||policy.value!=='BLOCK';
  field.disabled=field.hidden||siteBusy;
  for(const button of timingOptions.querySelectorAll('button')){
   const selected=button.dataset.value===blockTiming;
   button.setAttribute('aria-checked',String(selected));
   button.tabIndex=selected?0:-1;
  }
 }
 timingOptions.addEventListener('click',event=>{
  const button=event.target.closest('button[data-value]');
  if(!button||button.matches(':disabled'))return;
  blockTiming=button.dataset.value;
  syncBlockTiming();
 });
 radioKeyboard(timingOptions);
 function syncChoices(){
  for(const button of $('purpose-choices').querySelectorAll('button')){const selected=button.dataset.value===purpose.value;button.setAttribute('aria-checked',String(selected));button.tabIndex=selected?0:-1;button.disabled=siteBusy;}
  const selectedValue=policy.value,group=$('policy-choices');group.replaceChildren();
  syncBlockTiming();

  if(policy.options.length===1&&selectedValue==='ALLOW'){
   const summary=document.createElement('div');
   summary.className='site-policy-summary';
   summary.textContent='허용';
   group.removeAttribute('role');
   group.append(summary);
   return;
  }
  group.setAttribute('role','radiogroup');
  for(const option of policy.options){const button=document.createElement('button');button.type='button';button.setAttribute('role','radio');button.dataset.value=option.value;button.textContent=option.value==='RECORD'?'허용':option.value==='BLOCK'?'전체 차단':option.textContent;const selected=option.value===selectedValue;button.setAttribute('aria-checked',String(selected));button.tabIndex=selected?0:-1;button.disabled=siteBusy;button.onclick=()=>{if(siteBusy)return;policy.value=option.value;policy.dispatchEvent(new Event('change',{bubbles:true}));syncChoices();group.querySelector('[aria-checked=true]')?.focus({preventScroll:true});};group.append(button);}
 }
 for(const button of $('purpose-choices').querySelectorAll('button'))button.onclick=()=>{if(siteBusy)return;purpose.value=button.dataset.value;purpose.dispatchEvent(new Event('change',{bubbles:true}));syncChoices();};
 for(const group of [$('purpose-choices'),$('policy-choices')])radioKeyboard(group);
 $('focus-continue').onclick=()=>{
  focusSetup=true;renderFocus();focusMinutes.focus();
 };
 $('focus-back').onclick=()=>{focusSetup=false;renderFocus();$('focus-continue').focus();};
 function stepFocus(delta){const minutes=focusMinutes.valueAsNumber;focusMinutes.value=Math.min(Number(focusMinutes.max),Math.max(Number(focusMinutes.min),(Number.isFinite(minutes)?Math.round(minutes):25)+delta));focusMinutes.dispatchEvent(new Event('input',{bubbles:true}));}
 $('focus-minus').onclick=()=>stepFocus(-5);
 $('focus-plus').onclick=()=>stepFocus(5);
 focusMinutes.addEventListener('input',renderFocus);
 function renderCurrent(){
  $('quick-add-site').hidden=!currentHost;
  $('quick-add-site').closest('.current-card').classList.toggle('current-unavailable',!currentHost);
  if(!currentHost){$('quick-add-site').disabled=true;return;}
  currentSite=sitesVerified?FocurveHostPolicy.select(siteItems,'https://'+currentHost):null;
  $('current-domain').textContent=currentHost;$('current-domain').title=currentHost;$('current-domain').classList.toggle('long-domain',currentHost.length>24);
  $('current-policy').textContent=!sitesVerified?'등록 상태 확인 필요':currentSite?`등록됨 · ${labels[currentSite.purpose]} · ${labels[currentSite.access_policy]} 설정`:'차단 미등록';
  $('quick-add-site').disabled=!sitesVerified||siteBusy;
  $('quick-add-site').textContent=currentSite?'사이트 설정 변경':'현재 사이트 차단 등록';
 }
 async function loadCurrent(){try{const tabs=await chrome.tabs.query({active:true,currentWindow:true}),tab=tabs[0];currentHost=FocurveHostPolicy.normalize(tab?.url);if(currentHost&&(!currentHost.includes('.')||currentHost.endsWith('.localhost')||/^[0-9.]+$/.test(currentHost)))currentHost=null;if(!currentHost){$('current-domain').textContent='지원하지 않는 페이지';$('current-policy').textContent='일반 웹사이트에서 팝업을 열어 주세요.';return;}const icon=$('current-favicon');try{const url=new URL(tab.favIconUrl);if(['http:','https:'].includes(url.protocol)){icon.src=url.href;icon.hidden=false;$('current-icon-fallback').hidden=true;}}catch{}renderCurrent();}catch{$('current-domain').textContent='사이트 조회 실패';$('current-policy').textContent='활성 탭을 확인하지 못했어요. 팝업을 다시 열어 주세요.';}}
 $('current-favicon').addEventListener('error',()=>{$('current-favicon').hidden=true;$('current-icon-fallback').hidden=false;});
 $('quick-add-site').onclick=()=>{if(siteBusy||$('quick-add-site').disabled)return;if(siteSource==='member'&&!canManageMemberSites()){openMemberSiteSettings();return;}if(siteSource==='pending')return;if(currentSite){startEditing(currentSite);return;}stopEditing();$('site-url').value=currentHost;purpose.value='DISTRACTION';updatePolicyOptions('BLOCK');editor(true);$('site-url').focus();};
 $('open-settings').onclick=()=>{
  const login=$('open-member');
  if(login.hasAttribute('href')){login.click();return;}
  navigate(page==='settings'?settingsReturn:'settings');
 };
 // The dashboard link uses the Web origin supplied by the launcher.
 try {
  const origin=FocurveDeploymentBinding.config().web_origin;
  const login=$('open-member');
  login.href=new URL('/?view=dashboard',origin).href;
  login.removeAttribute('aria-disabled');
  $('open-settings').setAttribute('aria-label','웹 대시보드 열기');
  $('member-connection-status').hidden=true;
 }catch{/* Keep the dashboard card and connection hint available in settings. */}
 // Existing CRUD controller remains unchanged; supply only the automatic display name.
 siteForm.addEventListener('submit',event=>{if(!canManageMemberSites()&&!$('site-block-timing').hidden&&blockTiming==='ALWAYS'){siteResult.textContent='상시 적용은 아직 저장할 수 없어요. 집중 세션을 선택해 주세요.';event.preventDefault();event.stopImmediatePropagation();return;}if(!editTarget){const host=FocurveHostPolicy.normalize(/^[a-z][a-z0-9+.-]*:\/\//i.test($('site-url').value.trim())?$('site-url').value.trim():'https://'+$('site-url').value.trim());$('site-name').value=host?[...host].slice(0,100).join(''):'';}},true);
 $('toggle-theme').addEventListener('click',()=>{theme.value=document.documentElement.dataset.theme==='dark'?'light':'dark';theme.dispatchEvent(new Event('change',{bubbles:true}));});
 $('preferences').append($('policy-summary'));
 // Existing Shorts controls keep their controller in a separate feature menu, outside access-policy choices.
 const actions=document.createElement('div');actions.className='form-actions';actions.append($('cancel-edit'),$('save-site'));siteForm.append(actions);
 const theme=$('theme-mode');function applyTheme(){const selected=theme.value==='system'?(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):theme.value;document.documentElement.dataset.theme=selected;$('theme-action').textContent=selected==='dark'?'라이트 모드로 전환':'다크 모드로 전환';for(const image of document.querySelectorAll('img[data-icon]'))image.src='assets/'+selected+'-'+image.dataset.icon+'.svg';}
 theme.addEventListener('change',()=>{applyTheme();chrome.storage.local.set({focurve_ui_theme:theme.value}).catch(()=>{$('ui-notice').textContent='화면 모드 저장 실패. 다시 선택해주세요.';});});matchMedia('(prefers-color-scheme: dark)').addEventListener('change',()=>{if(theme.value==='system')applyTheme();});chrome.storage.local.get('focurve_ui_theme').then(data=>{if(['system','dark','light'].includes(data.focurve_ui_theme))theme.value=data.focurve_ui_theme;applyTheme();}).catch(applyTheme);
 const busyObserver=new MutationObserver(rows=>{if(rows.some(r=>r.target.matches('input,select'))){syncChoices();renderCurrent();$('add-site').disabled=siteBusy||siteSource==='pending';}});busyObserver.observe(siteForm,{subtree:true,attributes:true,attributeFilter:['disabled']});addEventListener('pagehide',()=>busyObserver.disconnect(),{once:true});
 const listObserver=new MutationObserver(()=>{if(!sitesVerified&&/실패|못했|미확인/.test(siteResult.textContent)){$('site-count').hidden=false;$('site-count').textContent='사이트 목록 미확인 · 다시 확인해 주세요.';}});listObserver.observe(siteResult,{childList:true,characterData:true,subtree:true});addEventListener('pagehide',()=>listObserver.disconnect(),{once:true});
 applyTheme();navigate(initialPage);syncChoices();void loadCurrent();renderSites();renderFocus();
 const tracksGuestFocus=()=>!browserFocus||
  siteSource==='guest'&&Number.isFinite(globalThis.FocurveDeploymentBinding?.browserGuestDeadline());
 setInterval(()=>{if(tracksGuestFocus()&&focusVerified&&focusSession?.status==='RUNNING'&&!focusBusy)renderFocus();},1000);
 setInterval(()=>{if(tracksGuestFocus()&&!focusBusy)refreshFocusState().catch(()=>{focusResult.textContent='상태 확인 실패. 상태 다시 확인을 눌러주세요.';});},15000);
})();
