import {afterEach,expect,it} from 'vitest';
import {cleanup,render,screen} from '@testing-library/react';
import {AccessLineChart} from './DashboardCharts';
import type {Metrics} from './behaviorMetrics';
const data=(last:number)=>Array.from({length:24},(_,h):Metrics=>({total_access:h===23?last:0,repeat_access:0,blocked_access:0,repeat_ratio:h===23&&last>0?0:null,active_duration_ms:0,quality:'PARTIAL',as_of:'2026-11-17T00:00:00Z'}));
afterEach(cleanup);
function plot(container:HTMLElement){const svg=container.querySelector('svg')!,line=svg.querySelector('g>line')!,points=svg.querySelector('polyline')!.getAttribute('points')!.split(' ').map(p=>Number(p.split(',')[0]));return {svg,left:Number(line.getAttribute('x1')),points,ticks:[...svg.querySelectorAll('g>text')].slice(0,6).map(n=>n.textContent)};}
it('긴 축은 값과 박스를 보존하면서 여백·데이터·선택 영역을 함께 맞춘다',()=>{
 const n=Number.MAX_SAFE_INTEGER,{container}=render(<AccessLineChart rows={data(n)}/>),p=plot(container);expect(p.left).toBeGreaterThan(36);expect(p.svg).toHaveAttribute('viewBox','0 0 520 190');const max=Math.max(5,Math.ceil(n/5)*5);expect(p.ticks).toEqual(['0',String(max)]);expect(p.points[0]).toBe(p.left);expect(p.points[23]).toBe(496);
 const first=screen.getByRole('button',{name:'00:00–00:59 · 접근 0회'}),last=screen.getByRole('button',{name:`23:00–23:59 · 접근 ${n}회`});for(const [button,x] of [[first,p.left],[last,496]] as const){expect(parseFloat(button.style.left)+parseFloat(button.style.width)/2).toBeCloseTo(x/520*100,6);}
});
it('보통 수치의 기존 36..496 좌표와 눈금은 유지한다',()=>{
 const {container}=render(<AccessLineChart rows={data(3)}/>),p=plot(container);expect(p.left).toBe(36);expect(p.points[0]).toBe(36);expect(p.points[23]).toBe(496);expect(p.ticks).toEqual(['0','5']);expect(p.svg.querySelectorAll('.dashboard-hour-column')).toHaveLength(24);expect([...p.svg.querySelectorAll('text')].slice(-5).map(n=>n.textContent)).toEqual(['00시','06시','12시','18시','23시']);
});
