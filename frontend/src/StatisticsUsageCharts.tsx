import {useId,useState} from "react";
import SiteUsageIntervals,{useSiteUsageHistory} from "./SiteUsageIntervals";
import type {Purpose,PurposePoint} from "./StatisticsPurposeCharts";
import {formatFinishedTime,SiteMark} from "./FocusShared";
import StatisticsChartFrame,{accessCountScale,chartScale,chartX,ChartPoint,MissingPoint,hourlyUsageScale,type ChartScale} from "./StatisticsChartFrame";
import {monotonePath,type PlotPoint} from "./statisticsMonotoneCurve";
export type TimePoint={label:string;axisLabel?:string;minutes:number|null};
export type SiteTime={host:string;minutes:number|null;purpose?:Purpose};
export type SiteHourlyUsage={host:string;minutes:(number|null)[]};
export type SyntheticUsagePreview={kind:"SYNTHETIC_PREVIEW";owner:string;from:string;to:string;flow:TimePoint[];hours:TimePoint[];sites:SiteTime[];siteHours?:SiteHourlyUsage[];previousSites?:SiteTime[];purposeFlow?:PurposePoint[];purposeHours?:PurposePoint[];purposeAccess?:PurposePoint[];sessionGoalNames?:Readonly<Record<string,string|null>>};
export function validPreview(value:SyntheticUsagePreview|undefined,owner:string,from:string,to:string){return !!value&&value.kind==="SYNTHETIC_PREVIEW"&&value.owner===owner&&value.from===from&&value.to===to&&[value.flow,value.hours,value.sites].every(rows=>Array.isArray(rows)&&rows.length>0&&rows.length<=100&&rows.every(r=>r.minutes===null||Number.isFinite(r.minutes)&&r.minutes>=0))&&new Set(value.sites.map(r=>r.host)).size===value.sites.length;}
export function TimeLineChart({rows,label,axisScale,unit="분",showPoints=true,showAllTicks=false,recordedAccess=false,hourly=false,bars=false}:{rows:TimePoint[];bars?:boolean;label:string;axisScale?:ChartScale;unit?:string;showPoints?:boolean;showAllTicks?:boolean;recordedAccess?:boolean;hourly?:boolean}){
 const x=(i:number)=>2+chartX(i,rows.length)*.96;const values=rows.map(row=>row.minutes),counts=unit==="회",scale=axisScale??(counts?accessCountScale(values):chartScale(values,recordedAccess)),runs:PlotPoint[][]=[];let run:PlotPoint[]=[];
 const highest=Math.max(0,...values.filter((value):value is number=>value!==null));
 if(recordedAccess){
  if(values.some(value=>(value??0)>0))runs.push(values.map((value,i)=>({x:x(i),y:94-(value??0)/scale.max*88})));
 }else{
  values.forEach((value,i)=>{if(value===null){if(run.length)runs.push(run);run=[];}else run.push({x:x(i),y:94-value/scale.max*88});});
  if(run.length)runs.push(run);
 }
 return <StatisticsChartFrame verticalInset={6} hourColumns={hourly?rows.map((_,i)=>x(i)):undefined} label={label} ticks={axisScale||counts||values.some(v=>v!==null)?scale.ticks:[null,null,null,null,null]} xLabels={rows.map((r,i)=>({x:x(i),label:r.axisLabel??r.label})).filter((_,i)=>showAllTicks||hourly||rows.length<=8||i%4===0||i===rows.length-1)}><svg className="statistics-chart-shapes" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">{bars?values.map((value,i)=>(value??0)>0&&<rect key={i} data-time-bar=""
  x={x(i)-29/rows.length} y={94-value!/scale.max*88} width={58/rows.length} height={value!/scale.max*88} fill="var(--stat-line)"/>):runs.map((points,i)=>points.length>1?<g key={i}><path d={monotonePath(points)+` L ${points.at(-1)!.x},94 L ${points[0]!.x},94 Z`} fill="var(--stat-line)" opacity=".1"/><path data-series="time" d={monotonePath(points)} fill="none" stroke="var(--stat-line)" strokeWidth="2" vectorEffect="non-scaling-stroke"/></g>:null)}</svg>{values.map((value,i)=>recordedAccess&&(value??0)===0?null:value===null?<MissingPoint key={i} x={x(i)} label={rows[i].label+" · 미수집"}/>:<span key={i} className={value>0?"statistics-positive-point":undefined}><ChartPoint visibleMarker={!bars&&(!counts||value>0)} x={x(i)} y={94-value/scale.max*88} label={!showPoints?"":rows.length>8&&i%4!==0&&value!==highest?"":String(Number(value.toFixed(1)))} description={rows[i].label+" · "+Number(value.toFixed(1))+unit} zero={value===0&&showPoints}/></span>)}</StatisticsChartFrame>;
}
export function siteBarColor(host:string){const key=host.toLowerCase().replace(/^www\./,"");const known:Record<string,number>={"youtube.com":0,"github.com":1,"instagram.com":2,"notion.so":3};let hash=0;for(const c of key)hash=(hash*31+c.charCodeAt(0))>>>0;return `var(--site-color-${known[key]??hash%6})`;}
export function formatSiteDuration(minutes:number){
 const ms=Math.round(minutes*60000);
 const hours=Math.floor(ms/3600000),remainder=ms%3600000;
 return hours?hours+"시간"+(remainder?" "+formatFinishedTime(remainder):""):formatFinishedTime(ms);
}
function siteUsageTotalLabel(rows:SiteTime[],uncollected:boolean,observed:boolean){
 if(uncollected||rows.some(row=>row.minutes===null))return "미수집";
 const total=rows.reduce((sum,row)=>sum+(row.minutes??0),0);
 return observed?formatSiteDuration(total):`${Math.floor(total/60)}시간 ${Math.floor(total%60)}분`;
}
export function SiteTimeBars({rows,onOpen}:{rows:SiteTime[];onOpen?:(host:string)=>void}){
 const known=rows.filter((row):row is SiteTime&{minutes:number}=>row.minutes!==null)
  .sort((a,b)=>b.minutes-a.minutes);
 const total=known.reduce((sum,row)=>sum+row.minutes,0);
 return <div className="statistics-site-time-scroll"><div className="statistics-site-time-bars" aria-label="사이트별 이용시간">
  {known.map(row=>{
   const percentage=total>0?row.minutes/total*100:0;
   const Row=onOpen?"button":"div";
   return <Row className="statistics-site-time-row" key={row.host} type={onOpen?"button":undefined} onClick={onOpen?()=>onOpen(row.host):undefined}>
    <SiteMark host={row.host}/>
    <span className="statistics-site-time-host" title={row.host}>{row.host}</span>
    <strong>{formatSiteDuration(row.minutes)}</strong>
    <span className="statistics-site-time-track chart-motion-bar-track" aria-hidden="true">
     <i style={{width:percentage+"%",minWidth:percentage>0?2:0,backgroundColor:siteBarColor(row.host)}}/>
    </span>
    <span className="statistics-site-time-share">{percentage.toFixed(1)}%</span>
   </Row>;
  })}
  {rows.some(row=>row.minutes===null)&&<p>시간 미수집 사이트는 순위에서 제외했습니다.</p>}
 </div></div>;
}

