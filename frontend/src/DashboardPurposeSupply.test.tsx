import PurposeChart from "./StatisticsPurposeCharts";
import {AccessLineChart} from "./DashboardCharts";
import {fireEvent,render,screen} from "@testing-library/react";
import {afterEach,it,expect,vi} from "vitest";
import BehaviorAnalysis from "./BehaviorAnalysis";
const metric={total_access:3,repeat_access:0,blocked_access:0,repeat_ratio:0,active_duration_ms:0,quality:"COMPLETE" as const,as_of:"2026-11-18T00:00:00Z"},rows=Array.from({length:24},(_,i)=>({label:String(i).padStart(2,"0")+"시",FOCUS:1,DISTRACTION:2,GENERAL:0}));
afterEach(()=>vi.unstubAllGlobals());
it("plots deduplicated hourly counts and summarizes them in the tooltip",async()=>{
 const records=[
  {event_id:"first",purpose:"FOCUS",occurred_at:"2026-11-18T03:30:00Z"},
  {event_id:"second",purpose:"DISTRACTION",occurred_at:"2026-11-18T03:30:08Z"},
  {event_id:"second",purpose:"DISTRACTION",occurred_at:"2026-11-18T03:30:08Z"},
  {event_id:"outside",occurred_at:"2026-11-18T15:00:00Z"},
 ];
 vi.stubGlobal("fetch",vi.fn(async()=>Response.json({items:records,next_cursor:null})));
 const {container}=render(<BehaviorAnalysis ownerKey="a" from="2026-11-18" to="2026-11-18" compact/>);
 const hit=await screen.findByRole("button",{name:"12시 · 2회"});
 expect(container.querySelectorAll('[data-access-count="1"]')).toHaveLength(1);
 expect([...container.querySelectorAll(".statistics-y-axis span")].map(node=>node.textContent)).toEqual(["0회","5회"]);
 expect(container.querySelectorAll(".statistics-hour-column")).toHaveLength(25);
 expect([...container.querySelectorAll(".statistics-x-axis > span")].map(tick=>tick.textContent)).toEqual(Array.from({length:25},(_,hour)=>String(hour).padStart(2,"0")+"시"));
 fireEvent.mouseEnter(hit);
 expect(screen.getByRole("tooltip")).toHaveTextContent(/12시 · 접근 2회.*집중 1회.*방해 1회.*일반 0회/);
 expect(screen.getByRole("tooltip")).not.toHaveTextContent("30분");
 const guide=container.querySelector("[data-access-guide]");
 expect(guide).toHaveAttribute("x1",guide?.getAttribute("x2"));
 fireEvent.mouseLeave(screen.getByRole("button",{name:"12시 · 2회"}));
 expect(container.querySelector("[data-access-guide]")).toBeNull();
 expect(screen.getByRole("button",{name:"일반 0회"})).toBeInTheDocument();
 fireEvent.click(screen.getByRole("button",{name:"집중 1회"}));
 expect(screen.getByRole("button",{name:"12시 · 1회"})).toBeInTheDocument();
});
it("actual total-count points mark positive observations only, with zero/unknown kept distinct",()=>{const rows=Array.from({length:24},()=>({...metric,total_access:0}));rows[3]={...metric,total_access:null} as never;rows[8]={...metric,total_access:2};const {container}=render(<AccessLineChart rows={rows}/>);expect(container.querySelectorAll("circle[data-access-point]")).toHaveLength(1);expect(container.querySelector("circle[data-access-point=\"8\"]")).toHaveAttribute("cy","102");expect(screen.getByRole("button",{name:"00:00–00:59 · 접근 0회"})).toBeInTheDocument();expect(screen.getByRole("button",{name:"03:00–03:59 · 접근 미확인"})).toBeInTheDocument();});

it("returns recorded purpose and total curves to the baseline after the last access",()=>{
 const bins=rows.map((row,i)=>({...row,FOCUS:null,DISTRACTION:i===0?2:i===1?3:i===12?3:null,GENERAL:0}));
 const purpose=render(<PurposeChart rows={bins} filter={["FOCUS","DISTRACTION","GENERAL"]} onFilter={()=>{}} label="접근" recordedAccess recordedTotals/>);
 const lines=purpose.container.querySelectorAll("path[data-series]");
 expect(lines).toHaveLength(1);
 expect(lines[0].getAttribute("d")).toMatch(/98,88$/);
 expect(purpose.container.querySelectorAll("[data-point-purpose]")).toHaveLength(3);
 const total=render(<AccessLineChart rows={bins.map(row=>({...metric,total_access:row.DISTRACTION}))} recordedAccess/>);
 const points=total.container.querySelector("polyline")?.getAttribute("points")?.split(" ");
 expect(points).toHaveLength(24);
 expect(points?.slice(2,12).every(point=>point.endsWith(",154"))).toBe(true);
 expect(points?.at(-1)).toMatch(/,154$/);
});


it("connects hourly access through an empty hour and hides the series with its legend filter",async()=>{
 const records=[
  {event_id:"a",purpose:"DISTRACTION",occurred_at:"2026-11-18T03:30:00Z"},
  {event_id:"b",purpose:"DISTRACTION",occurred_at:"2026-11-18T05:45:00Z"},
  {event_id:"c",purpose:"FOCUS",occurred_at:"2026-11-18T04:15:00Z"},
 ];
 vi.stubGlobal("fetch",vi.fn(async()=>Response.json({items:records,next_cursor:null})));
 const {container}=render(<BehaviorAnalysis ownerKey="a" from="2026-11-18" to="2026-11-18" compact/>);
 await screen.findByRole("button",{name:"14시 · 1회"});
 const line=container.querySelector('[data-access-series="DISTRACTION"]');
 const d=line?.getAttribute("d")??"";
 expect(d.match(/M /g)).toHaveLength(1);
 expect(d).toContain(" 54,97");
 expect(container.querySelector('[data-access-area="DISTRACTION"]')).toBeInTheDocument();
 fireEvent.click(screen.getByRole("button",{name:"방해 2회"}));
 expect(container.querySelector('[data-access-series="DISTRACTION"]')).toBeNull();
 expect(screen.getByRole("button",{name:"13시 · 1회"})).toBeInTheDocument();
});

it("keeps crowded markers on the hour grid and shows their category counts",async()=>{
 const records=[30,31,32,36].map(minute=>({event_id:String(minute),purpose:minute===31?"DISTRACTION":"GENERAL",
  occurred_at:`2026-11-18T03:${minute}:00Z`}));
 vi.stubGlobal("fetch",vi.fn(async()=>Response.json({items:records,next_cursor:null})));
 const {container}=render(<BehaviorAnalysis ownerKey="a" from="2026-11-18" to="2026-11-18" compact/>);
 const hit=await screen.findByRole("button",{name:"12시 · 4회"});
 const dots=[...container.querySelectorAll<HTMLElement>(".statistics-access-count-marker")];
 expect(dots).toHaveLength(2);
 expect(new Set(dots.map(dot=>dot.style.left)).size).toBe(1);
 const line=container.querySelector('[data-access-series="GENERAL"]')!.getAttribute("d")!;
 expect(line).toContain(` ${parseFloat(dots[0].style.left)},${97-3/5*94}`);
 expect(line.match(/C /g)).toHaveLength(2);
 fireEvent.focus(hit);
 expect(screen.getByRole("tooltip")).toHaveTextContent(/접근 4회.*방해 1회.*일반 3회/);
 expect(screen.getByRole("tooltip")).not.toHaveTextContent(/\d{2}분/);
});
