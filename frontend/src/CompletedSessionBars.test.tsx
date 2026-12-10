import {render,screen,fireEvent} from '@testing-library/react';
import {expect,it} from 'vitest';
import {CompletedSessionBars} from './StatisticsFocusPanel';
const rows=[{from:'2026-11-16',label:'2026-11-16',count:2},{from:'2026-11-17',label:'2026-11-17',count:0},{from:'2026-11-18',label:'2026-11-18',count:null}];
it('keeps bars without permanent points/numbers and shows count only on pointer/focus/tap',()=>{const {container}=render(<CompletedSessionBars rows={rows}/>);expect(container.querySelectorAll('.statistics-chart-shapes path')).toHaveLength(1);expect(container.querySelectorAll('.statistics-chart-point,.statistics-chart-value,circle')).toHaveLength(0);expect(screen.queryByRole('tooltip')).toBeNull();const hit=screen.getByRole('button',{name:'2026-11-16 · 완료 세션 2회'});fireEvent.pointerEnter(hit);expect(screen.getByRole('tooltip')).toHaveTextContent('2회2026-11-16');fireEvent.pointerLeave(hit);expect(screen.queryByRole('tooltip')).toBeNull();fireEvent.click(hit);expect(screen.getByRole('tooltip')).toBeInTheDocument();fireEvent.keyDown(hit,{key:'Escape'});expect(screen.queryByRole('tooltip')).toBeNull();});
it('keyboard selects zero separately from unknown and clears on blur',()=>{render(<CompletedSessionBars rows={rows}/>);const first=screen.getByRole('button',{name:'2026-11-16 · 완료 세션 2회'});first.focus();fireEvent.keyDown(first,{key:'ArrowRight'});expect(screen.getByRole('button',{name:'2026-11-17 · 완료 세션 0회'})).toHaveFocus();expect(screen.getByRole('tooltip')).toHaveTextContent('0회2026-11-17');fireEvent.keyDown(document.activeElement!,{key:'End'});expect(screen.getByRole('tooltip')).toHaveTextContent('—2026-11-18');fireEvent.blur(document.activeElement!);expect(screen.queryByRole('tooltip')).toBeNull();});

it("plots an 11-session bucket in proportion to the period total and keeps the exact count",()=>{
 const {container}=render(<CompletedSessionBars rows={[{...rows[0],count:11},{...rows[1],count:4},rows[2]]}/>);
 expect(Array.from(container.querySelectorAll(".statistics-y-axis span"),node=>node.textContent)).toEqual(["0","1","2","3","4"]);
 const bars=[...container.querySelectorAll(".statistics-chart-shapes path")];
 expect(bars).toHaveLength(2);
 expect(bars[0].getAttribute("d")).toContain(String(100-11*100/15));
 expect(bars[1].getAttribute("d")).toContain(String(100-4*100/15));
 fireEvent.click(screen.getByRole("button",{name:rows[0].label+" · 완료 세션 11회"}));
 expect(screen.getByRole("tooltip")).toHaveTextContent("11회");
 expect(screen.getByRole("tooltip")).toHaveTextContent("기간 합계의 73.3%");
});
