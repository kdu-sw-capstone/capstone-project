import {finalizedFocusDuration} from "./finalizedFocusDuration";
import {accessCountScale,chartScale,hourlyLabels} from "./StatisticsChartFrame";
import {readFocusDisplayStatus} from "./cadenceControlApi";
import {DashboardRefreshContext} from "./DashboardRefreshContext";
import {useEffect,useId,useState,useContext,useRef,useLayoutEffect,useMemo,type ReactNode} from "react";
import {ApiError,UiError,message,diagnosticCode,request, notifyAuthenticationExpired} from "./api";
import {analysisRange,parseMetrics,type Metrics} from "./behaviorMetrics";
import {allPages,countCompletedSessions,SiteMark,type Session} from "./FocusShared";
import {todayKst} from "./DashboardDatePicker";
export function DashboardChartHeading({icon,title,range,action}:{icon:string;title:string;range:string;action?:ReactNode}){return <div className="dashboard-chart-heading"><h4><img src={`/assets/figma-dashboard/${icon}.svg`} alt=""/>{title}</h4><div className="dashboard-panel-actions">{range&&<span>{range}</span>}{action}</div></div>;}
export function AccessLineChart({rows,recordedAccess=false}:{rows:Metrics[];recordedAccess?:boolean}){
 const [selection,setSelection]=useState<{rows:Metrics[];hour:number}|null>(null),tooltipId=useId();
 const selected=selection?.rows===rows?selection.hour:null;
 const label=(hour:number)=>`${String(hour).padStart(2,"0")}:00–${String(hour).padStart(2,"0")}:59 · 접근 ${rows[hour].total_access===null?"미확인":`${rows[hour].total_access}회`}`;
 const clear=(hour:number)=>setSelection(previous=>previous?.rows===rows&&previous.hour===hour?null:previous);
 const values=rows.map(r=>r.total_access),{max,ticks}=accessCountScale(values);
 // Reserve room for long labels.
 const plotLeft=Math.max(36,Math.ceil(Math.max(...ticks.map(n=>String(n).length))*7.5+12));
 const hourStep=(496-plotLeft)/23,hourX=(hour:number)=>plotLeft+hour*hourStep;
 const points:string[][]=[];let run:string[]=[];
 if(recordedAccess){
  if(values.some(n=>(n??0)>0))points.push(values.map((n,i)=>`${hourX(i)},${154-(n??0)/max*130}`));
 }else{
  values.forEach((n,i)=>{if(n===null){if(run.length)points.push(run);run=[];}else run.push(`${hourX(i)},${154-n/max*130}`);});
  if(run.length)points.push(run);
 }
 return <><div className="dashboard-hour-inspector"><svg className="dashboard-data-chart" preserveAspectRatio="none" viewBox={recordedAccess?"0 16 520 170":"0 0 520 190"} role="img" aria-label={recordedAccess?"시간대별 실제 접수 접근 수 · 접수 기록이 없으면 기준선":"시간대별 실제 접수 접근 수 · 미확인 시간은 선을 연결하지 않음"}>{values.map((_,hour)=><line key={hour} x1={hourX(hour)} x2={hourX(hour)} y1="24" y2="154" className="dashboard-hour-column"/>)}{[0,5].map(i=><g key={i}><line x1={plotLeft} x2="496" y1={154-i*26} y2={154-i*26} stroke="var(--border)"/><text x="8" y={158-i*26}>{ticks[i]}</text></g>)}{points.map((p,i)=>p.length>1?<polyline key={i} points={p.join(" ")} fill="none" stroke="var(--brand)" strokeWidth="2"/>:null)}{values.map((n,h)=>n!==null&&n>0?<circle key={h} data-access-point={h} cx={hourX(h)} cy={154-n/max*130} r="2" fill="var(--brand)"/>:null)}{Array.from(hourlyLabels,h=><text key={h} x={hourX(h)} y="178" textAnchor="middle">{String(h).padStart(2,"0")}시</text>)}</svg>{values.map((_,hour)=><button key={hour} type="button" className="dashboard-hour-hit" aria-label={label(hour)} aria-describedby={selected===hour?tooltipId:undefined} style={{left:`${(hourX(hour)-hourStep/2)/520*100}%`,width:`${hourStep/520*100}%`}} onMouseEnter={()=>setSelection({rows,hour})} onMouseLeave={()=>clear(hour)} onFocus={()=>setSelection({rows,hour})} onBlur={()=>clear(hour)} onClick={()=>setSelection({rows,hour})} onKeyDown={event=>{if(event.key==="Escape"){event.preventDefault();setSelection(null);}}}/>)}{selected!==null&&<><i className="dashboard-hour-guide" aria-hidden="true" style={{left:`${hourX(selected)/520*100}%`}}/><span role="tooltip" id={tooltipId} className="dashboard-hour-tooltip" style={{left:`clamp(4px, calc(${hourX(selected)/520*100}% - 101px), calc(100% - 206px))`}}>{label(selected)}</span></>}</div>{values.some(n=>n===null)&&<p className="dashboard-data-quality">— 미수집 {values.filter(n=>n===null).length}시간</p>}</>;
}
function useRead<T>(scope:string,read:(signal:AbortSignal)=>Promise<T>,revision?:number){
 const key=JSON.stringify([scope,useContext(DashboardRefreshContext),revision]);
 const keepData=revision!==undefined;
 const [retry,setRetry]=useState(0),[view,setView]=useState<{key:string;scope:string;data:T|null;error:string;errorCode?:string;pending:boolean;authExpired?:boolean}|null>(null);
 useEffect(()=>{let live=true;const abort=new AbortController();setView(old=>({key,scope,data:keepData&&old?.scope===scope?old.data:null,error:"",pending:true}));void read(abort.signal).then(data=>{if(live)setView({key,scope,data,error:"",pending:false});}).catch(e=>{if(!live)return;const authExpired=e instanceof ApiError&&e.status===401;setView(old=>({key,scope,data:!authExpired&&keepData&&old?.scope===scope?old.data:null,error:message(e),errorCode:diagnosticCode(e),pending:false,authExpired}));live=false;abort.abort();if(authExpired){notifyAuthenticationExpired();}});return()=>{live=false;abort.abort();};},[key,retry]);
 const retained=keepData&&view?.scope===scope&&view.data!==null?{...view,pending:true}:null;
 return {view:view?.key===key?view:retained,retry:()=>setRetry(n=>n+1)};
}
export function dailyFocusScale(values:(number|null)[]){const high=Math.max(0,...values.filter((v):v is number=>v!==null));if(high===0)return {max:4,ticks:[0,1,2,3,4]};const raw=high/4,power=10**Math.floor(Math.log10(raw)),step=[1,2,5,10].map(n=>n*power).find(n=>n>=raw)!;return {max:step*4,ticks:Array.from({length:5},(_,i)=>Number((step*i).toPrecision(12)))};}
export function DashboardLoading({kind,label}:{kind:"chart"|"list";label:string}){
 const sizes=kind==="chart"?[36,62,45,82,56,72,49]:[70,54,64];
 return <div className={`dashboard-loading dashboard-loading-${kind}`} role="status">
  <span className="sr-only">{label}</span>
  {sizes.map(size=><span key={size} aria-hidden="true" style={kind==="chart"?{height:size+"%"}:{width:size+"%"}}/>)}
 </div>;
}

