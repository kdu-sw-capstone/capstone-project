import {ClaimLedger} from './claim-ledger.mjs';
import {WatchPanelSession} from './watch-panels.mjs';
import {SubscriptionsSession} from './subscriptions.mjs';
import {ExploreSession} from './explore.mjs';
import {MastheadSession} from './masthead.mjs';
import {EndCardsSession} from './endcards.mjs';
import {AutoplaySession} from './autoplay.mjs';
import {InstagramStoriesSession} from './instagram-stories.mjs';
import {InstagramReelsSession} from './instagram-reels.mjs';
import {InstagramExploreSession} from './instagram-explore.mjs';
import {InstagramCommentsSession} from './instagram-comments.mjs';
import {InstagramPostsSession} from './instagram-posts.mjs';
import {InstagramSuggestionsSession} from './instagram-suggestions.mjs';
import {InstagramGrayscaleSession} from './instagram-grayscale.mjs';
import {alwaysInternalIds} from './always-internal-ids.mjs';
import {alwaysShorts,alwaysShortsComments} from './always-shorts.mjs';
import {featureEntry} from './entry.mjs';

const retiredContentEvent = 'focurve:retire-obsolete-always-content';
const shortsMarkers = ['focurve-always-hide-shorts','focurve-always-hide-shorts-comments'];

function clearLegacyShorts(document) {
 const {hostname,protocol} = document.location;
 if (document.defaultView.top !== document.defaultView || protocol !== 'https:'
   || !['youtube.com','www.youtube.com'].includes(hostname)) return false;
 const sheets = document.adoptedStyleSheets;
 const stale = sheets.filter(sheet => {
  try {
   const {cssRules} = sheet;
   if (cssRules.length !== 1) return false;
   const rule = cssRules[0];
   return shortsMarkers.some(marker => rule.selectorText === '.' + marker)
    && rule.style?.length === 1 && rule.style.getPropertyValue('display') === 'none'
    && rule.style.getPropertyPriority('display') === 'important';
  } catch { return false; }
 });
 if (!stale.length) return false;
 document.adoptedStyleSheets = sheets.filter(sheet => !stale.includes(sheet));
 for (const marker of shortsMarkers)
  for (const element of [...document.getElementsByClassName(marker)]) element.classList.remove(marker);
 return true;
}

function canRefreshLegacyDocument(document) {
 if (document.readyState !== 'complete' || document.activeElement?.matches(
  'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]')) return false;
 if (document.querySelector('[contenteditable]:not([contenteditable="false"]), [role="textbox"], form:invalid')) return false;
 for (const media of document.querySelectorAll('video,audio'))
  if (!media.paused && !media.ended) return false;
 for (const input of document.querySelectorAll('input,textarea,select')) {
  if (input.matches('input[type="checkbox"],input[type="radio"]')) {
   if (input.checked !== input.defaultChecked) return false;
  } else if (input.matches('select')) {
   const options = [...input.options];
   const defaults = options.filter(option => option.defaultSelected);
   const selected = options.filter(option => option.selected);
   if (input.multiple) {
    if (selected.length !== defaults.length || selected.some(option => !option.defaultSelected)) return false;
   } else {
    const expected = defaults.at(-1) ?? options.find(option => !option.disabled && !option.parentElement?.disabled);
    if (selected.length !== Number(Boolean(expected)) || selected[0] !== expected) return false;
   }
  } else if (input.value !== input.defaultValue) return false;
 }
 return true;
}

