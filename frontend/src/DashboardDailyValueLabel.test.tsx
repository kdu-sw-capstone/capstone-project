import {useState,type ReactNode} from "react";
import {DashboardRefreshContext} from "./DashboardRefreshContext";
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {DailyFocusBars} from './DashboardCharts';
const reply=(n:number|null)=>new Response(JSON.stringify({total_access:n===null?null:0,repeat_access:n===null?null:0,blocked_access:n===null?null:0,repeat_ratio:null,active_duration_ms:n,quality:n===null?'NOT_COLLECTED':'PARTIAL',as_of:'2026-11-17T00:00:00Z'}),{headers:{'Content-Type':'application/json'}});
const ready=()=>screen.findByRole('img',{name:/최근 7일 확인된 집중 시간/});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it("uses the selected historical date and its measured duration in the inspector",async()=>{
 const fetch=vi.fn(async(raw:string)=>reply(raw.includes("2026-10-06")?7500000:3120000));
 vi.stubGlobal("fetch",fetch);
 renderDaily(<DailyFocusBars owner="A" to="2026-10-06"/>);
 await ready();
 const last=screen.getByRole("button",{name:"10월 6일 · 확인된 집중 125분"});
 expect(last).not.toHaveAttribute("aria-current");
 expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
 fireEvent.focus(last);
 expect(screen.getByRole("tooltip")).toHaveTextContent("125분");
 expect(fetch).toHaveBeenCalledTimes(7);
});
it("distinguishes a confirmed zero from missing data after a refresh",async()=>{
 let unknown=false;
 vi.stubGlobal("fetch",vi.fn(async(raw:string)=>reply(raw.includes("2026-10-06")?(unknown?null:0):3120000)));
 renderDaily(<DailyFocusBars owner="A" to="2026-10-06"/>);
 await ready();
 expect(screen.getByRole("button",{name:"10월 6일 · 확인된 집중 0분"})).toBeInTheDocument();
 unknown=true;
 fireEvent.click(screen.getByRole("button",{name:"대시보드 다시 조회"}));
 await screen.findByRole("button",{name:"10월 6일 · 집중 시간 미확인"});
 expect(screen.queryByRole("button",{name:"10월 6일 · 확인된 집중 0분"})).not.toBeInTheDocument();
});
it("rounds long durations consistently between the inspector and tooltip",async()=>{
 const n=Number.MAX_SAFE_INTEGER;
 vi.stubGlobal("fetch",vi.fn(async()=>reply(n)));
 renderDaily(<DailyFocusBars owner="A" to="2026-10-06"/>);
 await ready();
 const text=`${Math.round(n/6000)/10}분`;
 const last=screen.getByRole("button",{name:`10월 6일 · 확인된 집중 ${text}`});
 fireEvent.focus(last);
 expect(screen.getByRole("tooltip")).toHaveTextContent(text);
 fireEvent.keyDown(last,{key:"Escape"});
 expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
});
function renderDaily(child:ReactNode){function Wrapper(){const [epoch,setEpoch]=useState(0);return <DashboardRefreshContext.Provider value={epoch}><button onClick={()=>setEpoch(n=>n+1)}>대시보드 다시 조회</button>{child}</DashboardRefreshContext.Provider>;}return render(<Wrapper/>);}
