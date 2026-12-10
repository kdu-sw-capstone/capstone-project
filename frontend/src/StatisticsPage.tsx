import {isAccessRecordsChanged} from "./accessRecordsSignal";
import HourlyAccessTrend from "./HourlyAccessTrend";
import StatisticsUsagePanel,{classifyLegacyUsage,foregroundUsageTotalMs,hourlyPurposeTotals,parseForegroundUsage,selectForegroundSites} from "./StatisticsUsagePanel";
import {allPages,type PolicySite} from "./FocusShared";
import {AccessRecords} from "./BehaviorRecords";
import RecordSessions from "./RecordSessions";
import {PURPOSES,PURPOSE_LABEL,type PurposeFilter} from "./StatisticsPurposeCharts";
import StatisticsFocusPanel,{focusTimelineRange,FocusChange} from "./StatisticsFocusPanel";
import {TimeLineChart,SiteTimeChart,StatisticsChartPicker,formatSiteDuration,validPreview,type SyntheticUsagePreview} from "./StatisticsUsageCharts";
import {monotonePath,type PlotPoint} from "./statisticsMonotoneCurve";
import StatisticsChartFrame,{chartScale,chartX,ChartPoint,MissingPoint,EmptyChartFrame} from "./StatisticsChartFrame";
import {useEffect,useId,useRef,useState} from "react";
import {ApiError,request,UiError} from "./api";
import {readExtensionInstallations} from "./extensionInstallationRead";
import {useScopedRead} from "./DashboardCharts";
import {analysisRange,parseMetrics,type Metrics} from "./behaviorMetrics";
import {parseUsage,type UsageStatistics} from "./BrowserUsageStatistics";
import {todayKst,shiftDay} from "./DashboardDatePicker";
import StatisticsRangePicker,{type StatisticsRange} from "./StatisticsRangePicker";
import "./statistics-current.css";
const hourlyChartOptions=["선 그래프","막대"] as const;
const duration=(n:number|null|undefined)=>n==null||n===0?"0시간 0분":n<60000?`${Math.floor(n/1000)}초`:`${Math.floor(n/3600000)}시간 ${Math.floor(n/60000)%60}분`;
const count=(n:number|null|undefined)=>n==null?"미확인":`${n}회`;
function useResource<T>(owner:string,range:StatisticsRange,kind:string,read:(signal:AbortSignal)=>Promise<T>,refresh=0){
 const [revoked,setRevoked]=useState<string|null>(null);
 useEffect(()=>{const expire=()=>setRevoked(owner);window.addEventListener("focurve:authentication-expired",expire);return()=>window.removeEventListener("focurve:authentication-expired",expire);},[owner]);
 const blocked=revoked===owner;
 const key=JSON.stringify([owner,range.from,range.to,kind,blocked]);
 const {view,retry}=useScopedRead(key,async signal=>{
  if(!owner||blocked)throw new UiError("계정 범위를 확인하지 못했습니다.");
  analysisRange(range.from,range.to);
  return read(signal);
 },refresh);
 const data=blocked?null:view?.data??null;
 return {data,sourceRange:range,pending:!view||view.pending,error:view?.error??"",errorCode:view?.errorCode,retained:!!view?.error&&data!==null,retry};
}
/** At most seven contiguous, complete non-overlapping query buckets; never a fabricated daily series. */
export function usageBuckets(range:StatisticsRange):StatisticsRange[]{
 analysisRange(range.from,range.to);const days=(Date.parse(range.to+"T00:00:00Z")-Date.parse(range.from+"T00:00:00Z"))/86400000+1,n=Math.min(7,days);
 return Array.from({length:n},(_,i)=>({from:shiftDay(range.from,Math.floor(i*days/n)),to:shiftDay(range.from,Math.floor((i+1)*days/n)-1)}));
}
export function HourlyBars({rows,recordedAccess=false}:{rows:Metrics[];recordedAccess?:boolean}){return <div className="statistics-count-line"><TimeLineChart hourly rows={rows.map((r,i)=>({label:String(i).padStart(2,"0")+"시",minutes:r.total_access}))} label={recordedAccess?"시간대별 접근 · 접수 기록 기준":"시간대별 접근 · 미확인 값은 선을 연결하지 않음"} unit="회" showPoints={true} recordedAccess={recordedAccess}/></div>;}

