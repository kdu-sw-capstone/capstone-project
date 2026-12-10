import {NavigationSurfaceSession} from './navigation-surface.mjs';

// Internal desktop selectors; not policy, capability or native scope evidence.
const CARDS='.ytp-ce-element, .ytp-videowall-still, .ytp-suggestion-link';
const POST_PLAY_GRID='.ytp-fullscreen-grid-stills-container';
const VISIBLE_ENDSCREEN='.ytp-endscreen-takeover.ytp-show-tiles';
const NEXT_VIDEO_PREVIEW=[
  '.ytp-autonav-endscreen-countdown-overlay .ytp-autonav-endscreen-link-container',
  '.ytp-autonav-endscreen .ytp-autonav-endscreen-upnext-thumbnail',
  '.ytp-autonav-endscreen .ytp-autonav-endscreen-video-info',
].join(', ');
const AUTOPLAY_CONTROLS='.ytp-autonav-endscreen-upnext-cancel-button, .ytp-autonav-endscreen-upnext-play-button';
const PROTECTED='video, .html5-video-container, .ytp-chrome-bottom, .ytp-chrome-top, .ytp-caption-window-container, .caption-window, [data-focurve-restriction], [data-focurve-ui]';
const PREVIEW_PROTECTED=`${PROTECTED}, ${AUTOPLAY_CONTROLS}`;
function videoId(url){
  const values=url.searchParams.getAll('v');
  return url.pathname==='/watch'&&values.length===1&&values[0]?values[0]:null;
}
const PROFILE=Object.freeze({feature_id:'YT-08',prefix:'ENDCARDS',
  routeAllowed:url=>!!videoId(url),
  collect(document){
    const targets=new Set(),id=videoId(new URL(document.location.href));
    if(!id)return targets;
    const players=[...document.querySelectorAll('ytd-watch-flexy #movie_player')].filter(player=>
      !player.closest('[hidden],[aria-hidden="true"]')&&player.getClientRects().length>0&&
      document.defaultView.getComputedStyle(player).visibility==='visible');
    for(const player of players){
      const matchesRoute=player.closest('ytd-watch-flexy').getAttribute('video-id')===id;
      if(!matchesRoute&&players.length!==1)continue;
      const videoEnded=player.querySelector('video.html5-main-video')?.ended===true;
      const postPlayGrid=player.classList.contains('ended-mode')||videoEnded
        ? POST_PLAY_GRID
        : `${VISIBLE_ENDSCREEN} ${POST_PLAY_GRID}`;
      // A single visible player can still show the previous video's cards
      // while YouTube updates the watch URL and video-id independently.
      const selectors=`${CARDS}, ${postPlayGrid}`;
      for(const node of player.querySelectorAll(selectors)){
        if(!node.closest(PROTECTED)&&!node.querySelector(PROTECTED))targets.add(node);
      }
      // The next-video preview has its own overlay. Hide its recommendation
      // without taking away the controls for canceling or playing the next video.
      for(const preview of player.querySelectorAll(NEXT_VIDEO_PREVIEW)){
        if(!preview.closest(PREVIEW_PROTECTED)&&!preview.querySelector(PREVIEW_PROTECTED))targets.add(preview);
      }
    }
    return new Set([...targets].filter(node=>![...targets].some(other=>other!==node&&other.contains(node))));
  }});

// Hide cards only. Never click player controls or modify autoplay/media state.
export class EndCardsSession extends NavigationSurfaceSession {
  constructor(document,options){super(document,options,PROFILE);}
}
