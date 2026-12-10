import {render,screen,fireEvent} from "@testing-library/react";
import {expect,it,vi} from "vitest";
import {readFileSync} from "node:fs";
import Editor,{newBlockWindow} from "./SiteReservationEditor";
const value={kind:"SITE_TIME" as const,scope:{host:"example.org",include_subdomains:true},enabled:true,daily_limit_ms:1800000,windows:[newBlockWindow()]};
it("resets the browser fieldset and keeps ordinary document scrolling",()=>{const style=document.createElement("style");style.textContent=readFileSync("src/reservation.css","utf8");document.head.append(style);try{const {container}=render(<div className="workspace"><section><section className="reservation-page"><Editor value={value} rows={[]} id="id" creating busy={false} loaded blocked={false} pending={false} change={vi.fn()} save={vi.fn()} close={vi.fn()} conflict={null} openExisting={vi.fn()}/></section></section></div>);const fieldset=container.querySelector(".reservation-site-editor>fieldset")!,form=fieldset.parentElement!;expect(getComputedStyle(fieldset).borderTopWidth).toBe("0px");expect(getComputedStyle(fieldset).padding).toBe("0px");expect(getComputedStyle(fieldset).margin).toBe("0px");expect(getComputedStyle(screen.getByRole("heading",{name:"사이트"})).fontSize).toBe("16px");expect(getComputedStyle(form).overflow).toBe("visible");expect(getComputedStyle(form).maxHeight).toBe("none");expect(getComputedStyle(container.querySelector(".reservation-actions")!).position).toBe("static");}finally{style.remove();}});
it("uses one site picker and one save action for daily quotas",()=>{
 const {container}=render(<Editor value={value} rows={[]} id="id" creating busy={false} loaded blocked={false} pending={false} change={vi.fn()} save={vi.fn()} close={vi.fn()} conflict={null} openExisting={vi.fn()} saveQuotas={vi.fn()} persistMetadata/>);
 expect(screen.queryByRole("heading",{name:"대상 사이트"})).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole("tab",{name:"사용시간 제한"}));
 expect(screen.getByLabelText("사용 가능 시간 · 분")).toBeVisible();
 expect(screen.queryByLabelText("예약 사이트 도메인")).not.toBeInTheDocument();
 expect(screen.getAllByRole("button",{name:"사이트 추가"})).toHaveLength(1);
 expect(container.querySelectorAll(".reservation-actions .reservation-primary")).toHaveLength(1);
});
