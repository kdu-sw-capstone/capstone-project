import {BlurSession} from './blur-session.mjs';
import {blurProfile} from './blur-profile.mjs';
import {describesRestrictedImage,googleImageCardDescribesRestrictedImage,youtubeThumbnailTitle,describesWomanVideo,
 youtubeAdHeadline,describesRestrictedYouTubeAd,isSensitiveGoogleImageQuery,shouldMaskGoogleSearchThumbnail} from './woman-image-description.mjs';

export function installAlwaysImageBlur(document){
 let session=null;
 let href;
 const owner=crypto.randomUUID();
 const maskAttribute='data-focurve-image-mask-owner';
 const maskStyle=document.createElement('style');
 maskStyle.dataset.focurveBlurStyles='always';
 maskStyle.textContent=`[data-focurve-ui="blur"] { display: none !important; }
 img[${maskAttribute}="${owner}"] { filter: blur(48px) !important; }`;
 // Extension reloads can retire an isolated world while leaving its DOM behind.
 for(const node of document.querySelectorAll('[data-focurve-ui="blur"],[data-focurve-blur-styles="always"]'))node.remove();
 for(const image of document.querySelectorAll('img[data-focurve-always-image-mask]'))image.removeAttribute('data-focurve-always-image-mask');
 for(const image of document.querySelectorAll(`img[${maskAttribute}]`))image.removeAttribute(maskAttribute);
 const nearViewport=(rect,margin=0)=>{
  const win=document.defaultView;
  return rect.bottom>-margin&&rect.right>0&&rect.top<win.innerHeight+margin&&rect.left<win.innerWidth;
 };
 return function setBlur(enabled){
  if(enabled&&href===document.location.href&&session?.inspect().active){session.retry();return;}
  session?.release();
  session=null;
  if(!document.documentElement)return;
  if(!maskStyle.isConnected)document.documentElement.append(maskStyle);
  if(!enabled)return;
  href=document.location.href;
  const sensitiveGoogleQuery=isSensitiveGoogleImageQuery(document.location);
  const current=new BlurSession(document,{
   profile:blurProfile,canApply:()=>session===current,timeoutMs:45000,maxTargets:512,coverUnclassified:false,imageOnly:true,
   parallelism:2,scanDelayMs:50,
   canAnalyze:()=>document.visibilityState!=='hidden',
   layerOwner:owner,
   maskImage:(image,on)=>{
    if(on)image.setAttribute(maskAttribute,owner);
    else if(image.getAttribute(maskAttribute)===owner)image.removeAttribute(maskAttribute);
   },
   selectAnalysis:image=>nearViewport(image.getBoundingClientRect()),
   hasSensitiveDescription:image=>sensitiveGoogleQuery&&shouldMaskGoogleSearchThumbnail(image)||
    [image.alt,image.title,image.getAttribute('aria-label')]
    .some(describesRestrictedImage)||googleImageCardDescribesRestrictedImage(image)||describesWomanVideo(youtubeThumbnailTitle(image))||
    describesRestrictedYouTubeAd(youtubeAdHeadline(image)),
   selectImage:image=>{
    const rect=image.getBoundingClientRect();
    return Boolean(image.currentSrc||image.getAttribute('src')||image.getAttribute('srcset'))&&
     rect.width>=64&&rect.height>=64&&nearViewport(rect,document.defaultView.innerHeight);
   },
   async classifyImage(image,{signal}){
    let pixels;
    const source=new URL(image.currentSrc,document.baseURI);
    // Cross-origin images loaded without CORS cannot be read back from a page canvas.
    const canReadPixels=source.protocol==='data:'||source.origin===document.location.origin||image.crossOrigin!==null;
    if(canReadPixels)try{
     const canvas=document.createElement('canvas');
     canvas.width=canvas.height=224;
     const context=canvas.getContext('2d',{willReadFrequently:true});
     context.drawImage(image,0,0,224,224);
     const bytes=context.getImageData(0,0,224,224).data;
     if(typeof Uint8Array.prototype.toBase64==='function')
      pixels=new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.byteLength).toBase64();
     else{
      const sections=[];
      for(let start=0;start<bytes.length;start+=8192)
       sections.push(String.fromCharCode(...bytes.subarray(start,start+8192)));
      pixels=btoa(sections.join(''));
     }
    }catch(error){if(error.name!=='SecurityError')throw error;}
    for(let attempt=0;attempt<2;attempt++){
     if(signal.aborted)throw Error('STALE_IMAGE');
     const result=await chrome.runtime.sendMessage({type:'FOCURVE_CLASSIFY_IMAGE',pixels,url:image.currentSrc});
     if(result?.verdict)return result;
     if(result?.retryable!==true)break;
     await new Promise(resolve=>setTimeout(resolve,300));
    }
    throw Error('IMAGE_CLASSIFICATION_UNAVAILABLE');
   },
  });
  session=current;
  current.start();
 };
}