type Usage={aggregate:UsageStatistics;segments:{range:StatisticsRange;usage:UsageStatistics}[]};
export function UsageLine({rows}:{rows:Usage["segments"]}){
 const ordered=[...rows].sort((a,b)=>a.range.from.localeCompare(b.range.from));
 const invalidRange=ordered.some((r,i)=>!/^\d{4}-\d\d-\d\d$/.test(r.range.from)||!/^\d{4}-\d\d-\d\d$/.test(r.range.to)||r.range.from>r.range.to||i>0&&ordered[i-1]!.range.to>=r.range.from);
 const values=ordered.map(r=>r.usage.browser_ms===null?null:r.usage.browser_ms/60000),scale=chartScale(values,false),runs:PlotPoint[][]=[];let run:PlotPoint[]=[];
 const x=(i:number)=>chartX(i,ordered.length),y=(v:number)=>100-v/scale.max*100;
 if(invalidRange)return <EmptyChartFrame label="이용시간 차트 · 날짜 범위 미확인" message="날짜 범위를 확인하지 못했습니다." xLabels={[]}/>;
 values.forEach((v,i)=>{if(v===null){if(run.length)runs.push(run);run=[];}else run.push({x:x(i),y:y(v)});});if(run.length)runs.push(run);
 return <StatisticsChartFrame label="실제 브라우저 이용시간 추이 · 미확인 구간은 연결하지 않음" ticks={values.every(v=>v===null)?[null,null,null,null,null]:scale.ticks} xLabels={ordered.map((r,i)=>({x:x(i),label:r.range.from.slice(5).replace("-","/")}))}>
 <svg className="statistics-chart-shapes" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">{runs.map((points,i)=>points.length>1?<g key={i}><path d={monotonePath(points)+` L ${points.at(-1)!.x},100 L ${points[0]!.x},100 Z`} fill="var(--stat-line)" opacity=".1"/><path data-series="usage" d={monotonePath(points)} fill="none" stroke="var(--stat-line)" strokeWidth="2" vectorEffect="non-scaling-stroke"/></g>:null)}</svg>
 {values.map((v,i)=>v===null?<MissingPoint key={i} x={x(i)} label={`${ordered[i]!.range.from} · 미수집`}/>:<ChartPoint visibleMarker key={i} x={x(i)} y={y(v)} label={String(Number(v.toFixed(1)))} description={`${ordered[i]!.range.from} · ${Number(v.toFixed(1))}분`} zero={v===0}/>)}
 </StatisticsChartFrame>;
}

function scrollToRecordSection(section:HTMLElement|null) {
 if(!section)return;
 const body=section.closest<HTMLElement>(".workspace-body");
 if(!body||!["auto","scroll"].includes(getComputedStyle(body).overflowY)){
  section.scrollIntoView?.({block:"start"});
  return;
 }
 const inset=parseFloat(getComputedStyle(body).paddingTop)||0;
 body.scrollTop+=section.getBoundingClientRect().top-body.getBoundingClientRect().top-inset;
}

