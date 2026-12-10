import { useEffect, useRef, useState, useId } from "react";
import "./records-current.css";
import "./record-detail.css";
import RecordFilterDialog from "./RecordFilterDialog";
import RecordSessions from "./RecordSessions";
import { ApiError, UiError, message, request, notifyAuthenticationExpired} from "./api";
import { selectSitePolicy } from "./sitePolicy";
import { allPages, clockTime, dateTime, DateFields, label, resultClass, resultLabel,blockingReasonLabel, seoulDay, SiteMark, targetName, useWork, type Access, type Page, type Session } from "./FocusShared";

type RecordProps={initialKind?:"access"|"sessions";initialHost:string;initialRange:{from:string;to:string};initialSession?:string;settings:()=>void;back?:()=>void};
export default function BehaviorRecords(props:RecordProps){
 const [kind,setKind]=useState<"access"|"sessions">(props.initialKind??"access");
 return <div className={"records-current"+(kind==="sessions"?" records-sessions-current":"")}><header className="records-heading"><h3>행동 기록</h3><p>사이트 접근과 집중 세션 기록을 확인하세요.</p></header><nav className="records-kind" aria-label="기록 종류"><button type="button" aria-pressed={kind==="access"} onClick={()=>setKind("access")}>사이트 접근 기록</button><button type="button" aria-pressed={kind==="sessions"} onClick={()=>setKind("sessions")}>집중 세션 기록</button></nav>{props.back&&<button type="button" className="text-button records-session-back" onClick={props.back}>이전 화면으로</button>}{kind==="access"?<AccessRecords {...props}/>:<RecordSessions/>}</div>;
}
function recordSitePolicy(event: Access) {
  const historical=event.snapshot ?? event.policy;
  return event.matched_policy_host!==undefined ? historical?.sites?.find(site=>site.canonical_host===event.matched_policy_host) : selectSitePolicy(historical?.sites ?? [],event.target_host);
}

function accessOutcome(event: Access) {
  const site=recordSitePolicy(event);
  const reasons=event.blocked_reasons??(event.reason?[event.reason]:[]);
  const timing=site?.block_timing;
  const result=resultLabel(event);
  if(event.event_type!=="BLOCKED_SITE_ACCESS"||site?.access_policy!=="BLOCK"||(reasons.length&&!reasons.includes("USER_SITE")))return result;
  if(timing==="ALWAYS")return result+" · 상시 적용";
  if(timing==="FOCUS")return result+" · 집중 세션";
  return result;
}

function showAccessQuality(quality:string){
  return !["CONFIRMED","COMPLETE","PARTIAL"].includes(quality);
}

function accessRepeatLabel(item:Access){
  if(item.session_id===null)return "해당 없음";
  if(item.is_repeat===true)return item.target_access_index==null?"반복":`반복 · ${item.target_access_index}번째`;
  return item.is_repeat===false?"처음":"미확인";
}

function RecordAccessResult({item}:{item:Access}) {
  const purpose=recordSitePolicy(item)?.purpose ?? item.purpose;
  const recorded=item.event_type==="RECORDED_ACCESS";
  const result=recorded?"허용":accessOutcome(item);
  return <span className={`policy-badge ${resultClass(item)}`}><span>{(purpose==="FOCUS"||purpose==="DISTRACTION"||purpose==="GENERAL")&&<><span className="record-result-purpose" data-purpose={purpose}>{label(purpose)}</span></>}<span className="record-result-outcome">{(purpose==="FOCUS"||purpose==="DISTRACTION"||purpose==="GENERAL")&&" · "}{result}</span></span></span>;
}
function mergeAccessRecords(latest:Access[], retained:Access[]) {
  const unique = new Map(retained.map(item => [item.event_id,item]));
  for(const item of latest) unique.set(item.event_id,item);
  return [...unique.values()].sort((left,right) => Date.parse(right.occurred_at) - Date.parse(left.occurred_at));
}

