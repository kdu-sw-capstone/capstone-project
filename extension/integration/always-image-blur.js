globalThis.FocurveAlwaysImageBlur=({chrome,dashboardOrigin,classify})=>{
 const modulePath='content/always-image-blur.bundle.js';
 let state;
 let pending=0;
 let inference=Promise.resolve();
 const cacheName='focurve_image_verdicts_2';
 const cacheLimit=192,cacheTtl=30*60*1000;
 const cache=new Map();
 let cacheLoad;

 function webPage(raw){
  try{const url=new URL(raw);return ['http:','https:'].includes(url.protocol)&&url.origin!==dashboardOrigin;}
  catch{return false;}
 }
 function googleImageSearch(raw){
  const url=new URL(raw);
  if(!/^www\.google\.(?:com|co\.kr)$/.test(url.hostname)||url.pathname!=='/search'||
     url.searchParams.get('udm')!=='2'&&url.searchParams.get('tbm')!=='isch')return null;
  return url;
 }
 function sexualImageSearch(raw){
  const url=new URL(raw);
  const youtubeResults=['www.youtube.com','youtube.com','m.youtube.com'].includes(url.hostname)&&url.pathname==='/results';
  const query=youtubeResults?url.searchParams.get('search_query')??'':googleImageSearch(raw)?.searchParams.get('q')??'';
  return /섹시|관능적|선정적|성인\s*화보|\b(?:sexy|erotic(?:a)?|porn(?:ography)?)\b/iu.test(query.normalize('NFKC'));
 }
 function publicImage(raw){
  if(typeof raw!=='string'||raw.length>8192)return null;
  try{
   const url=new URL(raw),host=url.hostname;
   return url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&host.includes('.')&&
    !/[\[\]:]/.test(host)&&!/^\d+\.\d+\.\d+\.\d+$/.test(host)&&
    !/\.(?:local|localhost|internal|test|invalid|onion)$/.test(host)?url.href:null;
  }catch{return null;}
 }
 async function thumbnailKey(src,snapshot,context,pageUrl){
  if(!snapshot.owner||!snapshot.profile||typeof src!=='string')return null;
  let identity;
  if(src.length<=262144&&/^data:image\/(?:jpeg|png|webp);base64,/i.test(src)&&googleImageSearch(pageUrl)){
   identity='google-inline:'+src;
  }else if(publicImage(src)){
   const url=new URL(src);
   if(/^encrypted-tbn\d+\.gstatic\.com$/.test(url.hostname)&&url.pathname==='/images'){
    const imageId=url.searchParams.get('q');
    if(imageId?.startsWith('tbn:'))identity='google:'+imageId;
   }else if(url.hostname==='i.ytimg.com'&&/^\/vi(?:_webp)?\//.test(url.pathname)){
    identity='youtube:'+url.pathname;
   }
  }
  if(!identity)return null;
  const bytes=new TextEncoder().encode(JSON.stringify([snapshot.owner,snapshot.profile,context,identity]));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
 }
 async function cachedVerdict(key){
  if(!key)return null;
  cacheLoad??=Promise.resolve(chrome.storage?.session?.get(cacheName)).then(value=>{
   for(const [hash,entry] of (value?.[cacheName]??[]).slice(-cacheLimit))
    if(entry.expires>Date.now())cache.set(hash,entry);
  }).catch(()=>{});
  await cacheLoad;
  const entry=cache.get(key);
  if(entry?.expires>Date.now())return entry.result;
  cache.delete(key);
  return null;
 }
 function rememberVerdict(key,result,profile){
  if(!key||result?.profile_sha256!==profile||!['SAFE','SENSITIVE'].includes(result.verdict))return;
  cache.delete(key);
  cache.set(key,{expires:Date.now()+cacheTtl,result});
  if(cache.size>cacheLimit)cache.delete(cache.keys().next().value);
  void chrome.storage?.session?.set({[cacheName]:[...cache]}).catch(()=>{});
 }
 async function imagePixels(src){
  const url=publicImage(src);
  if(!url)throw Error('IMAGE_SOURCE_UNAVAILABLE');
  const maxBytes=6_000_000;
  const response=await fetch(url,{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
   cache:'force-cache',signal:AbortSignal.timeout(7000)});
  const type=response.headers.get('content-type');
  if(!response.ok||!/^image\/(?:avif|webp|jpeg|png|gif|bmp)(?:;|$)/i.test(type??'')||
     Number(response.headers.get('content-length'))>maxBytes||!response.body)throw Error('IMAGE_SOURCE_UNAVAILABLE');
  const reader=response.body.getReader(),parts=[];
  let size=0;
  try{
   for(;;){
    const {done,value}=await reader.read();
    if(done)break;
    size+=value.length;
    if(size>maxBytes)throw Error('IMAGE_TOO_LARGE');
    parts.push(value);
   }
  }finally{void reader.cancel().catch(()=>{});}
  const bitmap=await createImageBitmap(new Blob(parts,{type}),{resizeWidth:224,resizeHeight:224});
  try{
   const context=new OffscreenCanvas(224,224).getContext('2d',{willReadFrequently:true});
   context.drawImage(bitmap,0,0,224,224);
   return context.getImageData(0,0,224,224).data;
  }finally{bitmap.close();}
 }

 chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if(message?.type!=='FOCURVE_CLASSIFY_IMAGE'||sender.id!==chrome.runtime.id||
     sender.frameId!==0||!Number.isInteger(sender.tab?.id)||!webPage(sender.url))return;
  const snapshot=state;
  if(!snapshot?.enabled||!snapshot.current()){reply(null);return;}
  const task=(async()=>{
   if(state!==snapshot||!snapshot.current())return null;
   const tab=await chrome.tabs.get(sender.tab.id);
   if(tab.url!==sender.url||!tab.active)return null;
   const context=sexualImageSearch(sender.url);
   const key=await thumbnailKey(message.url,snapshot,context,sender.url);
   const cached=await cachedVerdict(key);
   if(state!==snapshot||!snapshot.current())return null;
   if(cached)return cached;
   if(pending>=4)return {retryable:true};
   pending++;
   try{
    const pixels=typeof message.pixels==='string'&&message.pixels.length===267608
     ?(Uint8Array.fromBase64?.(message.pixels)??Uint8Array.from(atob(message.pixels),x=>x.charCodeAt(0)))
     :await imagePixels(message.url);
    const run=inference.then(async()=>{
     if(state!==snapshot||!snapshot.current())return null;
     const secondRead=await cachedVerdict(key);
     if(state!==snapshot||!snapshot.current())return null;
     if(secondRead)return secondRead;
     const result=await classify(pixels,context);
     if(state!==snapshot||!snapshot.current())return null;
     rememberVerdict(key,result,snapshot.profile);
     return result;
    });
    inference=run.then(()=>{},()=>{});
    return await run;
   }finally{pending--;}
  })();
  task.then(reply,()=>reply({retryable:true}));
  return true;
 });

 async function update(tabId,url,snapshot){
  if(!snapshot||state!==snapshot||!webPage(url))return;
  const target={tabId,frameIds:[0]};
  const enabled=snapshot.enabled&&snapshot.current();
  // Also attach the lightweight display hook when disabled to retire any
  // overlays left behind in tabs that survived an extension reload.
  await chrome.scripting.executeScript({target,files:[modulePath],injectImmediately:true});
  if(state!==snapshot||enabled&&!snapshot.current())return;
  await chrome.scripting.executeScript({target,injectImmediately:true,func:(url,on)=>{
   if(location.href!==url)return;
   if(globalThis.FocurveSetImageBlur){globalThis.FocurveSetImageBlur(on);return;}
   if(!on){
    for(const node of document.querySelectorAll('[data-focurve-ui="blur"],[data-focurve-blur-styles="always"]'))node.remove();
    for(const image of document.querySelectorAll('img[data-focurve-always-image-mask]'))image.removeAttribute('data-focurve-always-image-mask');
    for(const image of document.querySelectorAll('img[data-focurve-image-mask-owner]'))image.removeAttribute('data-focurve-image-mask-owner');
   }
  },args:[url,enabled]});
 }
 function navigate({tabId,url,frameId}){
  if(frameId===0&&state?.enabled)void update(tabId,url,state).catch(()=>{});
 }
 chrome.webNavigation.onDOMContentLoaded.addListener(navigate);
 chrome.webNavigation.onHistoryStateUpdated.addListener(navigate);
 chrome.webNavigation.onReferenceFragmentUpdated.addListener(navigate);
 chrome.tabs.onActivated?.addListener(({tabId})=>{
  const snapshot=state;
  if(snapshot?.enabled)
   void chrome.tabs.get(tabId).then(tab=>update(tabId,tab.url,snapshot)).catch(()=>{});
 });

 return function refresh(policy,current,owner){
  const enabled=policy?.enabled===true&&typeof classify==='function';
  const profile=policy?.profile_sha256;
  if(enabled&&state?.enabled&&state.owner===owner&&state.profile===profile&&state.current()){
   state.current=current;
   return;
  }
  if(!enabled&&state?.enabled===false)return;
  if(enabled&&!state?.enabled)void globalThis.FocurveBlurWarmup?.().catch(()=>{});
  const snapshot={enabled,current,owner,profile};
  state=snapshot;
  void chrome.tabs.query({url:['http://*/*','https://*/*']}).then(tabs=>{
   for(const tab of tabs)if(Number.isInteger(tab.id)&&tab.url)void update(tab.id,tab.url,snapshot).catch(()=>{});
  }).catch(()=>{});
 };
};
