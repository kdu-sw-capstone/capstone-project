import {NavigationSurfaceSession} from './navigation-surface.mjs';
import {Ig01MediaConnection} from './ig01-media-connection.mjs';

// Internal DOM adapter only. Caller must provide actual frozen/native authority
// and durable effect/cleanup storage before any product use.
export class InstagramMediaSession {
  #surface;#document;#media=new Set();#open=false;#started=false;#url;#last=null;#observe;#invalidated;#canObserve;#busy=false;#profile;
  #retired=false;#playListenerState='NOT_ATTEMPTED';#installingPlay=false;#stoppingPlay=false;
  #connection;
  constructor(document,options,profile){
    this.#profile=profile;
    this.#document=document;this.#observe=options.onObservation??(()=>{});this.#invalidated=options.onInvalidated??(()=>{});
    const canObserve=options.canObserve??(()=>true);this.#canObserve=canObserve;
    if(options.ig01MediaConnection!==undefined){
      if(profile.feature_id!=='IG-01'||!(options.ig01MediaConnection instanceof Ig01MediaConnection))throw Error('IG01_MEDIA_CONNECTION_REQUIRED');
      this.#connection=options.ig01MediaConnection;this.#connection.bind(this,document);
    }
    this.onPlay=event=>{if(this.#open&&document.location.href===this.#url&&this.#media.has(event.target)&&event.target.ownerDocument===document&&profile.mediaEligible(document)){
      if(!this.#canApply())return;
      if(this.#busy)return;this.#busy=true;
      try{this.#pause(event.target);if(!this.#connection&&this.#canApply()&&!event.target.paused)this.#failure();}catch{this.#failure();}finally{this.#busy=false;}
    }};
    this.#surface=new NavigationSurfaceSession(document,{...options,
      ...(this.#connection?{canObserve:()=>this.#canObserve()===true&&this.#connection.current(this)}:{}),
      onObservation:r=>this.#observeMedia(r),onInvalidated:r=>{const removed=this.#stop();this.#invalidated(removed?r:{...r,cleanup_pending:true,error_count:(r.error_count??0)+1});}},
      // Neutral pages keep the authorized same-document controller alive, but
      // collect() returns nothing there. Every transition still needs the
      // caller's explicit native/frozen reauthorization in the shared surface.
      // Opt-in media composition does not authorize the separately owned hide
      // purpose. Keep Nav resources/route observation but make no unreserved hide.
      this.#connection?{...profile,collect:()=>new Set()}:profile);
  }
  #pause(media){return this.#connection?this.#connection.queuePause(this,media,()=>this.#canApply()&&this.#media.has(media)&&this.#profile.mediaEligible(this.#document)):media.pause();}
  #stop(){
    this.#connection?.retire();
    this.#open=false;this.#retired=true;this.#media.clear();
    if(this.#stoppingPlay)return false;
    if(!this.#installingPlay&&['NOT_ATTEMPTED','REMOVED'].includes(this.#playListenerState))return true;
    this.#playListenerState='UNCONFIRMED';this.#stoppingPlay=true;
    try{
      this.#document.removeEventListener('play',this.onPlay,true);
      // Removal during add cannot cover an installation that finishes later.
      if(!this.#installingPlay)this.#playListenerState='REMOVED';
    }catch{}finally{this.#stoppingPlay=false;}
    return this.#playListenerState==='REMOVED';
  }
  #failure(){if(this.#last){this.#last={...this.#last,status:'FAILED',error_count:this.#last.error_count+1,media_stopped_if_route_block:false};this.#observe(this.#last);}}
  stop(){this.#surface.stop();this.#stop();}
  #canApply(){
    if(!this.#open)return false;
    let current=false;try{current=this.#canObserve()===true;}catch{}
    if(this.#connection&&!this.#connection.current(this))current=false;
    if(!current||!this.#open||this.#document.defaultView?.document!==this.#document||this.#document.location.href!==this.#url){this.stop();return false;}
    return true;
  }
  #observeMedia(result){
    if(!this.#open)return;
    this.#url=this.#document.location.href;
    this.#media.clear();let errors=0;
    if(this.#profile.mediaEligible(this.#document))for(const media of this.#profile.mediaTargets(this.#document))if(media.matches('video, audio')){
      if(!this.#canApply())break;
      this.#media.add(media);try{this.#pause(media);if(!this.#canApply())break;if(!this.#connection&&!media.paused)errors++;}catch{errors++;}
    }
    if(!this.#open)return;
    this.#last={...result,adapter_revision:this.#profile.revision,status:errors?'FAILED':this.#profile.requiresMedia&&this.#profile.direct(this.#document)&&!this.#media.size?'OBSERVING':result.status,error_count:result.error_count+errors,
      media_target_count:this.#media.size,media_stopped_if_route_block:this.#profile.direct(this.#document)?result.eligible_target_count>0&&result.error_count===0&&result.restricted_target_count===result.eligible_target_count&&errors===0&&(!this.#profile.requiresMedia||this.#media.size>0):null};
    if(this.#connection)this.#last={...this.#last,status:'OBSERVING',media_stopped_if_route_block:null,media_connection:this.#connection.snapshot()};
    this.#observe(this.#last);
  }
  start(){
    if(this.#started||this.#retired)throw Error(this.#profile.prefix+'_ALREADY_STARTED');
    this.#started=true;this.#open=true;this.#playListenerState='UNCONFIRMED';
    try{
      if(this.#connection&&!this.#connection.admitInitial(this))throw Error('IG01_INITIAL_COMMIT_OR_LIFECYCLE_UNCONFIRMED');
      this.#installingPlay=true;
      try{this.#document.addEventListener('play',this.onPlay,true);}
      finally{this.#installingPlay=false;this.#playListenerState='UNCONFIRMED';if(!this.#open)this.#stop();}
      if(!this.#open)throw Error('SESSION_RETIRED_DURING_INSTALL');
      if(this.#connection&&!this.#connection.current(this))throw Error('IG01_LIFECYCLE_CHANGED_DURING_INSTALL');
      this.#playListenerState='ATTACHED';
      this.#surface.start();return this.#last;
    }catch(error){this.#stop();this.#surface.close();throw error;}
  }
  scan(){if(!this.#open)return null;const r=this.#surface.scan();return r?this.#last:null;}
  release(){
    // Close only this feature before attempting pending surface cleanup.
    const listenerRemoved=this.#stop();
    if(this.#busy){this.#surface.close();return {local_only:true,restored:false,remaining_targets:null,error_count:listenerRemoved?0:1,cleanup_pending:true,scan_pending:true};}
    const result=this.#surface.release();
    // Retain unresolved DOM claims for cleanup retry; no new media effects.
    // Do not auto-play on release: the user retains manual playback control.
    if(!listenerRemoved)return {...result,restored:false,error_count:(result.error_count??0)+1,cleanup_pending:true};
    if(this.#connection){this.#connection.observeCleanup(()=>result.restored===true&&!this.#busy&&!this.#installingPlay&&this.#playListenerState==='REMOVED');return {...result,cleanup_pending:true,media_connection:this.#connection.snapshot()};}
    return result;
  }
}