export function FocusChartSummary({values,unit}:{values?:readonly (number|null)[];unit:"분"|"회"}){
 const known=values?.filter((value):value is number=>value!==null)??[];
 const format=(value:number)=>unit==="분"&&value>=60
  ? Math.floor(value/60)+"시간 "+Number((value%60).toFixed(1))+"분"
  : Number(value.toFixed(1))+unit;
 return <p className="statistics-chart-period-summary">
  <span>최고치 {known.length?format(Math.max(...known)):"—"}</span>
  <span>평균 {known.length?format(known.reduce((sum,value)=>sum+value,0)/known.length):"—"}</span>
 </p>;
}

type FocusBarPart={key:string;ms:number;color:string};
type FocusBarBreakdown={parts:FocusBarPart[];finalizedMs:number|null};
export function DailyFocusBars({owner,to,compactBars=false,periods,controls,loadBreakdown,dashboardPlot=false}:{owner:string;to:string;compactBars?:boolean;periods?:{from:string;to:string;label:string;axisLabel:string}[];controls?:ReactNode;loadBreakdown?:(from:string,to:string,signal:AbortSignal)=>Promise<FocusBarPart[]|FocusBarBreakdown>;dashboardPlot?:boolean}){
 const calendarDay=todayKst(),chartRef=useRef<HTMLDivElement>(null),[plotWidth,setPlotWidth]=useState(520);
 const unavailable=useMemo(()=>(periods??Array.from({length:7},(_,i)=>{
  const day=new Date(to+"T00:00:00Z");
  day.setUTCDate(day.getUTCDate()-6+i);
  const date=day.toISOString().slice(0,10);return {from:date,to:date,label:"",axisLabel:""};
 })).map(period=>({...period,date:period.from,metrics:{active_duration_ms:null},parts:[] as FocusBarPart[]})),[to,periods]);
 const chartScope=JSON.stringify([owner,to,periods]);
 const {view}=useRead(chartScope,async(signal)=>{
  if(!owner)throw new UiError("계정 범위 미확인");
  const recorded=dashboardPlot&&unavailable.length?allPages<Session>("/sessions?"+
   analysisRange(unavailable[0].from,unavailable.at(-1)!.to),signal).catch(error=>{
    if(error instanceof ApiError&&error.status===401)throw error;
    return null;
   }):Promise.resolve(null);
  const results=Promise.all(unavailable.map(async period=>{
   const metrics=parseMetrics(await request("/statistics/summary?"+analysisRange(period.from,period.to),"GET",undefined,{signal}));
   let parts:FocusBarPart[]=[];
   let active_duration_ms=metrics.active_duration_ms;
   if(loadBreakdown){
    const result=await loadBreakdown(period.from,period.to,signal).catch(()=>[]);
    const candidate=Array.isArray(result)?result:result.parts;
    if(!Array.isArray(result)&&result.finalizedMs!==null)
     active_duration_ms=Math.max(active_duration_ms??0,result.finalizedMs);
    if(candidate.reduce((sum,part)=>sum+part.ms,0)===active_duration_ms)parts=candidate;
   }
   return {...period,metrics:{...metrics,active_duration_ms},parts};
  }));
  const [buckets,sessions]=await Promise.all([results,recorded]);
  if(!sessions)return buckets;
  return buckets.map(bucket=>{
   const confirmed=finalizedFocusDuration(sessions,bucket.from,bucket.to);
   if(confirmed===null||confirmed<=(bucket.metrics.active_duration_ms??-1))return bucket;
   return {...bucket,metrics:{...bucket.metrics,active_duration_ms:confirmed},parts:[]};
  });
 },dashboardPlot?0:undefined);
 const rows=view?.data??(view?.error&&!view.authExpired?unavailable:undefined);
 const selectionScope=dashboardPlot?chartScope:rows;
 const [selection,setSelection]=useState<{scope:typeof selectionScope;day:number}|null>(null),tooltipId=useId();
 const selected=selection?.scope===selectionScope&&rows?selection?.day:null;
 const axisDescriptionId=useId();
 useLayoutEffect(()=>{const node=chartRef.current;if(!node||typeof ResizeObserver==="undefined")return;const observer=new ResizeObserver(entries=>{const width=entries[0]?.contentRect.width;if(width>0)setPlotWidth(Math.max(260,Math.round(width)));});observer.observe(node);return()=>observer.disconnect();},[!!rows]);
 const displayMinutes=(duration:number)=>Math.round(duration/6000)/10;
 const label=(day:number)=>{const row=rows![day],n=row.metrics.active_duration_ms;return `${row.label||`${Number(row.date.slice(5,7))}월 ${Number(row.date.slice(8))}일`} · ${n===null?"집중 시간 미확인":`확인된 집중 ${displayMinutes(n)}분`}`;};
 const clear=(day:number)=>setSelection(previous=>previous!==null&&previous.scope===selectionScope&&previous.day===day?null:previous);
 const durations=(rows??[]).map(row=>row.metrics.active_duration_ms);
 const showHours=!!periods;
 const axisUnitMs=showHours?3600000:60000;
 const values=durations.map(value=>value===null?null:value/axisUnitMs);
 const {max,ticks}=showHours?chartScale(values,true):dailyFocusScale(values);
 // Preserve exact scale/ticks while reserving room for long daily axis labels.
 const tickY=(i:number)=>154-i*130/(ticks.length-1);
 const plotLeft=Math.max(dashboardPlot?24:36,Math.ceil(Math.max(...ticks.map(n=>String(n).length))*7.5+12));
 const plotFactor=(plotWidth-10-plotLeft)/474,plotX=(x:number)=>plotLeft+(x-36)*plotFactor;
 const slots=rows?.length??7;
 const dayStep=periods?474*plotFactor/slots:65*plotFactor;
 const dayX=(day:number)=>periods?plotLeft+(day+.5)*dayStep:plotX(64+day*65);
 const sparseLabels=!!periods&&periods.length>3;
 const barTop=(duration:number|null)=>154-(duration??0)/axisUnitMs/max*130;
 const defaultBarWidth=compactBars?14:16;
 const barWidth=periods?474*.032:Math.min(defaultBarWidth,defaultBarWidth/plotFactor);
 const summary=periods&&<FocusChartSummary values={rows?.map(row=>row.metrics.active_duration_ms===null?null:row.metrics.active_duration_ms/60000)} unit="분"/>;
 return <section className="card dashboard-daily-chart" data-chart-pending={periods&&!rows&&!view?.error||undefined}><DashboardChartHeading icon="daily" title={periods?"집중 시간":"일별 집중 시간"} range={periods?"":"최근 7일 · 분"} action={<>{controls}{dashboardPlot&&summary}{view?.error&&<span role="alert" title={view.error}>조회 실패</span>}</>}/>{!dashboardPlot&&summary}{!rows&&!view?.error?<DashboardLoading kind="chart" label="집중 기록 확인 중"/>:rows&&<><div ref={chartRef} className={`dashboard-daily-inspector${rows.some(row=>row.date===calendarDay)?" has-today":""}`}><svg className="dashboard-data-chart" preserveAspectRatio="none" viewBox={dashboardPlot?`0 16 ${plotWidth} 170`:`0 0 ${plotWidth} 190`} role="img" aria-label={periods?"기간별 확인된 집중 시간":"최근 7일 확인된 집중 시간 · 미확인 값은 막대 없음"} aria-describedby={axisDescriptionId}><desc id={axisDescriptionId}>{showHours?"세로축 단위 시간":"세로축 단위 분"}</desc>{ticks.map((_,i)=><g key={i}><line x1={plotLeft} x2={plotWidth-10} y1={tickY(i)} y2={tickY(i)} stroke="var(--border)"/><text x={dashboardPlot?plotLeft-8:4} textAnchor={dashboardPlot?"end":undefined} y={tickY(i)+4}>{ticks[i]}</text></g>)}{rows.map((row,i)=><line key={row.date} x1={dayX(i)} x2={dayX(i)} y1={tickY(ticks.length-1)} y2={tickY(0)} className="dashboard-grid-guide"/>)}{selected!==null&&selected!==undefined&&<line data-daily-guide="true" x1={dayX(selected)} x2={dayX(selected)} y1="24" y2={barTop(rows[selected].metrics.active_duration_ms)} stroke="var(--brand)" strokeWidth="1" strokeDasharray="3 3"/>}{rows.map((r,i)=>{const n=r.metrics.active_duration_ms;return <g key={r.date}>{n!==null&&<g className="chart-motion-height" key={to}>{(r.parts.length>0?r.parts:[{key:"total",ms:n,color:i===rows.length-1?"var(--brand)":"#a9bdd7"}]).map((part,index,parts)=>{
   const upper=parts.slice(0,index+1).reduce((sum,item)=>sum+item.ms,0);
   return <rect key={part.key} x={dayX(i)-barWidth*plotFactor/2} y={barTop(upper)} width={barWidth*plotFactor} height={part.ms/axisUnitMs/max*130} rx={index===parts.length-1?3:0} fill={part.color}/>;
  })}</g>}<text x={sparseLabels&&i===0?plotLeft:sparseLabels&&i===rows.length-1&&r.date!==calendarDay?plotWidth-10:dayX(i)} y={dashboardPlot?169:176} textAnchor={sparseLabels&&i===0?"start":sparseLabels&&i===rows.length-1&&r.date!==calendarDay?"end":"middle"} className={r.date===calendarDay?"dashboard-daily-date-today":undefined}>{!periods&&r.date===calendarDay?<><tspan x={dayX(i)}>{r.date.slice(5).replace("-","/")}</tspan><tspan x={dayX(i)} dy={dashboardPlot?12:18}>오늘</tspan></>:periods?r.axisLabel:r.date.slice(5).replace("-","/")}</text></g>;})}</svg>{rows.map((row,day)=><button key={row.date} type="button" className="dashboard-daily-hit" aria-current={row.date===calendarDay?"date":undefined} aria-label={label(day)} aria-describedby={selected===day?tooltipId:undefined} style={{left:`${(dayX(day)-dayStep/2)/plotWidth*100}%`,width:`${dayStep/plotWidth*100}%`}} onMouseEnter={()=>setSelection({scope:selectionScope,day})} onMouseLeave={()=>clear(day)} onFocus={()=>setSelection({scope:selectionScope,day})} onBlur={()=>clear(day)} onClick={()=>setSelection({scope:selectionScope,day})} onKeyDown={event=>{if(event.key==="Escape"){event.preventDefault();setSelection(null);}}}/>)}{selected!==null&&selected!==undefined&&<span role="tooltip" id={tooltipId} className="dashboard-daily-tooltip" style={{left:`clamp(${plotLeft>36?`calc(${plotLeft/plotWidth*100}% + 4px)`:"4px"}, calc(${dayX(selected)/plotWidth*100}% - var(--daily-tooltip-width, 212px) / 2), calc(100% - var(--daily-tooltip-width, 212px) - 4px))`}}>{[rows[selected].metrics.active_duration_ms===null?"집중 시간 미확인":displayMinutes(rows[selected].metrics.active_duration_ms!)+"분",label(selected).split(" · ")[0]].map((part,i)=><span key={i} style={{display:"block"}}>{part}</span>)}</span>}</div>{!compactBars&&!view?.error&&rows.some(r=>r.metrics.active_duration_ms===null)&&<p className="dashboard-data-quality">집중 시간 미확인 {rows.filter(r=>r.metrics.active_duration_ms===null).length}일</p>}</>}</section>;
}
const dashboardRecordLimit=3;
function DashboardRecordSite({host,progress}:{host:string;progress?:number}){
 return <div className="dashboard-record-site"><SiteMark host={host}/>
  <div className="dashboard-record-name">
   <span title={host}>{host}</span>
   {progress!==undefined&&<span className="dashboard-repeat-meter chart-motion-bar-track" aria-hidden="true">
    <i style={{inlineSize:progress+"%"}}/>
   </span>}
  </div>
 </div>;
}
type Target={host:string;repeat_access:number|null};
export function RepeatTargets({owner,from,to,records,revision}:{owner:string;from:string;to:string;records:()=>void;revision?:number}){
 const {view}=useRead(JSON.stringify([owner,from,to]),async(signal)=>{if(!owner)throw new UiError("계정 범위 미확인");const result:Target[]=[],cursors=new Set<string>(),hosts=new Set<string>();let cursor:string|null=null;do{const query=new URLSearchParams(analysisRange(from,to));if(cursor)query.set("cursor",cursor);const page=await request<{items:Target[];next_cursor:string|null}>("/statistics/targets?"+query,"GET",undefined,{signal});if(!Array.isArray(page.items)||!(page.next_cursor===null||typeof page.next_cursor==="string"&&page.next_cursor.length>0))throw new UiError("대상별 기록 미확인");for(const row of page.items){if(typeof row.host!=="string"||!(row.repeat_access===null||Number.isSafeInteger(row.repeat_access)&&row.repeat_access>=0))throw new UiError("반복 접근 수치 미확인");if(hosts.has(row.host))throw new UiError("중복 대상 기록 미확인");hosts.add(row.host);result.push(row);}cursor=page.next_cursor;if(cursor){if(cursors.has(cursor))throw new UiError("대상별 기록 조회 반복");cursors.add(cursor);}}while(cursor);return result;},revision);
 const rows=view?.data,known=(rows??[]).filter((r):r is Target&{repeat_access:number}=>r.repeat_access!==null).sort((a,b)=>b.repeat_access-a.repeat_access);
 const visible=known.slice(0,dashboardRecordLimit);
 const highest=visible[0]?.repeat_access||1;
 return <section className="card dashboard-repeat-targets">
  <DashboardChartHeading icon="repeat-target" title="대상별 반복 접근" range="" action={<button onClick={records}>기록 보기</button>}/>
  {(!view||view.pending&&!rows)?<DashboardLoading kind="list" label="반복 기록 확인 중"/>:view.error?<p role="alert">{view.error}</p>:<>
   {!visible.length&&<p className="muted">{rows?.length?"반복 여부가 확인된 기록이 없어요.":"조회된 대상 기록이 없습니다."}</p>}
   <ul>{visible.map(row=><li key={row.host}>
    <DashboardRecordSite host={row.host} progress={row.repeat_access>0?row.repeat_access/highest*100:undefined}/>
    <strong title={row.repeat_access+"회"}>{row.repeat_access}회</strong>
   </li>)}
   </ul>
  </>}
 </section>;
}

