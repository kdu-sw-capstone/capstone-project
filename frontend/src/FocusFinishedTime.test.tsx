import {cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, expect, it, vi} from "vitest";
import FocusSessions from "./FocusSessions";

const sessionId="10000000-0000-4000-8000-000000000001";
afterEach(()=>{cleanup();vi.unstubAllGlobals();});

function extensionSession(){
  let active=true, record="PENDING", duration:number|null=null;
  const snapshot=()=>({session_id:sessionId,execution_status:active?"RUNNING":"ENDED",
    record_status:record,duration_minutes:25,active_duration_ms:duration});
  vi.stubGlobal("fetch",vi.fn(async(url:string)=>{
    if(url.endsWith("/sessions/current"))return Response.json(active?snapshot():null);
    if(url.endsWith("/sessions/"+sessionId))return Response.json(snapshot());
    if(url.endsWith("/extension-installations"))return Response.json([]);
    if(url.endsWith("/note"))return Response.json({text:"",version:0});
    return Response.json({items:[],next_cursor:null});
  }));
  render(<FocusSessions settings={()=>{}} records={()=>{}}/>);
  return (status:string,ms:number|null)=>{
    active=false;record=status;duration=ms;
    fireEvent(window,new Event("focus"));
  };
}

it.each([[166,"1초 미만"],[10611,"10초"],[65000,"1분 5초"],[60000,"1분"],[0,"0초"]] as const)(
  "shows the recorded duration when Chrome ends the session (%i ms)",async(ms,expected)=>{
    const report=extensionSession();
    await screen.findByText("집중 세션 진행");
    report("COMPLETE",ms);
    expect(await screen.findByText(expected,{selector:"[role=status] strong"})).toBeVisible();
  });

it("reads the same ended session again until the elapsed time is confirmed",async()=>{
  const report=extensionSession();
  await screen.findByText("집중 세션 진행");
  report("PENDING",0);
  expect(await screen.findByText("기록 확인 중")).toBeVisible();
  report("COMPLETE",10611);
  expect(await screen.findByText("10초")).toBeVisible();
  expect(screen.getByRole("spinbutton",{name:"집중 시간 (분)"})).toBeVisible();
});
