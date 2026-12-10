import {useId,useState,type CSSProperties,type ReactNode} from "react";
export type ChartScale = {max: number; ticks: (number | string)[]};

export function hourlyUsageScale(minutes: (number | null)[]): ChartScale {
 const peakMinutes = Math.max(0, ...minutes.map(value => value ?? 0));
 const hours = Math.max(1, Math.ceil(peakMinutes / 60));
 return {max: hours * 60, ticks: ["0분", hours + "시간"]};
}

export function chartScale(values:(number|null)[],integer:boolean){const highest=Math.max(0,...values.filter((n):n is number=>n!==null));const quantum=integer||highest>=1?1:.25;const step=Math.max(quantum,Math.ceil(highest/4/quantum)*quantum);return {max:step*4,ticks:Array.from({length:5},(_,i)=>Number((step*i).toFixed(2)))};}
export function accessCountScale(values:(number|null)[]):ChartScale{
 const peak=Math.max(0,...values.map(value=>value??0));
 const max=Math.max(5,Math.ceil(peak/5)*5);
 return {max,ticks:Array.from({length:6},(_,index)=>Math.round(max*index/5))};
}

export function StackedChartBar({x,width,y,segments}:{
 x:number;width:number;y:(value:number)=>number;segments:{key:string;value:number|null;color:string}[];
}){
 let total=0;
 return <>{segments.map(({key,value,color})=>{
  if(value===null||value<=0)return null;
  const bottom=y(total);
  total+=value;
  const top=y(total);
  return <rect key={key} data-purpose={key} x={x-width/2} y={top} width={width} height={bottom-top} fill={color}/>;
 })}</>;
}

export const dayAxisX=(hour:number)=>2+4*hour;
export const hourlyLabels:ReadonlySet<number>=new Set([0,6,12,18,23]);
export const chartX=(index:number,count:number)=>count===1?50:index*100/Math.max(1,count-1);
const position=(x:number,y:number):CSSProperties=>({left:`${x}%`,top:`${y}%`});
export function ChartPoint({x,y,label,zero=false,description,visibleMarker=false,markerSize,markerColors}:{x:number;y:number;label:string;zero?:boolean;description?:string;visibleMarker?:boolean;markerSize?:number;markerColors?:string[]}){
 const [selected,setSelected]=useState(false),tooltipId=useId();
 const size=markerSize??(markerColors?.length?8:4);
 const markerFill=markerColors&&markerColors.length>1?
  "linear-gradient(to right, "+markerColors.map((color,index)=>color+" "+index*100/markerColors.length+"% "+(index+1)*100/markerColors.length+"%").join(",")+")":
  markerColors?.[0]??"var(--stat-line)";
 return <span className={"statistics-chart-point"+(zero?" statistics-chart-zero":"")} data-visible-marker={visibleMarker||undefined} style={{...position(x,y),...(visibleMarker?{width:size,height:size,border:0,borderRadius:"50%",background:markerFill,boxShadow:"none"}:{})}} title={description??label}>
  <button type="button" className="statistics-point-hit" aria-label={description??label} aria-describedby={selected?tooltipId:undefined} onMouseEnter={()=>setSelected(true)} onMouseLeave={()=>setSelected(false)} onFocus={()=>setSelected(true)} onBlur={()=>setSelected(false)} onClick={()=>setSelected(true)} onKeyDown={event=>{if(event.key==="Escape"){event.preventDefault();setSelected(false);}}}/>
  <span className="statistics-chart-value" data-align={x===0?"start":x===100?"end":"middle"}>{label}</span>
  {selected&&<span role="tooltip" id={tooltipId} className="statistics-point-tooltip" data-align={x<20?"start":x>80?"end":"middle"}>{description??label}</span>}
 </span>;
}
export function MissingPoint({x,label}:{x:number;label:string}){return <span className="statistics-chart-missing" style={position(x,100)} title={label} aria-label={label}>—</span>;}
export default function StatisticsChartFrame({label,ticks,xLabels,children,verticalInset=0,bottomInset=verticalInset,hourColumns,uniformHours=false}:{label:string;ticks:(number|string|null)[];xLabels:{x:number;label:string}[];children:ReactNode;verticalInset?:number;bottomInset?:number;hourColumns?:number[];uniformHours?:boolean}){
 const fullHourAxis=hourColumns?.length===24&&xLabels.length===24;
 const hasLowerMargin=bottomInset>verticalInset;
 const dayAxis=fullHourAxis&&uniformHours;
 const columns=dayAxis?Array.from({length:25},(_,hour)=>dayAxisX(hour)):hourColumns;
 const labels=dayAxis?columns!.map((x,hour)=>({
  x,label:String(hour).padStart(2,"0")+"시"
 })):xLabels;
 const gridTicks=hourColumns?[0,ticks.length-1]:ticks.map((_,index)=>index);
 const tickOffset=(i:number)=>i*(100-verticalInset-bottomInset)/Math.max(1,ticks.length-1);
 return <div className={hourColumns?"statistics-chart-frame statistics-chart-frame-hourly":"statistics-chart-frame"} role="img" aria-label={label} data-grid-count={gridTicks.length} data-full-hour-axis={fullHourAxis||undefined} data-uniform-hours={dayAxis||undefined}><div className="statistics-y-axis" aria-hidden="true">{gridTicks.map(i=><span key={i} style={{bottom:`${bottomInset+tickOffset(i)}%`}}>{ticks[i]??""}</span>)}</div><div className="statistics-chart-plot">
 {columns?.map((x,i)=><span key={i} className="statistics-hour-column" style={{left:`${x}%`,top:`${verticalInset}%`,bottom:hasLowerMargin?0:`${verticalInset}%`}} aria-hidden="true"/>)}{gridTicks.map(i=><span key={i} className="statistics-chart-gridline" data-baseline={i===ticks.length-1||undefined} style={{top:`${verticalInset+tickOffset(i)}%`}} aria-hidden="true"/>)}{hasLowerMargin&&<span className="statistics-chart-gridline statistics-chart-floor" aria-hidden="true"/>}
 {children}</div><div className="statistics-x-axis" aria-hidden="true">{labels.map((tick,i)=><span key={i} style={{left:`${tick.x}%`}} data-mobile-hide={!fullHourAxis&&xLabels.length>5&&i%2===1&&i!==xLabels.length-1?"true":undefined} data-align={tick.x===0?"start":tick.x===100?"end":"middle"}>{tick.label}</span>)}</div></div>;}

export function EmptyChartFrame({label,message,xLabels}:{label:string;message:string;xLabels:{x:number;label:string}[]}){return <StatisticsChartFrame label={label} ticks={[null,null,null,null,null]} xLabels={xLabels}>{xLabels.length>0&&<span className="statistics-empty-grid" aria-hidden="true"/>}<span className="statistics-plot-empty" role="status"><span>{message}</span></span></StatisticsChartFrame>;}
