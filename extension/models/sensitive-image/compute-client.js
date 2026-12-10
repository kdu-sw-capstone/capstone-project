(() => {
  const name = 'focurve-image-compute-v1';
  const url = chrome.runtime.getURL('models/sensitive-image/host.html');
  let port, setup, expectingPort;
  const jobs = new Map();

  function disconnected(connection) {
    if (port === connection) port = null;
    for (const [id, job] of jobs) {
      if (job.connection !== connection) continue;
      jobs.delete(id);
      job.reject(Error('BLUR_COMPUTE_DISCONNECTED'));
    }
  }

  chrome.runtime.onConnect.addListener(connection => {
    if (connection.name !== name || connection.sender?.id !== chrome.runtime.id ||
        connection.sender.url !== url || connection.sender.tab) return;
    if (port && port !== connection) port.disconnect();
    port = connection;
    connection.onDisconnect.addListener(() => disconnected(connection));
    connection.onMessage.addListener(reply => {
      const job = jobs.get(reply?.id);
      if (port !== connection || job?.connection !== connection) return;
      jobs.delete(reply.id);
      if (reply.ok) job.resolve(reply.value);
      else job.reject(Error('BLUR_COMPUTE_UNAVAILABLE'));
    });
    expectingPort?.(connection);
  });

  async function prepare() {
    if (port) return port;
    if (!setup) setup = (async () => {
      const contexts = await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT'], documentUrls:[url]});
      if (!contexts.length) await chrome.offscreen.createDocument({
        url, reasons:['WORKERS'], justification:'이미지 분류를 이 기기의 별도 작업 스레드에서 실행합니다.'
      });
      if (port) return port;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {expectingPort = null; reject(Error('BLUR_COMPUTE_UNAVAILABLE'));}, 5000);
        expectingPort = connection => {clearTimeout(timer); expectingPort = null; resolve(connection);};
        // Only the packaged host opens the private port. This wake contains no input data.
        chrome.runtime.sendMessage({type:'FOCURVE_IMAGE_COMPUTE_WAKE'}).catch(() => {});
      });
    })().finally(() => {setup = null;});
    return setup;
  }

  async function requestOnce(message) {
    const connection = await prepare();
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        jobs.delete(id);
        reject(Error('BLUR_COMPUTE_TIMEOUT'));
      }, 30000);
      jobs.set(id, {
        connection,
        resolve: value => {clearTimeout(timer); resolve(value);},
        reject: error => {clearTimeout(timer); reject(error);}
      });
      try {connection.postMessage({...message, id});}
      catch {disconnected(connection);}
    });
  }

  async function request(message) {
    try {return await requestOnce(message);}
    catch (error) {
      if (error.message !== 'BLUR_COMPUTE_DISCONNECTED') throw error;
      // A document may finish closing just after Chrome resolved closeDocument().
      // Only pure local predictions or model warmup can use this single retry.
      return requestOnce(message);
    }
  }

  globalThis.FocurveBlurWarmup = () => request({mode:'warm'});
  globalThis.FocurveBlurInference = (pixels, context = false) => {
    if (pixels?.length !== 224 * 224 * 4) throw Error('BLUR_IMAGE_INVALID');
    const bytes = new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength);
    let text = '';
    // A Chrome extension port uses JSON serialization.
    if (!bytes.toBase64) for (let i=0; i<bytes.length; i+=8192)
      text += String.fromCharCode(...bytes.subarray(i, i+8192));
    return request({mode:'predict', pixels:bytes.toBase64?.() ?? btoa(text), context:context === true});
  };
})();
