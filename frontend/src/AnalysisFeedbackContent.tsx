import {useEffect,useRef,useState} from "react";
import {ApiError,request} from "./api";
import {allPages,formatFinishedTime,targetName,type Access} from "./FocusShared";
import {analysisRange,type Metrics} from "./behaviorMetrics";
import {todayKst} from "./DashboardDatePicker";

type Metric={metric_id:string;value:number;unit:string};
type Result={observations:{text:string;metric_ids:string[]}[];suggestions:{text:string;screen_id:string;metric_ids:string[]}[];metrics:Metric[];limitations:string[];generated_at:string};
type Job={job_id:string;from_date:string;to_date:string;status:"QUEUED"|"RUNNING"|"SUCCEEDED"|"FAILED"|"INSUFFICIENT_DATA";result:Result|null;error_code?:string};
export type BasicFeedbackMetrics=Pick<Metrics,"active_duration_ms"|"total_access"|"repeat_access"|"blocked_access">;
type Props={owner:string;from:string;to:string;onNavigate:(screen:string)=>void;includeAccessEvidence?:boolean;basicMetrics?:BasicFeedbackMetrics|null;automaticNoticeVersion?:string;readyForAutomatic?:boolean;statisticsMetrics?:BasicFeedbackMetrics|null};
type AccessEvidence={total:number;repeat:number;unknown:number;leader:string|null;leadingCount:number};
function countRecordedAccess(rows:Access[]):AccessEvidence|null{
 const events=new Set<string>(),targets=new Map<string,number>();
 let repeat=0,unknown=0;
 for(const row of rows){
  if(typeof row.event_id!=="string"||!row.target_host)return null;
  if(events.has(row.event_id))continue;
  events.add(row.event_id);
  if(typeof row.is_repeat!=="boolean"){unknown++;continue;}
  if(!row.is_repeat)continue;
  repeat++;
  const label=targetName(row);
  targets.set(label,(targets.get(label)??0)+1);
 }
 const ranked=[...targets].sort((a,b)=>b[1]-a[1]);
 const best=ranked[0];
 return {total:events.size,repeat,unknown,leader:best&&best[1]!==ranked[1]?.[1]?best[0]:null,leadingCount:best?.[1]??0};
}
const screens=new Set(["SETTING-01","LOG-01","ANALYSIS-01"]);
const units:Record<string,string>={active_duration_ms:"ms",completed_sessions:"count",total_access:"count",repeat_access:"count",blocked_access:"count"};
function readableInsight(job:Job,evidence:AccessEvidence|null){
 const values=new Map(job.result?.metrics.map(m=>[m.metric_id,m.value]));
 const total=values.get("total_access"),repeat=values.get("repeat_access"),blocked=values.get("blocked_access");
 const duration=values.get("active_duration_ms"),completed=values.get("completed_sessions");
 const period=job.from_date===job.to_date?(job.to_date===todayKst()?"오늘":"선택한 날"):"선택한 기간에";
 const count=(n:number)=>n.toLocaleString("ko-KR")+"회";
 const access=evidence?`${period} 기록된 접근 ${count(evidence.total)} 중 ${evidence.unknown?"확인된 반복은":"반복 접근은"} ${count(evidence.repeat)}였어요.`
  :total!==undefined&&repeat!==undefined?`${period} 전체 접근 ${count(total)} 중 반복 접근은 ${count(repeat)}였어요.`:undefined;
 const leader=evidence?.leader?`${evidence.unknown?"확인된 기록에서 ":""}${evidence.leader}의 반복 접근이 ${count(evidence.leadingCount)}로 가장 많았어요.`:undefined;
 const unknown=evidence?.unknown?`접근 ${count(evidence.unknown)}의 반복 여부는 확인되지 않았어요.`:undefined;
 const hours=duration===undefined?0:Math.floor(duration/3600000);
 const remainder=duration===undefined?0:duration%3600000;
 const time=hours>0?hours+"시간"+(remainder>0?" "+formatFinishedTime(remainder):""):formatFinishedTime(remainder);
 const focus=duration!==undefined?`${time} 동안 집중했어요.`:undefined;
 const sessions=completed!==undefined?`집중 세션을 ${count(completed)} 완료했어요.`:undefined;
 const blockedText=blocked!==undefined?`차단된 접근은 ${count(blocked)}였어요.`:undefined;
 const observations=[access,leader,unknown,focus&&period+" "+focus,sessions,blockedText,
  !access&&total!==undefined?`전체 접근은 ${count(total)}였어요.`:undefined,
  !access&&repeat!==undefined?`반복 접근은 ${count(repeat)}였어요.`:undefined].filter(Boolean);
 return {observations,highlightCount:access&&leader&&!evidence?.unknown?2:1};
}
function basicInsight(metrics:BasicFeedbackMetrics|null){
 const repeat=metrics?.repeat_access??0, blocked=metrics?.blocked_access??0, duration=metrics?.active_duration_ms??0;
 if(repeat>0)return {headline:`반복 접근이 ${repeat}회 기록됐어요.`, text:"최근 접근 기록에서 반복된 사이트를 확인하고, 다음 집중 때 그 사이트의 제한을 설정해 보세요.", screen:"LOG-REPEAT", label:"반복된 사이트 확인하기"};
 if(blocked>0)return {headline:`접근 ${blocked}회가 차단됐어요.`,text:"접근 기록에서 차단된 항목을 확인하고, 다음 집중에 필요한 사이트 설정을 점검해 보세요.",screen:"LOG-01",label:"접근 기록 보기"};
 if(duration>0)return {headline:`${formatFinishedTime(duration)} 동안 집중했어요.`,text:"다음 집중에도 같은 목표를 작게 나눠 진행하고, 오늘의 집중시간을 비교해 보세요.",screen:"ANALYSIS-01",label:"집중시간 확인하기"};
 if((metrics?.total_access??0)>0)return {headline:`사이트 접근이 ${metrics!.total_access}회 기록됐어요.`,text:"다음 집중 전에 자주 열었던 사이트를 확인해 보세요.",screen:"LOG-01",label:"접근 기록 확인하기"};
 return {headline:"아직 피드백에 쓸 활동 기록이 없어요.",text:"집중 세션을 시작해 보세요. 활동이 기록되면 집중시간과 접근 기록을 바탕으로 제안을 보여줘요.",screen:"FOCUS-01",label:"집중 세션으로"};
}
function valid(job:Job):Job{
 if(!job||typeof job.job_id!=="string"||!new Set(["QUEUED","RUNNING","SUCCEEDED","FAILED","INSUFFICIENT_DATA"]).has(job.status))throw Error("결과 미확인");
 if(job.status==="SUCCEEDED"){
  const r=job.result;if(!r||!Array.isArray(r.metrics)||!Array.isArray(r.observations)||!Array.isArray(r.suggestions)||!Array.isArray(r.limitations)||r.observations.length<1||r.observations.length>5||r.suggestions.length>3||!Number.isFinite(Date.parse(r.generated_at)))throw Error("결과 미확인");
  const ids=new Set(r.metrics.map(m=>m.metric_id));if(ids.size!==r.metrics.length||r.metrics.some(m=>!Object.hasOwn(units,m.metric_id)||!Number.isSafeInteger(m.value)||m.value<0||units[m.metric_id]!==m.unit)||r.limitations.some(x=>typeof x!=="string"))throw Error("결과 미확인");
  for(const x of [...r.observations,...r.suggestions])if(typeof x.text!=="string"||!Array.isArray(x.metric_ids)||x.metric_ids.length===0||x.metric_ids.some(id=>!ids.has(id)))throw Error("결과 미확인");
  if(r.suggestions.some(x=>!screens.has(x.screen_id)))throw Error("결과 미확인");
 }else if(job.result!==null)throw Error("결과 미확인");
 return job;
}
/** Content only: mount inside the existing feedback side panel. Opening performs GET only. */
export default function AnalysisFeedbackContent(props:Props){return <Content key={`${props.owner}:${props.from}:${props.to}`} {...props}/>;}
function Content({from,to,onNavigate,includeAccessEvidence=false,basicMetrics,automaticNoticeVersion,readyForAutomatic,statisticsMetrics}:Props){
 const [job,setJob]=useState<Job|null>(null),[previous,setPrevious]=useState<Job|null>(null),[error,setError]=useState(""),[consentError,setConsentError]=useState(""),[busy,setBusy]=useState(false),[reload,setReload]=useState(0);
 const life=useRef(false),generation=useRef(0),intent=useRef<string|null>(null),inflight=useRef(false);
 const [historyReady,setHistoryReady]=useState(false);
 const automaticallySubmitted=useRef(false);
 const [consent,setConsent]=useState<{accepted:boolean;notice_version:string|null;provider_configured:boolean}|null>(null);
 useEffect(()=>{life.current=true;setConsent(null);setConsentError("");setHistoryReady(false);const g=++generation.current,abort=new AbortController();const current=()=>life.current&&generation.current===g;
  const failure=(e:unknown,kind:"consent"|"result"="result")=>{if(!current())return;if(kind==="consent")setConsentError(message(e));else setError(message(e));if(e instanceof ApiError&&e.status===401){generation.current++;abort.abort();setConsent(null);setJob(null);setPrevious(null);window.dispatchEvent(new Event("focurve:authentication-expired"));}};
  void request<typeof consent>("/analysis-consent","GET",undefined,{signal:abort.signal}).then(c=>{if(current()){if(!c||typeof c.accepted!=="boolean"||typeof c.provider_configured!=="boolean"||!(c.notice_version===null||typeof c.notice_version==="string"&&c.notice_version.length>0&&c.notice_version.length<=40)||c.accepted&&c.notice_version===null)throw Error("동의 상태 미확인");setConsent(c);}}).catch(e=>failure(e,"consent"));
  void request<{items:Job[]}>("/analysis-jobs?"+new URLSearchParams({from_date:from,to_date:to}),"GET",undefined,{signal:abort.signal}).then(list=>{if(!current())return;if(!list||!Array.isArray(list.items))throw Error("결과 미확인");const rows=list.items.map(valid);if(rows.some(j=>j.from_date!==from||j.to_date!==to))throw Error("기간 불일치");setPrevious(old=>rows.find(j=>j.status==="SUCCEEDED")??old);setJob(rows[0]??null);setError("");setHistoryReady(true);}).catch(failure);
  return()=>{life.current=false;generation.current++;abort.abort();};
 },[from,to,reload]);
 useEffect(()=>{
  if(!job||!["QUEUED","RUNNING"].includes(job.status))return;
  const id=job.job_id,g=generation.current,abort=new AbortController(),deadline=performance.now()+65000;let disposed=false,timer:ReturnType<typeof setTimeout>;
  const current=()=>!disposed&&life.current&&generation.current===g;
  const poll=async()=>{
   if(!current())return;if(performance.now()>=deadline){setError("생성 결과가 아직 미확인입니다. 기존 결과를 유지하며 재조회할 수 있습니다.");return;}
   try{const next=valid(await request<Job>("/analysis-jobs/"+encodeURIComponent(id),"GET",undefined,{signal:abort.signal}));if(!current())return;if(next.job_id!==id||next.from_date!==from||next.to_date!==to)throw Error("작업·기간 불일치");setJob(next);if(next.status==="SUCCEEDED")setPrevious(next);else if(["QUEUED","RUNNING"].includes(next.status))timer=setTimeout(()=>void poll(),1000);}
   catch(e){if(!current())return;setError(message(e));if(e instanceof ApiError&&e.status===401){generation.current++;setConsent(null);setJob(null);setPrevious(null);window.dispatchEvent(new Event("focurve:authentication-expired"));}}
  };
  timer=setTimeout(()=>void poll(),1000);return()=>{disposed=true;clearTimeout(timer);abort.abort();};
 },[job?.job_id,job?.status,from,to,reload]);
 async function generate(){
  if(!consent?.accepted||!consent.notice_version||!consent.provider_configured||inflight.current)return;
  inflight.current=true;setBusy(true);setError("");const g=++generation.current;
  try{const next=valid(await request<Job>("/analysis-jobs","POST",{from_date:from,to_date:to,consent_version:consent.notice_version},{key:intent.current??=crypto.randomUUID()}));if(!life.current||generation.current!==g)return;if(next.from_date!==from||next.to_date!==to)throw Error("기간 불일치");setJob(next);if(next.status==="SUCCEEDED")setPrevious(next);intent.current=null;}
  catch(e){if(!life.current||generation.current!==g)return;setError(message(e));if(e instanceof ApiError&&e.status===401){generation.current++;setConsent(null);setJob(null);setPrevious(null);window.dispatchEvent(new Event("focurve:authentication-expired"));}if(e instanceof ApiError&&[403,409,422].includes(e.status))intent.current=null;}
  finally{inflight.current=false;if(life.current)setBusy(false);}
 }
 useEffect(()=>{
  if(!automaticNoticeVersion||!readyForAutomatic||!historyReady||job||!consent?.accepted||
     !consent.provider_configured||consent.notice_version!==automaticNoticeVersion||automaticallySubmitted.current)return;
  automaticallySubmitted.current=true;
  void generate();
 });
 const shown=job?.status==="SUCCEEDED"?job:previous;
 const [accessEvidence,setAccessEvidence]=useState<AccessEvidence|null>(null);
 const resultId=shown?.job_id;
 useEffect(()=>{
  if(!includeAccessEvidence||!resultId)return;
  const abort=new AbortController();
  setAccessEvidence(null);
  void allPages<Access>("/access-events?"+analysisRange(from,to)+"&limit=100",abort.signal)
   .then(rows=>{if(!abort.signal.aborted)setAccessEvidence(countRecordedAccess(rows));})
   .catch(()=>{});
  return ()=>abort.abort();
 },[from,to,resultId,includeAccessEvidence]);
 const {observations:insight,highlightCount}=shown?readableInsight(shown,accessEvidence):{observations:[],highlightCount:1};
 const dashboard=basicMetrics!==undefined;
 const basic=dashboard&&!shown?basicInsight(basicMetrics??null):null;
 const recurring=accessEvidence?.leader&&accessEvidence.leadingCount>=2?accessEvidence.leader:null;
 const relatedLinks=[["SETTING-01","설정 살펴보기"],["LOG-01","최근 접근 기록 확인하기"],["ANALYSIS-01","상세 분석 보기"]].map(([id,label])=><button key={id} onClick={()=>onNavigate(id)}>{label}</button>);
 const nextStep=recurring
  ?{text:`다음 집중에서는 ${recurring} 제한을 시도하고, 종료 후 반복 접근 횟수를 비교해 보세요.`,screen:"SITE-01",label:"사이트 관리 열기"}
  :accessEvidence?.unknown
   ?{text:"다음 집중이 끝나면 접근 기록에서 같은 사이트를 여러 번 열었는지 먼저 확인해 보세요.",screen:"LOG-01",label:"접근 기록 열기"}
   :{text:"다음 집중에서도 같은 목표를 설정하고, 종료 후 집중시간과 접근 횟수를 비교해 보세요.",screen:"ANALYSIS-01",label:"통계 열기"};
 if(automaticNoticeVersion){
  const generating=busy||job?.status==="QUEUED"||job?.status==="RUNNING";
  const hasActivity=statisticsMetrics&&[statisticsMetrics.active_duration_ms,statisticsMetrics.total_access,statisticsMetrics.repeat_access,statisticsMetrics.blocked_access].some(value=>(value??0)>0);
  const fallback=hasActivity?basicInsight(statisticsMetrics):null;
  return <section className="analysis-feedback-content" aria-label="집중 피드백 내용">
   {insight.length>0?<div className="feedback-insight">
    <small>AI 피드백</small>
    <h5>{insight[0]}</h5>
    {insight.slice(1).map((text,index)=><p key={index}>{text}</p>)}
    {shown?.result?.suggestions.map((suggestion,index)=><p key={index}>{suggestion.text}</p>)}
   </div>:fallback?<div className="feedback-insight">
    <small>기록 기반 피드백</small><h5>{fallback.headline}</h5><p>{fallback.text}</p>
   </div>:<p>{statisticsMetrics===undefined?"집중 기록을 불러오는 중이에요.":statisticsMetrics===null?"이 기간의 집중 기록을 확인하지 못했어요.":"이 기간에는 아직 피드백에 쓸 활동 기록이 없어요."}</p>}
   {generating&&<p role="status">AI 피드백을 만들고 있어요.</p>}
  </section>;
 }
 return <section className="analysis-feedback-content" aria-label="집중 피드백 내용">{insight.length>0&&<div className="feedback-insight"><h5>{insight[0]}</h5>{insight.slice(1,highlightCount).map(text=><p key={text}>{text}</p>)}<small>피드백은 제안만 제공하며 설정은 직접 변경할 수 있어요.</small></div>}
  {basic&&<div className="feedback-insight">
   <small>기본 집중 피드백</small>
   <h5>{basic.headline}</h5>
   <p>{basic.text}</p>
   <button type="button" onClick={()=>onNavigate(basic.screen)}>{basic.label}</button>
  </div>}
  {!dashboard&&consent?.accepted===false&&<div className="analysis-feedback-actions">
   <h5>AI 분석 동의가 필요해요</h5>
   <p>설정의 ‘AI 분석 동의’에서 전송 항목을 확인할 수 있어요.</p>
   <button type="button" onClick={()=>onNavigate("ANALYSIS-CONSENT")}>동의 설정 열기</button>
  </div>}
  {insight.length>0&&<nav className="analysis-feedback-actions" aria-label="피드백 관련 화면"><p>다음 집중을 위한 제안</p>{includeAccessEvidence&&insight.length>0
   ?<><p>{nextStep.text}</p><button onClick={()=>onNavigate(nextStep.screen)}>{nextStep.label}</button></>
   :relatedLinks}</nav>}
  {!dashboard&&<div className="analysis-feedback-actions">
  <button type="button" className="primary" disabled={busy||job?.status==="QUEUED"||job?.status==="RUNNING"||!consent?.accepted||!consent.provider_configured} onClick={()=>void generate()}>새 피드백 생성</button>
  {(busy||job?.status==="QUEUED"||job?.status==="RUNNING")&&<p role="status">피드백 생성 중 — 기존 결과를 유지합니다.</p>}
  {job?.status==="INSUFFICIENT_DATA"&&<p>완료 세션 3개·확인된 집중 시간 30분 이상이 필요합니다.</p>}
  {job?.status==="FAILED"&&<p role="alert">피드백 생성 실패 — 기존 결과를 유지합니다.</p>}
  </div>}
  {!dashboard&&<details className="feedback-management" open={!shown?.result}><summary>분석 정보 · 다시 조회</summary>
  <p>{from} ~ {to}</p>
  {insight.slice(highlightCount).map(text=><p key={text}>{text}</p>)}
  {shown?.result?.observations.filter(o=>o.metric_ids.length>1).map(o=><p key={o.text}>{o.text.replace(/^\d{4}-\d{2}-\d{2} ~ \d{4}-\d{2}-\d{2} · /,"")}</p>)}
  {shown?.result?.limitations.map((text,i)=><p key={i}>{text}</p>)}
  {!consent?<p>{consentError?"동의 상태 미확인":"동의 상태 확인 중"}</p>:!consent.accepted?<p>분석 전 별도 전송 동의가 필요합니다.</p>:!consent.provider_configured?<p>제공자 연결·고지·전송 승인 대기</p>:null}
  {(consentError||error)&&<p role="alert">{consentError||error}</p>}
  {includeAccessEvidence&&insight.length>0&&<div>{relatedLinks}</div>}
  <button disabled={busy} onClick={()=>setReload(x=>x+1)}>결과 재조회</button>
</details>}
 </section>;
}
function message(e:unknown){if(e instanceof ApiError){if(e.status===401)return "인증이 만료됐습니다.";if(e.code==="CONSENT_REQUIRED")return "전송 동의가 필요합니다.";if(e.code==="INSUFFICIENT_DATA")return "분석 자료가 부족합니다.";if(e.code==="PROVIDER_UNAVAILABLE"||e.code==="PROVIDER_FAILED")return "AI 제공자를 사용할 수 없습니다. 기존 결과를 유지합니다.";}return "결과를 확인하지 못했습니다. 기존 결과를 유지합니다.";}