export function StatisticsChartPicker({scope,options,value,onChange}:{
 scope:string;options:readonly string[];value:number;onChange:(value:number)=>void;
}){
 return <div className="statistics-site-time-views">
  <span>{scope}</span>
  <details className="statistics-chart-picker"
   onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))event.currentTarget.open=false;}}
   onKeyDown={event=>{if(event.key==="Escape"&&event.currentTarget.open){event.preventDefault();event.currentTarget.open=false;event.currentTarget.querySelector("summary")?.focus();}}}>
   <summary aria-label={"차트 보기: "+options[value]}>{options[value]}</summary>
   <div className="statistics-chart-options" role="group" aria-label="차트 종류">
    <strong>차트 종류</strong>
    {options.map((label,index)=><button key={label} type="button" aria-pressed={index===value}
     onClick={event=>{
      onChange(index);
      const picker=event.currentTarget.closest("details");
      if(picker){picker.open=false;picker.querySelector("summary")?.focus();}
     }}>{label}</button>)}
   </div>
  </details>
 </div>;
}

export function SiteTimeChart({owner,rows,siteHours,from,to,previousSites,recordedDayCount,lastElapsedHour,uncollected=false,observed=false}:{owner?:string;rows:SiteTime[];uncollected?:boolean;observed?:boolean;siteHours?:SiteHourlyUsage[];from:string;to:string;previousSites?:SiteTime[];recordedDayCount?:number|null;lastElapsedHour?:number}){
 const views=["bars","pie","line"] as const;
 const viewLabels=["막대","원형","선 그래프"];
 const [viewIndex,setViewIndex]=useState(0);
 const [activeSlice,setActiveSlice]=useState<string|null>(null);
 const [selectedHost,setSelectedHost]=useState<string|null>(null);
 const history=useSiteUsageHistory(observed?owner:undefined,selectedHost,from,to);
 const browserCount=history.view?.data?.browser_count;
 const view=views[viewIndex];
 const ranked=rows.filter((row):row is SiteTime&{minutes:number}=>row.minutes!==null)
  .sort((a,b)=>b.minutes-a.minutes);
 const known=ranked.filter(row=>row.minutes>0);
 const total=known.reduce((sum,row)=>sum+row.minutes,0);
 const maxPieSlices=24;
 const slices=view==="pie"?known.slice(0,maxPieSlices).map(row=>({label:row.host,minutes:row.minutes})):[];
 if(view==="pie"&&known.length>maxPieSlices){
  const rest=known.slice(maxPieSlices);
  slices.push({label:`기타 사이트 ${rest.length}개`,minutes:rest.reduce((sum,row)=>sum+row.minutes,0)});
 }
 let end=0;
 const portions=slices.map((slice,index)=>{
  const start=end;
  const percent=slice.minutes/total*100;
  end=index===slices.length-1?100:start+percent;
  const angle=(start+end)/200*2*Math.PI;
  return {...slice,start,end,percent,color:siteBarColor(slice.label),x:50+30*Math.sin(angle),y:50-30*Math.cos(angle)};
 });
 const selected=portions.find(slice=>slice.label===activeSlice);
 const selectedSite=rows.find(row=>row.host===selectedHost);
 if(selectedSite){
 const previousMinutes=previousSites?.find(site=>site.host===selectedSite.host)?.minutes;
 const change=selectedSite.minutes!==null&&previousMinutes!=null&&Number.isFinite(previousMinutes)&&previousMinutes>0
  ? (selectedSite.minutes-previousMinutes)/previousMinutes*100 : null;
 const previousTotal=previousSites?.every(site=>site.minutes!==null)
  ? previousSites.reduce((sum,site)=>sum+site.minutes!,0) : 0;
 const share=selectedSite.minutes!==null&&total>0?selectedSite.minutes/total*100:null;
 const shareChange=share!==null&&previousMinutes!=null&&previousTotal>0
  ? share-previousMinutes/previousTotal*100 : null;
 const days=observed?recordedDayCount??0:(Date.parse(to)-Date.parse(from))/86400000+1;
 const average=selectedSite.minutes!==null&&Number.isInteger(days)&&days>0?selectedSite.minutes/days:null;
 const showDuration=(minutes:number)=>formatFinishedTime(Math.round(minutes*60000));
 return <div className="statistics-site-detail">
  <header className="statistics-site-detail-heading">
   <h5><SiteMark host={selectedSite.host}/>{selectedSite.host}</h5>
  </header>
  <div className="statistics-site-detail-body">
   <section className="statistics-site-time-line"><h6>시간대별 이용시간</h6><SiteHourlyChart rows={[selectedSite]} siteHours={siteHours} lastElapsedHour={lastElapsedHour}/></section>
   <dl>
    <div><dt>총 사용시간</dt><dd>{selectedSite.minutes===null?"미수집":showDuration(selectedSite.minutes)}</dd><SiteDetailChange change={change}/></div>
    <div><dt>전체 대비</dt><dd>{share===null?"미수집":share.toFixed(1)+"%"}</dd><SiteDetailChange change={shareChange} unit="%p"/></div>
    <div><dt>{observed?"하루 평균 사용시간 · 기록일 기준":"하루 평균 사용시간"}</dt><dd>{average===null?"미확인":showDuration(average)}</dd><SiteDetailChange change={average===null?null:change}/></div>
    {observed&&<div><dt>기기</dt>
     <dd>{browserCount!==undefined?browserCount+"대":history.view?.error?"조회 실패":history.view&&!history.view.pending?"집계 대기":"조회 중"}</dd>
     <small>{browserCount!==undefined?"사용 기록을 보낸 브라우저 설치 기준":history.view?.error?"이용 기록을 다시 조회해 주세요.":history.view&&!history.view.pending?"서버 업데이트 후 기기 수가 표시돼요.":"사용 기록을 확인하고 있어요."}</small>
    </div>}
   </dl>
  </div>
  {observed&&owner&&<SiteUsageIntervals {...history}/>}
 </div>;
 }
 return <>
  <p className="statistics-site-time-total">사용시간 : <strong>{siteUsageTotalLabel(rows,uncollected,observed)}</strong></p>
  <StatisticsChartPicker scope={view==="line"?"시간당":"사이트별"} options={viewLabels} value={viewIndex}
   onChange={index=>{setActiveSlice(null);setViewIndex(index);}}/>
  {view==="line"?<>
   <div className="statistics-site-time-line" key={from+":"+to}>
    <SiteHourlyChart rows={ranked} siteHours={siteHours} lastElapsedHour={lastElapsedHour} overview/>
   </div>
  </>:view==="bars"?<SiteTimeBars key={from+":"+to} rows={rows} onOpen={host=>{setSelectedHost(host);requestAnimationFrame(()=>document.querySelector(".statistics-site-detail")?.scrollIntoView?.({block:"nearest"}));}}/>:total===0?null:
   <div className="statistics-site-time-pie" key={from+":"+to}>
    <ul className="statistics-site-time-legend">
     {portions.map(slice=><li key={slice.label}>
      <button type="button" onMouseEnter={()=>setActiveSlice(slice.label)} onMouseLeave={()=>setActiveSlice(null)} onFocus={()=>setActiveSlice(slice.label)} onBlur={()=>setActiveSlice(null)} onClick={()=>setActiveSlice(slice.label)} onKeyDown={event=>{if(event.key==="Escape")setActiveSlice(null);}}><i aria-hidden="true" style={{background:slice.color}}/>{slice.label}</button>
      <span className="sr-only"> {slice.percent.toFixed(1)}%</span>
     </li>)}
    </ul>
    <div className="statistics-site-time-disc chart-motion-round" onPointerLeave={()=>setActiveSlice(null)} style={{background:`conic-gradient(${portions.map(slice=>`${slice.color} ${slice.start}% ${slice.end}%`).join(",")})`}}>
     <svg className="statistics-site-time-hover" viewBox="0 0 100 100" aria-hidden="true">
      {portions.map(slice=>{
       const point=(percent:number)=>[50+50*Math.sin(percent/100*2*Math.PI),50-50*Math.cos(percent/100*2*Math.PI)].join(" ");
       const d=slice.percent===100?"M 50 0 A 50 50 0 1 1 50 100 A 50 50 0 1 1 50 0 Z":
        `M 50 50 L ${point(slice.start)} A 50 50 0 ${slice.percent>50?1:0} 1 ${point(slice.end)} Z`;
       return <path key={slice.label} d={d} data-active={activeSlice===slice.label} onPointerEnter={()=>setActiveSlice(slice.label)}/>;
      })}
     </svg>
     {portions.length>1&&<svg className="statistics-site-time-separators" viewBox="0 0 100 100">
      {portions.map(slice=>{
       const angle=slice.start/100*2*Math.PI;
       return <line key={slice.label} x1="50" y1="50" x2={50+50*Math.sin(angle)} y2={50-50*Math.cos(angle)}/>;
      })}
     </svg>}
     {portions.filter(slice=>slice.percent>=8).map(slice=>
      <span key={slice.label} className="statistics-site-time-slice" title={slice.label} style={{left:(portions.length===1?50:slice.x)+"%",top:(portions.length===1?50:slice.y)+"%"}}>{slice.percent.toFixed(1)}%</span>)}
     {selected&&<div className="statistics-site-time-tooltip" role="tooltip">
      <i aria-hidden="true" style={{background:selected.color}}/>
      <span>{selected.label} · {formatFinishedTime(Math.round(selected.minutes*60000))}</span>
     </div>}
    </div>

   </div>}

 </>;
}

