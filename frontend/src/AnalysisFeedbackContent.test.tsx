import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {act,cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import AnalysisFeedbackContent from "./AnalysisFeedbackContent";
import {ApiError,request} from "./api";
vi.mock("./api",async original=>({...await original<typeof import("./api")>(),request:vi.fn()}));
const get=vi.mocked(request),props={owner:"A",from:"2026-11-01",to:"2026-11-07",onNavigate:vi.fn()};
const consent={accepted:true,notice_version:"test-only",provider_configured:true};
const saved={job_id:"old",from_date:props.from,to_date:props.to,status:"SUCCEEDED",result:{observations:[{text:"서버 확인 시간",metric_ids:["active_duration_ms"]}],suggestions:[{text:"설정 검토",screen_id:"SETTING-01",metric_ids:["active_duration_ms"]}],metrics:[{metric_id:"active_duration_ms",value:1800000,unit:"ms"}],limitations:["확인량만 표시"],generated_at:"2026-11-07T00:00:00Z"}};
it("generates once after current auto consent, eligible statistics and empty history are confirmed",async()=>{
 get.mockImplementation(async(path,method)=>path==="/analysis-consent"?consent:method==="POST"?saved:{items:[]});
 const view=render(<AnalysisFeedbackContent {...props} automaticNoticeVersion="test-only" readyForAutomatic={false}/>);
 await waitFor(()=>expect(get.mock.calls.filter(c=>c[1]==="GET")).toHaveLength(2));
 expect(get.mock.calls.some(c=>c[1]==="POST")).toBe(false);
 view.rerender(<AnalysisFeedbackContent {...props} automaticNoticeVersion="test-only" readyForAutomatic/>);
 expect(await screen.findByText(/30분 동안 집중했어요/)).toBeVisible();
 expect(get.mock.calls.filter(c=>c[1]==="POST").map(c=>c[2])).toEqual([{from_date:props.from,to_date:props.to,consent_version:"test-only"}]);
});
it("does not treat consent for an earlier notice as permission for automatic transmission",async()=>{
 get.mockImplementation(async path=>path==="/analysis-consent"?consent:{items:[]});
 render(<AnalysisFeedbackContent {...props} automaticNoticeVersion="new-auto-notice" readyForAutomatic statisticsMetrics={{active_duration_ms:1800000,total_access:0,repeat_access:0,blocked_access:0}}/>);
 await waitFor(()=>expect(get.mock.calls.filter(c=>c[1]==="GET")).toHaveLength(2));
 expect(screen.getByText("기록 기반 피드백")).toBeVisible();
 expect(screen.queryByRole("button",{name:/동의|재조회|생성/})).not.toBeInTheDocument();
 expect(screen.queryByText("AI 분석 동의가 필요해요")).not.toBeInTheDocument();
 expect(get.mock.calls.some(c=>c[1]==="POST")).toBe(false);
});
it("summarizes recorded access and identifies Shorts only when the receipt names that feature",async()=>{
 get.mockImplementation(async path=>path==="/analysis-consent"?consent:path.startsWith("/access-events?")?{
  items:[
   {event_id:"a",is_repeat:false,target_host:"youtube.com"},
   {event_id:"b",is_repeat:true,target_host:"youtube.com",feature_code:"YOUTUBE_SHORTS"},
  ],has_more:false,next_cursor:null,
 }:{items:[saved]});
 render(<AnalysisFeedbackContent {...props} includeAccessEvidence/>);
 expect(await screen.findByText(/기록된 접근 2회 중 반복 접근은 1회였어요/)).toBeInTheDocument();
 expect(await screen.findByText(/YouTube Shorts의 반복 접근이 1회로 가장 많았어요/)).toBeInTheDocument();
});
beforeEach(()=>{get.mockReset();props.onNavigate.mockReset();get.mockImplementation(async path=>path==="/analysis-consent"?consent:{items:[saved]});});afterEach(cleanup);
it("opening reads only; explicit generation reuses a cached result without changing settings",async()=>{render(<AnalysisFeedbackContent {...props}/>);await screen.findByText(/30분 동안 집중했어요/);expect(screen.getByRole("button",{name:"새 피드백 생성"})).toBeVisible();expect(get.mock.calls.every(c=>c[1]==="GET")).toBe(true);get.mockResolvedValueOnce(saved);fireEvent.click(screen.getByRole("button",{name:"새 피드백 생성"}));await waitFor(()=>expect(get.mock.calls.some(c=>c[1]==="POST")).toBe(true));fireEvent.click(screen.getByText("설정 살펴보기"));expect(props.onNavigate).toHaveBeenCalledWith("SETTING-01");expect(get.mock.calls.some(c=>c[1]==="PUT")).toBe(false);});
it("failure and insufficient data keep saved results",async()=>{render(<AnalysisFeedbackContent {...props}/>);await screen.findByText(/30분 동안 집중했어요/);fireEvent.click(screen.getByText("분석 정보 · 다시 조회"));get.mockRejectedValueOnce(new ApiError("INSUFFICIENT_DATA",422));fireEvent.click(screen.getByText("새 피드백 생성"));await screen.findByText("분석 자료가 부족합니다.");expect(screen.getByText(/30분 동안 집중했어요/)).toBeInTheDocument();get.mockRejectedValueOnce(new ApiError("PROVIDER_FAILED",503));fireEvent.click(screen.getByText("새 피드백 생성"));await screen.findByText(/AI 제공자를 사용할/);expect(screen.getByText(/30분 동안 집중했어요/)).toBeInTheDocument();});
it("queued shows loading and preserves previous result; refresh never resubmits",async()=>{render(<AnalysisFeedbackContent {...props}/>);await screen.findByText(/30분 동안 집중했어요/);fireEvent.click(screen.getByText("분석 정보 · 다시 조회"));get.mockResolvedValueOnce({...saved,result:null,status:"QUEUED",job_id:"new"});fireEvent.click(screen.getByText("새 피드백 생성"));await screen.findByRole("status");expect(screen.getByText(/30분 동안 집중했어요/)).toBeInTheDocument();await waitFor(()=>expect(screen.getByText("결과 재조회")).toBeEnabled());fireEvent.click(screen.getByText("결과 재조회"));await waitFor(()=>expect(get.mock.calls.filter(c=>c[1]==="GET")).toHaveLength(4));expect(get.mock.calls.filter(c=>c[1]==="POST")).toHaveLength(1);});
it("absent consent or inactive provider cannot submit",async()=>{get.mockImplementation(async path=>path==="/analysis-consent"?{accepted:false,notice_version:null,provider_configured:false}:{items:[]});render(<AnalysisFeedbackContent {...props}/>);await screen.findByText("분석 전 별도 전송 동의가 필요합니다.");expect(screen.getByText("새 피드백 생성")).toBeDisabled();expect(screen.queryByText("다음 집중을 위한 제안")).not.toBeInTheDocument();fireEvent.click(screen.getByRole("button",{name:"동의 설정 열기"}));expect(props.onNavigate).toHaveBeenCalledWith("ANALYSIS-CONSENT");expect(get.mock.calls.every(c=>c[1]==="GET")).toBe(true);});
it("late old-owner 401 is discarded and current 401 expires immediately without waiting for the list",async()=>{let rejectOld:(e:unknown)=>void=()=>{};get.mockImplementation(path=>path==="/analysis-consent"?new Promise((_,reject)=>{rejectOld=reject;}):new Promise(()=>{}));const expired=vi.fn();window.addEventListener("focurve:authentication-expired",expired);try{const view=render(<AnalysisFeedbackContent {...props}/>);const old=rejectOld;get.mockImplementation(async path=>{if(path==="/analysis-consent")throw new ApiError("UNAUTHENTICATED",401);return new Promise(()=>{});});view.rerender(<AnalysisFeedbackContent {...props} owner="B"/>);await waitFor(()=>expect(expired).toHaveBeenCalledTimes(1));await act(async()=>old(new ApiError("UNAUTHENTICATED",401)));expect(expired).toHaveBeenCalledTimes(1);}finally{window.removeEventListener("focurve:authentication-expired",expired);}});
it("untrusted screen commands and metric references do not render",async()=>{get.mockImplementation(async path=>path==="/analysis-consent"?consent:{items:[{...saved,result:{...saved.result,suggestions:[{text:"apply now",screen_id:"START",metric_ids:["made_up"]}]}}]});render(<AnalysisFeedbackContent {...props}/>);await screen.findByRole("alert");expect(screen.queryByText("apply now")).not.toBeInTheDocument();expect(props.onNavigate).not.toHaveBeenCalled();});
it("a queued job reads its own stored result without another generation request",async()=>{
 get.mockImplementation(async(path,method)=>path==="/analysis-consent"?consent:method==="POST"?{...saved,result:null,status:"QUEUED"}:path==="/analysis-jobs/old"?saved:{items:[]});
 render(<AnalysisFeedbackContent {...props}/>);await waitFor(()=>expect(screen.getByText("새 피드백 생성")).toBeEnabled());
 vi.useFakeTimers({toFake:["setTimeout","clearTimeout"]});try{await act(async()=>{fireEvent.click(screen.getByText("새 피드백 생성"));});expect(screen.getByText("새 피드백 생성")).toBeDisabled();await act(async()=>{await vi.advanceTimersByTimeAsync(1000);});expect(screen.getByText(/30분 동안 집중했어요/)).toBeInTheDocument();expect(get.mock.calls.filter(c=>c[1]==="POST")).toHaveLength(1);expect(get.mock.calls.some(c=>c[0]==="/analysis-jobs/old"&&c[1]==="GET")).toBe(true);}finally{vi.useRealTimers();}
});

it("shows default feedback from dashboard metrics without consent or external generation",async()=>{
 get.mockImplementation(async path=>path==="/analysis-consent"?{accepted:false,notice_version:null,provider_configured:true}:{items:[]});
 render(<AnalysisFeedbackContent {...props} basicMetrics={{total_access:8,repeat_access:3,blocked_access:0,active_duration_ms:0}}/>);
 expect(screen.getByText("반복 접근이 3회 기록됐어요.")).toBeVisible();
 fireEvent.click(screen.getByRole("button",{name:"반복된 사이트 확인하기"}));
 expect(props.onNavigate).toHaveBeenCalledWith("LOG-REPEAT");
 await waitFor(()=>expect(get).toHaveBeenCalledWith(expect.stringContaining("/analysis-jobs?"),"GET",undefined,expect.anything()));
 expect(screen.queryByText("분석 정보 · 다시 조회")).not.toBeInTheDocument();
 expect(screen.queryByRole("button",{name:"새 피드백 생성"})).not.toBeInTheDocument();
 expect(get.mock.calls.every(call=>call[1]==="GET")).toBe(true);
});

it("labels the unfiltered access history accurately when feedback includes blocked access",async()=>{
 get.mockImplementation(async path=>path==="/analysis-consent"?{accepted:false,notice_version:null,provider_configured:true}:{items:[]});
 const onNavigate=vi.fn();
 render(<AnalysisFeedbackContent {...props} onNavigate={onNavigate} basicMetrics={{total_access:5,repeat_access:0,blocked_access:2,active_duration_ms:0}}/>);
 expect(await screen.findByText("접근 2회가 차단됐어요.")).toBeVisible();
 fireEvent.click(screen.getByRole("button",{name:"접근 기록 보기"}));
 expect(onNavigate).toHaveBeenCalledWith("LOG-01");
});
