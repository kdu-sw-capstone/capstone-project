import {InstagramMediaSession} from './instagram-media.mjs';
import {canonicalInstagramMediaPath} from './instagram-media-path.mjs';

const shell='nav, aside, header, footer, [role="navigation"], [role="search"], [data-focurve-ui], [data-focurve-restriction]';
const postPath=url=>/^\/p\/[\w-]+\/?$/.test(canonicalInstagramMediaPath(url.pathname));
const reserved=/^\/(?:accounts|api|auth|challenge|developer|developers|direct|directory|emails|explore|graphql|legal|login|oauth|p|push|reel|reels|settings|static|stories|two_factor|web)(?:\/|$)/i;
const profile=url=>!reserved.test(url.pathname)&&/^\/[a-z\d._]{1,30}(?:\/tagged)?\/?$/i.test(url.pathname);
const inbox=url=>/^\/direct\/inbox\/?$/.test(url.pathname);
const routeAllowed=url=>url.pathname==='/'||postPath(url)||profile(url)||inbox(url);
const homeClaims=new WeakMap();
const direct=document=>postPath(new URL(document.location.href));

function localPostLink(link,document){
  const url=new URL(link.href);
  return url.origin===document.location.origin&&postPath(url);
}

const feedBoundary=shell+', [role="dialog"], dialog, form, [contenteditable="true"], a[href*="/stories/"]';
const feedLanes=new WeakMap();
const postCard='article, [role="article"]';
const hasFeedBoundary=lane=>[...lane.querySelectorAll(feedBoundary)].some(el=>!el.closest(postCard));
function homeFeedTargets(main){
  const lanes=new Set();
  const previousLane=feedLanes.get(main);
  if(previousLane&&main.contains(previousLane)&&!hasFeedBoundary(previousLane)
    &&previousLane.querySelector('article, [role="article"], img, video, picture'))lanes.add(previousLane);
  for(const feed of main.querySelectorAll('[role="feed"]')){
    if(!feed.closest(feedBoundary)&&!hasFeedBoundary(feed))lanes.add(feed);
  }
  for(const spinner of main.querySelectorAll('[role="progressbar"]')){
    if(spinner.closest(feedBoundary+', article'))continue;
    const loading=spinner.parentElement;
    const lane=loading?.parentElement;
    const stream=loading?.previousElementSibling;
    // Instagram renders the page loader as a sibling of the stream. The
    // stream can contain media before its article wrapper is mounted.
    if(lane&&lane!==main&&stream
      &&!hasFeedBoundary(lane)
      &&stream.querySelector('article, [role="article"], img, video, picture')){
      lanes.add(lane);
      feedLanes.set(main,lane);
    }else if(!spinner.closest('button, [role="button"]')){
      lanes.add(spinner);
    }
  }
  return lanes;
}

function targets(document){
  const url=new URL(document.location.href);
  const found=new Set();
  if(!routeAllowed(url))return found;
  const main=document.querySelector('main, [role="main"]');
  if(inbox(url)){
    // Instagram can update the URL before replacing the old home feed.
    // Keep only the exact nodes already identified on home hidden during that gap.
    const owned=homeClaims.get(document);
    if(owned){
      for(const element of owned)if(element.isConnected&&!element.closest(feedBoundary))found.add(element);
      if(!found.size)homeClaims.delete(document);
    }
    return found;
  }
  if(profile(url)){
    if(!main)return found;
    for(const link of main.querySelectorAll('a[href]')){
      if(!link.closest(shell+', [role="dialog"]')&&link.querySelector('img, video, picture')&&localPostLink(link,document))found.add(link);
    }
    return found;
  }
  const viewer=direct(document);
  const dialog=viewer&&[...document.querySelectorAll('[role="dialog"],dialog[open]')].find(el=>el.querySelector('article,video,img'));
  const scope=dialog||main||document;
  if(url.pathname==='/'&&main)for(const lane of homeFeedTargets(main))found.add(lane);
  for(const article of scope.querySelectorAll('article, [role="article"]')){
    if(article.closest(shell)||article.parentElement?.closest('article, [role="article"]')
      ||(!dialog&&article.closest('[role="dialog"],dialog'))
      ||[...found].some(lane=>lane.contains(article)))continue;
    found.add(article);
    if(viewer)break;
  }
  if(viewer&&!found.size){
    // Standalone media viewers sometimes omit ARTICLE. Leave their back
    // button, profile identity and links to other posts available.
    for(const media of scope.querySelectorAll('img, video, audio')){
      if(media.closest(shell+', button, [role="button"], a[href], [role="link"]'))continue;
      if(!dialog&&media.closest('[role="dialog"],dialog'))continue;
      if(media.matches('img')&&/(?:profile (?:picture|photo)|프로필 (?:사진|이미지))/i.test(media.alt))continue;
      found.add(media);
    }
  }
  if(url.pathname==='/')homeClaims.set(document,new Set(found));
  return found;
}
function mediaTargets(document){
  const media=new Set();
  for(const target of targets(document)){
    if(target.matches('video, audio'))media.add(target);
    else for(const item of target.querySelectorAll('video, audio'))media.add(item);
  }
  return media;
}
export class InstagramPostsSession extends InstagramMediaSession {
  constructor(document,options){
    super(document,options,{feature_id:'IG-07',prefix:'INSTAGRAM_POSTS',routeAllowed,collect:targets,
      mediaTargets,mediaEligible:doc=>routeAllowed(new URL(doc.location.href)),direct,revision:'ig-posts-2'});
  }
}
