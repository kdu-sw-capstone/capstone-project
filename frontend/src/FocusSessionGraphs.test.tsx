import {render,screen} from "@testing-library/react";
import {expect,it} from "vitest";
import {sessionSpans,FocusSessionGrid,FocusSessionComposition,FocusGoalBars,focusGoalRows,sessionGoal} from "./FocusSessionGraphs";
import type {Session} from "./FocusShared";
const base:Session={session_id:"s",execution_status:"ENDED",record_status:"COMPLETE",duration_minutes:20,active_duration_ms:600000,started_at:"2026-11-17T14:50:00Z",ended_at:"2026-11-17T15:10:00Z"};
it("splits actual elapsed span at KST midnight and clips the selected dates without treating elapsed as active",()=>{const rows=sessionSpans([base],{from:"2026-11-17",to:"2026-11-18"});expect(rows).toHaveLength(2);expect(rows[0].to).toBe(100);expect(rows[1].from).toBe(0);expect(rows[0].day).toBe("2026-11-17");expect(rows[1].day).toBe("2026-11-18");expect(sessionSpans([base],{from:"2026-11-18",to:"2026-11-18"})).toEqual([rows[1]]);});
it("does not synthesize an end from duration, current clock or unconfirmed records",()=>{expect(sessionSpans([{...base,ended_at:undefined},{...base,session_id:"running",execution_status:"RUNNING"},{...base,session_id:"unknown",record_status:"PARTIAL"},{...base,session_id:"reversed",ended_at:base.started_at}],{from:"2026-11-17",to:"2026-11-18"})).toEqual([]);});
it("shows date rows and measured session quantities with distinct meanings and no invented project",()=>{render(<><FocusSessionGrid sessions={[base]} range={{from:"2026-11-17",to:"2026-11-18"}}/><FocusSessionComposition sessions={[base,{...base,session_id:"unknown",record_status:"PARTIAL",active_duration_ms:999999}]}/></>);expect(screen.getByRole("img",{name:"2026-11-17 · 23:50–24:00 · 세션 경과 구간"})).toBeInTheDocument();expect(screen.getByRole("img",{name:/10분.*종료 세션 집중량/})).toBeInTheDocument();expect(screen.queryByText(/프로젝트/)).toBeNull();});
it("empty or unavailable sessions remain a labelled empty graph, never a 0 percent success",()=>{render(<FocusSessionComposition sessions={[]}/>);expect(screen.getByRole("status")).toHaveTextContent("확인된 종료 세션 집중량이 없습니다.");expect(screen.queryByRole("img")).toBeNull();});

it("groups explicit goal links only; null is no goal and absent mapping remains unconfirmed",()=>{render(<FocusSessionComposition sessions={[base,{...base,session_id:"s2",active_duration_ms:300000},{...base,session_id:"s3",active_duration_ms:120000},{...base,session_id:"s4",active_duration_ms:60000}]} goalNames={{s:"과제 정리",s2:"과제 정리",s3:null}}/>);expect(screen.getAllByText("과제 정리")[0]).toBeInTheDocument();expect(screen.getAllByText("15분")[0]).toBeInTheDocument();expect(screen.getAllByText("목표 없음")[0]).toBeInTheDocument();expect(screen.getAllByText("목표 연결 미확인")[0]).toBeInTheDocument();});

it("goal time bars reuse the donut groups, deduplicate sessions, and keep missing goal supply distinct",()=>{const sessions=[base,base,{...base,session_id:"n",active_duration_ms:120000},{...base,session_id:"u",active_duration_ms:180000},{...base,session_id:"partial",record_status:"PARTIAL",active_duration_ms:999999}],goals={s:"공부",n:null};expect(focusGoalRows(sessions,goals).map(({name,ms})=>({name,ms}))).toEqual([{name:"공부",ms:600000},{name:"목표 없음",ms:120000},{name:"목표 연결 미확인",ms:180000}]);const {container}=render(<FocusGoalBars sessions={sessions} goalNames={goals}/>);expect(container.querySelectorAll("li")).toHaveLength(3);expect(container.querySelectorAll(".statistics-goal-color-bar")).toHaveLength(3);expect(container.querySelector(".statistics-goal-bar-track")).toBeNull();expect(container).toHaveTextContent("10분");});

it("predefines every selected date newest-first and groups months even with no data",()=>{const {container}=render(<FocusSessionGrid sessions={[]} range={{from:"2026-10-30",to:"2026-11-02"}}/>);expect([...container.querySelectorAll(".statistics-session-month")].map(e=>e.textContent)).toEqual(["2026년 11월","2026년 10월"]);expect([...container.querySelectorAll("time")].map(e=>e.getAttribute("datetime"))).toEqual(["2026-11-02","2026-11-01","2026-10-31","2026-10-30"]);expect(container.querySelectorAll(".statistics-session-axis [data-intermediate-hour]")).toHaveLength(13);expect(container.querySelectorAll(".statistics-session-span")).toHaveLength(0);});