async function readBrowserUsage(r:StatisticsRange,signal:AbortSignal){if(signal.aborted)throw new DOMException("Aborted","AbortError");const value=await request<UsageStatistics>("/amvp/statistics/browser-usage?"+new URLSearchParams({scope:"ACCOUNT_TOTAL",from_date:r.from,to_date:r.to}),"GET",undefined,{signal});if(signal.aborted)throw new DOMException("Aborted","AbortError");return parseUsage(value,"ACCOUNT_TOTAL",r.from,r.to);}
async function readForegroundUsage(range:StatisticsRange,signal:AbortSignal){
  const measured=parseForegroundUsage(await request("/statistics/foreground-site-usage?"+analysisRange(range.from,range.to),"GET",undefined,{signal}),range);
  if(measured.registeredPurposes||!measured.hasSamples)return measured;
  const catalogue=await allPages<PolicySite>("/sites?limit=100",signal).catch(error=>{
   if(error instanceof ApiError&&error.status===401)throw error;
   return [];
  });
  return classifyLegacyUsage(measured,catalogue);
}
function selectedPurposeTotal(rows:ReturnType<typeof hourlyPurposeTotals>,filter:PurposeFilter){
 return rows?.reduce((total,row)=>total+(filter.includes(row.key)?row.ms:0),0)??null;
}
export default function StatisticsPage({owner,initialRange,records:externalRecords,settings,recordEntry,previewUsage}:{owner:string;initialRange?:StatisticsRange;recordEntry?:{kind:"access"|"repeats"|"sessions";host:string;session:string};records:(host:string,range:StatisticsRange)=>void;settings:()=>void;quotaSettings:()=>void;previewUsage?:(range:StatisticsRange)=>SyntheticUsagePreview}){
 const [refreshEpoch,setRefreshEpoch]=useState(0);
 const [accessRecordsEpoch,setAccessRecordsEpoch]=useState(0);
 const [tab,setTab]=useState<"usage"|"focus">(recordEntry?.kind==="sessions"?"focus":"usage"),[purposeFilter,setPurposeFilter]=useState<PurposeFilter>([...PURPOSES]);
 const [usageChart,setUsageChart]=useState(0),[accessChart,setAccessChart]=useState(0);
 const [today,setToday]=useState(todayKst);
 const [selectedRange,setSelectedRange]=useState<StatisticsRange|null>(()=>initialRange?.from&&initialRange.to?initialRange:null);
 const range=selectedRange??{from:today,to:today};
 const setRange=(next:StatisticsRange)=>setSelectedRange(next.from===today&&next.to===today?null:next);
 useEffect(()=>{
  let timer:ReturnType<typeof setTimeout>;
  const syncDay=()=>{
   clearTimeout(timer);
   const day=todayKst();
   setToday(day);
   const midnight=Date.parse(shiftDay(day,1)+"T00:00:00+09:00");
   timer=setTimeout(syncDay,Math.max(1,midnight-Date.now()));
  };
  syncDay();
  window.addEventListener("focus",syncDay);
  document.addEventListener("visibilitychange",syncDay);
  return ()=>{
   clearTimeout(timer);
   window.removeEventListener("focus",syncDay);
   document.removeEventListener("visibilitychange",syncDay);
  };
 },[]);
 const [recordSelection,setRecordSelection]=useState({host:recordEntry?.host??"",repeat:recordEntry?.kind==="repeats",revision:0});
 const recordSection=useRef<HTMLElement|null>(null);
 const [recordsRevoked,setRecordsRevoked]=useState(false);
 useEffect(()=>{setRecordsRevoked(false);const expire=()=>setRecordsRevoked(true);window.addEventListener("focurve:authentication-expired",expire);return()=>window.removeEventListener("focurve:authentication-expired",expire);},[owner]);
 const records=(host:string,sourceRange:StatisticsRange,repeat=false)=>{setTab("usage");setRecordSelection(old=>({host,repeat,revision:old.revision+1}));setRange(sourceRange);requestAnimationFrame(()=>scrollToRecordSection(recordSection.current));};
 void externalRecords;
 useEffect(()=>{
  if(!recordEntry)return;
  const frame=requestAnimationFrame(()=>scrollToRecordSection(recordSection.current));
  return ()=>cancelAnimationFrame(frame);
 },[recordEntry?.kind]);
 useEffect(()=>{
  if(!owner||range.to!==today||recordsRevoked)return;
  let scheduled:ReturnType<typeof setTimeout>|undefined;
  let ticks=0;
  let accessRecordsChanged=false;
  let accessTrendRefreshed=false;
  const refreshAccessTrend=()=>{
   if(!accessRecordsChanged)return;
   accessRecordsChanged=false;
   setAccessRecordsEpoch(value=>value+1);
  };
  const refresh=()=>{
   if(document.visibilityState!=="visible")return;
   if(accessRecordsChanged&&!accessTrendRefreshed){
    accessTrendRefreshed=true;
    refreshAccessTrend();
   }
   if(scheduled!==undefined)return;
   scheduled=setTimeout(()=>{
    scheduled=undefined;
    accessTrendRefreshed=false;
    if(document.visibilityState!=="visible")return;
    refreshAccessTrend();
    setRefreshEpoch(value=>value+1);
   },50);
  };
  const afterAccessSaved=(event:MessageEvent)=>{
   if(!isAccessRecordsChanged(event))return;
   accessRecordsChanged=true;
   refresh();
  };
  window.addEventListener("message",afterAccessSaved);
  window.addEventListener("focus",refresh);
  document.addEventListener("visibilitychange",refresh);
  const timer=setInterval(()=>{
   if(document.visibilityState!=="visible")return;
   if(tab==="usage"||++ticks%3===0)refresh();
  },5000);
  return ()=>{
   clearTimeout(scheduled);
   clearInterval(timer);
   window.removeEventListener("message",afterAccessSaved);
   window.removeEventListener("focus",refresh);
   document.removeEventListener("visibilitychange",refresh);
  };
 },[tab,owner,range.to,today,recordsRevoked]);
 const query=analysisRange(range.from,range.to);
 const summary=useResource(owner,range,"summary",async signal=>parseMetrics(await request("/statistics/summary?"+query,"GET",undefined,{signal})),refreshEpoch);
 const usage=useResource(tab==="usage"?owner:"",range,"browser-usage",signal=>readBrowserUsage(range,signal));
 const foreground=useResource(tab==="usage"?owner:"",range,"foreground-site-usage",signal=>readForegroundUsage(range,signal),refreshEpoch);
 const measuredUsage=foreground.sourceRange.from===range.from&&foreground.sourceRange.to===range.to?foreground.data:null;
 const measuredSites=measuredUsage?selectForegroundSites(measuredUsage,PURPOSES):null;
 const days=(Date.parse(range.to)-Date.parse(range.from))/86400000+1;
 const previousRange={from:shiftDay(range.from,-days),to:shiftDay(range.from,-1)};
 const comparisonOwner=tab==="usage"?owner:"";
 const previousForeground=useResource(comparisonOwner,previousRange,"foreground-comparison",signal=>readForegroundUsage(previousRange,signal));
 const previousUsage=useResource(comparisonOwner,previousRange,"usage-comparison",signal=>readBrowserUsage(previousRange,signal));
 const previousSummary=useResource(comparisonOwner,previousRange,"summary-comparison",async signal=>
  parseMetrics(await request("/statistics/summary?"+analysisRange(previousRange.from,previousRange.to),"GET",undefined,{signal})));
 const priorMeasured=previousForeground.error?null:previousForeground.data;
 const priorMeasuredTotal=foregroundUsageTotalMs(priorMeasured);
 const priorUsage=!previousUsage.retained&&previousUsage.data?.quality==="COMPLETE"?previousUsage.data.browser_ms:null;
 const priorSummary=!previousSummary.retained&&previousSummary.data?.quality==="COMPLETE"?previousSummary.data:null;
 const measuredTotal=foregroundUsageTotalMs(measuredUsage);
 const legacyUsage=usage.sourceRange.from===range.from&&usage.sourceRange.to===range.to?usage.data:null;
 const usageTotal=measuredTotal??legacyUsage?.browser_ms??null;
 const missingUsageBinding=usageTotal===null&&usage.errorCode==="HTTP 404 · RESOURCE_NOT_FOUND";
 const usageInstallations=useResource(missingUsageBinding?owner:"",range,"usage-installations",
  signal=>readExtensionInstallations(owner,0,signal));
 const usageNeedsConnection=missingUsageBinding&&Array.isArray(usageInstallations.data)&&usageInstallations.data.length===0;
 const currentUsage=measuredTotal===null&&!usage.retained&&legacyUsage?.quality==="COMPLETE"?legacyUsage.browser_ms:null;
 const currentSummary=!summary.retained&&summary.data?.quality==="COMPLETE"?summary.data:null;
 const isToday=range.from===today&&range.to===today;
 const lastElapsedHour=isToday?new Date(Date.now()+9*3600000).getUTCHours():undefined;
 const suppliedPreview=previewUsage?.(range);
 
 const preview=validPreview(suppliedPreview,owner,range.from,range.to)?suppliedPreview:null;
 const hourlyTotal=selectedPurposeTotal(hourlyPurposeTotals(measuredUsage,preview),purposeFilter);
 const priorHourlyTotal=preview?null:selectedPurposeTotal(hourlyPurposeTotals(priorMeasured),purposeFilter);
 const siteRows=preview?.sites??measuredSites?.rows??[];
 const siteUsageObserved=!preview&&!!measuredUsage?.hasSamples;
 const siteUsageUncollected=!preview&&!siteUsageObserved;
 const selectedPurpose=purposeFilter.length===PURPOSES.length?"all":purposeFilter.length===1?purposeFilter[0]:"custom";
 const m=summary.data;
 const usageUnavailable=Boolean(usage.error&&foreground.error&&usageTotal===null);
 const usageLabel=usageNeedsConnection?"Chrome 연결 필요":usageUnavailable?"조회 실패":usage.pending&&!usage.data||foreground.pending&&!foreground.data?"조회 중":"미수집";
 const partialUsage=measuredTotal!==null||legacyUsage?.quality==="PARTIAL";
 const measuredDays=measuredTotal===null?null:measuredUsage?.recordedDayCount??null;
 const recordedAverageTotal=measuredDays?measuredTotal:
  days===1&&legacyUsage?.quality==="PARTIAL"?legacyUsage.browser_ms:null;
 const recordedAverageDays=recordedAverageTotal===null?null:measuredDays??1;
 const averageDays=recordedAverageDays??days;
 const average=recordedAverageDays&&recordedAverageTotal!==null?Math.floor(recordedAverageTotal/recordedAverageDays)
  :currentUsage===null||!Number.isInteger(days)||days<1?null:Math.floor(currentUsage/days);
 const comparableUsage=measuredTotal===null?currentUsage:foreground.error?null:measuredTotal;
 const priorComparableUsage=measuredTotal===null?priorUsage:priorMeasuredTotal;
 const priorAverage=measuredTotal===null
  ?priorUsage===null?null:Math.floor(priorUsage/days)
  :priorMeasuredTotal===null||!priorMeasured?.recordedDayCount?null:Math.floor(priorMeasuredTotal/priorMeasured.recordedDayCount);
 return <section className="page statistics-current" aria-label={isToday?"오늘 통계":undefined} data-figma-node="2626:8951"><header className="statistics-current-heading"><div><h3>통계 분석</h3></div></header><div className="statistics-primary-tabs" role="tablist" aria-label="통계 종류"><button type="button" role="tab" id="statistics-usage-tab" aria-selected={tab==="usage"} aria-controls="statistics-tab-content" onClick={()=>setTab("usage")}>이용 통계</button><button type="button" role="tab" id="statistics-focus-tab" aria-selected={tab==="focus"} aria-controls="statistics-tab-content" onClick={()=>setTab("focus")}>집중 통계</button></div><div className="statistics-period"><StatisticsRangePicker value={range} onChange={setRange} today={today}/>
  {tab==="usage"&&<select className="statistics-purpose-picker" aria-label="이용 통계 목적 분류" value={selectedPurpose} onChange={event=>{
   const value=event.currentTarget.value;
   setPurposeFilter(value==="all"?PURPOSES:PURPOSES.filter(purpose=>purpose===value));
  }}>
   <option value="all">전체 목적</option>
   {PURPOSES.map(purpose=><option key={purpose} value={purpose}>{PURPOSE_LABEL[purpose]}</option>)}
   {selectedPurpose==="custom"&&<option value="custom" disabled>{purposeFilter.length?purposeFilter.map(purpose=>PURPOSE_LABEL[purpose]).join(" · "):"선택한 목적 없음"}</option>}
  </select>}
 </div>
 <div id="statistics-tab-content" role="tabpanel" aria-labelledby={tab==="usage"?"statistics-usage-tab":"statistics-focus-tab"}>
 {tab==="focus"&&summary.error&&!recordsRevoked&&<p role="alert">집중 집계를 불러오지 못했습니다. <code>{summary.errorCode}</code> <button type="button" onClick={summary.retry}>다시 조회</button></p>}{tab==="focus"?<StatisticsFocusPanel goalNames={preview?.sessionGoalNames} key={owner} owner={owner} range={range} metrics={m} metricsRange={summary.sourceRange} refreshEpoch={refreshEpoch} onRangeChange={setRange}/>:<>

 <section className="statistics-overview"><div className="statistics-metrics"><article><h4 className="statistics-icon-heading"><img src="/assets/figma-dashboard/daily.svg" alt=""/>{isToday?"오늘 이용시간":"기간 이용시간"}</h4><strong>{usageTotal===null?usageLabel:measuredTotal!==null?formatSiteDuration(measuredTotal/60000):duration(usageTotal)}</strong><FocusChange current={comparableUsage} previous={priorComparableUsage}/></article><article className="statistics-average" aria-label="하루 평균 이용시간"><h4 className="statistics-icon-heading"><img src="/assets/figma-dashboard/daily.svg" alt=""/>하루 평균</h4><strong>{average===null?partialUsage?"계산 불가":usageLabel:average===0?"0초":recordedAverageDays?formatSiteDuration(average/60000):duration(average)}</strong><FocusChange current={comparableUsage===null||measuredTotal!==null&&!measuredDays?null:average} previous={priorAverage}/>{average!==null&&<small>{recordedAverageDays?"이용시간이 기록된 ":""}{averageDays}일 기준</small>}{average===null&&partialUsage&&<small>평균 계산에 필요한 기록이 부족해요.</small>}</article><article aria-label="이용 목적 이용시간">
   <h4 className="statistics-icon-heading"><img src="/assets/figma-dashboard/daily.svg" alt=""/>이용 목적 이용시간</h4>
   <strong>{hourlyTotal===null?"미수집":formatSiteDuration(hourlyTotal/60000)}</strong>
   <FocusChange current={foreground.error?null:hourlyTotal} previous={priorHourlyTotal}/>
   <small>{preview?"예시 데이터":"등록 사이트 체류시간"}</small>
  </article><article><h4 className="statistics-icon-heading"><img src="/assets/figma-dashboard/pointer.svg" alt=""/>기록된 접근</h4><strong>{count(m?.total_access)}</strong><FocusChange current={currentSummary?.total_access} previous={priorSummary?.total_access}/></article><article><button className="statistics-metric-link" type="button" aria-label="반복 접근 관련 기록 보기" onClick={()=>records("",range,true)}><h4 className="statistics-icon-heading"><img src="/assets/figma-dashboard/repeat.svg" alt=""/>반복 접근</h4><strong>{m?.repeat_access==null?"미확인":count(m.repeat_access)}</strong><FocusChange current={currentSummary?.repeat_access} previous={priorSummary?.repeat_access}/>{m?.repeat_ratio!=null&&<small>반복 비율 {(m.repeat_ratio*100).toFixed(1)}%</small>}</button></article></div>
 <div className="statistics-summary-state">
  {summary.pending&&m===null&&<p role="status">접근·집중 집계 확인 중</p>}
  {summary.error&&!recordsRevoked&&<p role="alert">접근·집중 집계를 불러오지 못했습니다. <code>{summary.errorCode}</code> <button type="button" onClick={summary.retry}>다시 조회</button></p>}
  {!recordsRevoked&&!preview&&measuredUsage?.serverObservedMs!==undefined&&<p className="statistics-scope-note">
   <strong>서버 확인 이용시간 {measuredUsage.serverObservedMs===null?"기록 없음":formatSiteDuration(measuredUsage.serverObservedMs/60000)}</strong>
   {" · 연결된 Chrome의 전경 이용 중 서버가 연속으로 확인한 시간"}
  </p>}
  {usageNeedsConnection&&!recordsRevoked&&!preview&&<p role="status">FoCurve 확장이 설치된 Chrome에서 로그인하면 이용시간을 기록할 수 있어요. 설정에서 이 Chrome의 연결 상태를 확인해 주세요. <button type="button" onClick={()=>{usage.retry();foreground.retry();}}>다시 조회</button></p>}
   {foreground.error&&!usageNeedsConnection&&!recordsRevoked&&!preview&&<p role="alert">사이트 이용시간을 불러오지 못했습니다. <code>{foreground.errorCode}</code> <button type="button" onClick={()=>{foreground.retry();if(usage.error)usage.retry();}}>다시 조회</button></p>}
 </div>
 </section>

 <div className="statistics-main-charts statistics-usage-breakdown statistics-usage-four-cards"><StatisticsUsagePanel periodKey={range.from+":"+range.to} lastElapsedHour={lastElapsedHour} key={owner+":time"} preview={preview??undefined} observed={measuredUsage??undefined} filter={purposeFilter} onFilter={setPurposeFilter} bars={usageChart===1}
  periodControls={<StatisticsChartPicker scope="시간대별" options={hourlyChartOptions} value={usageChart} onChange={setUsageChart}/>}/><section className="statistics-hourly">
  <header><h4 className="statistics-icon-heading"><img src="/assets/figma-dashboard/hourly.svg" alt=""/>시간대별 접근 추이</h4>
   <StatisticsChartPicker scope="시간대별" options={hourlyChartOptions} value={accessChart} onChange={setAccessChart}/>
  </header>
  <HourlyAccessTrend owner={owner} from={range.from} to={range.to} refresh={refreshEpoch} accessRecordsEpoch={accessRecordsEpoch} filter={purposeFilter} onFilter={setPurposeFilter} bars={accessChart===1} fullDay lastElapsedHour={lastElapsedHour}/>
 </section>
 <StatisticsUsagePanel view="composition" key={owner+":composition"} preview={preview??undefined} observed={measuredUsage??undefined} filter={purposeFilter} onFilter={setPurposeFilter} periodControls={null}/><section><header><h4 className="statistics-icon-heading"><img src="/assets/figma-dashboard/daily.svg" alt=""/>사이트별 이용시간</h4></header><SiteTimeChart owner={owner} lastElapsedHour={lastElapsedHour} from={range.from} to={range.to} siteHours={preview?.siteHours??measuredSites?.hours} previousSites={preview?.previousSites} recordedDayCount={measuredUsage?.recordedDayCount} rows={siteRows} uncollected={siteUsageUncollected} observed={siteUsageObserved}/></section></div>

 </>}</div>
 {!recordsRevoked&&<section ref={recordSection} className={"statistics-bottom-records records-current records-embedded"+(tab==="focus"?" records-sessions-current":"")} aria-label={tab==="usage"?"사이트 접근 기록":"집중 세션 기록"} key={`${owner}:${tab}:${range.from}:${range.to}:${recordSelection.host}:${recordSelection.revision}:${recordEntry?.session??""}`}>
 {tab==="usage"?<><header><h4 className="statistics-icon-heading"><img src="/assets/figma-dashboard/recent.svg" alt=""/>사이트 접근 기록</h4><span>{range.from} ~ {range.to}</span></header><AccessRecords initialHost={recordSelection.host} initialRepeat={recordSelection.repeat} initialRange={range} initialSession={recordEntry?.session} settings={settings} refreshEpoch={refreshEpoch} onRefresh={()=>setRefreshEpoch(value=>value+1)} embedded/></>:<RecordSessions range={isToday&&!recordEntry?focusTimelineRange(range):range} owner={owner} refreshEpoch={refreshEpoch} embedded/>}
 </section>}

 </section>;
}
