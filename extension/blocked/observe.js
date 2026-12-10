// The worker matches Chrome's sender and the actual HTTP redirect independently.
if (window.top === window && globalThis.chrome?.runtime?.sendMessage) {
  void chrome.runtime.sendMessage({type:'FOCURVE_BLOCK_DOCUMENT_READY',navigationStartedAt:performance.timeOrigin}).catch(()=>{});
}
