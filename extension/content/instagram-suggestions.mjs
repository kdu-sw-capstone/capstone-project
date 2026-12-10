import {NavigationSurfaceSession} from './navigation-surface.mjs';
import {canonicalInstagramMediaPath} from './instagram-media-path.mjs';

const PROTECTED='[data-focurve-ui], [data-focurve-restriction], nav, footer, [role="dialog"], [role="search"], form, [contenteditable="true"]';
const text=node=>(node.getAttribute('aria-label')??node.textContent).normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const accountLabel=value=>/^(?:회원님을 위한 추천|추천 계정|suggested for you|suggested accounts|people you may know)$/.test(value);
const postLabel=value=>/^(?:추천 게시물|suggested posts|suggested for you|회원님을 위한 추천)$/.test(value);
const follow=node=>/^(?:팔로우|follow|follow back|맞팔로우)$/.test(text(node));
const routeAllowed=url=>url.pathname==='/'||/^\/explore\/people\/?$/.test(url.pathname);
function profile(link,document){
  const href=link?.getAttribute('href');if(!href)return false;
  let url;try{url=new URL(href,document.location.href);}catch{return false;}
  return url.protocol==='https:'&&['instagram.com','www.instagram.com'].includes(url.hostname)&&!url.port&&!url.username&&!url.password
    &&/^\/[^/]+\/?$/.test(url.pathname)&&!/^\/(?:direct|stories|reels|explore|accounts|p|reel)\/?$/.test(url.pathname);
}
function accountRegion(node,document){
  if(node.matches('body, main, [role="main"], article')||node.closest(PROTECTED)||node.querySelector(PROTECTED+', article, video, audio, textarea, input, [role="textbox"]'))return false;
  const links=[...node.querySelectorAll('a[href]')],controls=[...node.querySelectorAll('button, [role="button"]')];
  if(!links.some(a=>profile(a,document))||!controls.some(follow))return false;
  // Current-account switchers and post/DM links are not suggestion evidence.
  if(controls.some(b=>/^(?:전환|switch|메시지|message)$/.test(text(b)))||links.some(a=>!profile(a,document)&&!/^\/(?:explore\/people)\/?$/.test(new URL(a.getAttribute('href'),document.location.href).pathname)))return false;
  return [...node.querySelectorAll('img')].every(img=>{
    if(profile(img.closest('a[href]'),document))return true;
    // Supplied mutual-follow badges are small role=link avatars, not post media.
    const badge=img.closest('[role="link"]');
    const width=Number.parseFloat(badge?.style.width),height=Number.parseFloat(badge?.style.height);
    return !!badge&&!badge.matches('a[href]')&&width>0&&width<=32&&height>0&&height<=32;
  });
}
function postHeadings(article,document){
  const owns=node=>{
    for(let parent=node.parentElement;parent&&parent!==article;parent=parent.parentElement)
      if(parent.matches('section, aside, article, [role="listitem"], [role="dialog"]'))return false;
    return node.closest('article')===article;
  };
  // The post identity precedes its content. A later widget header cannot
  // become the article header just because its wrappers are DIVs.
  const leadsPost=node=>{
    for(let branch=node;branch&&branch!==article;branch=branch.parentElement){
      for(let sibling=branch.previousSibling;sibling;sibling=sibling.previousSibling){
        if(sibling.textContent.trim()||sibling.nodeType===1&&(sibling.matches('img, picture, video, audio, a[href], button, [role="button"]')
          ||sibling.querySelector('img, picture, video, audio, a[href], button, [role="button"]')))return false;
      }
    }
    return true;
  };
  const ownHeader=[...article.querySelectorAll('header')].find(node=>owns(node)&&leadsPost(node));
  const headings=ownHeader?[ownHeader]:[];
  for(const label of article.querySelectorAll('span')){
    if(!owns(label)||!postLabel(text(label))||label.closest('p, a, button, [role="button"]'))continue;
    for(let node=label.parentElement;node&&node!==article;node=node.parentElement){
      if(ownHeader&&!ownHeader.contains(node)&&!node.contains(ownHeader))continue;
      if(node.querySelector('video, audio, p, article, [aria-label="Video player"], textarea, [role="textbox"]'))break;
      if([...node.querySelectorAll('img')].some(img=>!profile(img.closest('a[href]'),document)))break;
      if(leadsPost(node)&&[...node.querySelectorAll('a[href]')].some(a=>profile(a,document))
        &&[...node.querySelectorAll('a[href]')].some(a=>{
          if(!a.querySelector('time[datetime]'))return false;
          let target;try{target=new URL(a.getAttribute('href'),document.location.href);}catch{return false;}
          return target.protocol==='https:'&&['instagram.com','www.instagram.com'].includes(target.hostname)
            &&!target.port&&!target.username&&!target.password&&/^\/(?:p|reel)\/[^/]+\/?$/.test(canonicalInstagramMediaPath(target.pathname));
        })){headings.push(node);break;}
    }
  }
  return headings;
}
function hasAuthorFollowAction(article,document){
  // An unlabelled home suggestion has Follow next to the post author's own
  // profile and permalink timestamp. A Follow button in the caption, comments
  // or a separate recommendation widget does not identify the whole post.
  const stamp=article.querySelector('time[datetime]');
  const permalink=stamp?.closest('a[href]');
  if(!permalink||permalink.closest('article')!==article)return false;
  const url=new URL(permalink.href);
  if(url.origin!==document.location.origin||!/^\/(?:p|reel)\/[\w-]+\/?$/.test(canonicalInstagramMediaPath(url.pathname)))return false;
  const authorLink=link=>profile(link,document)&&/^[\w.]{1,30}$/i.test(link.textContent.trim())
    &&new URL(link.href).pathname.replace(/^\/|\/$/g,'').toLowerCase()===link.textContent.trim().toLowerCase();
  for(const control of article.querySelectorAll('button, [role="button"]')){
    if(!follow(control)||control.closest('article')!==article||control.closest('p, li, aside, [role="listitem"], [role="dialog"]'))continue;
    for(let row=control.parentElement;row&&row!==article;row=row.parentElement){
      if(row.querySelector('p, article, video, audio, textarea, [role="textbox"], [contenteditable="true"]'))break;
      if([...row.querySelectorAll('img')].some(image=>!profile(image.closest('a[href]'),document)))break;
      if(row.contains(permalink)&&[...row.querySelectorAll('a[href]')].some(authorLink))return true;
    }
  }
  return false;
}
function collect(document){
  const found=new Set(),url=new URL(document.location.href);if(!routeAllowed(url))return found;
  for(const article of document.querySelectorAll('article')){
    if(article.closest(PROTECTED)||article.querySelector(PROTECTED))continue;
    const labels=postHeadings(article,document).flatMap(header=>[...header.querySelectorAll('span, h2, h3, h4, [aria-label]')]).filter(n=>!n.closest('button, a'));
    if(labels.some(n=>/^(?:광고|sponsored|advertisement)$/.test(text(n))))continue;
    if(labels.some(n=>postLabel(text(n)))){found.add(article);continue;}
    if(url.pathname!=='/'||url.searchParams.has('variant')||!hasAuthorFollowAction(article,document))continue;
    // Unlabelled sponsored posts can have the same author/follow row. Their
    // disclosure may be a link or a sibling below that row.
    const disclosed=[...article.querySelectorAll('span, a, [aria-label]')].some(node=>
      /^(?:광고|스폰서|sponsored|advertisement|paid partnership(?: with .+)?|.+와의 유료 파트너십|유료 파트너십)$/.test(text(node)));
    if(!disclosed)found.add(article);
  }
  for(const label of document.querySelectorAll('h2, h3, h4, span, div[role="heading"]')){
    if(!accountLabel(text(label))||label.closest(PROTECTED+', article, a, button, [role="button"]'))continue;
    // Find only a compact account recommendation group; never the feed root.
    let node=label.parentElement,candidate=null;
    for(;node;node=node.parentElement){
      if(node.matches('body, main, [role="main"], article')||node.closest(PROTECTED))break;
      if([...node.querySelectorAll('h2, h3, h4, [role="heading"]')].some(heading=>!accountLabel(text(heading))))break;
      // The first common container proving marker + account rows owns the
      // group. Do not expand it to siblings solely because they also look
      // like accounts (e.g. Following has no semantic heading).
      if(accountRegion(node,document)){candidate=node;break;}
    }
    if(candidate)found.add(candidate);
  }
  return new Set([...found].filter(node=>![...found].some(other=>other!==node&&other.contains(node))));
}

// Internal DOM primitive. Production authority/frozen policy/durable cleanup is Core-owned.
export class InstagramSuggestionsSession extends NavigationSurfaceSession {
  constructor(document,options){super(document,options,{feature_id:'IG-05',prefix:'INSTAGRAM_SUGGESTIONS',routeAllowed,collect});}
}
