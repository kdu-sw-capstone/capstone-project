import {useEffect,useId,useRef,useState} from "react";
import {todayKst} from "./DashboardDatePicker";
import {useScopedRead} from "./DashboardCharts";
import {allPages,type Policy} from "./FocusShared";
import {analysisRange} from "./behaviorMetrics";
import {ApiError} from "./api";
import {readReceiptPurpose,type AccessReceipt} from "./useRecordedPurposeHours";
import {PURPOSES,PURPOSE_LABEL,PurposeLegend,type Purpose,type PurposeFilter} from "./StatisticsPurposeCharts";
import StatisticsChartFrame,{accessCountScale,dayAxisX,StackedChartBar} from "./StatisticsChartFrame";
import {monotonePath} from "./statisticsMonotoneCurve";
import {useHourlyChartMotion} from "./useHourlyChartMotion";

const hourMs=3600000;
const koreanOffset=9*hourMs;
const hourX=(hour:number)=>2+96*hour/23;
const hourLabel=(hour:number)=>String(hour).padStart(2,"0")+"시";
const plotInset=3;

const classifications=[...PURPOSES,"UNKNOWN"] as const;
const newCounts=()=>({FOCUS:0,DISTRACTION:0,GENERAL:0,UNKNOWN:0});
type AccessCounts=ReturnType<typeof newCounts>;
const purposeLabel=(purpose:Purpose|"UNKNOWN")=>purpose==="UNKNOWN"?"분류 미확인":PURPOSE_LABEL[purpose];
const purposeColor=(purpose:Purpose|"UNKNOWN")=>purpose==="UNKNOWN"?"var(--muted)":"var(--purpose-"+purpose+")";

async function groupAccessByHour(records:AccessReceipt[],from:string,to:string,signal:AbortSignal){
 const hours=Array.from({length:24},newCounts);
 const seen=new Set<string>(),snapshots=new Map<string,Policy|null>();
 for(const record of records){
  const time=Date.parse(record.occurred_at);
  if(!record.event_id||seen.has(record.event_id)||!Number.isFinite(time))continue;
  const local=new Date(time+koreanOffset);
  const day=local.toISOString().slice(0,10);
  if(day<from||day>to)continue;
  seen.add(record.event_id);
  const purpose=await readReceiptPurpose(record,snapshots,signal).catch(error=>{
   if(signal.aborted||error instanceof ApiError&&error.status===401)throw error;
   return undefined;
  });
  hours[local.getUTCHours()][purpose??"UNKNOWN"]++;
 }
 return hours;
}

