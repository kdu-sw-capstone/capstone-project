/** Existing Metrics.active_duration_ms only. Never fills usage API focus_ms. */
export default function ConfirmedRunMetric({milliseconds}:{milliseconds:number|null}){
 const valid=typeof milliseconds==='number'&&Number.isSafeInteger(milliseconds)&&milliseconds>=0;
 return <div aria-label="확정 RUN 집중량"><dl><dt>조회 구간의 확정 RUN 합계</dt><dd>{valid?`${Math.floor(milliseconds/60000)}분 ${Math.floor(milliseconds/1000)%60}초`:'미확인'}</dd></dl><p className="muted">Server가 보존한 확정 RUN 구간의 조회 범위 내 합계입니다. 0은 미관측 구간이 없다는 뜻이 아닙니다. 일시정지·미확인 공백·목표 초과분을 더하지 않으며 브라우저 이용시간과 합산하지 않습니다.</p></div>;
}
