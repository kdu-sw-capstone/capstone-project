import {useState} from "react";
import {render,screen,fireEvent} from "@testing-library/react";
import {expect,it,vi} from "vitest";
import Fields,{automaticWindowOffset} from "./ReservationWindowFields";
import Editor,{newBlockWindow} from "./SiteReservationEditor";
import {type RuleWhen} from "./TimeRuleEditor";
const weekly={recurrence:"WEEKLY",weekdays:[1,3],start_local:"09:00",end_local:"10:00",end_day_offset:0,timezone:"Asia/Seoul",dst_gap:"SKIP",dst_overlap:"EARLIER_ONCE"} as const;
function Form({initial={...weekly,weekdays:[1,3]}}:{initial?:RuleWhen}){const [value,set]=useState(initial);return <><Fields value={value} onChange={set}/><output data-testid="raw">{JSON.stringify(value)}</output></>;}
it("derives midnight crossing and exact 24h directly from clocks",()=>{render(<Form/>);expect(screen.queryByRole("combobox")).not.toBeInTheDocument();expect(screen.queryByLabelText("종료 날짜")).not.toBeInTheDocument();fireEvent.change(screen.getByLabelText("종료 시각"),{target:{value:"08:00"}});expect(screen.getByTestId("raw").textContent).toContain('"end_day_offset":1');expect(screen.getByText(/자정을 넘어/)).toBeInTheDocument();fireEvent.change(screen.getByLabelText("종료 시각"),{target:{value:"09:00"}});expect(screen.getByText(/같은 시각까지 24시간/)).toBeInTheDocument();expect(automaticWindowOffset("09:00","10:00")).toBe(0);});
it("changes circular weekdays while preserving timezone and DST source",()=>{render(<Form/>);fireEvent.click(screen.getByRole("button",{name:"화요일"}));const raw=JSON.parse(screen.getByTestId("raw").textContent!);expect(raw).toMatchObject({weekdays:[1,2,3],timezone:"Asia/Seoul",dst_gap:"SKIP",dst_overlap:"EARLIER_ONCE"});expect(screen.getByRole("button",{name:"화요일"})).toHaveAttribute("aria-pressed","true");expect(screen.queryByLabelText("기준 시간대")).not.toBeInTheDocument();expect(screen.queryByLabelText("종료일")).not.toBeInTheDocument();});
it("edits a saved one-time window in Korean wall-clock dates, including midnight",()=>{
 render(<Form initial={{recurrence:"ONCE",start_at:"2026-11-18T00:00:00.000Z",end_at:"2026-11-18T01:00:00.000Z"}}/>);
 expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
 expect(screen.queryByRole("group",{name:"차단 요일"})).not.toBeInTheDocument();
 expect(screen.getByLabelText("시작 날짜·시각")).toHaveValue("2026-11-18T09:00");
 fireEvent.change(screen.getByLabelText("시작 날짜·시각"),{target:{value:"2026-11-26T23:58"}});
 fireEvent.change(screen.getByLabelText("종료 날짜·시각"),{target:{value:"2026-11-27T00:03"}});
 expect(JSON.parse(screen.getByTestId("raw").textContent!)).toEqual({
  recurrence:"ONCE",start_at:"2026-11-26T14:58:00.000Z",end_at:"2026-11-26T15:03:00.000Z",
 });
 expect(screen.getByLabelText("종료 날짜·시각")).toHaveValue("2026-11-27T00:03");
});

it("preserves existing ONCE raw value rather than guessing a local date mapping",()=>{const change=vi.fn();render(<Fields value={{recurrence:"ONCE",start_at:"2026-11-18T00:00:00.000Z",end_at:"2026-11-18T01:00:00.000Z"}} onChange={change}/>);expect(screen.getByText(/지정 날짜에 한 번 차단/)).toBeInTheDocument();expect(change).not.toHaveBeenCalled();});
it("switches restriction tabs without changing quota or allowing a pending usage decision to save",()=>{const change=vi.fn(),save=vi.fn();render(<Editor value={{kind:"SITE_TIME",scope:{host:"example.org",include_subdomains:true},enabled:true,daily_limit_ms:1800000,windows:[newBlockWindow()]}} rows={[]} id="test" creating busy={false} loaded blocked={false} pending={false} change={change} save={save} close={vi.fn()} conflict={null} openExisting={vi.fn()}/>);fireEvent.click(screen.getByRole("tab",{name:"사용시간 제한"}));expect(screen.getByRole("button",{name:"예약 추가"})).toBeEnabled();expect(screen.queryByRole("button",{name:"예약 저장"})).not.toBeInTheDocument();expect(change).not.toHaveBeenCalled();expect(save).not.toHaveBeenCalled();fireEvent.click(screen.getByRole("tab",{name:"시간대 제한"}));expect(screen.getByRole("button",{name:"예약 저장"})).toBeEnabled();});
