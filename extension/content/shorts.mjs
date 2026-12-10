import { createShortsNotice } from '../ui/restriction.mjs';
import { Changes } from './changes.mjs';
import { ClaimLedger } from './claim-ledger.mjs';
import { featureEntry } from './entry.mjs';

const SHORTS_CARDS = 'ytm-shorts-lockup-view-model, ytm-shorts-lockup-view-model-v2, yt-shorts-lockup-view-model, ytd-reel-item-renderer';
const VIDEO_CARDS = 'yt-lockup-view-model, ytd-rich-item-renderer, ytd-video-renderer, ytd-grid-video-renderer, ytd-playlist-video-renderer';
const SELECTED_FILTERS = 'yt-chip-cloud-chip-renderer[selected], yt-chip-cloud-chip-renderer.iron-selected, yt-chip-cloud-chip-renderer[aria-selected="true"], [role="tab"][aria-selected="true"], button[aria-pressed="true"], .ytChipShapeChipSelected';
const GRID_RESULTS = 'ytd-rich-grid-renderer > #contents, ytd-grid-renderer > #items, ytd-reel-shelf-renderer #items, grid-shelf-view-model';
function cardOwnedChannelByline(link,card,base) {
  const byline=link.closest('ytd-channel-name');
  if(!card.matches(`${SHORTS_CARDS}, ${VIDEO_CARDS}`)||!byline||!card.contains(byline))return false;
  const results=`${SHORTS_CARDS}, ${VIDEO_CARDS}, ytd-channel-renderer, ytd-playlist-renderer, ytd-radio-renderer`;
  if(card.querySelector(results)||![...card.querySelectorAll('a[href]')].some(a=>a.closest(results)===card&&featureEntry(a.href)==='YOUTUBE_SHORTS'))return false;
  // A nested result is not this card's byline. Outer shelves/containers never
  // receive the byline exception, even when they contain only Shorts links.
  if(link.closest(`${SHORTS_CARDS}, ${VIDEO_CARDS}, ytd-channel-renderer, ytd-playlist-renderer, ytd-radio-renderer`)!==card)return false;
  try{const u=new URL(link.getAttribute('href'),base);return u.protocol==='https:'&&['youtube.com','www.youtube.com'].includes(u.hostname)&&!u.username&&!u.password&&!u.port&&/^\/(?:@[^/]+|channel\/[^/]+|c\/[^/]+|user\/[^/]+)\/?$/.test(u.pathname);}catch{return false;}
}
function hasOtherResultLink(element,base,{allowCardByline=false}={}) {
  return [...element.querySelectorAll('a[href]')].some(link => {
    try {const url=new URL(link.getAttribute('href'),base);return ['http:','https:'].includes(url.protocol)&&featureEntry(link.href)!=='YOUTUBE_SHORTS'&&!(allowCardByline&&cardOwnedChannelByline(link,element,base));}catch{return false;}
  });
}
// One selector is shared by the durable planner and the DOM adapter. It grants
// no policy authority, and never replaces allowElement's saved-plan check.
export function shortsTargets(document,{includeViewers=true}={}) {
  const base=document.location.href,path=new URL(base).pathname,elements=new Set();
  if(path==='/results'||path==='/playlist') {
    const search=path==='/results';
    const page=document.querySelector(search?'ytd-search:not([hidden])':'ytd-browse[page-subtype="playlist"]:not([hidden])');
    if(page&&[...page.querySelectorAll(SELECTED_FILTERS)].some(filter=>/^(shorts|쇼츠)$/i.test((filter.getAttribute('aria-label')||filter.textContent).trim()))) {
      const results=search?'ytd-item-section-renderer > #contents':'ytd-playlist-video-list-renderer #contents';
      for(const element of page.querySelectorAll(`${results}, ${GRID_RESULTS}`)) {
        if(!element.querySelector(SELECTED_FILTERS)&&!hasOtherResultLink(element,base)&&[...element.querySelectorAll('a[href]')].some(link=>featureEntry(link.href)==='YOUTUBE_SHORTS'))elements.add(element);
      }
    }
  }
  for(const element of document.querySelectorAll(`ytd-reel-shelf-renderer, ytd-rich-shelf-renderer[is-shorts], ${SHORTS_CARDS}`))if(!hasOtherResultLink(element,base,{allowCardByline:element.matches(SHORTS_CARDS)}))elements.add(element);
  for(const anchor of document.querySelectorAll('a[href]')) {
    if(featureEntry(anchor.href)!=='YOUTUBE_SHORTS')continue;
    const card=anchor.closest(`${SHORTS_CARDS}, ${VIDEO_CARDS}`);
    elements.add(card&&!hasOtherResultLink(card,base,{allowCardByline:true})?card:anchor);
  }
  if(includeViewers&&featureEntry(base)==='YOUTUBE_SHORTS')for(const viewer of document.querySelectorAll('ytd-shorts'))elements.add(viewer);
  return elements;
}

