import {cleanup, fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import {afterEach, expect, it, vi} from "vitest";
import FocusList from "./FocusList";
import Sessions from "./FocusSessions";
import {seoulDay, type Session} from "./FocusShared";
import {shiftDay} from "./DashboardDatePicker";
import {readFocusItems, readSessionGoal, readSessionGoalDraft, saveSessionGoal, saveSessionGoalDraft, storeFocusItem} from "./sessionGoalStorage";
import {request} from "./api";

vi.mock("./api", async load => ({...await load<typeof import("./api")>(), request: vi.fn()}));
afterEach(() => {cleanup(); localStorage.clear(); vi.resetAllMocks(); vi.unstubAllEnvs();});

it("restores whole-card goal choices and switches the saved goal with one click",async()=>{
  vi.mocked(request).mockImplementation(async(path)=>{
    if(path==="/sessions/current")return null;
    if(path==="/extension-installations")return [];
    return {items:[],next_cursor:null};
  });
  const show=()=>render(<Sessions owner="member" settings={()=>{}} records={()=>{}}/>);
  const page=show();
  const input=await screen.findByRole("textbox",{name:"이번 집중 목표"});
  const form=input.closest("form")!;
  for(const name of ["발표 준비","자료 정리"]){
    fireEvent.change(input,{target:{value:name}});
    fireEvent.click(within(form).getByRole("button",{name:"목표 저장"}));
    expect(await screen.findByRole("button",{name})).toBeVisible();
  }
  page.unmount();
  show();
  fireEvent.click(await screen.findByText("발표 준비"));
  expect(screen.getByRole("textbox",{name:"이번 집중 목표"})).toHaveValue("발표 준비");
  const choices=within(screen.getByRole("region",{name:"집중 목표 선택"}));
  expect(choices.getByRole("button",{name:"발표 준비",pressed:true})).toBeVisible();
  fireEvent.click(choices.getByRole("button",{name:"자료 정리"}));
  expect(choices.getByRole("button",{name:"자료 정리",pressed:true})).toBeVisible();
  expect(choices.getByRole("button",{name:"발표 준비",pressed:false})).toBeVisible();
  expect(readSessionGoalDraft("member")).toBe("자료 정리");
  expect(choices.queryByRole("checkbox")).toBeNull();
  expect(choices.queryByRole("progressbar")).toBeNull();
  expect(choices.queryByText(/선택됨|목표로 선택|개 완료/)).toBeNull();
});

it("starts consecutive sessions with the selected list goal until another goal is picked", async () => {
  vi.stubEnv("VITE_EXTENSION_ID", "");
  let current: Session | null = null;
  let starts = 0;
  vi.mocked(request).mockImplementation(async path => {
    if (path === "/sessions/current") return current;
    if (path === "/extension-installations") return [{executor_id:"executor"}];
    if (path.endsWith("/note")) return {text:"", version:0};
    if (path.endsWith("/policy")) return {sites:[]};
    if (path === "/sessions") {
      current = {session_id:"session-"+(++starts), executor_id:"executor", execution_status:"RUNNING",
        record_status:"PENDING", started_at:new Date().toISOString(), duration_minutes:30, active_duration_ms:0};
      return current;
    }
    return {items:[],next_cursor:null};
  });
  for (const name of ["발표 준비","자료 정리"]) storeFocusItem("member", seoulDay(), name);
  for (const [index, name] of ["발표 준비","발표 준비","자료 정리"].entries()) {
    current = null;
    const page = render(<Sessions owner="member" settings={()=>{}} records={()=>{}}/>);
    const title = await screen.findByText(name);
    if (index !== 1) fireEvent.click(title);
    expect(screen.getByLabelText("이번 집중 목표")).toHaveValue(name);
    const start = screen.getByRole("button",{name:"집중 시작"});
    await waitFor(()=>expect(start).toBeEnabled());
    fireEvent.click(start);
    await waitFor(()=>expect(readSessionGoal("member","session-"+(index+1))).toBe(name));
    expect(await screen.findByText(name, {selector:".focus-timer-goal-summary strong"})).toBeVisible();
    expect(readSessionGoalDraft("member")).toBe(name);
    page.unmount();
  }
  expect(readFocusItems("member")).toHaveLength(2);
  saveSessionGoal("member","session-1","자료 정리");
  expect(readSessionGoal("member","session-1")).toBe("발표 준비");
});

it("reuses earlier daily entries and shows only goals within the list period", async () => {
  const today = seoulDay(), earlier = shiftDay(today, -1), name = "자료 정리";
  for (const day of [earlier, shiftDay(earlier, 1)]) {
    localStorage.setItem('focurve.focus-item:"member":'+JSON.stringify([day, name]),
      JSON.stringify({day, name, done:true, savedAt:Date.parse(day)}));
  }
  storeFocusItem("member", today, name);
  const keys = localStorage.length;
  storeFocusItem("member", today, name);
  expect(localStorage.length).toBe(keys);
  expect(readFocusItems("member")).toEqual([expect.objectContaining({day:today, name, done:true})]);
  const sessions = [earlier,today].map((day, index) => {
    const session_id = "s"+index;
    saveSessionGoal("member",session_id,name);
    return {session_id, started_at:day+"T12:00:00+09:00", execution_status:"ENDED",
      record_status:"COMPLETE", active_duration_ms:(index+1)*60000};
  });
  vi.mocked(request).mockResolvedValue({items:[...sessions,sessions[0]], next_cursor:null});
  render(<FocusList owner="member" selected={name} disabled={false} onSelect={()=>{}}/>);
  await screen.findByRole("button", {name});
  fireEvent.click(screen.getByRole("button",{name:"이전 날짜"}));
  await waitFor(()=>expect(vi.mocked(request).mock.calls.some(([path])=>path.includes("from_date="+earlier))).toBe(true));
  expect(screen.getAllByRole("button",{name,pressed:true})).toHaveLength(1);
});

it("selects goals by name and includes goals on the previous day", async () => {
  const day = seoulDay(), previous = shiftDay(day, -1);
  const session = (id: string, date: string, ms: number): Session => ({
    session_id: id, started_at: date + "T08:00:00+09:00", ended_at: date + "T09:00:00+09:00",
    execution_status: "ENDED", record_status: "COMPLETE", active_duration_ms: ms, duration_minutes: 30
  });
  vi.mocked(request).mockResolvedValue({items: [session("one", day, 61000), session("two", day, 18000),
    session("three", previous, 38000), session("anonymous", day, 24000)], next_cursor: null});
  saveSessionGoal("owner", "one", "자료 구조 공부하기");
  saveSessionGoal("owner", "two", "자료 구조 공부하기");
  saveSessionGoal("owner", "three", "블로그 작성하기");
  saveSessionGoalDraft("owner", "발표 준비");
  storeFocusItem("other", day, "다른 계정");
  const onSelect = vi.fn(), props = {owner:"owner",selected:"",disabled:false,onSelect};
  const view = render(<FocusList {...props}/>);
  const item = await screen.findByRole("button", {name:"자료 구조 공부하기"});
  expect(item).toHaveTextContent(/^자료 구조 공부하기$/);
  expect(screen.queryByText("다른 계정")).toBeNull();
  expect(screen.queryByText("블로그 작성하기")).toBeNull();
  expect(screen.getByText("발표 준비")).toBeVisible();
  fireEvent.click(item);
  expect(onSelect).toHaveBeenCalledWith("자료 구조 공부하기");
  storeFocusItem("owner", day, "자료 구조 공부하기");
  expect(readFocusItems("owner").filter(row=>row.name==="자료 구조 공부하기")).toHaveLength(1);
  view.unmount();
  render(<FocusList {...props}/>);
  expect(await screen.findByRole("button",{name:"자료 구조 공부하기"})).toBeVisible();
  fireEvent.click(screen.getByRole("button", {name:"이전 날짜"}));
  await waitFor(()=>expect(screen.getByText("블로그 작성하기")).toBeVisible());
  expect(screen.getByRole("button",{name:"블로그 작성하기"})).toHaveTextContent(/^블로그 작성하기$/);
  expect(screen.queryByRole("button",{name:"자료 구조 공부하기"})).not.toBeInTheDocument();
  expect(vi.mocked(request).mock.calls.some(([path])=>path.includes("from_date="+previous+"&to_date="+previous))).toBe(true);
  fireEvent.click(screen.getByRole("button",{name:"다음 날짜"}));
  expect(screen.getByRole("button",{name:"다음 날짜"})).toBeDisabled();
});

it("keeps a saved goal visible on earlier days after reuse", () => {
  const day = seoulDay(), previous = shiftDay(day, -1);
  storeFocusItem("owner", previous, "발표 준비");
  storeFocusItem("owner", day, "발표 준비");
  expect(readFocusItems("owner", previous).map(row=>row.name)).toEqual(["발표 준비"]);
  expect(readFocusItems("owner")).toHaveLength(1);
});

it("syncs a local goal and displays another browser's saved goal",async()=>{
  const owner="member", day=seoulDay();
  storeFocusItem(owner,day,"로컬 목표");
  vi.mocked(request).mockImplementation(async(path,method)=>{
    if(path.startsWith("/focus-goal-items?")) return {items:[{day,name:"서버 목표",done:false,savedAt:1}]};
    if(method==="PUT") return {};
    return {items:[],next_cursor:null};
  });
  render(<FocusList owner={owner} selected="" disabled={false} onSelect={()=>{}}/>);
  expect(await screen.findByRole("button",{name:"서버 목표"})).toBeVisible();
  expect(screen.getByRole("button",{name:"로컬 목표"})).toBeVisible();
  expect(request).toHaveBeenCalledWith("/focus-goal-items","PUT",
    expect.objectContaining({day,name:"로컬 목표"}),expect.objectContaining({signal:expect.any(AbortSignal)}));
});
