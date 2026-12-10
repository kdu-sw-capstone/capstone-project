/* Display navigation only. Existing user.js owns guest eligibility. */
(async()=>{'use strict';const link=document.getElementById('guest');let done=false;
 // Old bookmarks and already-open account tabs use the same browser sign-in entry as the toolbar.
 if(globalThis.FOCURVE_DEPLOYMENT?.accountMode==='BROWSER'){
  location.replace('../popup/popup.html');
  return;
 }
 // Keep the account page open when the user opens it in a tab from the toolbar popup.
 // Only the toolbar popup itself automatically shows the guest dashboard.
 if(await chrome.tabs.getCurrent())return;
 const route=()=>{if(done||!link||link.hidden)return;done=true;location.replace('../popup/popup.html');};
 const observer=new MutationObserver(route);if(link)observer.observe(link,{attributes:true,attributeFilter:['hidden']});route();addEventListener('pagehide',()=>observer.disconnect(),{once:true});})();
