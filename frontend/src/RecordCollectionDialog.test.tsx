import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {render,screen,within,fireEvent,cleanup,waitFor} from "@testing-library/react";
import Records from "./BehaviorRecords";
import Dialog from "./RecordCollectionDialog";
import {ApiError,request} from "./api";
vi.mock("./api",async original=>({...await original<typeof import("./api")>(),request:vi.fn()}));
const get=vi.mocked(request),settings=vi.fn(),base={initialHost:"",initialRange:{from:"2026-11-10",to:"2026-11-16"},settings};
const item={event_id:"fixture",session_id:"s",occurred_at:"2026-11-16T00:00:00Z",target_host:"preserved.example",target_key:"SITE:preserved.example",event_type:"RECORDED_ACCESS",is_repeat:false,target_access_index:1,quality:"CONFIRMED"};
beforeEach(()=>{get.mockReset();settings.mockReset();get.mockImplementation(async p=>p.startsWith("/statistics")?{quality:"NO_DATA"}:{items:p.startsWith("/access-events")?[item]:[],next_cursor:null});});afterEach(cleanup);
async function ready(){render(<Records {...base}/>);await screen.findByRole("button",{name:/preserved.example.*상세/});await waitFor(()=>expect(get).toHaveBeenCalledTimes(3));}
it("확인된 접근 기록은 수집 상태가 NO_DATA여도 유지하고 수집 완료나 0건으로 표시하지 않는다",async()=>{
 await ready();
 expect(screen.getByRole("button",{name:/preserved.example.*상세/})).toBeVisible();
 expect(screen.queryByText(/정상 · 기록 없음|수집 완료/)).not.toBeInTheDocument();
 expect(get.mock.calls.every(c=>!c[1]||c[1]==="GET")).toBe(true);
});
it("보조 조회가 미응답이어도 접근 목록은 유지된다",async()=>{
 get.mockImplementation(p=>p.startsWith("/access-events")?Promise.resolve({items:[item],next_cursor:null}):new Promise(()=>{}));
 await ready();
 expect(screen.getByText("수집 확인 중")).toBeVisible();
 expect(screen.getByRole("button",{name:/preserved.example.*상세/})).toBeInTheDocument();
});
it("명시 재조회 실패는 기존 목록을 보존하고 오류를 표시한다",async()=>{
 await ready();
 get.mockRejectedValueOnce(new ApiError("TEMPORARILY_UNAVAILABLE",503));
 fireEvent.click(screen.getByRole("button",{name:"조회"}));
 await screen.findByText("조회에 실패해 마지막 성공 결과를 유지합니다.");
 expect(screen.getByRole("button",{name:/preserved.example.*상세/})).toBeInTheDocument();
 expect(get.mock.calls.every(c=>!c[1]||c[1]==="GET")).toBe(true);
});
it("현재 접근 목록 재조회가 401이면 인증 만료를 한 번 전달한다",async()=>{
 await ready();
 const expired=vi.fn();
 window.addEventListener("focurve:authentication-expired",expired);
 try{
  get.mockRejectedValueOnce(new ApiError("UNAUTHENTICATED",401));
  fireEvent.click(screen.getByRole("button",{name:"조회"}));
  await waitFor(()=>expect(expired).toHaveBeenCalledTimes(1));
  expect(get).toHaveBeenCalledTimes(4);
 }finally{window.removeEventListener("focurve:authentication-expired",expired);}
});
it("긴오류와알수없는상태를현재사실로해석하지않고자동재조회를하지않는다",()=>{const retry=vi.fn();render(<Dialog quality="untrusted-status" qualityPending={false} qualityError={"오류".repeat(300)} sessionsError="세션 미확인" busy={false} error="" loaded={false} dirty sourceRange={null} retry={retry} settings={()=>{}} close={()=>{}}/>);const d=screen.getByRole("dialog");expect(within(d).getByRole("region",{name:"현재 관측 상태"})).toHaveTextContent("조회 실패 · 미확인");expect(d).not.toHaveTextContent("untrusted-status");expect(d).toHaveTextContent("성공한 전체 기간 조회 범위 미확인");expect(retry).not.toHaveBeenCalled();});