export function AccessRecords({initialHost,initialRange,initialSession="",initialRepeat=false,settings,embedded=false,refreshEpoch=0,onRefresh}:{initialHost:string;initialRange:{from:string;to:string};initialSession?:string;initialRepeat?:boolean;settings:()=>void;embedded?:boolean;refreshEpoch?:number;onRefresh?:()=>void}) {
  const work=useWork();const [items,setItems]=useState<Access[]>([]),[cursor,setCursor]=useState<string|null>(null),[loaded,setLoaded]=useState(false);
  const [from,setFrom]=useState(initialRange.from),[to,setTo]=useState(initialRange.to),[host,setHost]=useState(initialHost),[sessionId,setSessionId]=useState(initialSession),[eventType,setEventType]=useState("");
  const [repeat,setRepeat]=useState(initialRepeat),[sessions,setSessions]=useState<Session[]>([]),[detail,setDetail]=useState<Access|null>(null),[applied,setApplied]=useState("");
  const [quality,setQuality]=useState<string>(""),[dateOpen,setDateOpen]=useState(false),[advanced,setAdvanced]=useState(false);
  const queryKey=JSON.stringify({from,to,host,sessionId,eventType}); const dirty=loaded&&queryKey!==applied;
  const [auxiliaryQuery,setAuxiliaryQuery]=useState<{from:string;to:string}|null>(null);
  const auxiliaryOwner=useRef<typeof auxiliaryQuery>(null);
  const [qualityPending,setQualityPending]=useState(false),[auxiliaryErrors,setAuxiliaryErrors]=useState({quality:"",sessions:""});
  const [queryFailed,setQueryFailed]=useState(false),[pageFailed,setPageFailed]=useState(false);
  const tableScroll=useRef<HTMLDivElement>(null),pageEnd=useRef<HTMLDivElement>(null);
  const primaryGeneration=useRef(0),primaryAbort=useRef<AbortController|null>(null);
  const entryGeneration=useRef(0),entryAbort=useRef<AbortController|null>(null);
  async function openDetail(item:Access){
    const generation=++entryGeneration.current,abort=new AbortController();entryAbort.current?.abort();entryAbort.current=abort;
    const current=()=>generation===entryGeneration.current&&!abort.signal.aborted;
    try{const event=await request<Access>("/access-events/"+item.event_id,"GET",undefined,{signal:abort.signal});if(current())setDetail(event);}
    catch(error){if(current())throw error;}finally{if(entryAbort.current===abort)entryAbort.current=null;}
  }
  const seenRefreshEpoch=useRef(refreshEpoch),expandedPage=useRef(false);
  const [readingAccess,setReadingAccess]=useState(false);
  async function load(next:string|null=null,background=false,repeatOnly=repeat){
    if(!background){setQueryFailed(false);setPageFailed(false);}
    const generation=++primaryGeneration.current,abort=new AbortController();primaryAbort.current?.abort();primaryAbort.current=abort;
    setReadingAccess(true);
    const current=()=>generation===primaryGeneration.current&&!abort.signal.aborted;
    const params=new URLSearchParams({...(from?{from_date:from}:{}),...(to?{to_date:to}:{}),...(host?{host}:{}),...(sessionId?{session_id:sessionId}:{}),...(eventType?{event_type:eventType}:{}),...(next?{cursor:next}:{})});
    try{
      const path="/access-events?"+params;
      const page=repeatOnly&&!next
        ? {items:await allPages<Access>(path,abort.signal),next_cursor:null}
        : await request<Page<Access>>(path,"GET",undefined,{signal:abort.signal});
      if(!current())return;
      if(!page||!Array.isArray(page.items)||next&&page.next_cursor===next)
        throw new UiError("접근 기록 응답을 확인하지 못했습니다.");
      if(background&&expandedPage.current&&page.next_cursor!==null&&page.items.length) {
        const previouslyLoaded = new Set(items.map(item => item.event_id));
        if(!page.items.some(item => previouslyLoaded.has(item.event_id))) {
          // The entire first page is new. Rebase the cursor so no intervening pages are skipped.
          setCursor(page.next_cursor);
        }
        setItems(old=>mergeAccessRecords(page.items,old));
      } else {
        expandedPage.current=Boolean(next);
        setItems(old=>next?mergeAccessRecords(page.items,old):page.items);
        setCursor(page.next_cursor);
      }
      setApplied(queryKey);setLoaded(true);
      if(!next&&!background){setDetail(null);setQuality("UNKNOWN");setQualityPending(true);setSessions([]);setAuxiliaryErrors({quality:"",sessions:""});const query={from,to};auxiliaryOwner.current=query;setAuxiliaryQuery(query);}
    }catch(error){if(!current())return;if(next)setPageFailed(true);else if(!background)setQueryFailed(true);throw error;}finally{
      if(primaryAbort.current===abort){primaryAbort.current=null;setReadingAccess(false);}
    }
  }
  useEffect(()=>{
    if(!auxiliaryQuery)return;let disposed=false,authenticationExpired=false;const abort=new AbortController();
    const current=()=>!disposed&&!abort.signal.aborted&&auxiliaryOwner.current===auxiliaryQuery;
    const range=new URLSearchParams({...(auxiliaryQuery.from?{from_date:auxiliaryQuery.from}:{}),...(auxiliaryQuery.to?{to_date:auxiliaryQuery.to}:{})});
    function failed(field:"quality"|"sessions",error:unknown){
      if(!current())return;
      if(field==="quality")setQuality("UNKNOWN");else setSessions([]);
      setAuxiliaryErrors(old=>({...old,[field]:message(error)}));
      if(error instanceof ApiError&&error.status===401&&!authenticationExpired){authenticationExpired=true;notifyAuthenticationExpired();}
    }
    // Auxiliary reads never own the record list or its interaction lock.
    void request<{quality:string}>("/statistics/summary?"+range,"GET",undefined,{signal:abort.signal})
      .then(stats=>{if(current())setQuality(stats.quality);}).catch(error=>failed("quality",error)).finally(()=>{if(current())setQualityPending(false);});
    void allPages<Session>("/sessions?"+range,abort.signal)
      .then(rows=>{if(current())setSessions(rows);}).catch(error=>failed("sessions",error));
    return()=>{disposed=true;abort.abort();};
  },[auxiliaryQuery]);
  useEffect(()=>{
    let disposed=false;
    void Promise.resolve().then(()=>{if(!disposed)void work.run(()=>load());});
    return()=>{disposed=true;++primaryGeneration.current;primaryAbort.current?.abort();primaryAbort.current=null;++entryGeneration.current;entryAbort.current?.abort();};
  },[]);
  useEffect(()=>{
    if(seenRefreshEpoch.current===refreshEpoch||!loaded||dirty||work.busy||readingAccess||
       primaryAbort.current||detail||dateOpen||advanced)return;
    seenRefreshEpoch.current=refreshEpoch;
    void load(null,true).catch(error=>{
      if(error instanceof ApiError&&error.status===401)
        notifyAuthenticationExpired();
    });
  },[refreshEpoch,loaded,dirty,work.busy,readingAccess,detail,dateOpen,advanced]);
  useEffect(()=>{
    if(!cursor||dirty||work.busy||queryFailed||pageFailed||!tableScroll.current||!pageEnd.current||typeof IntersectionObserver==="undefined")return;
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting))void work.run(()=>load(cursor));
    },{root:tableScroll.current,rootMargin:"0px 0px 24px 0px"});
    observer.observe(pageEnd.current);
    return()=>observer.disconnect();
  },[cursor,dirty,work.busy,pageFailed,queryFailed]);
  const restoreAllSites=useRef(false);
  function changeHost(value:string){
    restoreAllSites.current=embedded&&host!==""&&value==="";
    setHost(value);
  }
  useEffect(()=>{
    if(!restoreAllSites.current||work.busy)return;
    restoreAllSites.current=false;
    void work.run(()=>load());
  },[host,work.busy]);
  const visible=repeat?items.filter(i=>i.is_repeat):items;
  const closeDetail=()=>{const id=detail?.event_id;setDetail(null);work.setError("");requestAnimationFrame(()=>{const button=[...document.querySelectorAll<HTMLButtonElement>("[data-record-event]")].find(x=>x.dataset.recordEvent===id);button?.focus();});};
  return <>{detail&&<RecordDetail event={detail} back={closeDetail} settings={settings}/>}<section hidden={!!detail} className="page behavior-records">
    <section className="focus-card access-list"><form className="record-filters" onSubmit={e=>{e.preventDefault();void work.run(async()=>{await load();onRefresh?.();});}}>
      <div className="filter-line">{!embedded&&<button type="button" aria-expanded={dateOpen} onClick={()=>setDateOpen(!dateOpen)}>{from||to?`${from||"최근 7일"} – ${to||"오늘"}`:"최근 7일"}</button>}<RecordHostInput value={host} onChange={changeHost} hosts={items.map(item=>item.target_host)}/>{embedded&&repeat&&<button type="button" disabled={work.busy} onClick={()=>void work.run(async()=>{await load(null,false,false);setRepeat(false);})}>전체 기록 보기</button>}{!embedded&&<button type="button" aria-expanded={advanced} onClick={()=>{setDateOpen(false);setAdvanced(true);}}>상세 검색</button>}<button className="primary" disabled={work.busy}>조회</button></div>

      {!embedded&&dateOpen&&<div className="date-popover"><DateFields from={from} to={to} onFrom={setFrom} onTo={setTo}/><button type="button" onClick={()=>{const day=seoulDay();setFrom(day);setTo(day);}}>오늘</button><button type="button" onClick={()=>{setFrom("");setTo("");}}>최근 7일</button></div>}

      {(qualityPending||quality&&quality!=="NOT_COLLECTED"&&showAccessQuality(quality))&&<small className="record-short-quality" title="선택한 기간의 접근 기록 수집 범위">{qualityPending?"수집 확인 중":label(quality)}</small>}
    </form>
    {advanced&&<RecordFilterDialog lockRange={embedded} from={from} to={to} host={host} sessionId={sessionId} eventType={eventType} repeat={repeat} sessions={sessions} busy={work.busy} sessionError={auxiliaryErrors.sessions} setFrom={setFrom} setTo={setTo} setHost={setHost} setSessionId={setSessionId} setEventType={setEventType} setRepeat={setRepeat} apply={()=>{setAdvanced(false);void work.run(()=>load());}} close={()=>setAdvanced(false)}/>}
    {(auxiliaryErrors.quality||auxiliaryErrors.sessions)&&<div className="record-read-warning"><p role="alert">{[auxiliaryErrors.quality?"수집 상태":"",auxiliaryErrors.sessions?"세션 필터":""].filter(Boolean).join("·")}를 확인하지 못했습니다.</p></div>}
    {work.busy&&<p role="status">기록을 확인하고 있습니다. 이전 결과와 입력을 유지합니다.</p>}{work.error&&!pageFailed&&<><p role="alert">{work.error}</p>{loaded&&queryFailed&&<p>조회에 실패해 마지막 성공 결과를 유지합니다.</p>}</>}
    {dirty&&!work.busy&&!queryFailed&&<p role="status">검색 조건이 바뀌었습니다. 아래는 이전 조회 결과입니다.</p>}
    <h4 className="sr-only">접근 목록</h4><div className="table-scroll" ref={tableScroll} role="region" aria-label="사이트 접근 목록" tabIndex={0}><table className="access-table"><caption className="sr-only">접근 목록</caption><thead><tr><th>사이트 · 대상</th><th>접근 결과</th><th>접근 시각</th><th>집중 세션</th><th>반복 접근</th>{!embedded&&<th>상세</th>}</tr></thead><tbody>{visible.map(item=><tr key={item.event_id}><td><span className="record-target"><SiteMark host={item.target_host}/><RecordTargetText item={item}/></span></td><td><RecordAccessResult item={item}/>{showAccessQuality(item.quality)&&<small>{label(item.quality)}</small>}</td><td><time title={dateTime(item.occurred_at)}>{clockTime(item.occurred_at)}</time><small>{seoulDay(new Date(item.occurred_at))}</small></td><td>{item.session_id===null?"세션 밖":sessions.some(s=>s.session_id===item.session_id)?dateTime(sessions.find(s=>s.session_id===item.session_id)!.started_at):"—"}</td><td><span className={item.is_repeat?"repeat-state":"first-state"} title={item.session_id===null?"반복 접근은 같은 집중 세션 안에서 집계합니다.":undefined}>{accessRepeatLabel(item)}</span></td>{!embedded&&<td><button type="button" className="record-detail-link" data-record-event={item.event_id} aria-label={`${targetName(item)} ${clockTime(item.occurred_at)} 상세`} onClick={()=>{void work.run(()=>openDetail(item));}}>상세 보기</button></td>}</tr>)}</tbody></table>{cursor&&<div className="access-page-end" ref={pageEnd}>
      {pageFailed&&!dirty&&<p className="access-page-error" role="alert">
        {work.error} <button type="button" disabled={work.busy} onClick={()=>{void work.run(()=>load(cursor));}}>다시 시도</button>
      </p>}
    </div>}</div>
      {loaded&&!visible.length&&<div className="empty-state access-records-empty"><h4>조회된 접근 기록이 없습니다.</h4><p>{repeat?"불러온 기록에 반복 접근이 없습니다. 이전 기록이나 다른 조건을 확인하세요.":"기간과 검색 조건을 확인하세요. 미수집 상태는 접근 없음과 다릅니다."}</p></div>}
    </section>

  </section></>;
}
function RecordDetail({event,back,settings}:{event:Access;back:()=>void;settings:()=>void}) {
  const [extra,setExtra]=useState(false);
  const dialog=useRef<HTMLDialogElement|null>(null);
  useEffect(()=>{const node=dialog.current;if(node){if(typeof node.showModal==="function")node.showModal();else node.setAttribute("open","");}return()=>{if(node?.open&&typeof node.close==="function")node.close();};},[]);
  const work=useWork();const [related,setRelated]=useState<Access[]>([]),[session,setSession]=useState<Session|null>(null),[loaded,setLoaded]=useState(false);
  const generation=useRef(0),pending=useRef<AbortController|null>(null);
  async function load(){
    const currentGeneration=++generation.current,abort=new AbortController();pending.current?.abort();pending.current=abort;
    const current=()=>currentGeneration===generation.current&&!abort.signal.aborted;
    try{
      if(event.session_id===null){
        setSession(null);
        setRelated([]);
        setLoaded(true);
        return;
      }
      const s=await request<Session>("/sessions/"+event.session_id,"GET",undefined,{signal:abort.signal});
      if(!current())return;
      const rows=await allPages<Access>("/access-events?"+new URLSearchParams({session_id:event.session_id,host:event.target_host,from_date:s.started_at?seoulDay(new Date(s.started_at)):seoulDay(new Date(event.occurred_at)),to_date:s.ended_at?seoulDay(new Date(s.ended_at)):seoulDay()}),abort.signal);
      if(!current())return;
      setSession(s);setRelated(rows.filter(x=>x.session_id===event.session_id&&x.target_key===event.target_key).sort((a,b)=>(a.target_access_index??Infinity)-(b.target_access_index??Infinity)));setLoaded(true);
    }catch(error){if(!current())return;throw error;}finally{if(pending.current===abort)pending.current=null;}
  }
  useEffect(()=>{let disposed=false;void Promise.resolve().then(()=>{if(!disposed)void work.run(load);});return()=>{disposed=true;++generation.current;pending.current?.abort();};},[event.event_id]);
  // The deployed member read API returns the immutable policy under `snapshot`.
  // Retain compatibility with read models that return the documented UI `policy` alias.
  const site=recordSitePolicy(event);
  const repeatLabel=event.session_id===null?"해당 없음":event.is_repeat===true?"반복 접근":event.is_repeat===false?"첫 접근":"확인할 수 없음";
  const policyText=site?`${site.canonical_host} · ${label(site.access_policy)}${site.access_policy!=="BLOCK"&&site.feature_policies?.some(f=>f.enabled)?" · 내부 기능 제한 설정 있음":""}`:"당시 일치하는 사이트 정책 정보 없음";
  const additional=<section className="page record-detail">
    <div className="record-detail-columns"><section className="focus-card detail-main"><SiteMark host={event.target_host}/><h4>{targetName(event)} {event.event_type==="RECORDED_ACCESS"?"접근을 허용하고 기록했습니다":"접근이 제한되었습니다"}</h4><p className="muted">{dateTime(event.occurred_at)} · Asia/Seoul</p><dl className="detail-fields">{[["대상",event.target_host],["행동 유형",accessOutcome(event)],["차단 사유",event.event_type==="RECORDED_ACCESS"?"차단 없음":blockingReasonLabel(event)||"차단 사유 미확인"],["이 대상의 접근 순번",event.session_id===null?"해당 없음":event.target_access_index==null?"확인할 수 없음":`${event.target_access_index}번째 접근`],["반복 여부",repeatLabel],["관련 세션",event.session_id===null?"세션 밖":session?`${clockTime(session.started_at)}–${clockTime(session.ended_at)}`:"확인 중"],...(showAccessQuality(event.quality)?[["확인 상태",label(event.quality)]]:[])].map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>{event.session_id!==null&&<p className="muted">같은 세션의 같은 대상에서 첫 유효 접근 이후는 반복 접근입니다. 반복 횟수는 전체 접근에 포함되며 별도로 더하지 않습니다.</p>}</section>
    <section className="focus-card detail-policy"><h4>발생 당시 적용 정책</h4><p className="muted">현재 사이트 설정과 다를 수 있습니다.</p>{site?<><p>적용 호스트: {site.canonical_host}{event.scope==="SESSIONLESS"&&site.version!=null&&<><br/>정책 버전: {site.version}</>}<br/>분류: {label(site.purpose)}<br/>관리 방식: {label(site.access_policy)}{site.access_policy==="BLOCK"&&site.block_timing==="ALWAYS"?" · 상시 적용":site.access_policy==="BLOCK"&&site.block_timing==="FOCUS"?" · 집중 세션":""}<br/>범위: {site.include_subdomains?"하위 도메인 포함":"해당 도메인만"}<br/>내부 기능 제한: {site.access_policy==="BLOCK"?"전체 차단 우선":site.feature_policies?.some(f=>f.enabled)?"YouTube Shorts 제한":"설정 없음"}</p></>:<p>당시 일치하는 사이트 정책 정보가 없습니다. 전역 제한 사유는 위 차단 사유를 확인하세요.</p>}<button className="primary" onClick={settings}>{event.session_id===null?"현재 설정 보기":"다음 세션 설정 수정"}</button></section></div>
    {event.session_id!==null&&<section className="focus-card detail-timeline"><h4>같은 세션의 이 대상 접근</h4>{related.map(item=><div className="timeline-row" key={item.event_id}><time>{dateTime(item.occurred_at)}</time><span>{item.is_repeat===true?(item.target_access_index==null?"반복 접근":`${item.target_access_index}번째 · 반복`):item.is_repeat===false?"첫 접근":"확인할 수 없음"}</span><span>{recordSitePolicy(item)?.purpose==="DISTRACTION"?"방해 · ":""}{accessOutcome(item)}</span></div>)}{!loaded&&!work.error&&<p role="status">관련 기록을 확인하고 있습니다.</p>}{loaded&&!related.length&&<p>같은 대상의 추가 기록을 찾지 못했습니다.</p>}{work.error&&<button onClick={()=>{void work.run(load);}}>관련 기록 다시 확인</button>}</section>}
  </section>;
  return <dialog ref={dialog} className="record-detail-dialog" aria-labelledby="record-detail-title" onCancel={e=>{e.preventDefault();back();}}><div className="record-detail-primary"><h3 id="record-detail-title">행동 기록 상세</h3><div id="record-extra-content" className="record-detail-scroll">{extra?additional:<dl>{[
 ["발생 시각",`${dateTime(event.occurred_at)} · Asia/Seoul`],
 ["대상",targetName(event)===event.target_host?event.target_host:`${targetName(event)} · ${event.target_host}`],
 ["처리 · 원인",`${accessOutcome(event)} · ${event.event_type==="RECORDED_ACCESS"?"차단 없음":blockingReasonLabel(event)||"차단 사유 미확인"}`],
 ["반복 여부",event.is_repeat===null?repeatLabel:event.target_access_index!=null&&Number.isInteger(event.target_access_index)&&event.target_access_index>0?`${event.target_access_index}번째 접근 · ${event.is_repeat?`첫 접근 이후 반복 ${event.target_access_index-1}회`:"첫 접근"}`:"접근 순번 미확인"],
 ["당시 집중 · 정책",event.session_id===null?`세션 밖 · ${policyText}`:policyText]
 ].map(([name,value])=><div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>}</div><p className="record-snapshot-note">이 기록은 당시 정책 스냅샷입니다. 지금 설정을 바꿔도 과거 기록은 유지됩니다.</p>{!loaded&&!work.error&&<p role="status">관련 기록을 확인하고 있습니다.</p>}{work.error&&<p role="alert">{work.error}</p>}<div className="record-detail-actions"><button type="button" className="primary" onClick={settings}>현재 설정 보기</button><button type="button" aria-label="기록 목록으로" onClick={back} autoFocus>닫기</button><button type="button" className="record-extra-toggle" aria-expanded={extra} aria-controls="record-extra-content" onClick={()=>setExtra(!extra)}>추가 정보</button></div></div></dialog>;
}

// Display identity only; historical host and event semantics remain unchanged.
function RecordTargetText({item}:{item:Access}){
 const host=item.target_host,canonical=host.toLowerCase().replace(/^www\./,"");
 const names:Record<string,string>={"youtube.com":"YouTube","instagram.com":"Instagram","google.com":"Google","github.com":"GitHub","notion.so":"Notion","reddit.com":"Reddit","x.com":"X","wikipedia.org":"Wikipedia"};
 const matched=Object.keys(names).find(domain=>canonical===domain||canonical.endsWith("."+domain)); const title=(matched?names[matched]:undefined)??host,subtitle=item.feature_code==="YOUTUBE_SHORTS"?"Shorts":title===host?null:host;
 return <span className="record-target-copy"><span className="record-target-name">{title}</span>{subtitle&&<small className="record-target-secondary">{subtitle}</small>}</span>;
}

export function RecordHostInput({value,onChange,hosts}:{value:string;onChange:(v:string)=>void;hosts:string[]}){
 const [open,setOpen]=useState(false),[active,setActive]=useState(-1);const id=useId();const options=[...new Set(hosts)].filter(h=>h.toLowerCase().includes(value.toLowerCase())).sort().slice(0,6);
 const choose=(host:string)=>{onChange(host);setOpen(false);setActive(-1);};
 return <div className="record-host record-host-combobox" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setOpen(false);}}><input role="combobox" autoComplete="off" aria-autocomplete="list" aria-label="대상 도메인" aria-expanded={open&&options.length>0} aria-controls={id} aria-activedescendant={open&&active>=0?id+active:undefined} aria-describedby={id+"source"} value={value} placeholder="모든 사이트" onFocus={()=>{setOpen(true);setActive(-1);}} onChange={e=>{onChange(e.target.value);setOpen(true);setActive(-1);}} onKeyDown={e=>{if(e.key==="Escape"){e.preventDefault();setOpen(false);setActive(-1);}else if((e.key==="ArrowDown"||e.key==="ArrowUp")&&options.length){e.preventDefault();setOpen(true);setActive(i=>e.key==="ArrowDown"?(i+1)%options.length:(i<=0?options.length-1:i-1));}else if(e.key==="Enter"&&open&&active>=0){e.preventDefault();choose(options[active]);}}}/>{open&&options.length>0&&<ul role="listbox" id={id} aria-label="조회된 사이트">{options.map((host,i)=><li role="option" id={id+i} aria-selected={active===i} key={host} onMouseDown={e=>e.preventDefault()} onClick={()=>choose(host)}>{host}</li>)}</ul>}<span id={id+"source"} className="sr-only">현재 조회된 기록의 사이트 목록입니다. 다른 도메인도 직접 입력할 수 있습니다.</span></div>;
}
