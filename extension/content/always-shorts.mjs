import {shortsTargets} from './shorts.mjs';
import {featureEntry} from './entry.mjs';

const shortsClass = 'focurve-always-hide-shorts';
const commentsClass = 'focurve-always-hide-shorts-comments';
const direct = document => featureEntry(document.location.href) === 'YOUTUBE_SHORTS';
const guideEntries = 'ytd-guide-entry-renderer, ytd-mini-guide-entry-renderer';
const channelPath = /^\/(?:@[^/]+|(?:channel|c|user)\/[^/]+)(?:\/|$)/;
const channelShortsPath = /^\/(?:@[^/]+|(?:channel|c|user)\/[^/]+)\/shorts\/?$/;
const shortsLabel = /^(shorts|쇼츠)$/i;

function channelTabs(document, targets) {
 const {origin,pathname}=document.location;
 const navigation=document.defaultView.performance.getEntriesByType('navigation')[0];
 let enteredChannel=false;
 if(navigation?.name){
  const entry=new URL(navigation.name);
  enteredChannel=entry.origin===origin&&channelPath.test(entry.pathname);
 }
 if(!channelPath.test(pathname)&&!enteredChannel)return;
 for(const tab of document.querySelectorAll('yt-tab-group-shape yt-tab-shape[role="tab"]')){
  const link=tab.querySelector('a[href]');
  if(link){
   try{const url=new URL(link.getAttribute('href'),document.location.href);
    if(url.origin===origin&&channelShortsPath.test(url.pathname))targets.add(tab);
   }catch{continue;}
  }else if(shortsLabel.test((tab.getAttribute('aria-label')||tab.textContent).trim())){
   targets.add(tab);
  }
 }
}

function alwaysShortsTargets(document) {
 const targets = shortsTargets(document);
 channelTabs(document,targets);
 for (const entry of document.querySelectorAll(guideEntries)) {
  const link = entry.querySelector('a[role="link"], a[href]');
  if (!link) continue;
  const label = (link.getAttribute('title') || link.getAttribute('aria-label') || '').trim();
  const href = link.getAttribute('href');
  if (!href && shortsLabel.test(label)) {
   targets.add(entry);
   continue;
  }
  if (href) {
   try {
    const url = new URL(href,document.location.href);
    if (url.origin === document.location.origin &&
        (/^\/shorts\/?$/.test(url.pathname) || /^\/feed\/subscriptions\/shorts\/?$/.test(url.pathname)))
     targets.add(entry);
   } catch { /* Ignore a malformed menu link. */ }
  }
 }
 return targets;
}

// Independent stylesheet ownership lets a focus-session DOM claim coexist
// with an always-on restriction on the same YouTube element.
function installSurface(document, {marker, targets, pause, canObserve}) {
 const sheet = new CSSStyleSheet();
 const marked = new Set();
 const events = new AbortController();
 sheet.replaceSync('.' + marker + '{display:none!important}');

 const refresh = () => {
  if (!canObserve()) return;
  const next = targets(document);
  for (const element of marked) {
   if (next.has(element)) continue;
   element.classList.remove(marker);
   marked.delete(element);
  }
  for (const element of next) {
   if (!element.classList.contains(marker)) {
    element.classList.add(marker);
    marked.add(element);
   }
   if (pause && direct(document) && element.matches('ytd-shorts'))
    for (const media of element.querySelectorAll('video,audio')) if (!media.paused) media.pause();
  }
 };
 const observer = new MutationObserver(refresh);
 return {
  start() {
   document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
   observer.observe(document, {childList:true,subtree:true,attributes:true,attributeFilter:['href','title','aria-label','aria-selected','selected','is-shorts']});
   if (pause) document.addEventListener('play', event => {
    if (canObserve() && direct(document) && event.target.matches?.('video,audio') && event.target.closest('ytd-shorts'))
     event.target.pause();
   }, {capture:true,signal:events.signal});
   refresh();
  },
  release() {
   events.abort();
   observer.disconnect();
   for (const element of marked) element.classList.remove(marker);
   marked.clear();
   document.adoptedStyleSheets = document.adoptedStyleSheets.filter(value => value !== sheet);
   return {restored:true};
  },
 };
}

export function alwaysShorts(document, options) {
 return installSurface(document,{marker:shortsClass,targets:alwaysShortsTargets,pause:true,canObserve:options.canObserve});
}

export function alwaysShortsComments(document, options) {
 const selectors = 'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-comments-section"], ytd-shorts ytd-comments';
 return installSurface(document,{marker:commentsClass,targets:page=>new Set(page.querySelectorAll(selectors)),canObserve:options.canObserve});
}
