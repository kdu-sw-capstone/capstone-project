import {fireEvent,render,screen} from "@testing-library/react";
import {useRef,useState} from "react";
import {expect,it,vi} from "vitest";
import {ReservationPreviewContext,type PreviewDraft,previewValid,previewDefaults} from "./ReservationPreviewControls";
import Editor,{newBlockWindow} from "./SiteReservationEditor";
const policy={kind:"SITE_TIME" as const,scope:{host:"example.org",include_subdomains:true},enabled:true,daily_limit_ms:1800000,windows:[newBlockWindow()]};
function Harness({save=vi.fn(),change=vi.fn()}:{save?:()=>void;change?:(p:object)=>void}){const drafts=useRef(new Map<string,PreviewDraft>()),[open,setOpen]=useState(true);return <ReservationPreviewContext.Provider value={{key:"executor-a:policy-a",drafts:drafts.current}}>{open?<Editor value={policy} rows={[]} id="policy-a" creating={false} busy={false} loaded blocked={false} pending={false} save={save} change={change} close={()=>setOpen(false)} conflict={null} openExisting={vi.fn()}/>:<button onClick={()=>setOpen(true)}>다시 열기</button>}</ReservationPreviewContext.Provider>;}
it("retains usage and window drafts across tab switches and reopening without policy writes",()=>{
 const save=vi.fn(),change=vi.fn();
 render(<Harness save={save} change={change}/>);
 const tab=(name:string)=>fireEvent.click(screen.getByRole("tab",{name}));
 tab("사용시간 제한");
 fireEvent.change(screen.getByLabelText("사용 가능 시간 · 시간"),{target:{value:"2"}});
 fireEvent.click(screen.getByLabelText("기간 없음"));
 fireEvent.change(screen.getByLabelText("한도 적용 시작일"),{target:{value:"2026-11-22"}});
 fireEvent.change(screen.getByLabelText("한도 적용 종료일"),{target:{value:"2026-11-23"}});
 fireEvent.change(screen.getByLabelText("잠금 시간 · 분"),{target:{value:"45"}});
 fireEvent.click(screen.getByLabelText("반복 잠금"));
 expect(screen.queryByLabelText("예약 시작일")).not.toBeInTheDocument();
 expect(screen.getByLabelText("한도 적용 시작일")).toBeEnabled();
 tab("시간대 제한");
 fireEvent.click(screen.getByLabelText("기간 없음"));
 fireEvent.change(screen.getByLabelText("예약 시작일"),{target:{value:"2026-11-20"}});
 fireEvent.change(screen.getByLabelText("예약 종료일"),{target:{value:"2026-11-27"}});
 tab("사용시간 제한");
 expect(screen.getByLabelText("사용 가능 시간 · 시간")).toHaveValue("2");
 fireEvent.click(screen.getByRole("button",{name:"예약 목록"}));
 fireEvent.click(screen.getByRole("button",{name:"다시 열기"}));
 expect(screen.getByRole("tab",{name:"사용시간 제한"})).toHaveAttribute("aria-selected","true");
 expect(screen.getByLabelText("잠금 시간 · 분")).toHaveValue("45");
 expect(screen.getByLabelText("반복 잠금")).toBeChecked();
 expect(screen.getByLabelText("한도 적용 시작일")).toHaveValue("2026-11-22");
 expect(screen.getByLabelText("한도 적용 종료일")).toHaveValue("2026-11-23");
 fireEvent.click(screen.getByRole("button",{name:"변경사항 저장"}));
 expect(screen.getByText(/실제 차단은 적용하지/)).toBeInTheDocument();
 tab("시간대 제한");
 expect(screen.getByLabelText("예약 시작일")).toHaveValue("2026-11-20");
 expect(screen.getByLabelText("예약 종료일")).toHaveValue("2026-11-27");
 expect(save).not.toHaveBeenCalled();
 expect(change).not.toHaveBeenCalled();
});
it("keeps timed duration while toggling all-day lock and flags reversed dates in window mode",()=>{
 render(<Harness/>);
 fireEvent.click(screen.getByRole("tab",{name:"사용시간 제한"}));
 fireEvent.change(screen.getByLabelText("잠금 시간 · 분"),{target:{value:"40"}});
 fireEvent.click(screen.getByLabelText("종일 잠금"));
 expect(screen.queryByLabelText("잠금 시간 · 분")).not.toBeInTheDocument();
 fireEvent.click(screen.getByLabelText("일정 시간 잠금"));
 expect(screen.getByLabelText("잠금 시간 · 분")).toHaveValue("40");
 fireEvent.click(screen.getByRole("tab",{name:"시간대 제한"}));
 fireEvent.click(screen.getByLabelText("기간 없음"));
 fireEvent.change(screen.getByLabelText("예약 시작일"),{target:{value:"2026-11-27"}});
 fireEvent.change(screen.getByLabelText("예약 종료일"),{target:{value:"2026-11-20"}});
 expect(screen.getByText(/날짜 순서를 확인/)).toBeInTheDocument();
 fireEvent.click(screen.getByLabelText("기간 없음"));
 expect(screen.getByLabelText("예약 시작일")).toBeDisabled();
 expect((screen.getByLabelText("예약 시작일") as HTMLInputElement).value).toMatch(/\d{2}\.\s*\d{2}\.\s*\d{2}\.\s*\([월화수목금토일]\)/);
 expect(screen.getByLabelText("예약 종료일")).toHaveValue("∞");
 expect(screen.queryByText(/날짜 순서를 확인/)).not.toBeInTheDocument();
});
it("keeps UI preview values across light/dark changes and clears stale preview confirmation on edits",()=>{render(<Harness/>);fireEvent.click(screen.getByRole("tab",{name:"사용시간 제한"}));fireEvent.click(screen.getByRole("button",{name:"변경사항 저장"}));for(const theme of ["dark","light"]){document.documentElement.dataset.theme=theme;expect(screen.getByLabelText("사용 가능 시간 · 분")).toHaveValue("30");}fireEvent.change(screen.getByLabelText("사용 가능 시간 · 분"),{target:{value:"25"}});expect(screen.queryByText(/실제 차단은 적용하지/)).not.toBeInTheDocument();delete document.documentElement.dataset.theme;});
it("requires valid use and lock durations",()=>{const d={...previewDefaults(),tab:"usage" as const};expect(previewValid(d)).toBe(true);expect(previewValid({...d,usageHours:"0",usageMinutes:"0"})).toBe(false);expect(previewValid({...d,usageHours:"24",usageMinutes:"1"})).toBe(false);expect(previewValid({...d,lockMinutes:"61"})).toBe(false);});

