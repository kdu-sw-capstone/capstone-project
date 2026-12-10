(() => {
  const name = 'focurve-image-compute-v1';
  let port, worker, idleTimer;
  const active = new Set();

  function stop() {
    clearTimeout(idleTimer);
    worker?.terminate();
    worker = null;
    active.clear();
  }

  function connect() {
    if (port) return;
    const link = chrome.runtime.connect({name});
    port = link;
    link.onDisconnect.addListener(() => {
      if (port === link) {port = null; stop();}
    });
    link.onMessage.addListener(message => {
      if (port !== link || typeof message?.id !== 'string' ||
          !['warm','predict'].includes(message.mode) ||
          (message.mode === 'predict' && message.pixels?.length !== 267608)) return;
      clearTimeout(idleTimer);
      if (!worker) {
        worker = new Worker('model-worker.js');
        worker.onmessage = event => {
          if (!active.delete(event.data?.id)) return;
          port?.postMessage(event.data);
          if (!active.size) idleTimer = setTimeout(stop, 60000);
        };
        worker.onerror = () => {
          for (const id of active) port?.postMessage({id, ok:false});
          stop();
        };
      }
      active.add(message.id);
      if (message.mode === 'warm') {worker.postMessage({id:message.id, mode:'warm'}); return;}
      const pixels = Uint8Array.fromBase64?.(message.pixels) ??
        Uint8Array.from(atob(message.pixels), c => c.charCodeAt(0));
      worker.postMessage({id:message.id, mode:'predict', pixels, context:message.context === true}, [pixels.buffer]);
    });
  }

  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id === chrome.runtime.id && !sender.tab && message?.type === 'FOCURVE_IMAGE_COMPUTE_WAKE') connect();
  });
  connect();
})();
