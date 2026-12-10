import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {AccessLineChart} from './DashboardCharts';
import type {Metrics} from './behaviorMetrics';
const rows=()=>Array.from({length:24},(_,h):Metrics=>({total_access:h===14?6:h===1?null:0,repeat_access:h===1?null:0,blocked_access:h===1?null:0,repeat_ratio:h===1||h!==14?null:0,active_duration_ms:null,quality:h===1?'NOT_COLLECTED':'PARTIAL',as_of:'2026-11-17T00:00:00Z'}));
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it('시간 구간 hover는 실제 수치만 표시하고 벗어나면 닫는다',()=>{
 render(<AccessLineChart rows={rows()}/>);expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();const hour=screen.getByRole('button',{name:'14:00–14:59 · 접근 6회'});fireEvent.mouseEnter(hour);expect(screen.getByRole('tooltip')).toHaveTextContent('14:00–14:59 · 접근 6회');fireEvent.mouseLeave(hour);expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
});
it('0과 미확인은 별개이며 명시 선택은 새 API를 호출하지 않는다',()=>{
 const fetch=vi.fn();vi.stubGlobal('fetch',fetch);render(<AccessLineChart rows={rows()}/>);fireEvent.click(screen.getByRole('button',{name:'00:00–00:59 · 접근 0회'}));expect(screen.getByRole('tooltip')).toHaveTextContent('접근 0회');fireEvent.click(screen.getByRole('button',{name:'01:00–01:59 · 접근 미확인'}));expect(screen.getByRole('tooltip')).toHaveTextContent('접근 미확인');expect(screen.getByRole('tooltip')).not.toHaveTextContent('0회');expect(fetch).not.toHaveBeenCalled();
});
it('키보드 focus·Escape·blur가 선택과 닫기 의미를 제공한다',()=>{
 render(<AccessLineChart rows={rows()}/>);const hour=screen.getByRole('button',{name:'14:00–14:59 · 접근 6회'});fireEvent.focus(hour);expect(screen.getByRole('tooltip')).toHaveAttribute('id',hour.getAttribute('aria-describedby'));fireEvent.keyDown(hour,{key:'Escape'});expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();fireEvent.focus(hour);fireEvent.blur(hour);expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
});
it('새 조회 배열로 바뀌면 이전 선택은 즉시 폐기하고 새 값만 선택한다',()=>{
 const original=rows();const view=render(<AccessLineChart rows={original}/>);fireEvent.click(screen.getByRole('button',{name:'14:00–14:59 · 접근 6회'}));const next=rows();next[14]={...next[14],total_access:0};view.rerender(<AccessLineChart rows={next}/>);expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();fireEvent.click(screen.getByRole('button',{name:'14:00–14:59 · 접근 0회'}));expect(screen.getByRole('tooltip')).not.toHaveTextContent('6회');
});
it('매우 큰 값도 제출 수치 그대로 표시하고 다른 시간의 늦은 leave는 새 선택을 지우지 않는다',()=>{
 const data=rows();data[23]={...data[23],total_access:Number.MAX_SAFE_INTEGER};render(<AccessLineChart rows={data}/>);const old=screen.getByRole('button',{name:'00:00–00:59 · 접근 0회'}),latest=screen.getByRole('button',{name:`23:00–23:59 · 접근 ${Number.MAX_SAFE_INTEGER}회`});fireEvent.mouseEnter(old);fireEvent.mouseEnter(latest);fireEvent.mouseLeave(old);expect(screen.getByRole('tooltip')).toHaveTextContent(String(Number.MAX_SAFE_INTEGER));
});
