import type {Metrics} from "./behaviorMetrics";
import type {UsageStatistics} from "./BrowserUsageStatistics";
import type {StatisticsRange} from "./StatisticsRangePicker";

type ReadView<T>={data:T|null;pending:boolean;error:string;retained:boolean;sourceRange:StatisticsRange;retry:()=>void};
type Target=Metrics&{host:string};
type Props={range:StatisticsRange;summary:ReadView<Metrics>;usage:ReadView<UsageStatistics>;targets:ReadView<Target[]>;records:(host:string,range:StatisticsRange)=>void;quotaSettings:()=>void};
const count=(value:number|null|undefined)=>value==null?"미확인":`${value}회`;
const duration=(value:number|null|undefined)=>value==null?"미수집":value<60000?`${Math.floor(value/1000)}초`:`${Math.floor(value/3600000)}시간 ${Math.floor(value/60000)%60}분`;
function Scope({view}:{view:Pick<ReadView<unknown>,"retained"|"sourceRange">}){return <small className="statistics-today-scope">{view.retained?"이전 성공 결과 · ":"조회 기간 · "}{view.sourceRange.from} ~ {view.sourceRange.to}</small>;}
function ReadState({name,view}:{name:string;view:Pick<ReadView<unknown>,"pending"|"error"|"retry">}){return <>{view.pending&&<p role="status">{name} 확인 중</p>}{view.error&&<p role="alert">{view.error}</p>}</>;}
/** Today layout reuses authenticated read models. Target access counts are never site durations or quota. */
export default function StatisticsToday({range,summary,usage,targets,records,quotaSettings}:Props){
 const metrics=summary.data,aggregate=usage.data;
 const usageValue=usage.error&&!aggregate?"조회 미확인":usage.pending&&!aggregate?"확인 중":duration(aggregate?.browser_ms);
 const focusValue=summary.error&&!metrics?"조회 미확인":summary.pending&&!metrics?"확인 중":duration(metrics?.active_duration_ms);
 const accessValue=summary.error&&!metrics?"조회 미확인":summary.pending&&!metrics?"확인 중":count(metrics?.total_access);
 return <><section className="statistics-today" aria-label="오늘 통계" data-figma-node="2736:15022">
  <header className="statistics-today-heading"><h4>오늘의 실제 이용시간</h4></header>
  <div className="statistics-today-metrics">
   <article aria-label="오늘 실제 사이트 이용시간"><h5>실제 사이트 이용시간</h5><strong>{usageValue}</strong><p>확인된 기기별 이용시간 합계</p>{usage.retained&&<Scope view={usage}/>}</article>
   <article aria-label="오늘 집중 시간"><h5>집중 시간</h5><strong>{focusValue}</strong><p>세션 실행 시간 · 별도 지표</p>{summary.retained&&<Scope view={summary}/>}</article>
   <article aria-label="오늘 접근"><h5>오늘 접근</h5><strong>{accessValue}</strong><p>반복 {count(metrics?.repeat_access)} · 차단 {count(metrics?.blocked_access)}</p>{summary.retained&&<Scope view={summary}/>}</article>
  </div>
  <div className="statistics-today-read-state"><ReadState name="집계" view={summary}/><ReadState name="이용시간" view={usage}/></div>
  <section className="statistics-today-sites" aria-label="오늘 사이트별 이용시간 비교">
   <h4>오늘의 사이트별 이용시간</h4>
   <p>{targets.data?.length?"접근 기록에서 확인한 사이트입니다. 사이트별 이용시간은 아직 수집되지 않았습니다.":"사이트별 이용시간을 표시할 수집 자료가 없습니다."}</p>
   <div className="statistics-today-chart" role="status" aria-label="사이트별 이용시간 자료 없음">
    <p>사이트별 이용시간 그래프를 표시할 확정 자료가 없습니다.</p>
   </div>
  </section>
  {targets.retained&&<Scope view={targets}/>}
  <div className="statistics-today-table-scroll"><table aria-label="오늘 사이트별 이용 내역"><thead><tr><th>사이트</th><th>오늘 실제 이용</th><th>일일 한도</th><th>남은 시간</th></tr></thead><tbody>{targets.data?.map(target=><tr key={target.host}><td><button type="button" className="statistics-today-site-link" onClick={()=>records(target.host,targets.sourceRange)} aria-label={`${target.host} 접근 기록 보기`}>{target.host}</button></td><td>미수집</td><td>미확인</td><td>미확인</td></tr>)}</tbody></table></div>
  {targets.data?.length===0&&!targets.error&&!targets.pending&&<p>선택 기간에 조회된 사이트 기록이 없습니다.</p>}
  <ReadState name="사이트별" view={targets}/>
  <p>사이트별 시간과 한도는 아직 확인되지 않았습니다. 계정 전체 이용시간은 설치별 한도에 합산하지 않습니다.</p>
 </section>
  <div className="statistics-today-actions" aria-label="오늘 통계 조회와 관련 화면"><button type="button" className="statistics-read-retry" disabled={summary.pending} onClick={summary.retry}>집계 다시 조회</button><button type="button" className="statistics-read-retry" disabled={usage.pending} onClick={usage.retry}>이용시간 다시 조회</button><button type="button" className="statistics-read-retry" disabled={targets.pending} onClick={targets.retry}>사이트별 다시 조회</button><button type="button" onClick={()=>records("",summary.sourceRange)}>전체 접근 기록</button><button type="button" onClick={quotaSettings}>하루 한도 설정</button></div>
 </>;
}
