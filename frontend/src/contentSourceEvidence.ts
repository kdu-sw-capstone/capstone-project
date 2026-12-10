import type {ConfigRecord} from './additionalConfigApi';
/** Read-only owner-scoped /sites observations, never authority or a migration input. */
export type LegacyContentSite={site_id:string;canonical_host:string;version:number;feature_policies:readonly {feature_code:string;enabled:boolean}[]};
export type LegacyContentEvidence={items:readonly LegacyContentSite[];complete:boolean};
export function contentSourceEvidence(executor:string,loaded:boolean,rows:readonly ConfigRecord[],legacy?:LegacyContentEvidence){
 const active=rows.filter(row=>row.value.kind==='CONTENT'&&row.deleted_at===null);const candidate=active[0];const features=candidate?.value.features;const shaped=Array.isArray(features)&&features.every(f=>f&&typeof f.feature_id==='string'&&typeof f.enabled==='boolean'&&f.required===true);const record=loaded&&executor&&active.length===1&&candidate.executor_id===executor&&shaped?candidate:null;
 const description=!executor?'저장 기준을 확인하려면 대상 설치를 선택하세요.':!loaded?'선택한 설치의 저장 원본을 확인하고 있습니다.':active.length===0?'저장된 내부 기능 설정이 없습니다. 새 설정을 직접 저장하기 전에는 실행 원문이 확인되지 않습니다.':!record?'내부 기능 저장 원본을 하나로 확인하지 못했습니다. 원본을 보존하고 다시 확인하세요.':'내부 기능은 이 설치의 CONTENT 저장 설정을 사용합니다. 사이트별 예전 값은 자동 변환하거나 삭제하지 않습니다.';
 const valid=legacy&&Array.isArray(legacy.items)&&legacy.items.every(s=>s&&typeof s.site_id==='string'&&typeof s.canonical_host==='string'&&Number.isSafeInteger(s.version)&&s.version>0&&Array.isArray(s.feature_policies)&&s.feature_policies.every((f:unknown)=>!!f&&typeof f==='object'&&'feature_code' in f&&typeof f.feature_code==='string'&&'enabled' in f&&typeof f.enabled==='boolean'));
 const legacyDescription=!valid?'이전 사이트별 내부 기능 값은 아직 확인하지 못했습니다.':!legacy!.complete?'현재 조회한 사이트만 비교했습니다. 나머지 사이트는 미확인입니다.':'조회한 사이트별 원본을 보존합니다.';
 const present=valid?legacy!.items.flatMap(s=>s.feature_policies.map(f=>({site:s,feature:f}))):[];
 const comments=record?record.value.features as {feature_id:string;enabled:boolean}[]:null;const canonical=comments?.filter(f=>f.feature_id==='YT-03');
 const mismatch=canonical?.length===1&&present.some(({site,feature})=>['youtube.com','www.youtube.com'].includes(site.canonical_host)&&feature.feature_code==='YOUTUBE_COMMENTS'&&feature.enabled!==canonical[0].enabled);
 const retained=present.some(({feature})=>feature.feature_code!=='YOUTUBE_SHORTS');
 const legacyNotice=mismatch?'이전 사이트별 댓글 값과 이 설치의 저장된 내부 기능 값이 다릅니다. 이전 값은 보존하며 자동으로 섞지 않습니다. 집중 시작 호환은 별도 확인이 필요합니다.':retained?'이전 사이트별 내부 기능 항목이 남아 있습니다. 원본은 보존합니다. CONTENT 저장과 기존 집중 시작 호환은 별도 확인이 필요합니다.':null;
 return {state:record?'CONTENT_SAVED':!loaded||!executor?'UNCONFIRMED':active.length===0?'CONTENT_ABSENT':'UNCONFIRMED',description,legacyDescription,legacyNotice,record};
}
