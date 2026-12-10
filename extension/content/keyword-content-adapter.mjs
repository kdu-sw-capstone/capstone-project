import {KeywordSession} from './keyword-session.mjs';
import {inspectKeywordUrl} from './keyword-url.mjs';

// Private CONTENT.keyword consumer. Reuses the adopted URL policy and existing
// session; never converts it to legacy rules/TITLE/BODY. This does not issue
// authority, reserve effects, install a Worker listener or produce Server proof.
export function createKeywordContentAdapter(document,content,options={}){
 if(content?.kind!=='CONTENT'||!content.keyword)throw Error('KEYWORD_CONTENT_REQUIRED');
 const policy=structuredClone(content.keyword);
 if(inspectKeywordUrl(document.location.href,policy).reason==='INVALID_KEYWORD_POLICY')throw Error('INVALID_KEYWORD_POLICY');
 const canApply=typeof options.canApply==='function'?options.canApply:()=>false;
 const navigation=options.authorizeNavigation;
 const authorizeNavigation=change=>{
  try{
   const verdict=navigation?.(change);
   if(verdict&&typeof verdict.then==='function'){
    Promise.resolve(verdict).catch(()=>{});
    return false;
   }
   return verdict===true;
  }catch{return false;}
 };
 const session=new KeywordSession(document,{ledger:options.ledger,policy,
  owner_binding_id:options.owner_binding_id,binding_id:options.binding_id,
  canApply,authorizeNavigation,onObservation:options.onObservation});
 return Object.freeze({
  start(){
   // Existing caller must authenticate frozen scope and reserve before granting
   // true. Missing/async/unknown permission cannot even allocate start resources.
   let verdict;try{verdict=canApply();if(verdict&&typeof verdict.then==='function')Promise.resolve(verdict).catch(()=>{});}catch{}
   if(verdict!==true)throw Error('KEYWORD_AUTHORITY_UNCONFIRMED');
   return session.start();
  },
  scan:()=>session.scan(),inspect:()=>session.inspect(),stop:()=>session.stop(),release:()=>session.release(),
 });
}
