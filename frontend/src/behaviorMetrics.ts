// Read-side presentation adapter for existing Metrics/API-STAT-03 responses.
// No new metric definition, coverage proof, event producer or time attribution.
export type Metrics={total_access:number|null;repeat_access:number|null;blocked_access:number|null;repeat_ratio:number|null;active_duration_ms:number|null;quality:'COMPLETE'|'PARTIAL'|'NO_DATA'|'NOT_COLLECTED'|'REVIEW_REQUIRED';as_of:string};
const qualities=['COMPLETE','PARTIAL','NO_DATA','NOT_COLLECTED','REVIEW_REQUIRED'];
const count=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
// MemberMetrics uses Instant.toString (0..9 fractional digits); hourly uses 3.
function timestamp(v:unknown):v is string {if(typeof v!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/.test(v))return false;const second=v.slice(0,19)+'Z',n=Date.parse(second);return Number.isFinite(n)&&new Date(n).toISOString().slice(0,19)===v.slice(0,19);}
export function parseMetrics(value:unknown):Metrics {
 const v=value as Metrics;
 if(!v||!qualities.includes(v.quality)||!timestamp(v.as_of)||![v.total_access,v.repeat_access,v.blocked_access,v.active_duration_ms].every(x=>x===null||count(x)))throw Error('수집 근거 또는 지표 수치를 확인하지 못했습니다.');
 if(v.quality==='NO_DATA'&&v.total_access!==0)throw Error('자료 없음과 접근 수치가 일치하지 않습니다.');
 if(v.total_access===null){if(v.repeat_access!==null||v.blocked_access!==null||v.repeat_ratio!==null||['COMPLETE','NO_DATA'].includes(v.quality))throw Error('미확인 접근 지표의 분모를 확인하지 못했습니다.');}
 else {
  if(v.quality==='NOT_COLLECTED'||v.blocked_access===null||v.blocked_access>v.total_access)throw Error('차단 접근과 접근 분모가 일치하지 않습니다.');
  // A confirmed visit can have no first/repeat classification outside a focus session.
  if(v.repeat_access===null){
   if(v.total_access===0||!['PARTIAL','REVIEW_REQUIRED'].includes(v.quality)||v.repeat_ratio!==null)throw Error('반복 접근의 수집 상태를 확인하지 못했습니다.');
  }else if(v.repeat_access>v.total_access||(v.total_access===0?v.repeat_ratio!==null:typeof v.repeat_ratio!=='number'||!Number.isFinite(v.repeat_ratio)||Math.abs(v.repeat_ratio-v.repeat_access/v.total_access)>1e-12))throw Error('반복 비율과 접근 분모가 일치하지 않습니다.');
 }
 return {...v};
}
export function parseHourly(value:unknown):Metrics[]{
 if(!Array.isArray(value)||value.length!==24)throw Error('00~23시의 24개 시간대가 필요합니다.');
 const rows=value.map(parseMetrics);
 if(new Set(rows.map(r=>r.as_of)).size!==1)throw Error('서로 다른 조회 시각의 시간대 응답을 합치지 않습니다.');
 return rows;
}
export function analysisRange(from:string,to:string){
 if(from===''&&to==='')return ''; // Existing MemberReadModel.range resolves the official KST seven-day default.
 const date=(v:string)=>/^\d{4}-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
 if(!date(from)||!date(to))throw Error('조회 날짜를 확인해 주세요.');
 const days=(Date.parse(to+'T00:00:00Z')-Date.parse(from+'T00:00:00Z'))/86400000;
 if(days<0||days>=366)throw Error('조회 기간은 시작일부터 최대 366일입니다.');
 return new URLSearchParams({from_date:from,to_date:to}).toString();
}
export const QUALITY={COMPLETE:'수집 완료',PARTIAL:'일부 수집',NO_DATA:'자료 없음',NOT_COLLECTED:'미수집',REVIEW_REQUIRED:'추가 확인 필요'};
export function showCount(value:number|null){return value===null?'미확인':String(value);}
