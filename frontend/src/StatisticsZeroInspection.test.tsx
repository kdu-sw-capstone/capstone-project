import {cleanup,fireEvent,render,screen} from "@testing-library/react";
import {afterEach,expect,it} from "vitest";
import {HourlyBars} from "./StatisticsPage";
import type {Metrics} from "./behaviorMetrics";
afterEach(cleanup);
it("zero access counts produce no visible bar or circle but keep their accessible value",()=>{const rows=Array.from({length:24},(_,hour)=>({total_access:hour===14?3:0,blocked_access:0,repeat_access:0,repeat_ratio:null,active_duration_ms:null,quality:"PARTIAL",as_of:"2026-11-18T00:00:00.000Z"})) as Metrics[];const {container}=render(<HourlyBars rows={rows}/>);expect(container.querySelectorAll('[data-visible-marker]')).toHaveLength(1);expect(container.querySelectorAll('.statistics-chart-zero')).toHaveLength(23);const zero=screen.getByRole('button',{name:'00시 · 0회'});fireEvent.focus(zero);expect(screen.getByRole('tooltip')).toHaveTextContent('0회');expect(zero).toHaveAttribute('aria-describedby');});
