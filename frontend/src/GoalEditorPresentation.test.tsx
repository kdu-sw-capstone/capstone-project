import {act,cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import DailyFocusGoal,{type Goal} from "./DailyFocusGoal";import {request,ApiError} from "./api";
vi.mock("./api",async()=>({...await vi.importActual<typeof import("./api")>("./api"),request:vi.fn()}));const get=vi.mocked(request);
const row:Goal={goal_minutes:65,timezone:"Asia/Seoul",version:7,goal_effective_date:"2026-11-17",updated_at:null,confirmed_ms:60000,last_confirmed_at:null,date:"2026-11-17",time_status:"CONFIRMED_LOWER_BOUND"};
afterEach(()=>{cleanup();get.mockReset();vi.useRealTimers();});
it("labels only the active write saving and preserves exact CAS intent",async()=>{let finish!:(g:Goal)=>void;get.mockImplementation(async(_p,m)=>m==="PUT"?await new Promise<Goal>(r=>{finish=r;}):row);render(<DailyFocusGoal owner="A" editor compact openEditor/>);await screen.findByRole("heading",{name:"하루 집중 목표"});expect(screen.getByLabelText("목표 시간")).toHaveValue(1);fireEvent.change(screen.getByLabelText("목표 분"),{target:{value:"15"}});fireEvent.click(screen.getByRole("button",{name:"목표 저장"}));expect(await screen.findByRole("button",{name:"저장 중…"})).toBeDisabled();expect(screen.getByRole("region")).toHaveAttribute("aria-busy","true");expect(screen.getByLabelText("목표 분")).toBeDisabled();const call=get.mock.calls.find(c=>c[1]==="PUT")!;expect(call[2]).toEqual({goal_minutes:75,timezone:"Asia/Seoul"});expect(call[3]).toMatchObject({version:7});await act(async()=>finish({...row,goal_minutes:75,version:8}));await waitFor(()=>expect(screen.queryByText("저장 중…")).not.toBeInTheDocument());});
it("does not label an outstanding initial read saving",async()=>{get.mockImplementation(()=>new Promise(()=>{}));render(<DailyFocusGoal owner="A" editor compact openEditor/>);expect(screen.getByRole("status")).toHaveTextContent("조회");expect(screen.queryByText("저장 중…")).not.toBeInTheDocument();expect(get.mock.calls.some(c=>c[1]==="PUT")).toBe(false);});
it("retains typed draft and same-request retry after an unconfirmed write",async()=>{get.mockImplementation(async(_p,m)=>{if(m==="PUT")throw new ApiError("UNAVAILABLE",503);return row;});render(<DailyFocusGoal owner="A" editor compact openEditor/>);await screen.findByRole("button",{name:"목표 저장"});fireEvent.change(screen.getByLabelText("목표 분"),{target:{value:"17"}});fireEvent.click(screen.getByRole("button",{name:"목표 저장"}));await screen.findByRole("alert");expect(screen.getByLabelText("목표 분")).toHaveValue(17);expect(screen.getByRole("button",{name:"같은 저장 요청 재확인"})).toBeEnabled();expect(screen.getByRole("button",{name:"취소"})).toBeDisabled();expect(get.mock.calls.filter(c=>c[1]==="PUT")).toHaveLength(1);});


it("automatically saves the final inline numbers with the existing version and timezone",async()=>{
 let goal=row;
 get.mockImplementation(async(_p,m,body)=>{
  if(m==="PUT")goal={...goal,...body as object,version:goal.version+1};
  return goal;
 });
 render(<DailyFocusGoal owner="A" editor compact openEditor simpleEditor/>);
 const minutes=await screen.findByLabelText("목표 분");
 expect(screen.queryByRole("button",{name:"목표 저장"})).toBeNull();
 expect(screen.queryByLabelText("계정 시간대")).not.toBeInTheDocument();
 expect(get.mock.calls.filter(c=>c[1]==="PUT")).toHaveLength(0);
 vi.useFakeTimers();
 fireEvent.change(minutes,{target:{value:"2"}});
 await act(async()=>vi.advanceTimersByTimeAsync(400));
 fireEvent.change(minutes,{target:{value:"25"}});
 await act(async()=>vi.advanceTimersByTimeAsync(400));
 expect(get.mock.calls.filter(c=>c[1]==="PUT")).toHaveLength(0);
 await act(async()=>vi.advanceTimersByTimeAsync(300));
 const writes=get.mock.calls.filter(c=>c[1]==="PUT");
 expect(writes).toHaveLength(1);
 expect(writes[0][2]).toEqual({goal_minutes:85,timezone:"Asia/Seoul"});
 expect(writes[0][3]).toMatchObject({version:7});
 expect(screen.getByRole("status")).toHaveTextContent("저장됨");
});

it("skips an empty inline draft and retries an unconfirmed write with the original key",async()=>{
 let fail=true;
 get.mockImplementation(async(_p,m,body)=>{
  if(m!=="PUT")return row;
  if(fail)throw new ApiError("UNAVAILABLE",503);
  return {...row,...body as object,version:8};
 });
 render(<DailyFocusGoal owner="A" editor compact openEditor simpleEditor/>);
 const minutes=await screen.findByLabelText("목표 분");
 fireEvent.change(minutes,{target:{value:""}});
 fireEvent.blur(minutes);
 expect(get.mock.calls.filter(c=>c[1]==="PUT")).toHaveLength(0);
 fireEvent.change(minutes,{target:{value:"17"}});
 fireEvent.keyDown(minutes,{key:"Enter"});
 expect(await screen.findByRole("alert")).toBeVisible();
 const retry=screen.getByRole("button",{name:"같은 저장 요청 재확인"});
 expect(minutes).toHaveValue(17);
 fail=false;
 fireEvent.click(retry);
 await screen.findByText("저장됨");
 const writes=get.mock.calls.filter(c=>c[1]==="PUT");
 expect(writes).toHaveLength(2);
 expect(writes[1]).toEqual(writes[0]);
});
