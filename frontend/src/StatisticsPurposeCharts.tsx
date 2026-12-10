import {useId,useState} from "react";
import {useHourlyChartMotion} from "./useHourlyChartMotion";
import StatisticsChartFrame,{accessCountScale,chartScale,chartX,hourlyLabels,dayAxisX,StackedChartBar,type ChartScale} from "./StatisticsChartFrame";
import {monotonePath,type PlotPoint} from "./statisticsMonotoneCurve";
export const PURPOSES=["FOCUS","DISTRACTION","GENERAL"] as const;
export type Purpose=typeof PURPOSES[number];
export type PurposeFilter=readonly Purpose[];
export function togglePurpose(selected:PurposeFilter,purpose:Purpose):Purpose[]{return PURPOSES.filter(p=>p===purpose?!selected.includes(p):selected.includes(p));}
export function purposeMatches(selected:PurposeFilter,purpose:Purpose|null|undefined){return purpose?selected.includes(purpose):PURPOSES.every(p=>selected.includes(p));}
export const PURPOSE_LABEL:Record<Purpose,string>={FOCUS:"집중",DISTRACTION:"방해",GENERAL:"일반"};
export type PurposePoint={label:string;FOCUS:number|null;DISTRACTION:number|null;GENERAL:number|null};
export const uncollectedPurposeHours:PurposePoint[]=Array.from({length:24},(_,hour)=>({label:String(hour).padStart(2,"0")+"시",FOCUS:null,DISTRACTION:null,GENERAL:null}));
export function validPurposeRows(rows:PurposePoint[]|undefined){return !!rows&&rows.length>0&&rows.length<=100&&rows.every(r=>typeof r.label==="string"&&PURPOSES.every(p=>r[p]===null||Number.isFinite(r[p])&&r[p]!>=0));}
/** Explicit attributed input must match every supplied aggregate; unknown is not zero. */
export function matchesPurposeTotals(rows:PurposePoint[]|undefined,totals:{label:string;minutes:number|null}[]){return validPurposeRows(rows)&&rows!.length===totals.length&&rows!.every((r,i)=>r.label===totals[i].label&&(PURPOSES.some(p=>r[p]===null)?totals[i].minutes===null:totals[i].minutes!==null&&Math.abs(PURPOSES.reduce((s,p)=>s+r[p]!,0)-totals[i].minutes!)<1e-9));}
export function PurposeLegend({rows,filter,onFilter,unit="분",showEmptyTotal=false,recordedTotals=false,formatValue}:{rows:PurposePoint[];formatValue?:(value:number)=>string;filter:PurposeFilter;onFilter:(p:PurposeFilter)=>void;unit?:string;showEmptyTotal?:boolean;recordedTotals?:boolean}){return <div className="statistics-purpose-legend" aria-label="목적별 범례">{PURPOSES.map(p=><button key={p} type="button" aria-pressed={filter.includes(p)} onClick={()=>onFilter(togglePurpose(filter,p))}><i className={"purpose-dot purpose-"+p}/>{PURPOSE_LABEL[p]} <strong>{showEmptyTotal&&rows.every(r=>r[p]===null)?0+unit:!recordedTotals&&rows.some(r=>r[p]===null)?"미확인":(formatValue??(value=>Number(value.toFixed(1))+unit))(rows.reduce((s,r)=>s+(r[p]??0),0))}</strong></button>)}</div>;}
export default function PurposeChart({rows,filter,onFilter,label,bars=false,showAllTicks=false,unit=bars?"회":"분",showEmptyTotal=false,axisScale,recordedTotals=false,recordedAccess=false,hideZeroMarks=false,plotInset=12,fullDay=false,periodKey="",lastElapsedHour,formatLegendValue,formatValue=(value:number)=>value+unit}:{rows:PurposePoint[];periodKey?:string;formatLegendValue?:(value:number)=>string;formatValue?:(value:number)=>string;filter:PurposeFilter;onFilter:(p:PurposeFilter)=>void;label:string;bars?:boolean;showAllTicks?:boolean;unit?:string;showEmptyTotal?:boolean;axisScale?:ChartScale;recordedTotals?:boolean;recordedAccess?:boolean;hideZeroMarks?:boolean;plotInset?:number;fullDay?:boolean;lastElapsedHour?:number}){
 const values=bars?rows.map(r=>PURPOSES.some(p=>r[p]!==null)?PURPOSES.reduce((s,p)=>s+(r[p]??0),0):null):rows.flatMap(r=>PURPOSES.map(p=>r[p]));
 const counts=unit==="회";
 const scale=axisScale??(counts?accessCountScale(values):chartScale(values,bars));
 const positiveMarkersOnly=recordedAccess||hideZeroMarks;
 const [active,setActive]=useState<number|null>(null),id=useId(),visible=PURPOSES.filter(p=>filter.includes(p)),plotted=positiveMarkersOnly?visible.filter(p=>rows.some(r=>(r[p]??0)>0)):visible,activeRow=active!==null&&visible.length?rows[active]??null:null;
 const totalPurposes:PurposeFilter=bars?visible:PURPOSES;
 const activeTotal=recordedTotals&&unit==="분"&&activeRow&&totalPurposes.some(p=>activeRow[p]!==null)
  ?formatValue(totalPurposes.reduce<number>((total,p)=>total+(activeRow[p]??0),0)):null;
 const uniformDayAxis=fullDay&&rows.length===24;
 const x=(i:number)=>uniformDayAxis?dayAxisX(i+(bars ? .5 : 0)):bars?(i+.5)*100/rows.length:2+chartX(i,rows.length)*.96;
 const bottomInset=plotInset;
 const baseline=100-bottomInset;
 const pointY=(value:number)=>baseline-value/scale.max*(baseline-plotInset);
 const motionRows=rows.map(({FOCUS,DISTRACTION,GENERAL})=>({FOCUS,DISTRACTION,GENERAL}));
 const animated=useHourlyChartMotion("",periodKey,bars,uniformDayAxis&&recordedTotals,motionRows,scale.max);
 const paths=(p:Purpose)=>{
  // The dashboard line represents received access records. Missing coverage
  // remains visible in the tooltip, independently of the recorded count.
  if(recordedAccess)return [rows.map((row,i)=>({x:x(i),y:pointY(animated(i,p,row[p]??0))}))];
  const runs:PlotPoint[][]=[];
  let run:PlotPoint[]=[],hasValue=false;
  const closeRun=()=>{
   if(run.length&&(!hideZeroMarks||hasValue))runs.push(run);
   run=[];
   hasValue=false;
  };
  rows.forEach((row,i)=>{
   const value=row[p];
   if(value===null){closeRun();return;}
   hasValue||=value>0;
   run.push({x:x(i),y:pointY(animated(i,p,value))});
  });
  closeRun();
  return runs;
 };
 const isFuture=(index:number)=>lastElapsedHour!==undefined&&index>lastElapsedHour;
 return <><StatisticsChartFrame uniformHours={uniformDayAxis} verticalInset={bars&&!showAllTicks?0:plotInset}
  bottomInset={bars&&!showAllTicks?0:bottomInset} hourColumns={bars&&!showAllTicks?undefined:rows.map((_,i)=>x(i))} label={label} ticks={axisScale||counts||values.some(value=>value!==null)?scale.ticks:[null,null,null,null,null]} xLabels={rows.map((r,i)=>({x:x(i),label:r.label})).filter((_,i)=>showAllTicks||!bars||rows.length<=8||hourlyLabels.has(i)||i===rows.length-1)}><svg className="statistics-chart-shapes" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">{activeRow&&active!==null&&<line data-active-guide="true" x1={x(active)} x2={x(active)} y1={plotInset} y2={baseline} stroke="var(--stat-muted)" strokeOpacity=".6" strokeDasharray="3 4" strokeWidth="1" vectorEffect="non-scaling-stroke"/>}{bars?rows.map((r,i)=><StackedChartBar key={i} x={x(i)} width={Math.min(2.4,58/rows.length)}
  y={showAllTicks?pointY:value=>100-value/scale.max*100}
  segments={visible.map(p=>({key:p,value:r[p]===null?null:animated(i,p,r[p]!),color:`var(--purpose-${p})`}))}/>):plotted.map(p=><g key={p} data-purpose={p}>{uniformDayAxis&&<defs><linearGradient id={id+"-"+p} x2="0%" y2="100%">
  <stop stopColor={`var(--purpose-${p})`} stopOpacity=".29"/>
  <stop offset="100%" stopColor={`var(--purpose-${p})`} stopOpacity=".22"/>
 </linearGradient></defs>}{paths(p).map((points,i)=>points.length>1?<g key={i}><path d={monotonePath(points)+` L ${points.at(-1)!.x},${baseline} L ${points[0]!.x},${baseline} Z`} fill={uniformDayAxis?`url(#${id}-${p})`:`var(--purpose-${p})`} opacity={uniformDayAxis?1:.07}/><path data-series={p} d={monotonePath(points)} fill="none" stroke={"var(--purpose-"+p+")"} strokeWidth="2.25" vectorEffect="non-scaling-stroke"/></g>:null)}</g>)}</svg><div aria-hidden="true" className="statistics-plot-markers">{!bars&&rows.flatMap((r,i)=>plotted.map(p=>r[p]!==null&&(!positiveMarkersOnly||r[p]!>0)?<span key={i+p} data-point-purpose={p} data-active-purpose={active===i?p:undefined} aria-hidden="true" className={"statistics-purpose-marker purpose-"+p+(active===i?" is-active":"")} style={{left:x(i)+"%",top:pointY(animated(i,p,r[p]!))+"%",border:0,outline:active===i?"1px solid var(--surface)":"none",boxShadow:"none"}}/>:null))}</div>{visible.length===0?<span className="statistics-plot-empty" role="status">목적을 선택하세요</span>:rows.map((r,i)=><button key={i} className="statistics-purpose-hit" data-purpose-index={i} type="button" style={{left:(x(i)+(uniformDayAxis&&!bars?2:0))+"%",width:(uniformDayAxis?4:100/rows.length)+"%"}} aria-label={r.label+" · "+(isFuture(i)?"아직 지나지 않은 시간":PURPOSES.map(p=>PURPOSE_LABEL[p]+" "+(r[p]===null?"미수집":formatValue(r[p]!))).join(" · "))} aria-describedby={active===i?id:undefined} onMouseEnter={()=>setActive(i)} onMouseLeave={()=>setActive(null)} onFocus={()=>setActive(i)} onBlur={()=>setActive(null)} onTouchEnd={e=>{e.preventDefault();setActive(i);}} onClick={()=>setActive(i)} onKeyDown={e=>{if(e.key==="Escape"){e.preventDefault();setActive(null);return;}if(!["ArrowLeft","ArrowRight","Home","End"].includes(e.key))return;e.preventDefault();const next=e.key==="Home"?0:e.key==="End"?rows.length-1:Math.min(rows.length-1,Math.max(0,i+(e.key==="ArrowRight"?1:-1)));setActive(next);e.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`[data-purpose-index="${next}"]`)?.focus();}}/>)}
 {active!==null&&activeRow&&<div className="statistics-hour-tooltip-anchor"
  data-side={active<rows.length/2?"right":"left"} style={{left:x(active)+"%"}}>
  <div className="statistics-purpose-tooltip" role="tooltip" id={id}>
   <strong>{activeRow.label}</strong>
   {isFuture(active)?<span>아직 지나지 않은 시간</span>:<>
    {activeTotal!==null&&<span className="statistics-purpose-tooltip-total">합계 {activeTotal}</span>}
    {PURPOSES.map(p=><span key={p}><i className={"purpose-dot purpose-"+p}/>
     {PURPOSE_LABEL[p]} {activeRow[p]===null?"미수집":formatValue(activeRow[p]!)}</span>)}
   </>}
  </div>
 </div>}
 </StatisticsChartFrame><PurposeLegend rows={rows} filter={filter} onFilter={onFilter} unit={unit} showEmptyTotal={showEmptyTotal} recordedTotals={recordedTotals} formatValue={formatLegendValue??(recordedTotals&&unit==="분"?formatValue:undefined)}/></>;
}
