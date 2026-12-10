import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import AnalysisFeedbackContent from "./AnalysisFeedbackContent";
import {request} from "./api";
vi.mock("./api",async original=>({...await original<typeof import("./api")>(),request:vi.fn()}));
const get=vi.mocked(request),props={owner:"A",from:"2026-11-01",to:"2026-11-07",onNavigate:vi.fn()};
const stored={job_id:"stored",from_date:props.from,to_date:props.to,status:"SUCCEEDED",result:{observations:[{text:"보존된 설명",metric_ids:["total_access"]}],suggestions:[],metrics:[{metric_id:"total_access",value:5,unit:"count"}],limitations:[],generated_at:"2026-11-07T00:00:00Z"}};
beforeEach(()=>{get.mockReset();});afterEach(cleanup);
it.each([null,"",42,{},"x".repeat(41)])("invalid accepted notice %j cannot enable generation while saved result remains",async notice=>{
 get.mockImplementation(async path=>path==="/analysis-consent"?{accepted:true,notice_version:notice,provider_configured:true}:{items:[stored]});
 render(<AnalysisFeedbackContent {...props}/>);await screen.findByText("전체 접근은 5회였어요.");fireEvent.click(screen.getByText("분석 정보 · 다시 조회"));
 expect(screen.getByRole("button",{name:"새 피드백 생성"})).toBeDisabled();
 expect(screen.getByText("동의 상태 미확인")).toBeInTheDocument();
 fireEvent.click(screen.getByRole("button",{name:"새 피드백 생성"}));expect(get.mock.calls.some(c=>c[1]==="POST")).toBe(false);
});
it("valid consent keeps explicit generation and exact notice; opening only reads",async()=>{
 get.mockImplementation(async (path,method)=>path==="/analysis-consent"?{accepted:true,notice_version:"notice-1",provider_configured:true}:method==="POST"?stored:{items:[stored]});
 render(<AnalysisFeedbackContent {...props}/>);await screen.findByText("전체 접근은 5회였어요.");fireEvent.click(screen.getByText("분석 정보 · 다시 조회"));expect(get.mock.calls.some(c=>c[1]==="POST")).toBe(false);
 fireEvent.click(screen.getByRole("button",{name:"새 피드백 생성"}));await waitFor(()=>expect(get.mock.calls.filter(c=>c[1]==="POST")).toHaveLength(1));
 expect(get.mock.calls.find(c=>c[1]==="POST")?.[2]).toEqual({from_date:props.from,to_date:props.to,consent_version:"notice-1"});expect(screen.getByText("전체 접근은 5회였어요.")).toBeInTheDocument();
});