export default function HourlyAccessTrend({owner,from,to,refresh=0,accessRecordsEpoch=0,live=false,autoRefresh=live,filter,onFilter,bars=false,fullDay=false,lastElapsedHour}:{
 owner:string;from:string;to:string;refresh?:number;accessRecordsEpoch?:number;live?:boolean;autoRefresh?:boolean;filter?:PurposeFilter;onFilter?:(filter:PurposeFilter)=>void;bars?:boolean;fullDay?:boolean;lastElapsedHour?:number;
}){
 const [localFilter,setLocalFilter]=useState<PurposeFilter>(PURPOSES);
 const selected=filter??localFilter;
 const [liveRevision,setLiveRevision]=useState(0);
 useEffect(()=>{
  if(!autoRefresh||!owner||to!==todayKst())return;
  const timer=setInterval(()=>{
   if(document.visibilityState==="visible")setLiveRevision(value=>value+1);
  },10000);
  return()=>clearInterval(timer);
 },[autoRefresh,owner,to]);
 const scope=JSON.stringify([owner,from,to]);
 const requestedRevision=JSON.stringify([refresh,liveRevision]);
 const [readRequest,setReadRequest]=useState({scope,revision:requestedRevision,accessRecordsEpoch});
 const matchingScope=readRequest.scope===scope;
 const recordsChanged=readRequest.accessRecordsEpoch!==accessRecordsEpoch;
 const revision=matchingScope&&!recordsChanged?readRequest.revision:requestedRevision;
 const [selectedHour,setSelectedHour]=useState<{scope:string;hour:number}|null>(null);
 const tooltipId=useId();
 const {view}=useScopedRead(JSON.stringify([scope,revision]),async signal=>{
  const records=await allPages<AccessReceipt>("/access-events?"+analysisRange(from,to)+"&limit=100",signal);
  return groupAccessByHour(records,from,to,signal);
 },accessRecordsEpoch);
 useEffect(()=>{
  // Polling can wait for the current read, but an acknowledged access supersedes it.
  if(!matchingScope||recordsChanged||view&&!view.pending&&!view.authExpired&&revision!==requestedRevision)
   setReadRequest({scope,revision:requestedRevision,accessRecordsEpoch});
 },[matchingScope,recordsChanged,view,scope,revision,requestedRevision,accessRecordsEpoch]);
 const last=useRef<{scope:string;hours:AccessCounts[]}|null>(null);
 useEffect(()=>{
  if(view?.data)last.current={scope,hours:view.data};
  if(view?.authExpired)last.current=null;
 },[scope,view]);
 const recordedHours=view?.authExpired?null:view?.data??(last.current?.scope===scope?last.current.hours:null);
 const hours=recordedHours??Array.from({length:24},newCounts);
 const totals=newCounts();
 for(const counts of hours){
  for(const purpose of classifications)totals[purpose]+=counts[purpose];
 }
 const loaded=recordedHours!==null;
 const visiblePurposes=classifications.filter(purpose=>purpose==="UNKNOWN"?totals.UNKNOWN>0:selected.includes(purpose));
 const scale=accessCountScale(bars
  ?hours.map(counts=>visiblePurposes.reduce((sum,purpose)=>sum+counts[purpose],0))
  :hours.flatMap(counts=>visiblePurposes.map(purpose=>counts[purpose])));
 const bottomInset=plotInset;
 const baseline=100-bottomInset;
 const animated=useHourlyChartMotion(owner,scope,bars,fullDay&&loaded,hours,scale.max);
 const countY=(count:number)=>baseline-count/scale.max*(baseline-plotInset);
 const columns=Array.from({length:24},(_,hour)=>fullDay?dayAxisX(hour+(bars ? .5 : 0)):hourX(hour));
 const activeHours=hours.map(counts=>visiblePurposes.some(purpose=>counts[purpose]>0));
 const fullHistory=fullDay&&!live&&lastElapsedHour===undefined;
 const recordedByHour=hours.map(counts=>classifications.some(p=>counts[p]>0));
 const lastRecordedHour=recordedByHour.lastIndexOf(true);
 const recordedThrough=lastElapsedHour===undefined?undefined:Math.max(lastElapsedHour,lastRecordedHour);
 const isFuture=(hour:number)=>recordedThrough!==undefined&&hour>recordedThrough;
 const curveStart=fullHistory?0:Math.max(0,activeHours.indexOf(true)-1);
 const curveEnd=fullHistory?23:Math.min(23,activeHours.lastIndexOf(true)+1,recordedThrough??23);
 const activeHour=loaded&&selectedHour?.scope===scope?selectedHour.hour:null;
 const activeCounts=activeHour===null?null:hours[activeHour];
 const activePurposes=activeCounts?visiblePurposes.filter(p=>p!=="UNKNOWN"||activeCounts.UNKNOWN>0):[];
 const hourAvailability=(hour:number)=>isFuture(hour)?"아직 지나지 않은 시간":recordedByHour[hour]?null:"기록된 접근 없음";
 const activeAvailability=activeHour===null?null:hourAvailability(activeHour);
 return <>
  <StatisticsChartFrame label="시간대별 접근 추이 · 기록된 접근 횟수" ticks={scale.ticks.map(tick=>tick+"회")} verticalInset={plotInset} bottomInset={bottomInset} uniformHours={fullDay}
   hourColumns={columns} xLabels={columns.map((x,hour)=>({x,label:hourLabel(hour)}))}>
   <svg className="statistics-chart-shapes" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" style={{pointerEvents:"none"}}>
    {bars?hours.map((counts,hour)=><StackedChartBar key={hour} x={columns[hour]} width={2.4} y={countY}
     segments={visiblePurposes.map(purpose=>({key:purpose,value:animated(hour,purpose,counts[purpose]),color:purposeColor(purpose)}))}/>)
    :visiblePurposes.map(purpose=>{
     if(totals[purpose]===0)return null;
     const series=hours.slice(curveStart,curveEnd+1).map((counts,index)=>{
      const hour=curveStart+index;
      return {x:columns[hour],y:countY(animated(hour,purpose,counts[purpose]))};
     });
     const line=monotonePath(series);
     const color=purposeColor(purpose);
     return <g key={purpose}>
      {fullDay&&<defs><linearGradient id={tooltipId+"-"+purpose} x2="0%" y2="100%">
       <stop stopColor={color} stopOpacity=".29"/>
       <stop offset="100%" stopColor={color} stopOpacity=".22"/>
      </linearGradient></defs>}
      <path data-access-area={purpose} d={`${line} L ${columns[curveEnd]},${baseline} L ${columns[curveStart]},${baseline} Z`}
       fill={fullDay?`url(#${tooltipId}-${purpose})`:color} opacity={fullDay?1:.12}/>
      <path data-access-series={purpose} d={line} fill="none" stroke={color} strokeWidth="2.25"
       vectorEffect="non-scaling-stroke"/>
     </g>;
    })}
    {activeHour!==null&&<line data-access-guide="" x1={columns[activeHour]} x2={columns[activeHour]}
     y1={plotInset} y2={baseline} stroke="var(--stat-muted)" strokeOpacity=".75" strokeDasharray="3 4"
     vectorEffect="non-scaling-stroke"/>}
   </svg>
   {loaded&&hours.map((counts,hour)=>{
    const label=hourLabel(hour);
    const purposes=classifications.filter(p=>p==="UNKNOWN"?counts[p]>0:selected.includes(p));
    const total=purposes.reduce((sum,p)=>sum+counts[p],0);
    const active=activeHour===hour;
    const select=()=>setSelectedHour({scope,hour});
    const clear=()=>setSelectedHour(current=>current?.scope===scope&&current.hour===hour?null:current);
    return <button key={hour} type="button" className="statistics-purpose-hit statistics-access-hour-hit"
     style={{left:(columns[hour]+(fullDay&&!bars?2:0))+"%",width:(fullDay?4:96/23)+"%"}} aria-label={label+" · "+(hourAvailability(hour)??total+"회")}
     aria-describedby={active?tooltipId:undefined} onMouseEnter={select} onMouseLeave={clear} onFocus={select} onBlur={clear}
     onClick={select} onKeyDown={event=>{if(event.key==="Escape")clear();}}/>;
   })}
   {activeHour!==null&&activeCounts&&<div className="statistics-hour-tooltip-anchor"
    data-side={activeHour<12?"right":"left"} style={{left:columns[activeHour]+"%"}}>
    <div role="tooltip" id={tooltipId} className="statistics-purpose-tooltip">
     <strong>{hourLabel(activeHour)}{!activeAvailability&&" · 접근 "+activePurposes.reduce((sum,p)=>sum+activeCounts[p],0)+"회"}</strong>
     {activeAvailability?<span>{activeAvailability}</span>:activePurposes.map(p=><span key={p}><i className="purpose-dot" style={{background:purposeColor(p)}}/>
      {purposeLabel(p)} {activeCounts[p]}회</span>)}
    </div>
   </div>}
   <div aria-hidden="true" className="statistics-plot-markers">{!bars&&hours.flatMap((counts,hour)=>{
    const byPosition=new Map<string,{count:number;y:number;colors:string[]}>();
    for(const purpose of visiblePurposes){
     const count=counts[purpose];
     if(count<=0)continue;
     const y=countY(animated(hour,purpose,count));
     const key=count+":"+y;
     const point=byPosition.get(key)??{count,y,colors:[]};
     point.colors.push(purposeColor(purpose));
     byPosition.set(key,point);
    }
    return [...byPosition.values()].map(({count,y,colors},index)=>{
     const fill=colors.length===1?colors[0]:"linear-gradient(to right, "+colors.map((color,index)=>
      color+" "+index*100/colors.length+"% "+(index+1)*100/colors.length+"%").join(",")+")";
     return <span key={hour+":"+count+":"+index} className="statistics-access-count-marker" aria-hidden="true"
      data-access-count={count} style={{left:columns[hour]+"%",top:y+"%",background:fill}}/>;
    });
   })}
   </div>
  </StatisticsChartFrame>
  <PurposeLegend rows={[{label:"",FOCUS:loaded?totals.FOCUS:null,DISTRACTION:loaded?totals.DISTRACTION:null,GENERAL:loaded?totals.GENERAL:null}]}
   filter={selected} onFilter={onFilter??setLocalFilter} unit="회" recordedTotals={loaded}/>
  {totals.UNKNOWN>0&&<small>분류 미확인 {totals.UNKNOWN}회</small>}
  {view?.error&&!view.authExpired&&<p role="alert">접근 기록 조회 실패</p>}
 </>;
}
