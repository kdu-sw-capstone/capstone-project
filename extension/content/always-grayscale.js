(()=>{
function setAlwaysGrayscale(enabled){
 if(window!==window.top||location.protocol!=='https:'||
    !['www.youtube.com','youtube.com','m.youtube.com'].includes(location.hostname))return;
 const slot='__focurveAlwaysGrayscaleSheet';
 const event='focurve:retire-obsolete-always-content';
 document.dispatchEvent(new Event(event));
 const current=globalThis[slot];
 if(current){
  if(!enabled)current.release();
  return;
 }
 if(!enabled&&!document.adoptedStyleSheets.length)return;
 const sheet=new CSSStyleSheet();
 const protectedUi=':is([data-focurve-ui],[data-focurve-restriction])';
 const app=':is(ytd-app,ytm-app)';
 // Filter each unprotected branch while leaving extension notices readable.
 sheet.replaceSync(`${app}:not(:has(${protectedUi})), :is(${app}, ${app} *):has(${protectedUi}) > :not(${protectedUi}, ${protectedUi} *, :has(${protectedUi})) {filter:grayscale(1) !important;}`);
 const signature=sheet.cssRules[0].cssText;
 document.adoptedStyleSheets=document.adoptedStyleSheets.filter(other=>{
  try{return other.cssRules.length!==1||other.cssRules[0].cssText!==signature;}
  catch{return true;}
 });
 if(!enabled)return;
 const extensionId=chrome.runtime?.id;
 const release=()=>{
  document.removeEventListener(event,retire);
  document.adoptedStyleSheets=document.adoptedStyleSheets.filter(value=>value!==sheet);
  delete globalThis[slot];
 };
 const retire=()=>{if(extensionId&&chrome.runtime?.id!==extensionId)release();};
 globalThis[slot]={release};
 document.addEventListener(event,retire);
 document.adoptedStyleSheets=[...document.adoptedStyleSheets,sheet];
}
if(typeof document==='undefined')globalThis.FocurveSetAlwaysGrayscale=setAlwaysGrayscale;
else setAlwaysGrayscale(true);
})();
