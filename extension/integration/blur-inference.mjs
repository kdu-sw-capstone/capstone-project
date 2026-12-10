import * as tf from '@tensorflow/tfjs';
import {blurProfile} from '../content/blur-profile.mjs';

const side=224;
let loading;
async function loadModel(){
 if(loading)return loading;
 loading=(async()=>{
  await tf.setBackend('cpu');
  const load=async name=>{
   const response=await fetch(chrome.runtime.getURL('models/sensitive-image/'+name));
   if(!response.ok)throw Error('BLUR_MODEL_UNAVAILABLE');
   return new Uint8Array(await response.arrayBuffer());
  };
  const [json,weights]=await Promise.all([load('model.json'),load('weights.bin')]);
  const bytes=new Uint8Array(json.length+weights.length);
  bytes.set(json);bytes.set(weights,json.length);
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
  if(hash!==blurProfile.sha256)throw Error('BLUR_MODEL_HASH_MISMATCH');
  const model=JSON.parse(new TextDecoder().decode(json));
  return tf.loadLayersModel(tf.io.fromMemory({
   modelTopology:model.modelTopology,
   weightSpecs:model.weightsManifest.flatMap(x=>x.weights),
   weightData:weights.buffer,
  }));
 })().catch(error=>{loading=null;throw error;});
 return loading;
}

globalThis.FocurveBlurWarmup=()=>loadModel().then(()=>{});
globalThis.FocurveBlurInference=async (rgba,sexualImageSearch=false)=>{
 if(rgba.length!==side*side*4)throw Error('BLUR_IMAGE_INVALID');
 const model=await loadModel();
 const input=new Uint8Array(side*side*3);
 for(let i=0,j=0;i<input.length;i+=3,j+=4){input[i]=rgba[j];input[i+1]=rgba[j+1];input[i+2]=rgba[j+2];}
 const prediction=tf.tidy(()=>model.predict(tf.tensor4d(input,[1,side,side,3],'int32').toFloat().div(255)));
 try{
  const probabilities=await prediction.data();
  if(probabilities.length!==5||!probabilities.every(Number.isFinite))throw Error('BLUR_RESULT_INVALID');
  // MobileNetV2 class order is Drawing, Hentai, Neutral, Porn, Sexy.
  const [,hentai,,porn,sexy]=probabilities;
  const explicit=porn+hentai;
  const contextual=explicit>=0.15&&sexy>=0.55||explicit>=0.20&&sexy>=0.25&&explicit+sexy>=0.60;
  const sensitive=explicit>=0.65||sexy>=0.90||sexualImageSearch&&contextual;
  return {verdict:sensitive?'SENSITIVE':'SAFE',profile_sha256:blurProfile.sha256};
 }finally{prediction.dispose();}
};
