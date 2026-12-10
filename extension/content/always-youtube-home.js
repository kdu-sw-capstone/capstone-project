(() => {
 function setAlwaysYouTubeHome(enabled) {
  if (window !== window.top || location.protocol !== 'https:' ||
      !['youtube.com', 'www.youtube.com'].includes(location.hostname)) return;

  const key = '__focurveAlwaysYouTubeHome';
  const event = 'focurve:retire-obsolete-always-content';
  document.dispatchEvent(new Event(event));
  const current = globalThis[key];
  if (current) {
   if (!enabled) current.release();
   return;
  }
  if (!enabled && !document.adoptedStyleSheets.length) return;

  const homeLink = ':is(a[href="/"],a[href="https://www.youtube.com/"],a[href="https://youtube.com/"])';
  const common = [
   `ytd-guide-entry-renderer:has(${homeLink})`,
   `ytd-mini-guide-entry-renderer:has(${homeLink})`,
   `ytd-masthead a#logo:is(${homeLink})`,
   `ytd-topbar-logo-renderer ${homeLink}`,
  ];
  const sheet = new CSSStyleSheet();
  const css = home => (home ? [...common,'ytd-browse[page-subtype="home"]'] : common).join(',') + '{display:none!important}';
  const signatures = [false,true].map(home => {
   sheet.replaceSync(css(home));
   return sheet.cssRules[0].cssText;
  });
  document.adoptedStyleSheets = document.adoptedStyleSheets.filter(other => {
   try { return other.cssRules.length !== 1 || !signatures.includes(other.cssRules[0].cssText); }
   catch { return true; }
  });
  if (!enabled) return;

  const events = new AbortController();
  const options = {signal: events.signal};
  const extensionId = chrome.runtime?.id;
  const release = () => {
   events.abort();
   document.adoptedStyleSheets = document.adoptedStyleSheets.filter(value => value !== sheet);
   delete globalThis[key];
  };
  const refresh = () => {
   if (extensionId && chrome.runtime?.id !== extensionId) { release(); return; }
   const routes = ['/', '/watch', '/results'];
   sheet.replaceSync(routes.includes(location.pathname) ? css(location.pathname === '/') : '');
  };

  globalThis[key] = {release};
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  for (const name of ['yt-navigate-finish', 'pageshow', 'popstate'])
   window.addEventListener(name,refresh,options);
  document.addEventListener(event,()=>{if(extensionId && chrome.runtime?.id!==extensionId)release();},options);
  window.navigation?.addEventListener('currententrychange',refresh,options);
  refresh();
 }
 if (typeof document === 'undefined') globalThis.FocurveSetAlwaysYouTubeHome = setAlwaysYouTubeHome;
 else setAlwaysYouTubeHome(true);
})();