function SiteHourlyChart({rows,siteHours,lastElapsedHour=23,overview=false}:{
 rows:SiteTime[];siteHours?:SiteHourlyUsage[];lastElapsedHour?:number;overview?:boolean;
}){
 const [activeHour,setActiveHour]=useState<number|null>(null);
 const tooltipId=useId();
 const hosts=new Set(rows.map(row=>row.host));
 const series=(siteHours??[]).filter(site=>hosts.has(site.host)&&site.minutes.length===24&&
  site.minutes.every(value=>value===null||Number.isFinite(value)&&value>=0)&&site.minutes.some(value=>(value??0)>0));
 if(!series.length)return null;
 const scale=hourlyUsageScale(series.flatMap(site=>site.minutes));
 const x=(hour:number)=>2+96*hour/23;
 const topInset=overview?2:6;
 const y=(minutes:number)=>94-minutes/scale.max*(94-topInset);
 const hours=Array.from({length:24},(_,hour)=>({x:x(hour),label:`${String(hour).padStart(2,"0")}시`}));
 const activeSites=activeHour===null?[]:series.flatMap(site=>{
  const minutes=site.minutes[activeHour]??0;
  return minutes>0?[{host:site.host,minutes}]:[];
 }).sort((a,b)=>b.minutes-a.minutes);
 const activeTotal=activeSites.reduce((total,site)=>total+site.minutes,0);
 return <>
  <StatisticsChartFrame verticalInset={topInset} bottomInset={6} label="사이트별 시간대별 이용시간" ticks={scale.ticks} hourColumns={hours.map(hour=>hour.x)} xLabels={hours}>
   <svg className="statistics-chart-shapes" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
    <g className="chart-motion-line">
    {series.map(site=>{
     const color=siteBarColor(site.host);
     const paths=siteHourlyPaths(site.minutes.map((value,hour)=>hour>lastElapsedHour&&value===0?null:value),x,y);
     return <g key={site.host}>
      <path className="statistics-site-hour-area" d={paths.area} fill={color}/>
      <path data-site-series={site.host} d={paths.line} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke"/>
     </g>;
    })}
    </g>
    {activeHour!==null&&<line x1={x(activeHour)} x2={x(activeHour)} y1="6" y2="94"
     stroke="var(--stat-muted)" strokeOpacity=".6" strokeDasharray="3 4" vectorEffect="non-scaling-stroke"/>}
   </svg>
   {series.flatMap(site=>site.minutes.map((value,hour)=>value===null||value===0?null:
    <span key={site.host+":"+hour} className="statistics-site-hour-point chart-motion-point" style={{left:x(hour)+"%",top:y(value)+"%",background:siteBarColor(site.host)}} title={`${site.host} · ${hours[hour].label} · ${formatFinishedTime(Math.round(value*60000))}`}/>))}
   {hours.map(({x,label},hour)=>{
    const selected=activeHour===hour;
    const select=()=>setActiveHour(hour);
    const clear=()=>setActiveHour(previous=>previous===hour?null:previous);
    return <button key={hour} type="button" className="statistics-purpose-hit"
     style={{left:x+"%",width:96/23+"%"}} aria-label={label+" 사이트 이용시간"}
     aria-describedby={selected?tooltipId:undefined}
     onMouseEnter={select} onMouseLeave={clear} onFocus={select} onBlur={clear} onClick={select}
     onKeyDown={event=>{if(event.key==="Escape")clear();}}/>;
   })}
   {activeHour!==null&&<div className="statistics-hour-tooltip-anchor" data-side={activeHour<12?"right":"left"}
    style={{left:x(activeHour)+"%"}}>
    <div id={tooltipId} role="tooltip" className="statistics-purpose-tooltip statistics-site-hour-tooltip">
     <strong>{hours[activeHour].label}</strong>
     {activeSites.length>0?<>
      <span className="statistics-purpose-tooltip-total">합계 {formatSiteDuration(activeTotal)}</span>
      {activeSites.slice(0,4).map(site=><span key={site.host}>
       <i className="purpose-dot" aria-hidden="true" style={{background:siteBarColor(site.host)}}/>
       <span className="statistics-site-hour-host" title={site.host}>{site.host}</span>
       <span>{formatSiteDuration(site.minutes)}</span>
      </span>)}
      {activeSites.length>4&&<small>외 {activeSites.length-4}개 사이트</small>}
     </>:<span>이용 기록 없음</span>}
    </div>
   </div>}
  </StatisticsChartFrame>
  <ul className="statistics-site-time-legend statistics-site-hour-legend" tabIndex={overview?0:undefined} aria-label={overview?"그래프에 표시된 사이트":undefined}>
   {series.map(site=><li key={site.host}><i aria-hidden="true" style={{background:siteBarColor(site.host)}}/>{site.host}</li>)}
  </ul>
 </>;
}