// DOM adapter only: no policy selection, session state or access event generation.
export class ShortsControl {
  constructor(document, {ledger} = {}) {
    this.document = document;
    this.changes = new Changes();
    if (ledger !== undefined) {
      if (!(ledger instanceof ClaimLedger)) throw Error('SHARED_LEDGER_REQUIRED');
      const claim = 'shorts:' + crypto.randomUUID();
      const targets = new Set();
      this.changes = {
        hide(element, canApply) {
          const applied = ledger.hide(claim, element, canApply);
          if (ledger.hasClaim(claim, element)) targets.add(element);
          return applied;
        },
        restore() {
          const result = ledger.release(claim);
          for (const element of targets)
            if (!ledger.hasClaim(claim, element)) targets.delete(element);
          return result.restored;
        },
        get size() { return targets.size; },
        snapshot: () => Array.from(targets, element => ({element})),
      };
    }
    this.onPlay = event => {
      if (this.active && this.canApply?.() !== false && featureEntry(document.location.href) === 'YOUTUBE_SHORTS' &&
          event.target.matches?.('video, audio') && event.target.closest('ytd-shorts')) event.target.pause();
    };
  }
  apply({allowElement=null,canApply=()=>true}={}) {
    if(canApply()!==true)return {feature:'shorts',status:'FAILED',changed:0,...(allowElement?{deferred:0}:{})};
    this.canApply=canApply;
    this.active = true;
    this.document.addEventListener('play', this.onPlay, true);
    const direct = featureEntry(this.document.location.href) === 'YOUTUBE_SHORTS';
    const elements = shortsTargets(this.document);
    const viewers = direct ? [...this.document.querySelectorAll('ytd-shorts')] : [];
    let changed = 0, deferred = 0, status = elements.size ? 'SUPPORTED' : 'FAILED';
    let failure=elements.size?null:'TARGET_MISSING';
    const reject=code=>{status='FAILED';failure??=code;};
    this.lastApplyFailure=null;
    for (const element of elements) {
      // A ledger-backed adapter can defer a node which appeared after its
      // durable plan. Direct legacy callers retain the existing default.
      if(canApply()!==true)return {feature:'shorts',status:'FAILED',changed,...(allowElement?{deferred}:{})};
      if(allowElement&&!allowElement(element)){deferred++;reject('UNPLANNED_NODE');continue;}
      try {
        if (this.changes.hide(element,canApply)) changed++; else reject('NODE_HIDE_UNCONFIRMED');
        if(canApply()!==true)return {feature:'shorts',status:'FAILED',changed,...(allowElement?{deferred}:{})};
        if (direct && element.matches('ytd-shorts')) {
          for (const video of element.querySelectorAll('video, audio')) {
            if(canApply()!==true)return {feature:'shorts',status:'FAILED',changed,...(allowElement?{deferred}:{})};
            video.pause();
            if (!video.paused) reject('MEDIA_PAUSE_UNCONFIRMED');
          }
        }
      } catch { reject('NODE_APPLY_EXCEPTION'); }
    }
    if(canApply()!==true)return {feature:'shorts',status:'FAILED',changed,...(allowElement?{deferred}:{})};
    if (direct) {
      if (!viewers.length) reject('VIEWER_MISSING');
      if (!this.notice?.isConnected) {
        this.notice = createShortsNotice(this.document);
        if(canApply()!==true)return {feature:'shorts',status:'FAILED',changed,...(allowElement?{deferred}:{})};
        this.document.documentElement.append(this.notice);
      }
      const view=this.document.defaultView,rect=this.notice.getBoundingClientRect(),style=view.getComputedStyle(this.notice);
      // CSSOM root client size is the document viewport excluding scrollbars;
      // innerWidth/Height includes them. A fixed inset:0 box covers the former.
      const viewport=this.document.compatMode==='BackCompat'?this.document.body:this.document.documentElement;
      const width=viewport?.clientWidth,height=viewport?.clientHeight;
      if(style.display==='none'||style.visibility==='hidden'||Number(style.opacity)===0)reject('NOTICE_NOT_VISIBLE');
      if(style.pointerEvents==='none')reject('NOTICE_NOT_INTERACTIVE');
      if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0||!['width','height','left','top','right','bottom'].every(key=>Number.isFinite(rect[key])))reject('NOTICE_VIEWPORT_UNCONFIRMED');
      else if(rect.width<width||rect.height<height||rect.left>0||rect.top>0||rect.right<width||rect.bottom<height)reject('NOTICE_VIEWPORT_NOT_COVERED');
      if(canApply()!==true)return {feature:'shorts',status:'FAILED',changed,...(allowElement?{deferred}:{})};
      this.notice.updateRestrictionState(viewers.length > 0 && status !== 'FAILED');
      if(failure)this.lastApplyFailure={code:failure,viewport_width:Number.isFinite(width)?width:null,viewport_height:Number.isFinite(height)?height:null,notice_width:Number.isFinite(rect.width)?rect.width:null,notice_height:Number.isFinite(rect.height)?rect.height:null,notice_left:Number.isFinite(rect.left)?rect.left:null,notice_top:Number.isFinite(rect.top)?rect.top:null,notice_right:Number.isFinite(rect.right)?rect.right:null,notice_bottom:Number.isFinite(rect.bottom)?rect.bottom:null};
    } else { this.notice?.remove(); this.notice = null; }
    if(failure&&!this.lastApplyFailure)this.lastApplyFailure={code:failure};
    return {feature:'shorts',status,changed,...(allowElement?{deferred}:{})};
  }
  suspend() {this.active=false;this.document.removeEventListener('play',this.onPlay,true);}
  release() {
    this.suspend();
    this.notice?.remove(); this.notice = null;
    const changed = this.changes.size > 0;
    const restored = this.changes.restore();
    // A player initialized under display:none can retain zero-height geometry.
    // Ask the page to recalculate after confirmed restoration; do not own its
    // layout styles or force playback, and do not signal on failed/no-op release.
    if (restored && changed) {
      const view = this.document.defaultView;
      view?.dispatchEvent(new view.Event('resize'));
    }
    return restored;
  }
}
