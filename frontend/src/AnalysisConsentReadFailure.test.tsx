import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {act,cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import Content from "./AnalysisFeedbackContent";import {request,ApiError} from "./api";
vi.mock("./api",async original=>({...await original<typeof import("./api")>(),request:vi.fn()}));
const get=vi.mocked(request),props={owner:"A",from:"2026-11-01",to:"2026-11-07",onNavigate:vi.fn()};
const consent={accepted:true,notice_version:"test-only",provider_configured:true};
const saved={job_id:"saved",from_date:props.from,to_date:props.to,status:"SUCCEEDED",result:{observations:[{text:"confirmed saved feedback",metric_ids:["completed_sessions"]}],suggestions:[],metrics:[{metric_id:"completed_sessions",value:4,unit:"count"}],limitations:[],generated_at:"2026-11-07T00:00:00Z"}};
beforeEach(()=>{get.mockReset();});afterEach(cleanup);
it("list success cannot erase failed consent lookup",async()=>{
 let resolveList!:(v:unknown)=>void;get.mockImplementation(path=>path==="/analysis-consent"?Promise.reject(new ApiError("UNAVAILABLE",503)):new Promise(resolve=>{resolveList=resolve;}));
 render(<Content {...props}/>);await screen.findByRole("alert");await act(async()=>resolveList({items:[saved]}));fireEvent.click(screen.getByText("분석 정보 · 다시 조회"));
 expect(screen.getByRole("alert")).toBeInTheDocument();expect(screen.getByRole("heading",{name:"집중 세션을 4회 완료했어요."})).toBeInTheDocument();expect(screen.getByText("새 피드백 생성")).toBeDisabled();
});
it("refresh invalidates old consent before allowing a new generation and recovers on confirmed lookup",async()=>{
 get.mockImplementation(async path=>path==="/analysis-consent"?consent:{items:[saved]});render(<Content {...props}/>);await screen.findByRole("heading",{name:"집중 세션을 4회 완료했어요."});fireEvent.click(screen.getByText("분석 정보 · 다시 조회"));await waitFor(()=>expect(screen.getByText("새 피드백 생성")).toBeEnabled());
 let rejectConsent!:(v:unknown)=>void;get.mockImplementation(path=>path==="/analysis-consent"?new Promise((_,reject)=>{rejectConsent=reject;}):Promise.resolve({items:[saved]}));
 fireEvent.click(screen.getByText("결과 재조회"));await waitFor(()=>expect(get.mock.calls.filter(c=>c[0]==="/analysis-consent")).toHaveLength(2));
 expect(screen.getByText("새 피드백 생성")).toBeDisabled();await act(async()=>rejectConsent(new ApiError("UNAVAILABLE",503)));expect(screen.getByText("새 피드백 생성")).toBeDisabled();expect(screen.getByRole("heading",{name:"집중 세션을 4회 완료했어요."})).toBeInTheDocument();expect(get.mock.calls.some(c=>c[1]==="POST")).toBe(false);
 get.mockImplementation(async path=>path==="/analysis-consent"?consent:{items:[saved]});fireEvent.click(screen.getByText("결과 재조회"));await waitFor(()=>expect(screen.getByText("새 피드백 생성")).toBeEnabled());
});
