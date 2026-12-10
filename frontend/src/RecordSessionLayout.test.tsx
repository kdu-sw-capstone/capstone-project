import {cleanup,render,screen,fireEvent,waitFor} from "@testing-library/react";
import {afterEach,beforeEach,it,expect,vi} from "vitest";
import Records from "./BehaviorRecords";
import RecordSessions from "./RecordSessions";
import {request} from "./api";
vi.mock("./api",async()=>{const actual=await vi.importActual<typeof import("./api")>("./api");return {...actual,request:vi.fn()};});
const dialogPrototype=HTMLDialogElement.prototype;
const dialogMethods={showModal:Object.getOwnPropertyDescriptor(dialogPrototype,"showModal"),close:Object.getOwnPropertyDescriptor(dialogPrototype,"close")};
beforeEach(()=>{
 Object.defineProperty(dialogPrototype,"showModal",{configurable:true,value:function(this:HTMLDialogElement){this.open=true;}});
 Object.defineProperty(dialogPrototype,"close",{configurable:true,value:function(this:HTMLDialogElement){this.open=false;}});
});
afterEach(()=>{
 cleanup();
 for(const name of ["showModal","close"] as const){
  const descriptor=dialogMethods[name];
  if(descriptor)Object.defineProperty(dialogPrototype,name,descriptor);
  else Reflect.deleteProperty(dialogPrototype,name);
 }
});
const ended={session_id:"00000000-0000-4000-8000-000000000001",execution_status:"ENDED",record_status:"PENDING",active_duration_ms:90000,duration_minutes:50,started_at:"2026-11-16T00:00:00.000Z",end_reason:"UNKNOWN"};
beforeEach(()=>{vi.mocked(request).mockReset();vi.mocked(request).mockImplementation(async path=>path.endsWith("/note")?{text:"",version:1}:{items:[ended,{...ended,session_id:"running",execution_status:"RUNNING"}],next_cursor:null,has_more:false});});
it("returns from ended-session records through the supplied existing focus route",async()=>{const back=vi.fn();render(<Records initialKind="sessions" initialHost="" initialRange={{from:"",to:""}} settings={()=>{}} back={back}/>);await screen.findByText("1분 30초");fireEvent.click(screen.getByRole("button",{name:"이전 화면으로"}));expect(back).toHaveBeenCalledOnce();expect(screen.getByText("사이트 접근과 집중 세션 기록을 확인하세요.")).toBeVisible();});
it("retains real confirmed duration, unknown/record states and explicit note lookup",async()=>{render(<RecordSessions/>);const table=await screen.findByRole("table",{name:"집중 세션 기록"});await screen.findByText("1분 30초");expect(screen.queryByText("50분")).not.toBeInTheDocument();expect(table.querySelectorAll("tbody tr")).toHaveLength(1);expect(screen.getByText("2026.11.16 09:00")).toHaveAttribute("datetime",ended.started_at);expect(screen.getAllByRole("columnheader").map(header=>header.textContent)).toEqual(["시작–종료","집중 시간","종료 사유","메모"]);expect(vi.mocked(request).mock.calls.some(c=>c[0].endsWith("/note"))).toBe(false);fireEvent.click(screen.getByRole("button",{name:"메모 확인"}));await screen.findByText("작성된 메모가 없습니다.");expect(screen.queryByRole("textbox",{name:"세션 메모 · 선택"})).toBeNull();await waitFor(()=>expect(vi.mocked(request).mock.calls.some(c=>c[0].endsWith("/note"))).toBe(true));});
it("does not invent a return destination when the host supplies none",async()=>{render(<Records initialKind="sessions" initialHost="" initialRange={{from:"",to:""}} settings={()=>{}}/>);await screen.findByText("1분 30초");expect(screen.queryByRole("button",{name:"이전 화면으로"})).not.toBeInTheDocument();});

it("shows a read-specific error and retries the existing session lookup without writes",async()=>{vi.mocked(request).mockRejectedValueOnce(new Error("read unavailable"));render(<RecordSessions/>);expect(await screen.findByRole("alert")).toHaveTextContent("세션 기록을 불러오지 못했습니다.");expect(screen.queryByText(/입력을 유지/)).not.toBeInTheDocument();fireEvent.click(screen.getByRole("button",{name:"세션 기록 다시 조회"}));await screen.findByText("1분 30초");expect(screen.queryByRole("alert")).not.toBeInTheDocument();expect(screen.getByRole("columnheader",{name:"시작–종료"})).toBeInTheDocument();expect(vi.mocked(request).mock.calls.every(c=>!c[1]||c[1]==="GET")).toBe(true);});
