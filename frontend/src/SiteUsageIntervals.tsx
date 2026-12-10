import {request,UiError} from "./api";
import {analysisRange} from "./behaviorMetrics";
import {useScopedRead} from "./DashboardCharts";
import {formatFinishedTime} from "./FocusShared";
import {PURPOSE_LABEL,type Purpose} from "./StatisticsPurposeCharts";

type UsageInterval={started_at:string;ended_at:string;purpose:Purpose;duration_ms:number};
type UsageHistory={items:UsageInterval[];has_more:boolean;browser_count?:number};

const timestamp=new Intl.DateTimeFormat("ko-KR",{
 timeZone:"Asia/Seoul",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23",
});

export function useSiteUsageHistory(owner:string|undefined,host:string|null,from:string,to:string){
 const scope=JSON.stringify([owner,host,from,to]);
 return useScopedRead(scope,async signal=>{
  if(!owner||!host)return null;
  const history=await request<UsageHistory>(
   "/statistics/foreground-site-usage/intervals?"+analysisRange(from,to)+"&host="+encodeURIComponent(host),
   "GET",undefined,{signal});
  if(!history||!Array.isArray(history.items)||typeof history.has_more!=="boolean"||history.items.some(item=>
   !item||!Object.hasOwn(PURPOSE_LABEL,item.purpose)||!Number.isSafeInteger(item.duration_ms)||item.duration_ms<0||
   !Number.isFinite(Date.parse(item.started_at))||Date.parse(item.ended_at)-Date.parse(item.started_at)!==item.duration_ms))
   throw new UiError("이용 기록의 시작·종료 시각과 이용시간을 확인하지 못했습니다.");
  const count=history.browser_count;
  return {...history,browser_count:typeof count==="number"&&Number.isSafeInteger(count)&&count>=0?count:undefined};
 });
}

export default function SiteUsageIntervals({view,retry}:ReturnType<typeof useSiteUsageHistory>){
 const history=view?.data;
 return <section className="statistics-site-intervals" aria-label="실제 이용 기록">
  <h6>실제 이용 기록</h6>
  {!view||view.pending?<p role="status">이용 기록 확인 중</p>:view.error?<p role="alert">이용 기록을 불러오지 못했습니다. <button type="button" onClick={retry}>다시 조회</button></p>:
   history?.items.length?<div className="table-scroll" role="region" aria-label="사이트 이용 기록 표 스크롤" tabIndex={0}><table aria-label="사이트 이용 구간">
    <thead><tr><th scope="col">사용 시작</th><th scope="col">사용 종료</th><th scope="col">이용시간</th><th scope="col">분류</th></tr></thead>
    <tbody>{history.items.map((interval,index)=><tr key={interval.started_at+":"+interval.ended_at+":"+index}>
     <td><time dateTime={interval.started_at}>{timestamp.format(new Date(interval.started_at))}</time></td>
     <td><time dateTime={interval.ended_at}>{timestamp.format(new Date(interval.ended_at))}</time></td>
     <td>{formatFinishedTime(interval.duration_ms)}</td><td>{PURPOSE_LABEL[interval.purpose]}</td>
    </tr>)}</tbody>
   </table></div>:<p>이 기간에 측정한 이용 구간이 없습니다.</p>}
  {history?.has_more&&<small>최근 50개 이용 구간을 보여 줍니다.</small>}
 </section>;
}
