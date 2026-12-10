import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import SessionNote from './SessionNote';
import PurposeChart,{PURPOSES} from './StatisticsPurposeCharts';
import {request} from './api';
vi.mock('./api',()=>({request:vi.fn(),ApiError:class extends Error{},message:()=> 'error'}));
afterEach(()=>{cleanup();vi.resetAllMocks();});
it('history memo only reads saved text and exposes no write control',async()=>{vi.mocked(request).mockResolvedValue({text:'Saved note',version:1});render(<SessionNote sessionId="a" readOnly/>);await screen.findByText('Saved note');expect(screen.queryByRole('textbox')).toBeNull();expect(screen.queryByRole('button')).toBeNull();expect(vi.mocked(request).mock.calls.every(c=>c[1]==='GET')).toBe(true);});
it('known zero points remain above the plot edge and missing observations have no point',()=>{const {container}=render(<PurposeChart rows={[{label:'00',FOCUS:0,DISTRACTION:null,GENERAL:1},{label:'01',FOCUS:2,DISTRACTION:0,GENERAL:null}]} filter={PURPOSES} onFilter={()=>{}} label="proof"/>);const points=container.querySelectorAll<HTMLElement>('[data-point-purpose]');expect(points).toHaveLength(4);expect(points[0].style.top).toBe('88%');expect(points[0]).toHaveClass('statistics-purpose-marker');expect(container.querySelectorAll('.statistics-hour-column')).toHaveLength(2);expect(container.querySelector('[data-active-guide]')).toBeNull();fireEvent.click(screen.getByRole('button',{name:/01 · 집중 2/}));expect(container.querySelectorAll('[data-active-guide]')).toHaveLength(1);expect(screen.getByRole('tooltip')).toHaveTextContent('집중 2분');});
