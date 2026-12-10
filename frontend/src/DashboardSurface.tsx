import {useEffect,useState,type ReactNode} from "react";
import {browserAccountStatus,browserFocusCadence} from "./executionWake";
import {readGoalSelectedBeforeStart,readSessionGoal,saveSessionGoal,sessionGoalChanged} from "./sessionGoalStorage";
type Current={execution_status:string;duration_minutes:number;record_status:string;planned_end_at?:string;session_id?:string;started_at?:string;executor_id?:string;execution_mode?:string}|null;
const sessionStatus:Record<string,{label:string;detail:string}>={
 RUNNING:{label:"집중 중",detail:"현재 집중 세션이 진행 중이에요."},
 STARTING:{label:"시작 확인 중",detail:"브라우저의 정책 적용을 확인하고 있어요."},
 ENDING:{label:"해제 확인 중",detail:"브라우저의 집중 정책 해제를 확인하고 있어요."},
 PAUSED:{label:"일시정지",detail:"집중 전용 제한 해제 · 상시 차단 유지"},
 PAUSING:{label:"일시정지 확인 중",detail:"집중 전용 제한의 해제를 확인하고 있어요."},
 RESUMING:{label:"재개 확인 중",detail:"집중 전용 제한의 적용을 확인하고 있어요."},
 UNKNOWN:{label:"결과 미확인",detail:"집중 세션에서 현재 상태를 확인하세요."},
};
/** Current Figma 2299:13290/13348. Display only: opening focus never issues START. */
export default function DashboardSurface({owner,current,loaded,summary,summaryPending=false,completed=null,completedPending=false,openFocus,goal}:{owner?:string;current:Current;loaded:boolean;summary:Record<string,unknown>|null;summaryPending?:boolean;completed?:number|null;completedPending?:boolean;openFocus:()=>void;goal:ReactNode}){
 const sessionId=current?.session_id;
 const executor=current?.executor_id;
 const [goalRevision,setGoalRevision]=useState(0);
 const [inherited,setInherited]=useState<{owner:string;sessionId:string;executor:string;goal:string|null}|null>(null);
 const savedGoal=readSessionGoal(owner,sessionId);
 useEffect(()=>{
  if(!owner||!sessionId)return;
  const update=(event:StorageEvent)=>{
   if(event.key===null||event.key.startsWith("focurve.session-goal:"))setGoalRevision(value=>value+1);
  };
  const goalChanged=()=>setGoalRevision(value=>value+1);
  window.addEventListener("storage",update);
  window.addEventListener(sessionGoalChanged,goalChanged);
  window.addEventListener("focurve:connection-changed",goalChanged);
  window.addEventListener("focus",goalChanged);
  return()=>{
   window.removeEventListener("storage",update);
   window.removeEventListener(sessionGoalChanged,goalChanged);
   window.removeEventListener("focurve:connection-changed",goalChanged);
   window.removeEventListener("focus",goalChanged);
  };
 },[owner,sessionId]);
 const startedAt=current?.started_at;
 useEffect(()=>{
  if(!owner||!sessionId||!executor||savedGoal!==undefined)return;
  let live=true;
  async function resolveGoal(){
   const sequence=await browserFocusCadence(owner!,executor!).catch(()=>null);
   if(!live)return;
   if(sequence&&sequence.index>1&&sequence.session_id===sessionId){
    const copied=readSessionGoal(owner,sequence.goal_session_id);
    if(copied!==undefined){
     if(!saveSessionGoal(owner!,sessionId!,copied??""))setInherited({owner:owner!,sessionId:sessionId!,executor:executor!,goal:copied});
     return;
    }
   }
   const selected=readGoalSelectedBeforeStart(owner!,startedAt);
   if(!selected||!live)return;
   const installation=await browserAccountStatus(owner!);
   if(live&&installation?.linked&&installation.executor_id===executor)
    saveSessionGoal(owner!,sessionId!,selected);
  }
  void resolveGoal().catch(()=>{ /* An unavailable browser does not supply a goal. */ });
  return()=>{live=false;};
 },[owner,sessionId,executor,startedAt,savedGoal,goalRevision]);
 const inheritedGoal=inherited&&inherited.owner===owner&&inherited.sessionId===sessionId&&inherited.executor===executor?inherited.goal:undefined;
 const sessionGoal=savedGoal===undefined?inheritedGoal:savedGoal;
 const count=(key:string)=>{const n=summary?.[key];return typeof n==="number"&&Number.isSafeInteger(n)&&n>=0?`${n}회`:"미확인";};
 const status=current?(sessionStatus[current.execution_status]??sessionStatus.UNKNOWN):null;
 const running=loaded&&current?.execution_status==="RUNNING";
 const deadline=running?Date.parse(current?.planned_end_at??""):NaN;
 const [now,setNow]=useState(Date.now);
 useEffect(()=>{
  if(!Number.isFinite(deadline))return;
  const update=()=>setNow(Date.now());
  update();
  const timer=window.setInterval(update,1000);
  return()=>window.clearInterval(timer);
 },[deadline]);
 const seconds=Number.isFinite(deadline)?Math.max(0,Math.ceil((deadline-now)/1000)):null;
 const remaining=seconds===null?null:[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60]
  .slice(seconds>=3600?0:1).map(value=>String(value).padStart(2,"0")).join(":");
 const state=!loaded?"확인 중":status?.label??"집중 준비";
 const policyDetail=seconds===0?"종료 상태 확인 중"
  :remaining?remaining+" 남음"
  :loaded&&status?status.detail:"저장한 설정을 확인한 뒤 시작하세요.";
 return <>
  <section className="dashboard-current-focus" aria-label="현재 집중과 오늘의 성과">
   <div className="dashboard-focus-main">
    <div className="dashboard-focus-row">
     <div>
      <div className="dashboard-focus-meta">
       <span className="dashboard-focus-state" data-active={running||undefined}>{state}</span>
      </div>
      <h4>{current?(sessionGoal||"현재 집중 세션"):"새 집중을 준비하세요"}</h4>
      {current&&!sessionGoal&&<span className="sr-only">목표 미설정</span>}
     </div>
     <div className="dashboard-session-control">
      <button className="primary" onClick={openFocus}>집중 세션으로</button>
     </div>
    </div>
    <div className="dashboard-focus-policy">
     <div>
      <strong>{running?"남은 집중 시간":current?"집중 보호 설정":"시작 예정 보호 설정"}</strong>
      <small>{policyDetail}</small>
     </div>
     <button onClick={openFocus}>집중 세션 상세</button>
    </div>
   </div>
   <div className="dashboard-goal-slot">{goal}</div>
  </section>
 <dl className="dashboard-current-kpis" aria-label="조회 기간 핵심 지표">{[["기록된 접근",count("total_access")],["차단 접근",count("blocked_access")],["반복 접근",count("repeat_access")],["종료한 세션",completed===null?"미수집":completed+"회"]].map(([title,value],i)=><div key={title}><dt>{title}<img src={`/assets/figma-dashboard/${["pointer","shield","repeat","check"][i]}.svg`} alt=""/></dt><dd>{(i===3?completedPending:summaryPending)?<span className="dashboard-loading-value"><span className="sr-only">확인 중</span></span>:value}</dd></div>)}</dl></>;
}