it("supports plain numeric typing in both duration pickers, preserving empty and two-digit input",()=>{
 render(<Harness/>);
 fireEvent.click(screen.getByRole("tab",{name:"사용시간 제한"}));
 for(const field of ["사용 가능 시간","잠금 시간"]){
  for(const unit of ["시간","분"]){
   const input=screen.getByRole("combobox",{name:field+" · "+unit});
   expect(input).toHaveAttribute("type","text");
   expect(input).toHaveAttribute("inputmode","numeric");
   fireEvent.change(input,{target:{value:""}});
   expect(input).toHaveValue("");
   fireEvent.change(input,{target:{value:"07"}});
   expect(input).toHaveValue("07");
   fireEvent.change(input,{target:{value:"7e1"}});
   expect(input).toHaveValue("07");
  }
 }
});

it("does not attach preview number/date constraints to the production save form",()=>{const save=vi.fn();render(<Harness save={save}/>);fireEvent.click(screen.getByRole("tab",{name:"사용시간 제한"}));const duration=screen.getByLabelText("사용 가능 시간 · 분") as HTMLInputElement;expect(duration.form).toBeNull();fireEvent.change(duration,{target:{value:"99"}});expect(screen.getByRole("button",{name:"변경사항 저장"})).toBeDisabled();fireEvent.click(screen.getByRole("tab",{name:"시간대 제한"}));fireEvent.click(screen.getByRole("button",{name:"예약 저장"}));expect(save).toHaveBeenCalledOnce();});

it("enables dates when no period is unchecked and keeps weekdays available",()=>{
 render(<Harness/>);
 const noPeriod=screen.getByLabelText("기간 없음");
 expect(noPeriod).toBeChecked();
 expect(screen.getByLabelText("예약 시작일")).toBeDisabled();
 expect(screen.getByRole("button",{name:"월요일"})).toBeEnabled();
 fireEvent.click(noPeriod);
 expect(noPeriod).not.toBeChecked();
 expect(screen.getByLabelText("예약 시작일")).toBeEnabled();
 expect(screen.getByLabelText("예약 종료일")).toBeEnabled();
});
