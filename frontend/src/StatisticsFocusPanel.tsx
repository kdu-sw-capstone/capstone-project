import {finalizedFocusDuration} from "./finalizedFocusDuration";
import {readSessionGoal} from "./sessionGoalStorage";
import {FocusSessionGrid,FocusSessionComposition,FocusGoalBars,focusGoalRows} from "./FocusSessionGraphs";
import {useEffect,useState,useId} from "react";
import {allPages,countCompletedSessions,type Session} from "./FocusShared";
import {DailyFocusBars,FocusChartSummary,useScopedRead} from "./DashboardCharts";
import {request,UiError} from "./api";
import {analysisRange,parseMetrics,type Metrics} from "./behaviorMetrics";
import {shiftDay,todayKst} from "./DashboardDatePicker";
import type {StatisticsRange} from "./StatisticsRangePicker";
import StatisticsChartFrame,{chartX,EmptyChartFrame} from "./StatisticsChartFrame";
import DailyFocusGoal from "./DailyFocusGoal";
const minutes=(n:number|null|undefined)=>n==null?"미확인":n===0?"0시간 0분":Number((n/60000).toFixed(1))+"분";
export function focusPresetRange(kind:"day"|"week"|"month"|"year",today:string):StatisticsRange{const weekDay=new Date(today+"T00:00:00Z").getUTCDay();return {from:kind==="day"?today:kind==="week"?shiftDay(today,-((weekDay+6)%7)):kind==="month"?today.slice(0,7)+"-01":today.slice(0,4)+"-01-01",to:today};}
export {focusCalendarDays} from "./DailyFocusGoal";
export function focusTimelineRange(range:StatisticsRange):StatisticsRange{analysisRange(range.from,range.to);return {from:[range.from.slice(0,7)+"-01",shiftDay(range.to,-365)].sort().at(-1)!,to:range.to};}
const chartPeriods = [["day","일일"],["week","주간"],["month","월간"],["year","연간"]] as const;
type ChartPeriod = typeof chartPeriods[number][0];
type ChartWindow = {period:ChartPeriod;offset:number};

export function focusChartRanges(period:ChartPeriod, anchor:string, offset:number,count=15) {
 return Array.from({length:count},(_,index)=>{
  const step=index-count+1+offset*count;
  if(period==="day"){
   const day=shiftDay(anchor,step);
   const showLabel=index===0||index===Math.floor(count/2)||index===count-1;
   return {from:day,to:day,label:day,axisLabel:!showLabel?"":day===todayKst()?"오늘":Number(day.slice(5,7))+"월 "+Number(day.slice(8))+"일"};
  }
  const start=focusPresetRange(period,anchor).from;
  if(period==="week"){
   const from=shiftDay(start,step*7),to=step===0?anchor:shiftDay(from,6);
   const short=(day:string)=>Number(day.slice(5,7))+"월 "+Number(day.slice(8))+"일";
   const axisLabel=index===0||index===count-1?short(from)+"~"+(to===todayKst()?"오늘":short(to)):"";
   return {from,to,label:from+" ~ "+to,axisLabel};
  }
  const date=new Date(start+"T00:00:00Z");
  date.setUTCMonth(date.getUTCMonth()+step*(period==="year"?12:1));
  const from=date.toISOString().slice(0,10);
  date.setUTCMonth(date.getUTCMonth()+(period==="year"?12:1),0);
  const to=step===0?anchor:date.toISOString().slice(0,10);
  const showLabel=index===0||index===Math.floor(count/2)||index===count-1;
  const axisLabel=!showLabel?"":period==="year"?from.slice(0,4):from.slice(0,4)+"년 "+Number(from.slice(5,7))+"월";
  return {from,to,label:from+" ~ "+to,axisLabel};
 });
}

