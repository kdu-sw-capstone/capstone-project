import HourlyAccessTrend from "./HourlyAccessTrend";
import type {PurposePoint} from "./StatisticsPurposeCharts";
import {DashboardRefreshContext} from "./DashboardRefreshContext";
import {DashboardChartHeading} from "./DashboardCharts";
import {hourlyRunDuration} from "./hourlyRunDuration";
import ConfirmedRunMetric from "./ConfirmedRunMetric";
import {useEffect,useState,useContext} from 'react';
import {ApiError,request,message} from './api';
import {analysisRange,parseMetrics,parseHourly,QUALITY,showCount,type Metrics} from './behaviorMetrics';
import {metricPercentage} from './metricPercentage';
type Result<T>={value:T|null;error:string;pending:boolean};
type Snapshot={key:string;summary:Result<Metrics>;hours:Result<Metrics[]>;busy:boolean};
export type AnalysisProps={ownerKey:string;from:string;to:string;compact?:boolean;purposeHours?:PurposePoint[]};
export default function BehaviorAnalysis({ownerKey,from,to,compact=false}:AnalysisProps){
 const epoch=useContext(DashboardRefreshContext),key=JSON.stringify([ownerKey,from,to,epoch]);const [retry,setRetry]=useState(0);
 const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
 useEffect(()=>{let live=true;const abort=new AbortController();const empty={value:null,error:'',pending:true};
  if(compact)return;
  setSnapshot({key,summary:empty,hours:empty,busy:true});
  async function load(){
   try{if(!ownerKey)throw Error('계정 범위를 확인한 뒤 조회해 주세요.');const query=analysisRange(from,to);
    const read=async<T,>(path:string,parse:(v:unknown)=>T):Promise<Result<T>>=>{try{return {value:parse(await request<unknown>(path+'?'+query,'GET',undefined,{signal:abort.signal})),error:'',pending:false};}catch(e){if(live&&e instanceof ApiError&&e.status===401){live=false;abort.abort();setSnapshot({key,summary:{value:null,error:message(e),pending:false},hours:{...empty,pending:false},busy:false});window.dispatchEvent(new Event('focurve:authentication-expired'));}return {value:null,error:message(e),pending:false};}};
    const publish=(update:Partial<Pick<Snapshot,'summary'|'hours'>>)=>{
     if(!live)return;
     setSnapshot(current=>{if(!live||current?.key!==key)return current;const next={...current,...update};return {...next,busy:next.summary.pending||next.hours.pending};});
    };
    void read('/statistics/summary',parseMetrics).then(summary=>publish({summary}));
    void read('/statistics/hourly',parseHourly).then(hours=>publish({hours}));
   }catch(e){if(live)setSnapshot({key,summary:{value:null,error:message(e),pending:false},hours:{value:null,error:message(e),pending:false},busy:false});}
  }void load();return()=>{live=false;abort.abort();};
 },[key,retry,compact]);
 const view=snapshot?.key===key?snapshot:null;
 const summary=view?.summary.value,hours=view?.hours.value;
 const percent=(v:number|null)=>v===null?'미확인':metricPercentage(v)+'%';
 if(compact)return <section className="card dashboard-hourly-chart dashboard-purpose-chart">
  <DashboardChartHeading icon="hourly" title="시간대별 접근 추이" range=""/>
  <HourlyAccessTrend owner={ownerKey} from={from} to={to} live fullDay/>
 </section>;
 return <section className="card access-pattern" aria-label="행동 지표와 시간대 분석">
  <div className="panel-heading"><h4>행동 지표와 시간대별 접근 패턴</h4><button disabled={!view||view.busy&&!view.summary.error&&!view.hours.error} onClick={()=>setRetry(n=>n+1)}>분석 다시 조회</button></div>
  <p className="muted">한국 시간 기준 · 접수된 접근 기록입니다. 이용시간·확인 집중량·실제 제한 효과와 구분합니다. 늦게 접수된 기록은 다시 조회할 때 당시 발생 시간대에 반영됩니다.</p>
  {(!view||view.busy)&&<p role="status">{!view||view.summary.pending&&view.hours.pending?'분석 기록을 확인하고 있습니다.':view.summary.pending?'접근 지표를 확인하고 있습니다.':'시간대 기록을 확인하고 있습니다.'}</p>}
  {view?.summary.error&&<p role="alert">접근 지표: {view.summary.error}</p>}
  {summary&&<><ConfirmedRunMetric milliseconds={summary.active_duration_ms}/><dl aria-label="접근 지표"><dt>접근</dt><dd>{showCount(summary.total_access)}</dd><dt>반복 접근</dt><dd>{showCount(summary.repeat_access)}</dd><dt>반복 비율</dt><dd>{percent(summary.repeat_ratio)}</dd><dt>수집 상태</dt><dd>{QUALITY[summary.quality]}</dd></dl><p className="muted">접근 지표 조회 시각 {summary.as_of} · 반복 비율의 분모는 이 조회 범위의 접근 수입니다.</p></>}
  {view?.hours.error&&<p role="alert">시간대 분석: {view.hours.error}</p>}
  {hours&&<div className="table-card"><table><caption>00~23시 접근·반복 기록 · 빈 시간대는 수집 완료 또는 0건을 뜻하지 않습니다.</caption><thead><tr><th>시간대</th><th>접근</th><th>반복 접근</th><th>차단 접근</th><th>반복 비율</th><th>확정 RUN 합계</th><th>접근 수집 상태</th></tr></thead><tbody>{hours.map((row,hour)=><tr key={hour}><th scope="row">{String(hour).padStart(2,'0')}시</th><td>{showCount(row.total_access)}</td><td>{showCount(row.repeat_access)}</td><td>{showCount(row.blocked_access)}</td><td>{percent(row.repeat_ratio)}</td><td>{hourlyRunDuration(row.active_duration_ms)}</td><td>{QUALITY[row.quality]}</td></tr>)}</tbody></table><p className="muted">시간대 기록 조회 시각 {hours[0].as_of} · 개별 시간대 비율을 합산하거나 평균내지 않습니다. RUN은 보존된 확정 구간의 시간대 합계이며 빈 구간·0은 전체 수집 완료를 뜻하지 않습니다. 브라우저 시간대별 이용시간은 미수집 상태로 이 값에 대입하지 않습니다.</p></div>}
 </section>;
}