const adapters = {
 'YT-03': WatchPanelSession, 'YT-04': WatchPanelSession, 'YT-05': SubscriptionsSession,
 'YT-06': ExploreSession, 'YT-07': MastheadSession, 'YT-08': EndCardsSession,
 'YT-10': AutoplaySession, 'IG-01': InstagramStoriesSession, 'IG-02': InstagramReelsSession,
 'IG-03': InstagramExploreSession, 'IG-04': InstagramCommentsSession,
 'IG-05': InstagramSuggestionsSession, 'IG-06': InstagramGrayscaleSession, 'IG-07': InstagramPostsSession,
};
export function installAlwaysInternal(document) {
 const view = document.defaultView;
 const extensionId = globalThis.chrome?.runtime?.id;
 const isCurrent = () => {
  try { return !extensionId || globalThis.chrome?.runtime?.id === extensionId; }
  catch { return false; }
 };
 // Old isolated worlds can still own this document. Only invalidated worlds
 // release their own claims when the new worker installs its content controller.
 document.dispatchEvent(new Event(retiredContentEvent));
 let staleShorts = clearLegacyShorts(document);
 const ledger = new ClaimLedger(document);
 const owner = crypto.randomUUID();
 const entries = new Map();

 function release(entry) {
  if (!entry.session) return true;
  const result = entry.session.release();
  const outcomes = Array.isArray(result) ? result : [result];
  if (outcomes.some(outcome => outcome?.restored !== true)) return false;
  entry.session = null;
  return true;
 }

 function setFeature(id, enabled) {
  if (!alwaysInternalIds.includes(id)) throw Error('UNSUPPORTED_INTERNAL_FEATURE');
  const hosts = id.startsWith('IG-') ? ['instagram.com','www.instagram.com'] : ['youtube.com','www.youtube.com'];
  if (view.top !== view || document.location.protocol !== 'https:' || !hosts.includes(document.location.hostname)) return true;
  if (enabled && !isCurrent()) return false;
  const previous = entries.get(id);
  if (!enabled) {
   if (!previous) return true;
   previous.enabled = false;
   previous.listeners.abort();
   if (!release(previous)) return false;
   entries.delete(id);
   return true;
  }
  if (previous?.enabled) return true;
  if (previous && !release(previous)) return false;
  const entry = {enabled:true,session:null,url:null,listeners:new AbortController()};
  entries.set(id,entry);
  const schedule = () => queueMicrotask(refresh);
  const refresh = () => {
   if (!isCurrent() || !entry.enabled || entries.get(id) !== entry || entry.url === document.location.href) return;
   // Instagram may paint the feed while blocking scripts delay DOMContentLoaded.
   if (id !== 'IG-07' && !document.body) return;
   if (!release(entry)) return;
   entry.url = document.location.href;
   const Adapter = adapters[id];
   const features = [{feature_id:id,enabled:true,required:true}];
   const settings = {ledger,owner_binding_id:owner,binding_id:crypto.randomUUID(),
    features,canObserve:()=>isCurrent()&&entry.enabled&&entry.url===document.location.href,
    onInvalidated:change=>{
     if(change.reason==='PAGEHIDE')entry.url=null;
     if(change.reason==='ROUTE_CHANGED')schedule();
    }};
   const session = id==='YT-02' ? alwaysShorts(document,settings)
    : id==='YT-03'&&featureEntry(entry.url)==='YOUTUBE_SHORTS' ? alwaysShortsComments(document,settings)
    : new Adapter(document,settings);
   entry.session = session;
   try { session.start(); }
   catch (error) {
    if (!/^UNSUPPORTED_.*DOCUMENT$/.test(error.message)) throw error;
    entry.session = null;
   }
  };
  const options = {signal:entry.listeners.signal};
  for (const event of ['popstate','pageshow','yt-navigate-finish'])
   view.addEventListener(event,schedule,options);
  document.addEventListener('DOMContentLoaded',schedule,options);
  view.navigation?.addEventListener('currententrychange',schedule,options);
  // Each adapter releases its document claims before attaching on a new route.
  refresh();
  return true;
 }
 function setEnabled(enabledIds) {
  const results = alwaysInternalIds.map(id=>setFeature(id,enabledIds.includes(id)));
  return !results.includes(false);
 }
 function retireIfObsolete() {
  if (isCurrent() || !setEnabled([])) return;
  document.removeEventListener(retiredContentEvent,retireIfObsolete);
 }
 document.addEventListener(retiredContentEvent,retireIfObsolete);

 function refreshObsoleteShortsIfIdle() {
  if (!staleShorts || !canRefreshLegacyDocument(document)) return;
  staleShorts = false;
  view.location.reload();
 }

 return {setFeature,setEnabled,refreshObsoleteShortsIfIdle};
}