export default function StatisticsFocusPanel({owner,range,metrics,metricsRange,refreshEpoch=0,goalNames}:{owner:string;range:StatisticsRange;metrics:Metrics|null;metricsRange:StatisticsRange;refreshEpoch?:number;goalNames?:Readonly<Record<string,string|null>>;onRangeChange?:(range:StatisticsRange)=>void}){
 const [revoked,setRevoked]=useState<string|null>(null);
 useEffect(()=>{const stop=()=>setRevoked(owner);window.addEventListener("focurve:authentication-expired",stop);return()=>window.removeEventListener("focurve:authentication-expired",stop);},[owner]);
 const key=JSON.stringify([owner,range.from,range.to,"focus-panel",revoked===owner]),days=(Date.parse(range.to)-Date.parse(range.from))/86400000+1;
 const resource=useScopedRead(key,async signal=>{if(!owner||revoked===owner)throw new UiError("계정 범위를 확인하지 못했습니다.");const query=analysisRange(range.from,range.to),sessions=await allPages<Session>("/sessions?"+query,signal);if(signal.aborted)throw new DOMException("Aborted","AbortError");if(!Array.isArray(sessions)||sessions.some(s=>typeof s.session_id!=="string"||!Number.isFinite(s.active_duration_ms)||s.active_duration_ms<0))throw new UiError("집중 기록을 확인하지 못했습니다.");return {sessions};},refreshEpoch);
 const comparison=useScopedRead(JSON.stringify([key,"comparison"]),async signal=>{
  if(!owner||revoked===owner)throw new UiError("계정 범위를 확인하지 못했습니다.");
  const query=analysisRange(shiftDay(range.from,-days),shiftDay(range.from,-1));
  const [summary,sessions]=await Promise.all([
   request("/statistics/summary?"+query,"GET",undefined,{signal}).then(parseMetrics),
   allPages<Session>("/sessions?"+query,signal),
  ]);
  return {duration:summary.active_duration_ms,completed:countCompletedSessions(sessions)};
 });
 const previous=revoked===owner||comparison.view?.pending||comparison.view?.error?null:comparison.view?.data;
 const timelineRange=focusTimelineRange(range);
 const timeline=useScopedRead(JSON.stringify([owner,timelineRange.from,timelineRange.to,"timeline",revoked===owner]),async signal=>{
  if(!owner||revoked===owner)throw new UiError("계정 범위를 확인하지 못했습니다.");
  return allPages<Session>("/sessions?"+analysisRange(timelineRange.from,timelineRange.to),signal);
 },refreshEpoch);
 const data=revoked===owner?null:resource.view?.data;
 const completed=data?countCompletedSessions(data.sessions):null;
 const today=todayKst();
 const shown=revoked===owner||metricsRange.from!==range.from||metricsRange.to!==range.to?null:metrics;
 const average=shown?.active_duration_ms==null?null:shown.active_duration_ms/days;
 const [durationWindow,setDurationWindow]=useState<ChartWindow>({period:"day",offset:0});
 const [sessionWindow,setSessionWindow]=useState<ChartWindow>({period:"day",offset:0});
 const durationRanges=focusChartRanges(durationWindow.period,range.to,durationWindow.offset);
 const chartRanges=focusChartRanges(sessionWindow.period,range.to,sessionWindow.offset);
 const sessionChart=useScopedRead(JSON.stringify([owner,chartRanges,"completed-chart",revoked===owner]),async signal=>{
  if(!owner||revoked===owner)throw new UiError("계정 범위를 확인하지 못했습니다.");
  return Promise.all(chartRanges.map(async bin=>{
   const sessions=await allPages<Session>("/sessions?"+analysisRange(bin.from,bin.to),signal);
   return {...bin,count:countCompletedSessions(sessions)};
  }));
 },refreshEpoch);
 const sessionBins=revoked!==owner?sessionChart.view?.data:undefined;
 const chartControls=(title:string,window:ChartWindow,update:(next:ChartWindow)=>void)=><div className="statistics-chart-period-controls" role="group" aria-label={title+" 기간"}>
  <div className="statistics-focus-segments">
   {chartPeriods.map(([kind,label])=><button key={kind} type="button" aria-pressed={window.period===kind} onClick={()=>update({period:kind,offset:0})}>{label}</button>)}
  </div>
  <div className="statistics-chart-period-arrows">
   <button type="button" aria-label={title+" 이전 기간"} onClick={()=>update({...window,offset:window.offset-1})}><span className="statistics-nav-chevron" data-direction="left" aria-hidden="true"/></button>
   <button type="button" aria-label={title+" 다음 기간"} disabled={window.offset===0} onClick={()=>update({...window,offset:window.offset+1})}><span className="statistics-nav-chevron" data-direction="right" aria-hidden="true"/></button>
  </div>
 </div>;

 const periodKey=range.from+"/"+range.to;
 const [goalChartMode,setGoalChartMode]=useState<"bar"|"donut">("bar");
 const [goalWindow,setGoalWindow]=useState<ChartWindow>({period:"day",offset:0});
 const goalRange=focusChartRanges(goalWindow.period,range.to,goalWindow.offset,1)[0];
 const usesPanelRange=goalRange.from===range.from&&goalRange.to===range.to;
 const goalRead=useScopedRead(JSON.stringify([owner,goalRange.from,goalRange.to,"goal-chart",usesPanelRange,revoked===owner]),async signal=>{
  if(usesPanelRange||!owner||revoked===owner)return null;
  return allPages<Session>("/sessions?"+analysisRange(goalRange.from,goalRange.to),signal);
 },refreshEpoch);
 const goalSessions=revoked===owner?undefined:usesPanelRange?data?.sessions:goalRead.view?.data??undefined;
 const timelineSessions=revoked===owner?undefined:timeline.view?.data??undefined;
 const knownGoalNames={...goalNames};
 if(revoked!==owner)for(const session of [...(timelineSessions??[]),...(goalSessions??[])]) {
  if(Object.hasOwn(knownGoalNames,session.session_id))continue;
  const goal=readSessionGoal(owner,session.session_id);
  if(goal!==undefined)knownGoalNames[session.session_id]=goal;
 }
 const compositionSessions=goalSessions;
 const hasGoalTime=focusGoalRows(compositionSessions,knownGoalNames).length>0;
 async function loadGoalBreakdown(from:string,to:string,signal:AbortSignal) {
  const sessions=await allPages<Session>("/sessions?"+analysisRange(from,to),signal);
  const links:{[sessionId:string]:string|null}={};
  for(const session of sessions){
   const goal=goalNames&&Object.hasOwn(goalNames,session.session_id)?goalNames[session.session_id]:readSessionGoal(owner,session.session_id);
   if(goal!==undefined)links[session.session_id]=goal;
  }
  return {parts:focusGoalRows(sessions,links),finalizedMs:finalizedFocusDuration(sessions,from,to)};
 }
 const goalChartError=revoked===owner||(usesPanelRange?resource.view?.error:goalRead.view?.error);
 const goalDateShort=(day:string)=>`${Number(day.slice(5,7))}월 ${Number(day.slice(8))}일`;
 const goalDateLabel=goalWindow.period==="year"?goalRange.from.slice(0,4)
  :goalWindow.period==="month"?`${goalRange.from.slice(0,4)}년 ${Number(goalRange.from.slice(5,7))}월`
  :goalWindow.period==="week"?`${goalDateShort(goalRange.from)}~${goalRange.to===today?"오늘":goalDateShort(goalRange.to)}`
  :goalRange.from===today?"오늘":goalDateShort(goalRange.from);
 const periodButtons=<div className="statistics-goal-chart-controls">
  <div className="statistics-focus-segments" role="group" aria-label="목표별 집중 집계 기간">
   {chartPeriods.map(([kind,text])=><button type="button" key={kind} aria-pressed={goalWindow.period===kind} onClick={()=>setGoalWindow({period:kind,offset:0})}>{kind==="year"?"연도별":text}</button>)}
  </div>
  <div className="statistics-goal-chart-navigation" role="group" aria-label="목표별 집중 날짜 이동">
   <button type="button" aria-label="목표별 집중 이전 기간" onClick={()=>setGoalWindow(value=>({...value,offset:value.offset-1}))}><span className="statistics-nav-chevron" data-direction="left" aria-hidden="true"/></button>
   <span aria-live="polite" title={goalDateLabel}>{goalDateLabel}</span>
   <button type="button" aria-label="목표별 집중 다음 기간" disabled={goalWindow.offset===0} onClick={()=>setGoalWindow(value=>({...value,offset:Math.min(0,value.offset+1)}))}><span className="statistics-nav-chevron" data-direction="right" aria-hidden="true"/></button>
  </div>
 </div>;


 return <section className="statistics-focus-panel statistics-focus-reference" aria-label="집중 통계 내용">
<div className="statistics-focus-kpis statistics-focus-enter" key={periodKey}>
 <article><h4 className="statistics-icon-heading"><img src="/assets/figma-dashboard/daily.svg" alt=""/>집중시간</h4><strong>{minutes(shown?.active_duration_ms)}</strong><FocusChange current={shown?.active_duration_ms} previous={previous?.duration}/></article>
 {days>1&&<article><h4 className="statistics-icon-heading"><img src="/assets/figma-dashboard/daily.svg" alt=""/>하루 평균</h4><strong>{minutes(average)}</strong><FocusChange current={average} previous={previous?.duration==null?null:previous.duration/days}/></article>}
 <article><h4 className="statistics-icon-heading"><img src="/assets/figma-dashboard/check.svg" alt=""/>완료 세션 수</h4><strong>{completed===null?"미확인":completed+"회"}</strong><FocusChange current={completed} previous={previous?.completed}/></article>
 </div>
 {resource.view?.error&&<p className="sr-only" role="alert">{resource.view.error}</p>}
 <div className="statistics-focus-reference-row statistics-focus-timeline-row">
  <section className="statistics-focus-card statistics-focus-record">
   <header><h4 className="statistics-icon-heading"><img src="/assets/figma-dashboard/calendar.svg" alt=""/>세션 시간표</h4><small className="statistics-scope-note">{timelineRange.from} ~ {timelineRange.to}</small></header>
   <FocusSessionGrid sessions={timelineSessions} range={timelineRange} readError={revoked===owner||Boolean(timeline.view?.error)} goalNames={knownGoalNames}/>
  </section>
 </div>
 <div className="statistics-focus-reference-row statistics-focus-reference-second">
  <section className="statistics-focus-card statistics-focus-composition statistics-focus-selectable statistics-named-goals">
   <header className="statistics-focus-selection-heading"><h4 className="statistics-icon-heading"><img src="/assets/figma-dashboard/pie.svg" alt=""/>목표별 집중 시간</h4>{periodButtons}</header>
   <div className="statistics-focus-graph-tabs" role="tablist" aria-label="목표별 집중 시간 보기">
    <button type="button" role="tab" aria-selected={goalChartMode==="bar"} onClick={()=>setGoalChartMode("bar")}>집중 시간</button>
    <button type="button" role="tab" aria-selected={goalChartMode==="donut"} onClick={()=>setGoalChartMode("donut")}>집중시간 구성</button>
   </div>
   <div className="statistics-focus-selected-graph statistics-focus-enter" data-chart-pending={!goalSessions&&!goalChartError||undefined} key={goalRange.from+"/"+goalRange.to+"/"+goalChartMode}>
    {goalChartError?<p className="statistics-goal-chart-empty" role="alert">목표별 집중 기록을 확인하지 못했습니다.</p>:hasGoalTime?
     (goalChartMode==="bar"?<FocusGoalBars sessions={compositionSessions} goalNames={knownGoalNames}/>:<FocusSessionComposition sessions={compositionSessions} goalNames={knownGoalNames}/>):<p className="statistics-goal-chart-empty" role="status">{goalSessions?"이 기간에 목표별 집중 기록이 없습니다.":"목표별 집중 기록을 확인하는 중입니다."}</p>}
   </div>
  </section>
  <section className="statistics-focus-card statistics-focus-goal" aria-label="하루 집중 목표">{revoked!==owner&&<DailyFocusGoal key={owner} owner={owner} summaryOnly/>}</section>
 </div>
 <div className="statistics-main-charts statistics-focus-chart-pair"><section className="statistics-focus-card statistics-focus-daily">{revoked!==owner?<DailyFocusBars key={range.to} owner={owner} to={range.to} compactBars periods={durationRanges} loadBreakdown={loadGoalBreakdown} controls={chartControls("집중 시간",durationWindow,setDurationWindow)}/>:<p role="status">집중량 미확인</p>}</section>
 <section className="statistics-focus-card" data-chart-pending={!sessionBins&&!sessionChart.view?.error&&revoked!==owner||undefined}><header><h4 className="statistics-icon-heading" title="종료 기록 중 수집 확인 완료 기준 · 목표 완수와 별도"><img src="/assets/figma-dashboard/check.svg" alt=""/>완료 세션</h4>{chartControls("완료 세션",sessionWindow,setSessionWindow)}</header><FocusChartSummary values={sessionBins?.map(bin=>bin.count)} unit="회"/>{sessionBins?<CompletedSessionBars key={periodKey} rows={sessionBins}/>:<EmptyChartFrame label="종료 기록 · 미확인" message={sessionChart.view?.error?"종료 기록을 확인하지 못했습니다.":"종료 기록 확인 중"} xLabels={chartRanges.map((bin,i)=>({label:bin.axisLabel,x:(i+.5)*100/chartRanges.length}))}/>}</section></div>
 </section>;
}

