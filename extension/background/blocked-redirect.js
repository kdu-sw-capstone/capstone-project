// webNavigation omits chrome-extension: commits in Chrome. Join the native
// main-frame redirect with the actual extension document that finished loading.
// This map only contains redirects to our block page and never reaches disk.
(() => {
  const api = globalThis.chrome;
  const callbacks = new Map();
  const pending = new Map();
  const observedFocus = new WeakMap();
  const ttl = 30000;
  const base = api.runtime.getURL('blocked/blocked.html');
  const documentToken = /^(?:[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;
  const requestFilter = {urls:['http://*/*', 'https://*/*'], types:['main_frame']};

  function destination(url) {
    if (typeof url !== 'string' || !url.startsWith(base + '?')) return null;
    const parsed = new URL(url);
    const q = parsed.searchParams;
    if (parsed.hash || q.size !== 2 || !q.get('host')) return null;
    if (q.get('purpose') === 'ALWAYS') return 'ALWAYS';
    if (documentToken.test(q.get('session') ?? '')) return 'FOCUS';
    return null;
  }

  function forget(tabId) {
    const row = pending.get(tabId);
    if (row) clearTimeout(row.timer);
    pending.delete(tabId);
  }

  function remember(d) {
    if (d.frameId !== 0 || d.type !== 'main_frame' || d.tabId < 0) return;
    forget(d.tabId);
    const scope = destination(d.redirectUrl);
    if (!scope || d.statusCode !== 307 || d.statusLine !== 'HTTP/1.1 307 Internal Redirect' ||
        d.ip || d.fromCache || !d.requestId || !Number.isFinite(d.timeStamp) ||
        !/^https?:\/\//.test(d.url)) return;
    const row = {scope, sourceUrl:d.url, redirectUrl:d.redirectUrl, tabId:d.tabId,
      redirectedAt:d.timeStamp, requestId:d.requestId, receivedAt:Date.now(), claimed:false};
    row.timer = setTimeout(() => { if (pending.get(row.tabId) === row) forget(row.tabId); }, ttl);
    pending.set(row.tabId, row);
  }

  function sameRow(row) {
    const elapsed = Date.now() - row.receivedAt;
    return pending.get(row.tabId) === row && elapsed >= 0 && elapsed < ttl;
  }

  async function accept(row, sender) {
    const documentId = sender.documentId;
    const isCurrent = async () => {
      if (!sameRow(row)) return false;
      const [contexts, tab] = await Promise.all([
        api.runtime.getContexts({contextTypes:['TAB'], documentIds:[documentId],
          tabIds:[row.tabId], frameIds:[0]}),
        api.tabs.get(row.tabId),
      ]);
      return sameRow(row) && contexts.length === 1 && contexts[0].documentUrl === row.redirectUrl &&
        contexts[0].documentId === documentId && contexts[0].frameId === 0 && contexts[0].tabId === row.tabId &&
        tab.url === row.redirectUrl && (!tab.pendingUrl || tab.pendingUrl === row.redirectUrl);
    };
    const receipt = () => Object.freeze({kind:'OWN_REDIRECT_DOCUMENT', sourceUrl:row.sourceUrl,
      redirectUrl:row.redirectUrl, tabId:row.tabId, frameId:0, documentId, documentLifecycle:'active',
      redirectedAt:row.redirectedAt, confirmedAt:performance.timeOrigin + performance.now(),
      requestId:row.requestId, isCurrent});
    try {
      if (row.scope === 'FOCUS') {
        const callback = callbacks.get(row.scope);
        if (!callback) return;
        const confirmed = isCurrent().then(current => {
          if (!current) return null;
          const observation = receipt();
          observedFocus.set(observation, row.receivedAt + ttl);
          return observation;
        }, () => null);
        await callback(confirmed);
        return;
      }
      if (!await isCurrent()) return;
      const callback = callbacks.get(row.scope);
      if (callback) await callback(Object.freeze({kind:'OWN_REDIRECT_DOCUMENT', sourceUrl:row.sourceUrl,
        redirectUrl:row.redirectUrl, tabId:row.tabId, frameId:0, documentId, documentLifecycle:'active',
        redirectedAt:row.redirectedAt, confirmedAt:performance.timeOrigin + performance.now(),
        requestId:row.requestId, isCurrent}));
    } finally {
      if (pending.get(row.tabId) === row) forget(row.tabId);
    }
  }

  api.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type !== 'FOCURVE_BLOCK_DOCUMENT_READY') return;
    const row = pending.get(sender.tab?.id);
    // Browser performance.timeOrigin belongs to the navigation that produced
    // this document. A later direct visit to a copied redirect URL cannot claim it.
    if (!row || row.claimed || sender.id !== api.runtime.id || sender.frameId !== 0 ||
        sender.url !== row.redirectUrl || sender.documentLifecycle !== 'active' ||
        !documentToken.test(sender.documentId ?? '') || !sameRow(row) ||
        !Number.isFinite(message.navigationStartedAt) || message.navigationStartedAt > row.redirectedAt ||
        row.redirectedAt - message.navigationStartedAt >= ttl) return;
    row.claimed = true;
    accept(row, sender).then(() => sendResponse(null), () => sendResponse(null));
    return true;
  });

  function competing(d) {
    const row = pending.get(d.tabId);
    if (row && d.frameId === 0 && d.timeStamp >= row.redirectedAt && d.url !== row.redirectUrl) forget(d.tabId);
  }

  if (api.webRequest) {
    api.webRequest.onBeforeRedirect.addListener(remember, requestFilter);
    api.webRequest.onBeforeRequest.addListener(competing, requestFilter);
    api.webRequest.onErrorOccurred.addListener(d => {
      if (pending.get(d.tabId)?.requestId !== d.requestId || d.frameId !== 0) return;
      // Chrome can report the original request as blocked even while its
      // verified internal redirect is committing our own restriction page.
      // The document handshake still has to prove the exact tab and navigation.
      if (d.error !== 'net::ERR_BLOCKED_BY_CLIENT' && d.error !== 'net::ERR_ABORTED') forget(d.tabId);
    }, requestFilter);
    api.webNavigation.onBeforeNavigate.addListener(competing);
    api.webNavigation.onCommitted.addListener(competing);
    api.tabs.onRemoved.addListener(forget);
  }

  globalThis.FocurveBlockedRedirect = Object.freeze({
    observedFocusDocument(receipt) {
      const expiresAt = observedFocus.get(receipt);
      return expiresAt !== undefined && Date.now() >= receipt.confirmedAt - 1 && Date.now() < expiresAt;
    },
    register(scope, callback) {
      if (!['FOCUS','ALWAYS'].includes(scope) || typeof callback !== 'function' || callbacks.has(scope))
        throw Error('INVALID_BLOCK_DOCUMENT_CONSUMER');
      callbacks.set(scope, callback);
      return () => { if (callbacks.get(scope) === callback) callbacks.delete(scope); };
    }
  });
})();
