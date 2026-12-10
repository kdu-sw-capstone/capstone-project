import {MediaPausePlans} from './media-pause-plans.mjs';
import {canonical,freezeCopy} from './local-evidence.mjs';
const strict=value=>{if(value!==true){try{if(value&&typeof value.then==='function')Promise.resolve(value).then(()=>{},()=>{});}catch{}return false;}return true;};
// Private internal composition. No issuer/trusted transport/provider is created.
// Provider functions must come from an authenticated original-owning root. All
// missing functions deny. Receipt objects or declared booleans are not authority.
export class Ig01MediaConnection {
  #document;#plans;#claim;#original;#copy;#provider;#initial;#session;#closed=false;
  #records=[];#pending=new Map();#timeout;#instance=crypto.randomUUID();#initialState='NOT_ATTEMPTED';
  constructor(document,{plans,claim,original,initialReceipt,provider={},timeoutMs=5000}={}){
    if(!(plans instanceof MediaPausePlans)||typeof claim!=='string'||!claim||!Number.isSafeInteger(timeoutMs)||timeoutMs<=0)throw Error('IG01_MEDIA_DEPENDENCIES');
    this.#document=document;this.#plans=plans;this.#claim=claim;this.#original=original;
    this.#copy=original===undefined?null:freezeCopy(original);this.#initial=initialReceipt;this.#provider={...provider};this.#timeout=timeoutMs;
  }
  bind(session,document){if(this.#session||document!==this.#document)throw Error('IG01_MEDIA_INSTANCE_REUSE');this.#session=session;}
  #local(session){return !this.#closed&&session===this.#session&&this.#document.defaultView?.document===this.#document
    &&this.#copy!==null&&canonical(this.#original)===canonical(this.#copy);}
  current(session){
    try{return this.#local(session)&&strict(this.#provider.isCurrentSync?.(this.#original,session,this.#document))&&this.#local(session)
      &&strict(this.#provider.beforeEffectSync?.(this.#original,session,this.#document))&&this.#local(session);}catch{return false;}
  }
  admitInitial(session){
    this.#initialState='UNCONFIRMED';
    try{const accepted=this.current(session)&&strict(this.#provider.verifyInitialCommitSync?.(this.#original,this.#initial,session,this.#document))&&this.current(session);
      if(accepted)this.#initialState='COMMIT_CHECKED_LOCAL';return accepted;
    }catch{return false;}
  }
  queuePause(session,element,currentLocal){
    if(!this.current(session)||typeof currentLocal!=='function'||!strict(currentLocal()))return false;
    if(this.#pending.has(element))return true;
    // No unqualified fallback to element.pause, even if storage is unavailable.
    if(!['reservePause','commitPauseDispatch','verifyPauseDispatchSync','recordPauseObservation'].every(k=>typeof this.#provider[k]==='function'))return false;
    let plan;try{plan=this.#plans.planPause(this.#claim,element);}catch{return false;}
    const input=freezeCopy({instance_id:this.#instance,original:this.#copy,purpose:'IG01_DYNAMIC_MEDIA_PAUSE',plan});
    const record={plan,element,input,cancelled:false,controller:new AbortController(),state:'PENDING',callback_pending:true,observation:null,observation_state:'NOT_ATTEMPTED'};
    this.#records.push(record);this.#pending.set(element,record);
    const current=()=>!record.cancelled&&this.current(session)&&strict(currentLocal())&&!record.cancelled&&this.current(session);
    const timer=setTimeout(()=>{record.cancelled=true;record.state='TIMEOUT';record.controller.abort();},this.#timeout);timer.unref?.();
    // A record exists before any supplier callback/reentry. Private plan and
    // Element remain here; persistence receives only the frozen plain input.
    record.task=(async()=>{
      try{
        const receipt=freezeCopy(await this.#provider.reservePause(input,{signal:record.controller.signal}));
        if(!current()){record.state='CANCELLED';return;}
        const dispatch=freezeCopy(await this.#provider.commitPauseDispatch(input,receipt,{signal:record.controller.signal}));
        if(!current()||!strict(this.#provider.verifyPauseDispatchSync(input,receipt,dispatch))||!current()){record.state='DENIED';return;}
        // commitPauseDispatch must persist DISPATCHING before it resolves. Its
        // independently qualified synchronous verifier is required afterwards.
        const result=this.#plans.applyPausePlan(plan,element,current);
        record.observation=freezeCopy({result,local_only:true,native_verified:false});record.state=result===false?'DENIED':'OBSERVED_LOCAL';
      }catch{record.state='UNCONFIRMED';}
      finally{
        clearTimeout(timer);
        record.observation??=freezeCopy({result:record.state,local_only:true,native_verified:false});
        record.observation_state='UNCONFIRMED';
        try{await this.#provider.recordPauseObservation(input,record.observation);record.observation_state='REPLY_OBSERVED_LOCAL';}catch{}
        record.callback_pending=false;if(this.#pending.get(element)===record)this.#pending.delete(element);
      }
    })();
    return true;
  }
  retire(){
    this.#closed=true;
    this.#plans.observeOwnCleanup(this.#claim,()=>false);
    for(const record of this.#records){record.cancelled=true;record.controller.abort();}
  }
  observeCleanup(removed){return this.#plans.observeOwnCleanup(this.#claim,removed);}
  snapshot(){return freezeCopy({local_only:true,native_verified:false,initial_state:this.#initialState,retired:this.#closed,
    cleanup_pending:this.#initialState!=='NOT_ATTEMPTED'||this.#records.length>0,
    callbacks_pending:this.#records.filter(r=>r.callback_pending).length,
    records:this.#records.map(r=>({local_plan_id:r.plan.local_plan_id,state:r.state,callback_pending:r.callback_pending,observation_state:r.observation_state,observation:r.observation})),
    pause_ledger:this.#plans.snapshot(this.#claim)});}
}