function siteHourlyPaths(minutes:(number|null)[],x:(hour:number)=>number,y:(minutes:number)=>number){
 const lines:string[]=[],areas:string[]=[];
 let points:PlotPoint[]=[];
 function finishRun(){
  const baseline=y(0);
  const used=points.map(point=>point.y<baseline);
  const firstUse=used.indexOf(true);
  if(firstUse<0)return;
  const lastUse=used.lastIndexOf(true);
  // Keep a baseline point on either side of the measured runs.
  const visible=points.slice(Math.max(0,firstUse-1),lastUse+2);
  if(visible.length<2)return;
  const line=monotonePath(visible);
  const first=visible[0],last=visible[visible.length-1];
  lines.push(line);
  areas.push(`${line} L ${last.x} ${baseline} L ${first.x} ${baseline} Z`);
 }
 minutes.forEach((value,hour)=>{
  if(value===null){
   finishRun();
   points=[];
  }else points.push({x:x(hour),y:y(value)});
 });
 finishRun();
 return {line:lines.join(" "),area:areas.join(" ")};
}

function SiteDetailChange({change,unit="%"}:{change:number|null;unit?:"%"|"%p"}){
 if(change===null||!Number.isFinite(change))return <small className="statistics-site-time-change">비교할 직전 기간 기록 없음</small>;
 const rounded=Number(Math.abs(change).toFixed(1));
 if(rounded===0)return null;
 const decreased=change<0;
 return <span className="statistics-site-time-change" data-direction={decreased?"down":"up"}>
  <span aria-hidden="true">{decreased?"↘":"↗"}</span>
  {rounded.toFixed(1)}{unit}
 </span>;
}
