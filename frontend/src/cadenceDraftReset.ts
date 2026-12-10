const unavailableResets=new Map<string,{previous:string|null;token:string}>();

export function cadenceDraftKey(owner:string,executor:string):string {
 return "focurve.timer.repeat-draft:"+JSON.stringify([owner,executor]);
}

export function cadenceDraftResetKey(owner:string,executor:string):string {
 return "focurve.timer.repeat-draft-reset:"+JSON.stringify([owner,executor]);
}

function persistedReset(key:string):string|null {
 try{return localStorage.getItem(key);}catch{return null;}
}

export function readCadenceDraftReset(key:string|undefined):string|null {
 if(!key)return null;
 const persisted=persistedReset(key),fallback=unavailableResets.get(key);
 if(fallback&&fallback.previous===persisted)return fallback.token;
 if(fallback)unavailableResets.delete(key);
 return persisted;
}

export function confirmCadenceDraftReset(owner:string,executor:string):void {
 // A retained Focus view and a reloaded tab both need to distinguish this
 // confirmed deletion from a configuration that has never existed.
 const key=cadenceDraftResetKey(owner,executor),token=crypto.randomUUID();
 try{localStorage.setItem(key,token);unavailableResets.delete(key);}
 catch{
  unavailableResets.set(key,{previous:persistedReset(key),token});
  try{localStorage.removeItem(cadenceDraftKey(owner,executor));}
  catch{ /* The current page still knows its draft is invalid. */ }
 }
}