export function CompletedSessionBars({rows}:{rows:{label:string;from:string;axisLabel?:string;count:number|null}[]}){
 const [selected,setSelected]=useState<{rows:typeof rows;index:number}|null>(null),id=useId();
 const active=selected?.rows===rows?selected.index:null;
 const ticks=["0","1","2","3","4"];
 const total=rows.reduce((sum,row)=>sum+(row.count??0),0);
 const barHeight=(count:number)=>total>0?count*100/total:0;
 const x=(i:number)=>rows[i].axisLabel!==undefined?(i+.5)*100/rows.length:8+chartX(i,rows.length)*.84,label=(i:number)=>rows[i].label+" · "+(rows[i].count===null?"완료 세션 미확인":"완료 세션 "+rows[i].count+"회");
 const clear=(i:number)=>setSelected(old=>old?.rows===rows&&old.index===i?null:old);
 return <StatisticsChartFrame label="완료 세션 · 확인된 기간 합계 대비 비율" ticks={ticks} xLabels={rows.map((r,i)=>({x:rows.length>3&&i===0?0:rows.length>3&&i===rows.length-1?100:x(i),label:r.axisLabel??r.from.slice(5).replace("-","/")}))}>
  <svg className="statistics-chart-shapes" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
   <g className="chart-motion-height" key={rows.map(row=>row.from).join(":")}>
   {rows.map((row,i)=>{
    if(row.count===null||row.count===0)return null;
    const center=x(i),height=barHeight(row.count),top=100-height,round=Math.min(1.8,height);
    return <path key={i} d={`M ${center-1.6} 100 V ${top+round} Q ${center-1.6} ${top} ${center-1.05} ${top} H ${center+1.05} Q ${center+1.6} ${top} ${center+1.6} ${top+round} V 100 Z`} fill="var(--stat-bar)"/>;
   })}
   </g>
   {active!==null&&<line x1={x(active)} x2={x(active)} y1="0" y2={100-barHeight(rows[active].count??0)} stroke="var(--brand)" strokeWidth="1" vectorEffect="non-scaling-stroke" strokeDasharray="3 3"/>}
  </svg>

  {rows.map((r,i)=><button type="button" key={i} data-session-bin={i} className="statistics-session-bin-hit" style={{left:`${x(i)}%`,width:`${100/Math.max(1,rows.length)}%`}} aria-label={label(i)} aria-describedby={active===i?id:undefined} onPointerEnter={()=>setSelected({rows,index:i})} onPointerLeave={()=>clear(i)} onFocus={()=>setSelected({rows,index:i})} onBlur={()=>clear(i)} onClick={()=>setSelected({rows,index:i})} onKeyDown={e=>{if(e.key==="Escape"){e.preventDefault();setSelected(null);return;}if(!["ArrowLeft","ArrowRight","Home","End"].includes(e.key))return;e.preventDefault();const next=e.key==="Home"?0:e.key==="End"?rows.length-1:Math.min(rows.length-1,Math.max(0,i+(e.key==="ArrowRight"?1:-1)));e.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`[data-session-bin="${next}"]`)?.focus();}}/>)}{active!==null&&active!==undefined&&<span role="tooltip" id={id} className="statistics-session-bin-tooltip" style={{left:`clamp(0px, calc(${x(active)}% - var(--compact-chart-tooltip-width) / 2), calc(100% - var(--compact-chart-tooltip-width)))`}}><strong>{rows[active].count===null?"—":rows[active].count+"회"}</strong><span>{rows[active].label}</span>{rows[active].count!==null&&total>0&&<span>기간 합계의 {Number(barHeight(rows[active].count!).toFixed(1))}%</span>}</span>}</StatisticsChartFrame>;
}

export function FocusChange({current,previous,showEmptyPercent=false}:{current?:number|null;previous?:number|null;showEmptyPercent?:boolean}){
 if(current==null||previous==null||!Number.isFinite(current)||!Number.isFinite(previous)||previous<=0)return showEmptyPercent?<span className="statistics-site-time-change" data-direction="unchanged"><span aria-hidden="true">→</span>0.0%</span>:null;
 const change=Math.round((current-previous)/previous*1000)/10;
 return <span className="statistics-site-time-change" data-direction={change<0?"down":change>0?"up":"unchanged"}>
  <span aria-hidden="true">{change<0?"↘":change>0?"↗":"→"}</span>
  {Math.abs(change).toFixed(1)}%
 </span>;
}
