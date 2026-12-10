importScripts('inference.js');
self.onmessage = async ({data}) => {
  try {
    const value = data.mode === 'warm' ? await self.FocurveBlurWarmup() :
      await self.FocurveBlurInference(data.pixels, data.context === true);
    self.postMessage({id:data.id, ok:true, value:value ?? null});
  } catch {self.postMessage({id:data.id, ok:false});}
};
