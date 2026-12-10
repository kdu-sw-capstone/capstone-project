import {freezeCopy,canonical,boundContext} from '../../content/local-evidence.mjs';
export const BRIDGE='IG03_AUTHENTICATED_BRIDGE_DRAFT_1',RESULT='IG03_LOCAL_BRIDGE_RESULT_DRAFT_1';
export const need=(v,c)=>{if(!v)throw Error(c);};
export const same=(a,b)=>canonical(a)===canonical(b);
export const strict=fn=>{try{const v=fn();if(v&&typeof v.then==='function')Promise.resolve(v).catch(()=>{});return v===true;}catch{return false;}};
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
// New PRIVATE proposal only. operation_id remains original APPLY correlation;
// RELEASE_LOCAL is not a public RELEASE command/cleanup grant or END.
export function request(value){const r=freezeCopy(value);need(Object.keys(r).sort().join(',')==='action,contract,operation_id,prepare_request_id,request_id,scope,semantic_sha256'&&r.contract===BRIDGE
 &&['PREPARE','APPLY_LOCAL','QUERY_LOCAL','RELEASE_LOCAL'].includes(r.action)&&[r.request_id,r.operation_id,r.prepare_request_id].every(uuid),'IG03_BRIDGE_REQUEST_INVALID');
 boundContext({scope:r.scope,operation_id:r.operation_id,semantic_sha256:r.semantic_sha256},{owner_binding_id:r.scope.owner_binding_id,binding_id:r.scope.binding_id},r.scope.generation);
 need(r.action!=='PREPARE'||r.prepare_request_id===r.request_id,'IG03_BRIDGE_PREPARE_REF');return r;}
export const rootKey=r=>canonical([r.scope,r.operation_id,r.semantic_sha256,r.prepare_request_id]);
export function targetMatches(r,target){return target&&['tab_id','frame_id','document_id','document_instance_id','binding_id','scope_epoch','generation'].every(k=>target[k]===r.scope[k]);}
export function result(r,status,value=null,error=null){return freezeCopy({contract:RESULT,request_id:r.request_id,operation_id:r.operation_id,semantic_sha256:r.semantic_sha256,scope:r.scope,prepare_request_id:r.prepare_request_id,action:r.action,local_only:true,native_verified:false,status,result:value,error_code:error});}
export function resultMatches(r,v){try{return v&&Object.keys(v).sort().join(',')==='action,contract,error_code,local_only,native_verified,operation_id,prepare_request_id,request_id,result,scope,semantic_sha256,status'&&v.contract===RESULT&&v.request_id===r.request_id&&v.operation_id===r.operation_id&&v.semantic_sha256===r.semantic_sha256&&same(v.scope,r.scope)&&v.prepare_request_id===r.prepare_request_id&&v.action===r.action&&v.local_only===true&&v.native_verified===false&&['LOCAL_RESULT','UNCONFIRMED'].includes(v.status);}catch{return false;}}
