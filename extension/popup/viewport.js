/* Presentation only: preserve intrinsic action size before Chrome sizes its host. */
(() => {
 'use strict';
 const root=document.documentElement;
 const extension=location.protocol==='chrome-extension:';
 root.dataset.popupSurface=extension?'extension':'document';
 if(!extension)return;
 let fittedWidth=360,fittedHeight=580;
 function fit(){
  // Action hosts begin with a tiny viewport. Feeding that back into vw/vh
  // prevents the host from growing. Fit only after a usable host is reported.
  // client sizes exclude any scrollbar gutter reported by the action host.
  // Only shrink this document: growing from the next layout can recreate the
  // same gutter and cause a resize feedback loop. A new popup starts afresh.
  if(root.clientWidth>=320){fittedWidth=Math.min(fittedWidth,root.clientWidth);root.style.setProperty('--popup-width',fittedWidth+'px');}
  if(root.clientHeight>=240){fittedHeight=Math.min(fittedHeight,root.clientHeight);root.style.setProperty('--popup-height',fittedHeight+'px');}
 }
 window.addEventListener('resize',fit);
 requestAnimationFrame(()=>requestAnimationFrame(fit));
 window.addEventListener('pagehide',()=>window.removeEventListener('resize',fit),{once:true});
})();
