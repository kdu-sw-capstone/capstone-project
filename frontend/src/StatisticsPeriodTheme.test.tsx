import {render,screen,fireEvent,cleanup} from '@testing-library/react';import {beforeEach,afterEach,it,expect} from 'vitest';import Picker from './StatisticsRangePicker';import {readFileSync} from 'node:fs';const css=readFileSync('src/statistics-current.css','utf8');
let style:HTMLStyleElement;beforeEach(()=>{style=document.createElement('style');style.textContent=css;document.head.append(style);expect(css).toContain('.statistics-range-dialog');expect(style.sheet!.cssRules.length).toBeGreaterThan(0)});afterEach(()=>{cleanup();style.remove();delete document.documentElement.dataset.theme});
function open(theme:string){document.documentElement.dataset.theme=theme;render(<div className="workspace"><section className="page statistics-current"><Picker value={{from:'2026-09-30',to:'2026-10-06'}} onChange={()=>{}} today="2026-10-06"/></section></div>);fireEvent.click(screen.getByRole('button',{name:'통계 기간 선택'}));return screen.getByRole('dialog')}
it('uses the same foreground color for both parts of a selected range',()=>{
 const d=open('dark');
 const day=d.querySelector('button[data-in-range="true"]:not([aria-pressed="true"])')!;
 const adjacent=d.querySelector('span[data-in-range="true"]')!;
 expect(getComputedStyle(day).color).toBe(getComputedStyle(adjacent).color);
 expect(adjacent).toHaveAttribute('aria-hidden','true');
});
it.each(['dark','light'])('distinguishes the primary action from cancel in %s mode',theme=>{
 const d=open(theme);
 const [cancel,apply]=d.querySelectorAll('footer button');
 expect(getComputedStyle(cancel).backgroundColor).toBe('rgba(0, 0, 0, 0)');
 expect(getComputedStyle(apply).backgroundColor).not.toBe(getComputedStyle(cancel).backgroundColor);
 expect(cancel).toHaveTextContent('취소');
 expect(apply).toHaveAccessibleName('적용');
});
it('links the compact calendar trigger to the visible draft popover',()=>{const d=open('light');expect(screen.getByRole('button',{name:'통계 기간 선택'})).toHaveAttribute('aria-controls',d.id);expect(d.parentElement).toHaveClass('statistics-range-picker');expect(getComputedStyle(d).position).toBe('absolute')});
