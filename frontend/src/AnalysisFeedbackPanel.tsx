import {useEffect,useId,useRef,useState} from "react";
import AnalysisFeedbackContent,{type BasicFeedbackMetrics} from "./AnalysisFeedbackContent";
import "./analysis-feedback.css";

type FeedbackProps={owner:string;from:string;to:string;onNavigate:(screen:string)=>void;entry?:"statistics";includeAccessEvidence?:boolean;basicMetrics?:BasicFeedbackMetrics|null;automaticNoticeVersion?:string;readyForAutomatic?:boolean};

/** Source: BeixHumD7TSoo9xMVzJkhO 3053:11455/11460/11464. No example result is a fallback. */
export default function AnalysisFeedbackPanel(props:FeedbackProps){
 return <Feedback key={`${props.owner}:${props.from}:${props.to}`} {...props}/>;
}
function Feedback(props:FeedbackProps){
 const [open,setOpen]=useState(false),[intro,setIntro]=useState(false);const launch=useRef<HTMLButtonElement>(null),panel=useRef<HTMLElement>(null);const heading=useId();
 function dismiss(){setIntro(false);setOpen(false);requestAnimationFrame(()=>launch.current?.focus({preventScroll:true}));}
 useEffect(()=>{if(!open)return;panel.current?.focus({preventScroll:true});const escape=(e:KeyboardEvent)=>{if(e.key==="Escape"){e.preventDefault();dismiss();}};window.addEventListener("keydown",escape);return()=>window.removeEventListener("keydown",escape);},[open]);
 useEffect(()=>{
  if(!open)return;
  function closeOutside(event:PointerEvent){
   const target=event.target;
   if(!(target instanceof Node)||panel.current?.contains(target)||launch.current?.contains(target))return;
   setOpen(false);
  }
  document.addEventListener("pointerdown",closeOutside,true);
  return()=>document.removeEventListener("pointerdown",closeOutside,true);
 },[open]);
 return <>{props.entry==="statistics"?<button ref={launch} type="button" className="statistics-ai-launch" aria-expanded={intro||open} onClick={()=>setIntro(true)}>AI 집중 피드백</button>:<div className="feedback-summary" data-figma-node="3053:11455"><span>집중 피드백</span><p>선택한 기간의 집중 기록과 다음 집중을 위한 제안을 확인하세요.</p><button ref={launch} className="feedback-launch" aria-expanded={open} onClick={()=>{if(open)dismiss();else setOpen(true);}}>AI 피드백 보기</button></div>}
 {intro&&<StatisticsFeedbackIntroduction from={props.from} to={props.to} close={dismiss} result={()=>{setIntro(false);setOpen(true);}} consent={()=>{setIntro(false);props.onNavigate("SETTING-01");}}/>}
 {open&&<aside ref={panel} tabIndex={-1} className="analysis-feedback-panel" role="dialog" aria-modal="false" aria-labelledby={heading} data-figma-node="3053:11464"><header><h4 id={heading}><button type="button" className="feedback-title-toggle" onClick={dismiss}>AI 집중 피드백</button></h4></header><div className="feedback-scroll"><AnalysisFeedbackContent {...props} statisticsMetrics={props.basicMetrics} onNavigate={screen=>{setOpen(false);props.onNavigate(screen);}}/></div></aside>}</>;
}

/** Statistics Figma 2627:8374/8980. Opens guidance only; no consent or model request is inferred. */
function StatisticsFeedbackIntroduction({from,to,close,result,consent}:{from:string;to:string;close:()=>void;result:()=>void;consent:()=>void}){
 const dialog=useRef<HTMLDialogElement|null>(null),heading=useId();
 useEffect(()=>{const node=dialog.current;if(node){if(typeof node.showModal==="function")node.showModal();else node.setAttribute("open","");node.querySelector<HTMLButtonElement>("footer button:last-child")?.focus();}return()=>{if(node?.open&&typeof node.close==="function")node.close();};},[]);
 return <dialog ref={dialog} className="statistics-ai-intro" aria-labelledby={heading} onCancel={e=>{e.preventDefault();close();}}><h3 id={heading}>AI 집중 피드백</h3><div className="statistics-ai-intro-body"><strong>기본 조건: 완료 세션 3개 이상 · 확인된 집중 30분 이상</strong><p>기간 {from}–{to} · 집계 자료를 사용합니다. 제공자와 전송 항목 확인 후 동의해야 요청할 수 있습니다.</p><div className="statistics-ai-controls"><button type="button" onClick={consent}>전송 항목·동의</button><button type="button" onClick={result}>이전 결과</button></div><div className="statistics-ai-state-guide"><p>자료 부족: 조건 충족 후 요청 가능</p><p>분석 중: 기존 결과를 유지하고 중복 요청 방지</p><p>실패: 기존 결과 보존 · 다시 시도 가능</p><p>같은 자료·기간의 결과는 24시간 재사용</p></div><p className="statistics-ai-caution">분석은 제안입니다. 설정은 사용자가 직접 확인하고 저장해야 바뀝니다.</p></div><footer><button type="button" className="primary" onClick={result}>근거와 결과 보기</button><button type="button" onClick={close} autoFocus>취소</button></footer></dialog>;
}
