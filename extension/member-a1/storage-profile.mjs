// Source-fixed storage allocation, NOT effect authority or a Native grant.
// No web/runtime setter, operating key, issuer, clock or consent supplier.
import {B5_PROFILE,same,fail} from './contract.mjs';
import {capacityProfile} from './d1.mjs';
export const STORAGE_PROFILE_ID='R11_FINITE_STORAGE_PROFILE_1';
const current=512,segments=B5_PROFILE.per_binding_writes/2,messageBytes=262144,metadataBytes=16384;
const budget=Object.freeze({entries:current*segments,transactions:segments,bytes:segments*(2*messageBytes+metadataBytes)});
const bound=Object.freeze({entries:budget.entries*B5_PROFILE.max_documents,transactions:(segments+1)*B5_PROFILE.max_documents,bytes:(budget.bytes+metadataBytes)*B5_PROFILE.max_documents});
export const STORAGE_PROFILE=Object.freeze({id:STORAGE_PROFILE_ID,global:bound,owner:bound});
export const STORAGE_BINDING_BUDGET=budget;
export function storageSupplier(rows,b,a,fenceEpoch){
 const profile=capacityProfile(rows,a,true),fence=rows.find(r=>r.key==='a1:owner-fence');
 if(!same(profile,B5_PROFILE)||!fence||fence.transitioning!==false||fence.epoch!==fenceEpoch||fence.owner_context!==a.owner_context||a.intent==='END'||a.owner_context!==b.scope.owner_context||a.executor_id!==b.scope.executor_id||!same(a.snapshot_ref,b.scope.snapshot_ref))fail('OWNER_FENCE_MISMATCH');
 const request={contract:'R11_OPERATING_QUOTA_DRAFT_1',claim:STORAGE_PROFILE_ID+':'+b.scope.binding_id,scope:structuredClone(b.scope),policy:structuredClone(STORAGE_PROFILE),budget:structuredClone(budget)};
 return {request,verify:context=>same(context.request,request)&&same(context.binding.scope,b.scope)&&context.ownerFenceEpoch===fenceEpoch&&context.aggregate.record_version===a.record_version&&context.aggregate.owner_context===a.owner_context&&context.aggregate.executor_id===a.executor_id&&context.aggregate.intent!=='END'&&same(context.aggregate.snapshot_ref,a.snapshot_ref)};
 // This verifies allocation consistency only. Existing reserve guards and later
 // P1/Native/DP/ACK/END checks remain the only authority for actual effects.
}
