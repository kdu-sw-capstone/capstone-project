import {inspectKeywordUrl} from '../content/keyword-url.mjs';
import {inspectAdultDomain} from '../content/adult-domain.mjs';

export function classifyAlwaysUrl(raw, content, catalog, dashboardOrigin) {
 let url;
 try { url = new URL(raw); } catch { return null; }
 if (!['http:', 'https:'].includes(url.protocol) || url.origin === dashboardOrigin ||
     ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return null;
 const host = url.hostname.replace(/\.$/, '');
 if (content?.adult?.enabled &&
     inspectAdultDomain(host, content.adult, catalog ? value => catalog.has(value) : undefined).blocked) return 'adult';
 return inspectKeywordUrl(raw, content?.keyword).matched === true ? 'keyword' : null;
}

// Executed in Chrome's isolated world. Keep the original document in place
// so a settings change or same-document navigation can restore it immediately.
export function applyUrlCover(url, reason, dashboardUrl, blockedHost = null) {
 if (location.href !== url || !document.documentElement) return false;
 if (globalThis.FocurveUrlCover?.url === url && globalThis.FocurveUrlCover.reason === reason &&
     globalThis.FocurveUrlCover.cover.matches(':modal')) return true;
 globalThis.FocurveUrlCover?.remove();
 globalThis.FocurveUrlCover = null;
 if (!reason) return true;
 const adult = reason === 'adult';
 const title = adult ? '성인 사이트 차단' : '키워드 차단';
 const cover = document.createElement('dialog');
 cover.lang = 'ko';
 cover.setAttribute('aria-label', title);
 cover.style.cssText = 'box-sizing:border-box;position:fixed;inset:0;margin:0;width:100%;height:100%;max-width:none;max-height:none;border:0;padding:0;background:#101319;color:#eef2f8;overflow:auto';
 const host = document.createElement('div');
 const shadow = host.attachShadow({mode:'open'});
 cover.append(host);
 const styles = new CSSStyleSheet();
 styles.replaceSync(`
  :host { color-scheme:dark; }
  * { box-sizing:border-box; }
  main { display:grid; place-items:center; min-height:100dvh; padding:24px; color:#edf1f7;
   font:16px/1.5 "Noto Sans KR","Malgun Gothic",system-ui,sans-serif; }
  section { width:min(100%, 520px); padding:clamp(22px,5vw,36px); border:1px solid #303a4b;
   border-radius:16px; background:#181e28; box-shadow:0 18px 56px #090b1160; }
  .brand { margin:0 0 24px; color:#bfc9d8; font-size:15px; font-weight:700; }
  .symbol { display:grid; place-items:center; width:44px; height:44px; border-radius:12px;
   font-size:20px; font-weight:700; background:#233754; color:#afcaff; }
  .adult .symbol { background:#412d2f; color:#ffc2ac; }
  h1 { margin:14px 0 10px; font-size:clamp(24px,5vw,30px); line-height:1.2; }
  .host { margin:0; color:#d8e1ef; font-weight:650; overflow-wrap:anywhere; }
  .detail { margin:8px 0 0; color:#aeb9cb; }
  .actions { display:flex; flex-wrap:wrap; gap:10px; margin-top:24px; }
  button,a { display:inline-flex; align-items:center; justify-content:center; min-height:42px;
   padding:9px 15px; border:1px solid #425069; border-radius:8px; background:transparent;
   color:#edf1f7; font:inherit; font-weight:650; text-decoration:none; cursor:pointer; }
  button { background:#2858b5; border-color:#2858b5; color:white; }
  button:hover { background:#3567c6; }
  a:hover { background:#232d3e; }
  :is(button,a):focus-visible { outline:2px solid #9fc2ff; outline-offset:3px; }
  @media(max-width:380px) { main { padding:14px; } .actions > * { width:100%; } }
 `);
 shadow.adoptedStyleSheets = [styles];
 const make = (tag, text, className) => {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
 };
 const layout = make('main');
 const card = make('section', '', adult ? 'adult' : 'keyword');
 const icon = make('span', adult ? '!' : 'Aa', 'symbol');
 icon.setAttribute('aria-hidden','true');
 const actions = make('div', '', 'actions');
 const back = make('button','이전 페이지');
 back.type = 'button';
 back.addEventListener('click', () => {
  if (window.navigation?.canGoBack ?? history.length > 1) history.back();
  else location.assign(dashboardUrl);
 });
 const settings = make('a','대시보드 열기');
 settings.href = dashboardUrl;
 if (!blockedHost) actions.append(back);
 actions.append(settings);
 card.append(make('p','FoCurve','brand'), icon, make('h1',title),
  make('p',blockedHost ?? new URL(url).hostname,'host'),
  make('p',adult ? '성인 콘텐츠 제한 목록에 포함된 사이트입니다. 사이트 관리에서 설정을 확인할 수 있습니다.'
   : '주소에 등록한 차단 키워드가 포함되어 있습니다. 사이트 관리에서 키워드와 예외를 확인할 수 있습니다.', 'detail'),
  actions);
 layout.append(card);
 shadow.append(layout);
 const stopMedia = event => {
  if (event.target instanceof HTMLMediaElement) event.target.pause();
 };
 const close = event => event.preventDefault();
 cover.addEventListener('cancel', close);
 document.documentElement.append(cover);
 try { cover.showModal(); } catch (error) { cover.remove(); throw error; }
 for (const media of document.querySelectorAll('video, audio')) media.pause();
 document.addEventListener('play', stopMedia, true);
 globalThis.FocurveUrlCover = {url,reason,cover,remove() {
  document.removeEventListener('play', stopMedia, true);
  cover.remove();
 }};
 return true;
}

export function createAlwaysUrlRestrictions({chrome, dashboardOrigin, fetchCatalog}) {
 let state = null;
 const dashboardUrl = new URL('/dashboard', dashboardOrigin).href;
 const covered = new Map();

 async function update(tabId, url, snapshot, reconcile = false) {
  if (snapshot !== state || !/^https?:\/\//i.test(url)) return;
  const reason = snapshot?.current() ? classifyAlwaysUrl(url, snapshot.content, snapshot.catalog, dashboardOrigin) : null;
  if (!reason && !reconcile && !covered.has(tabId)) return;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || tab.url !== url || snapshot !== state || (reason && !snapshot.current())) return;
  const [result] = await chrome.scripting.executeScript({target:{tabId},injectImmediately:true,func:applyUrlCover,args:[url,reason,dashboardUrl]}).catch(() => []);
  if (result?.result === true && snapshot === state) {
   if (reason) covered.set(tabId,url);
   else covered.delete(tabId);
  }
 }

 function navigate({tabId, url, frameId}) {
  if (frameId !== 0) return;
  void update(tabId,url,state);
 }
 chrome.webNavigation.onCommitted.addListener(navigate);
 chrome.webNavigation.onDOMContentLoaded.addListener(navigate);
 chrome.webNavigation.onCompleted.addListener(navigate);
 chrome.webNavigation.onHistoryStateUpdated.addListener(navigate);
 chrome.webNavigation.onReferenceFragmentUpdated.addListener(navigate);
 chrome.tabs.onRemoved.addListener(tabId => covered.delete(tabId));
 chrome.webNavigation.onErrorOccurred?.addListener(details => {
  void showNetworkErrorBlock(details).catch(() => {});
 });

 async function showNetworkErrorBlock({tabId,url,frameId,error}) {
  if (frameId !== 0 || !error || error === 'net::ERR_ABORTED') return;
  const snapshot = state;
  if (!snapshot?.current()) return;
  const reason = classifyAlwaysUrl(url, snapshot.content, snapshot.catalog, dashboardOrigin);
  if (!reason) return;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || (tab.pendingUrl || tab.url) !== url || snapshot !== state || !snapshot.current()) return;
  const screen = new URL(chrome.runtime.getURL('blocked/content.html'));
  screen.searchParams.set('reason', reason);
  screen.searchParams.set('host', new URL(url).hostname);
  await chrome.tabs.update(tabId, {url:screen.href});
 }

 let generation=0;
 async function refresh(content, current, packageId = null) {
  const revision=++generation;
  const previouslyEnabled=state?.content?.adult?.enabled||state?.content?.keyword?.enabled;
  const enabled=content?.adult?.enabled||content?.keyword?.enabled;
  const reconcile=state===null||previouslyEnabled||enabled;
  let catalog = null;
  let failure;
  if (content?.adult?.enabled) {
   try { catalog = await fetchCatalog(content.adult); }
   catch (error) { failure = error; }
  }
  if (!current() || revision!==generation) return;
  state = {content,catalog,current,packageId};
  if(!reconcile)return;
  const snapshot = state;
  const tabs = await chrome.tabs.query({url:['http://*/*','https://*/*']});
  await Promise.all(tabs.filter(tab=>Number.isInteger(tab.id)&&tab.url).map(tab=>update(tab.id,tab.url,snapshot,true)));
  if (failure) throw failure;
 }

 refresh.confirmDocument = async detail => {
  const snapshot = state;
  if (detail.frameId !== 0 || !detail.documentId || !snapshot?.current()) return null;
  const reason = classifyAlwaysUrl(detail.url, snapshot.content, snapshot.catalog, dashboardOrigin);
  if (!reason) return null;
  const [result] = await chrome.scripting.executeScript({
   target:{tabId:detail.tabId,documentIds:[detail.documentId]},injectImmediately:true,
   func:applyUrlCover,args:[detail.url,reason,dashboardUrl],
  }).catch(() => []);
  if (result?.result !== true || result.documentId !== detail.documentId || snapshot !== state || !snapshot.current() || !snapshot.packageId)
   return {confirmed:false};
  return {confirmed:true,reason,packageId:snapshot.packageId};
 };
 return refresh;
}
