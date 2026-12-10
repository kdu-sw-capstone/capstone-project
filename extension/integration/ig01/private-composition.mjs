import {Ig01A1Candidate} from '../../member-a1/ig01-candidate.mjs';
import {Ig01CleanupCandidate} from '../../member-a1/ig01-cleanup-candidate.mjs';
import {Ig01CandidateContent} from '../../member-a1/ig01-content-candidate.mjs';
import {A1Content} from '../../member-a1/content.mjs';
import {error} from '../../member-a1/domain.mjs';
import {freezeCopy} from '../../content/local-evidence.mjs';

// Inactive private composition only. No listener, global install, source issuer,
// transport factory or MemberAuth-to-capability conversion. Each realm supplies
// its actual registry/runtime and qualified source objects independently.
export function createIg01WorkerComposition({registry,source={},cleanupSource={}}={}){
 const control=new Ig01A1Candidate(registry,{source});
 const cleanup=new Ig01CleanupCandidate(control,{source:cleanupSource});
 return Object.freeze({
  async dispatch(binding,command,original){
   // Preserve caller correlation as well as the protected original across awaits.
   return control.dispatch(freezeCopy(binding),freezeCopy(command),freezeCopy(original));
  },
  handleStorage(message,sender){
   if(message?.type!=='D06_MEMBER_A1_STORAGE'||message.payload?.candidate_revision!=='IG01_A1_DRAFT_1')return undefined;
   const requestId=message.request_id;
   // Invoke now so the existing wrapper snapshots message/sender at intake.
   try{return Promise.resolve(cleanup.handle(message,sender)).catch(e=>error(requestId,e.message));}
   catch(e){return Promise.resolve(error(requestId,e.message));}
  },
  // Actual same-realm references only. These functions create no runtime/grant;
  // the existing provider/store guards still decide every request and effect.
  providerGuard:control.providerGuard,
  bindRuntime:(operationId,provider,t)=>control.bindRuntime(operationId,provider,t)
 });
}

export function createIg01DocumentComposition({config,runtime,document,local={},timeoutMs=5000}={}){
 const candidate=new Ig01CandidateContent(config,runtime,document,{local,timeoutMs});
 const receiver=new A1Content(config,runtime,document,{ig01Candidate:candidate});
 return Object.freeze({
  handleControl(message,sender){if(message?.type!=='D06_MEMBER_A1_CONTROL')return undefined;return receiver.handle(message,sender);},
  invalidate:reason=>receiver.invalidate(reason),
  dispose:()=>receiver.dispose(),
  snapshot:()=>candidate.snapshot()
 });
}