type DashboardSession={session_id:string;started_at?:string;executor_id?:string;execution_mode?:string;execution_status:string;record_status:string;duration_minutes:number;active_duration_ms:number};
type DashboardData={current_session:DashboardSession|null;recent_sessions:DashboardSession[];recent_access:Record<string,unknown>[];summary:Record<string,unknown>};
export function useDashboardData(owner:string){
 const [revision,setRevision]=useState(0);
 useEffect(()=>{
  if(!owner)return;
  const timer=setInterval(()=>{
   if(document.visibilityState==="visible")setRevision(value=>value+1);
  },5000);
  return()=>clearInterval(timer);
 },[owner]);
 const {view,retry}=useRead(JSON.stringify([owner,"dashboard"]),async signal=>{
  if(!owner)throw new UiError("계정 범위 미확인");
  const value=await request<DashboardData>("/dashboard","GET",undefined,{signal});
  if(!value||!Array.isArray(value.recent_sessions)||!Array.isArray(value.recent_access)||
     !(value.current_session===null||value.current_session&&typeof value.current_session==="object"))
   throw new UiError("대시보드 조회 원문 미확인");
  const current=value.current_session;
  if(current?.execution_mode==="COORDINATED"){
   const status=await readFocusDisplayStatus(current,signal);
   return {...value,current_session:{...current,execution_status:status}};
  }
  return value;
 },revision);
 return {view,retry,data:view?.data??null};
}
export function useDashboardCompletedSessions(owner:string,date:string,revision?:number){
 return useRead(JSON.stringify([owner,date,"completed-sessions"]),async signal=>{
  if(!owner)throw new UiError("계정 범위 미확인");
  const query=new URLSearchParams({from_date:date,to_date:date,status:"ENDED",limit:"100"});
  return countCompletedSessions(await allPages<Session>("/sessions?"+query,signal));
 },revision);
}
export function useDashboardSummary(owner:string,date:string,revision?:number){return useRead(JSON.stringify([owner,date,"summary"]),async signal=>{if(!owner)throw new UiError("계정 범위 미확인");return parseMetrics(await request("/statistics/summary?"+analysisRange(date,date),"GET",undefined,{signal}));},revision);}
export function DashboardActivity({owner,date,records,revision=0}:{owner:string;date:string;records:()=>void;revision?:number}){
 const {view}=useRead(JSON.stringify([owner,date,"activity"]),async signal=>{if(!owner)throw new UiError("계정 범위 미확인");const value=await request<{items:Record<string,unknown>[];next_cursor:string|null}>("/access-events?"+analysisRange(date,date)+"&limit=5","GET",undefined,{signal});if(!Array.isArray(value?.items))throw new UiError("최근 활동 조회 원문 미확인");return value.items;},revision);
 const visible=view?.data?.slice(0,dashboardRecordLimit)??[];
 return <section className="card dashboard-recent-activity">
  <DashboardChartHeading icon="recent" title="최근 활동" range="" action={<button onClick={records}>기록 보기</button>}/>
  {(!view||view.pending)&&!view?.data?<DashboardLoading kind="list" label="선택한 날짜의 활동 확인 중"/>:view.error?<p role="alert">{view.error}</p>:<>
   {visible.length===0&&<p className="muted">선택한 날짜에 접수된 접근 기록이 없습니다.</p>}
   <ul>{visible.map(event=>{
    const blocked=event.event_type==="BLOCKED_SITE_ACCESS"||event.event_type==="BLOCKED_FEATURE_ACCESS";
    const result=blocked?"차단":event.event_type==="RECORDED_ACCESS"?"기록":"미확인";
    return <li key={String(event.event_id)}>
     <DashboardRecordSite host={String(event.target_host)}/>
     <time dateTime={String(event.occurred_at)}>{new Date(String(event.occurred_at)).toLocaleTimeString("ko-KR",{timeZone:"Asia/Seoul",hour:"2-digit",minute:"2-digit",hourCycle:"h23"})}</time>
     <small data-blocked={blocked||undefined}>{result}</small>
    </li>;
   })}
   </ul>
  </>}
 </section>;
}

// Internal read-only reuse; the scoped lifecycle implementation above is unchanged.
export {useRead as useScopedRead};
