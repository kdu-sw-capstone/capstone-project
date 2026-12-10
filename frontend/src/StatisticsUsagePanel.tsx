import {type ReactNode} from "react";
import {hourlyUsageScale} from "./StatisticsChartFrame";
import TimeComposition from "./TimeComposition";
import PurposeChart,{PURPOSES,PURPOSE_LABEL,matchesPurposeTotals,uncollectedPurposeHours,togglePurpose,type Purpose,type PurposeFilter,type PurposePoint} from "./StatisticsPurposeCharts";
import {UiError} from "./api";
import {type PolicySite} from "./FocusShared";
import {selectSitePolicy} from "./sitePolicy";
import {TimeLineChart,formatSiteDuration,type SiteHourlyUsage,type SiteTime,type SyntheticUsagePreview} from "./StatisticsUsageCharts";

/** An unknown category is never filled from current site registration or access counts. */
export function purposeTimeTotals(rows:PurposePoint[]|undefined,totals:{label:string;minutes:number|null}[]){if(!matchesPurposeTotals(rows,totals)||new Set(rows!.map(r=>r.label)).size!==rows!.length||rows!.some(r=>PURPOSES.some(p=>r[p]===null)))return null;return PURPOSES.map(p=>({key:p,name:PURPOSE_LABEL[p],ms:rows!.reduce((n,r)=>n+r[p]!,0)*60000,color:`var(--purpose-${p})`,textColor:"var(--foreground)"}));}
type UsageHours=Record<Purpose,number[]>;
export type ForegroundUsage={purposes:UsageHours;registeredPurposes?:UsageHours;sites:Record<string,Partial<UsageHours>>;hasSamples:boolean;recordedDayCount:number|null;enabled:boolean;allSites:boolean;serverObservedMs?:number|null};
const minute=60000;
const formatCompositionDuration=(ms:number)=>formatSiteDuration(ms/minute);
function formatUsageLegendDuration(minutes:number){
 const seconds=Math.floor(Math.round(minutes*minute)/1000);
 if(seconds>=3600)return Math.floor(seconds/3600)+"시간";
 if(seconds>=60)return Math.floor(seconds/60)+"분";
 return seconds+"초";
}
const sum=(values:number[])=>values.reduce((total,value)=>total+value,0);
const validHours=(value:unknown):value is number[]=>Array.isArray(value)&&value.length===24&&value.every(ms=>Number.isSafeInteger(ms)&&ms>=0);
export function parseForegroundUsage(value:unknown,range:{from:string;to:string}):ForegroundUsage{
 const data=value as {from_date?:string;to_date?:string;purpose_hours_ms?:Partial<UsageHours>;registered_purpose_hours_ms?:Partial<UsageHours>|null;site_hours_ms?:Record<string,Partial<UsageHours>>;recorded_day_count?:number;collection_enabled?:boolean;all_sites?:boolean;server_observed_usage_ms?:number|null}|null;
 const purposes=data?.purpose_hours_ms,sites=data?.site_hours_ms,classified=data?.registered_purpose_hours_ms;
 if(data?.from_date!==range.from||data?.to_date!==range.to||!purposes||!sites||Array.isArray(sites)||typeof data.collection_enabled!=="boolean"||
    !PURPOSES.every(p=>validHours(purposes[p]))||classified!=null&&!PURPOSES.every(p=>validHours(classified[p]))||!Object.values(sites).every(site=>site&&Object.entries(site).every(([p,hours])=>PURPOSES.includes(p as Purpose)&&validHours(hours))))
  throw new UiError("이용시간 집계를 확인하지 못했습니다.");
 // The site and purpose views cover the same stored intervals.
 const siteTotals=Object.fromEntries(PURPOSES.map(p=>[p,new Array<number>(24).fill(0)])) as UsageHours;
 for(const site of Object.values(sites)){
  for(const purpose of PURPOSES){
   site[purpose]?.forEach((ms,hour)=>{siteTotals[purpose][hour]+=ms;});
  }
 }
 if(PURPOSES.some(p=>purposes[p]!.some((ms,hour)=>siteTotals[p][hour]!==ms||
    (classified?.[p]?.[hour]??0)>ms)))
  throw new UiError("사이트별 이용시간과 시간대별 합계가 일치하지 않습니다.");
 const hasSamples=PURPOSES.some(p=>sum(purposes[p]!)>0);
 const periodDays=(Date.parse(range.to)-Date.parse(range.from))/86400000+1;
 const recordedDayCount=data.recorded_day_count??(range.from===range.to?Number(hasSamples):null);
 if(recordedDayCount!==null&&(!Number.isSafeInteger(recordedDayCount)||recordedDayCount<0||recordedDayCount>periodDays||(recordedDayCount>0)!==hasSamples))
  throw new UiError("이용시간이 기록된 날짜 수를 확인하지 못했습니다.");
 const observed=data.server_observed_usage_ms;
 const serverObservedMs=observed===null?null:
  typeof observed==="number"&&Number.isSafeInteger(observed)&&observed>=0?observed:undefined;
 return {purposes:purposes as UsageHours,registeredPurposes:(classified??undefined) as UsageHours|undefined,sites,enabled:data.collection_enabled,allSites:data.all_sites===true,hasSamples,recordedDayCount,serverObservedMs};
}
export function classifyLegacyUsage(data:ForegroundUsage,sites:PolicySite[]):ForegroundUsage{
 if(data.registeredPurposes)return data;
 const general=new Array<number>(24).fill(0);
 for(const [host,purposes] of Object.entries(data.sites)){
  if(!purposes.GENERAL||!selectSitePolicy(sites,host))continue;
  purposes.GENERAL.forEach((ms,hour)=>{general[hour]+=ms;});
 }
 return {...data,registeredPurposes:{...data.purposes,GENERAL:general}};
}
export function foregroundUsageTotalMs(observed:ForegroundUsage|null){
 return observed?.hasSamples?sum(PURPOSES.map(p=>sum(observed.purposes[p]))):null;
}
export function hourlyPurposeTotals(observed:ForegroundUsage|null,preview?:SyntheticUsagePreview|null){
 if(preview)return purposeTimeTotals(preview.purposeHours,preview.hours);
 const hours=observed?.registeredPurposes;
 if(!hours||!PURPOSES.some(p=>sum(hours[p])>0))return null;
 return PURPOSES.map(p=>({key:p,name:PURPOSE_LABEL[p],ms:sum(hours[p]),color:`var(--purpose-${p})`,textColor:"var(--foreground)"}));
}
export function selectForegroundSites(data:ForegroundUsage,filter:PurposeFilter){
 const rows:SiteTime[]=[],hours:SiteHourlyUsage[]=[];
 for(const [host,purposes] of Object.entries(data.sites)){
  const slots=Array.from({length:24},(_,hour)=>filter.reduce((total,p)=>total+(purposes[p]?.[hour]??0),0));
  const total=sum(slots);
  if(!total)continue;
  rows.push({host,minutes:total/minute});
  hours.push({host,minutes:slots.map(ms=>ms/minute)});
 }
 return {rows,hours};
}
export default function StatisticsUsagePanel({preview,observed,filter,onFilter,periodControls,lastElapsedHour,view="time",bars=false,periodKey=""}:{periodKey?:string;preview:SyntheticUsagePreview|undefined;observed?:ForegroundUsage;filter:PurposeFilter;onFilter:(value:PurposeFilter)=>void;periodControls:ReactNode;lastElapsedHour?:number;view?:"time"|"composition";bars?:boolean}){
 const hours=observed?.registeredPurposes;
 const measuredHours=uncollectedPurposeHours.map((_,hour)=>!!hours&&PURPOSES.some(p=>hours[p][hour]>0));
 const firstMeasured=measuredHours.indexOf(true);
 const hasSamples=firstMeasured>=0;
 const lastMeasured=measuredHours.lastIndexOf(true);
 const fullHistory=lastElapsedHour===undefined&&observed?.enabled;
 const recordedThrough=lastElapsedHour===undefined?undefined:Math.max(lastElapsedHour,lastMeasured);
 const start=fullHistory?0:Math.max(0,firstMeasured-1);
 const end=fullHistory?23:Math.min(23,lastMeasured+1,recordedThrough??23);
 const observedHours=hours&&hasSamples?uncollectedPurposeHours.map((row,hour)=>
  hour<start||hour>end?row:{label:row.label,FOCUS:hours.FOCUS[hour]/minute,
   DISTRACTION:hours.DISTRACTION[hour]/minute,GENERAL:hours.GENERAL[hour]/minute}
 ):null;
 const attributed=preview&&matchesPurposeTotals(preview.purposeHours,preview.hours);
 const totals=view==="composition"?hourlyPurposeTotals(observed??null,preview):null;
 const timeValues=preview?.hours.map(row=>row.minutes)??observedHours?.map(row=>
  PURPOSES.every(p=>row[p]===null)?null:PURPOSES.reduce((total,p)=>total+(row[p]??0),0))??[];
 const peak=Math.max(0,...timeValues.map(value=>value??0));
 const lowerMax=Math.max(5,Math.ceil(peak/5)*5);
 const timeScale=!preview&&timeValues.some(value=>value!==null)&&peak<=30
  ?{max:lowerMax,ticks:["0분",lowerMax+"분"]}
  :hourlyUsageScale(timeValues);
 return <section className={view==="composition"?"statistics-usage-selection statistics-usage-composition":"statistics-usage-selection"}><header className="statistics-focus-selection-heading"><h4 className="statistics-icon-heading"><img src={view==="time"?"/assets/figma-dashboard/hourly.svg":"/assets/figma-dashboard/pie.svg"} alt=""/>{view==="time"?"시간대별 이용 추이":"이용시간 구성"}</h4>{periodControls}</header><div className="statistics-usage-selected-graph">{view==="time"?<>{attributed?<PurposeChart bars={bars} showAllTicks unit="분" axisScale={timeScale} plotInset={3} rows={preview!.purposeHours!} filter={filter} onFilter={onFilter} label="목적별 시간대별 이용 추이 · SYNTHETIC 예시 · 분"/>:preview?<><TimeLineChart hourly bars={bars} axisScale={timeScale} rows={preview.hours} label="시간대별 이용 추이 · SYNTHETIC 예시 · 분"/><p className="statistics-scope-note">목적별 귀속은 미확인입니다.</p></>:<PurposeChart bars={bars} showAllTicks fullDay periodKey={periodKey} lastElapsedHour={recordedThrough} unit="분" plotInset={3} rows={observedHours??uncollectedPurposeHours} hideZeroMarks recordedTotals={!!observedHours} formatValue={observedHours?formatSiteDuration:undefined} formatLegendValue={observedHours?formatUsageLegendDuration:undefined} filter={filter} onFilter={onFilter} label="시간대별 이용 추이" axisScale={timeScale}/>}</>:<TimeComposition purposeLabels formatAmount={formatCompositionDuration}
    rows={(totals??PURPOSES.map(purpose=>({
     key:purpose,name:PURPOSE_LABEL[purpose],ms:0,color:`var(--purpose-${purpose})`
    }))).map(row=>({...row,selected:filter.includes(row.key)}))}
    onToggle={key=>onFilter(togglePurpose(filter,key as Purpose))}
    label="선택 목적 이용시간" emptyMessage={filter.length?"기록된 이용시간이 0분입니다.":"목적을 선택하세요"}
    unavailable={totals===null} footer=""/>}</div></section>;
}
