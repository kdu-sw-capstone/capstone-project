import {render,screen,fireEvent,cleanup,within} from "@testing-library/react";
import {afterEach,it,expect,vi} from "vitest";
import Records from "./BehaviorRecords";
import {clearCsrf} from "./api";
afterEach(()=>{cleanup();clearCsrf();vi.unstubAllGlobals()});
it("원본 6열과 읽기 전용 기록 종류 이동을 제공한다",async()=>{const calls:string[]=[];vi.stubGlobal("fetch",vi.fn(async(u:string,init?:RequestInit)=>{calls.push((init?.method??"GET")+" "+u);return new Response(JSON.stringify(u.includes("summary")?{quality:"NO_DATA"}:{items:[],next_cursor:null}),{headers:{"Content-Type":"application/json"}})}));render(<Records initialHost="" initialRange={{from:"",to:""}} settings={()=>{}}/>);await screen.findByText("조회된 접근 기록이 없습니다.");expect(screen.getAllByRole("columnheader").map(x=>x.textContent)).toEqual(["사이트 · 대상","접근 결과","접근 시각","집중 세션","반복 접근","상세"]);fireEvent.click(screen.getByRole("button",{name:"상세 검색"}));expect(screen.getByRole("button",{name:"상세 검색"})).toHaveAttribute("aria-expanded","true");fireEvent.click(screen.getByRole("button",{name:"집중 세션 기록"}));const sessionTable=await screen.findByRole("table",{name:"집중 세션 기록"});expect(await within(sessionTable).findByText("조회된 종료 세션이 없습니다.")).toBeVisible();expect(calls.every(x=>x.startsWith("GET "))).toBe(true);expect(calls.some(x=>/command|start|end/.test(x))).toBe(false);});

it("shows accepted visits outside a session without an implied repeat count",async()=>{
 const event={event_id:"site-visit",scope:"SESSIONLESS",session_id:null,
  occurred_at:"2026-11-23T18:30:43.556Z",target_host:"example.org",target_key:"example.org",
  event_type:"RECORDED_ACCESS",purpose:"GENERAL",quality:"PARTIAL",is_repeat:null,target_access_index:null};
 vi.stubGlobal("fetch",vi.fn(async(url:string)=>Response.json(url.includes("/access-events?")
  ?{items:[event],next_cursor:null}:url.includes("/statistics/summary?")?{quality:"PARTIAL"}:{items:[],next_cursor:null})));
 render(<Records initialHost="" initialRange={{from:"2026-11-24",to:"2026-11-24"}} settings={()=>{}}/>);
 const row=await screen.findByRole("row",{name:/example\.org/});
 expect(within(row).getByText("허용",{exact:false})).toBeInTheDocument();
 expect(within(row).getByText("세션 밖")).toBeInTheDocument();
 expect(within(row).getByText("해당 없음")).toBeInTheDocument();
 expect(within(row).queryByText("일부 수집")).not.toBeInTheDocument();
 expect(screen.queryByText("일부 수집")).not.toBeInTheDocument();
});