it("goal colors use the supplied goal identity, never session order, and keep null distinct from missing",()=>{const names={s:"공부",other:"공부",work:"업무",none:null};expect(sessionGoal("s",names).color).toBe(sessionGoal("other",names).color);expect(sessionGoal("s",names).color).not.toBe(sessionGoal("work",names).color);expect(sessionGoal("none",names).state).toBe("NONE");expect(sessionGoal("missing",names).state).toBe("UNCONFIRMED");expect(sessionGoal("none",names).color).not.toBe(sessionGoal("missing",names).color);const {container}=render(<><FocusSessionGrid sessions={[base]} range={{from:"2026-11-17",to:"2026-11-18"}} goalNames={names}/><FocusGoalBars sessions={[base]} goalNames={names}/></>);const bars=container.querySelectorAll(".statistics-session-span");expect(bars).toHaveLength(2);expect([...bars].every(b=>b.getAttribute("data-goal-key")==="name:공부")).toBe(true);expect(focusGoalRows([{...base,session_id:"other"},base],names)[0].color).toBe(sessionGoal("s",names).color);});

it("displays only elapsed whole minutes in goal charts",()=>{
 const session={...base,active_duration_ms:168000};
 const {rerender}=render(<><FocusGoalBars sessions={[session]}/><FocusSessionComposition sessions={[session]}/></>);
 expect(screen.getByRole("img",{name:/2분.*종료 세션 집중량/})).toBeInTheDocument();
 expect(screen.queryByText("2.8분")).not.toBeInTheDocument();
 rerender(<FocusSessionComposition sessions={[{...session,active_duration_ms:180000}]}/>);
 expect(screen.getByRole("img",{name:/3분.*종료 세션 집중량/})).toBeInTheDocument();
});

it("shows sub-minute durations consistently in goal bars, donut labels, legend and total",()=>{
 const brief={...base,session_id:"brief",active_duration_ms:38886};
 const tiny={...base,session_id:"tiny",active_duration_ms:312};
 const goals={brief:"동작 점검",tiny:"블로그 작성"};
 const {container,rerender}=render(<><FocusGoalBars sessions={[brief,tiny]} goalNames={goals}/><FocusSessionComposition sessions={[brief,tiny]} goalNames={goals}/></>);
 const bars=screen.getByLabelText("목표별 집중 시간");
 expect(bars).toHaveTextContent("38초");
 expect(bars).toHaveTextContent("1초 미만");
 expect(container.querySelector('[data-goal-leader="동작 점검"] tspan')).toHaveTextContent("38초");
 expect(container.querySelector('[data-goal-leader="블로그 작성"]')).not.toBeInTheDocument();
 expect(screen.getByText("38초 · 99.2%")).toBeInTheDocument();
 expect(screen.getByText("1초 미만 · 0.8%")).toBeInTheDocument();
 expect(screen.getByRole("img",{name:/39초.*종료 세션 집중량/})).toBeInTheDocument();
 expect(container.querySelector(".statistics-goal-donut-total small")).toHaveTextContent("초");

 rerender(<FocusSessionComposition sessions={[tiny]} goalNames={goals}/>);
 expect(container.querySelector(".statistics-goal-donut-total")).toHaveTextContent("1초 미만");
 expect(screen.getByRole("img",{name:/1초 미만.*종료 세션 집중량/})).toBeInTheDocument();
});

it.each([
 [16000, 278, 120, 38800, 167000],
 [6000, 6300, 6400, 6500, 6600, 168200],
 [140000, 90000, 10000, 15000, 1000, 20000],
])("draws proportional sectors and keeps each label line outside the ring (%i ms first)",(...values)=>{
 const sessions=values.map((ms,i)=>({...base,session_id:"g"+i,active_duration_ms:ms}));
 const names=Object.fromEntries(sessions.map(s=>[s.session_id,s.session_id]));
 const {container}=render(<FocusSessionComposition sessions={sessions} goalNames={names}/>);
 const svg=container.querySelector(".statistics-session-donut svg")!;
 expect(svg.querySelectorAll("path")).toHaveLength(values.length);
 const total=values.reduce((a,b)=>a+b,0);
 expect(svg.querySelectorAll("polyline")).toHaveLength(values.filter(ms=>ms/total>=0.02).length);
 expect(container.querySelectorAll("li")).toHaveLength(values.length);
 expect(container.querySelector("li")).toHaveTextContent("g"+values.indexOf(Math.max(...values)));
 for(const line of svg.querySelectorAll("polyline")){
  const points=line.getAttribute("points")!.split(" ").map(p=>p.split(",").map(Number));
  for(let i=1;i<points.length;i++){
   const [ax,ay]=points[i-1], [bx,by]=points[i], dx=bx-ax, dy=by-ay;
   const t=Math.min(1,Math.max(0,((210-ax)*dx+(120-ay)*dy)/(dx*dx+dy*dy||1)));
   expect(Math.hypot(ax+t*dx-210,ay+t*dy-120)).toBeGreaterThan(84);
  }
 }
});
