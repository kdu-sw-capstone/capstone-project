import {readFileSync} from "node:fs";
import {cleanup, fireEvent, render, screen, within} from "@testing-library/react";
import {afterEach, expect, it, vi} from "vitest";
import {SiteClassification} from "./MemberApp";
import PurposeChart from "./StatisticsPurposeCharts";

afterEach(()=>{cleanup(); vi.unstubAllGlobals();});

it("uses equal markers for zero and positive counts in every purpose",()=>{
  const {container}=render(<PurposeChart rows={[{label:"18시",FOCUS:0,DISTRACTION:2,GENERAL:2}]} filter={["FOCUS","DISTRACTION","GENERAL"]} onFilter={()=>{}} label="시간대별 접근 횟수" unit="회"/>);
  const markers=Array.from(container.querySelectorAll<HTMLElement>("[data-point-purpose]"));
  expect(markers).toHaveLength(3);
  for(const marker of markers) {
    expect(marker).toHaveClass("statistics-purpose-marker");
    expect(marker.style.width).toBe("");
    expect(marker.style.height).toBe("");
  }
  const styles=readFileSync("src/statistics-current.css","utf8");
  expect(styles).toMatch(/\.statistics-chart-frame-hourly :is\(\.statistics-purpose-marker, \.statistics-access-count-marker\)\s*\{\s*width: 7px;\s*height: 7px;/);
});

it("matches each donut segment and legend to its registered site count",async()=>{
  const items=["FOCUS","DISTRACTION","GENERAL","GENERAL"].map((purpose,i)=>({site_id:String(i),purpose}));
  vi.stubGlobal("fetch",vi.fn(async()=>new Response(JSON.stringify({items,next_cursor:null}))));
  render(<SiteClassification open={()=>{}}/>);
  const ring=await screen.findByRole("img",{name:"등록 사이트 4개"});
  vi.spyOn(ring,"getBoundingClientRect").mockReturnValue(new DOMRect(0,0,100,100));
  for(const [x,y,name,count] of [[85,15,"집중",1],[85,85,"방해",1],[5,50,"일반",2]] as const){
    fireEvent.pointerMove(ring,{clientX:x,clientY:y});
    expect(within(ring).getByText(name)).toBeVisible();
    expect(within(ring).getByText(String(count))).toBeVisible();
    fireEvent.pointerLeave(ring);
    expect(within(ring).getByText("등록 사이트")).toBeVisible();
    const key=screen.getByRole("button",{name:name+" "+count+"개"});
    fireEvent.focus(key);
    expect(within(ring).getByText(name)).toBeVisible();
    fireEvent.blur(key);
  }
});

it.each([null,0,4,5,8])("fits the hourly access axis to count %s",count=>{
  const {container}=render(<PurposeChart rows={[{label:"00시",FOCUS:null,DISTRACTION:count,GENERAL:null}]}
    filter={["FOCUS","DISTRACTION","GENERAL"]} onFilter={()=>{}} label="시간대별 접근 횟수" unit="회" recordedAccess/>);
  const max=count===8?10:5;
  expect([...container.querySelectorAll(".statistics-y-axis span")].map(tick=>Number(tick.textContent)))
    .toEqual([0,max]);
  if(count===null)expect(container.querySelector("[data-point-purpose]")).toBeNull();
});
