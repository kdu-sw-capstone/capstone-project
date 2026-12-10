import {useScopedRead} from "./DashboardCharts";
import {analysisRange} from "./behaviorMetrics";
import {useState,useRef,useEffect} from "react";
import {allPages,dateTime,clockTime,formatFinishedTime,seoulDay,type Session} from "./FocusShared";
import SessionNote from "./SessionNote";
export function sessionEndLabel(reason?:string){return reason==="USER_END"||reason==="MANUAL"?"직접 종료":reason==="TIME_LIMIT"||reason==="EXPIRED"||reason==="TIME_EXPIRED"?"자동 종료":"종료 사유 미확인";}
function recordWarning(status:string){return status==="PARTIAL"?"일부 기록 미확인":status==="PENDING"?"기록 수신 대기":status==="REVIEW_REQUIRED"?"기록 추가 확인 필요":"기록 상태 미확인";}
function sessionStart(value?:string,missing="시작 미확인"){return value&&Number.isFinite(Date.parse(value))?`${seoulDay(new Date(value)).replaceAll("-",".")} ${clockTime(value).slice(0,5)}`:missing;}
export default function RecordSessions({range,owner="",embedded=false,refreshEpoch}:{range?:{from:string;to:string};owner?:string;embedded?:boolean;refreshEpoch?:number}={}){
 const [retry,setRetry]=useState(0),[note,setNote]=useState<{scope:string;id:string}|null>(null);
 const scope=JSON.stringify([owner,range?.from,range?.to]);
 const selectedNote=note?.scope===scope?note.id:null;
 const {view}=useScopedRead(JSON.stringify([scope,retry]),async signal=>{const rows=await allPages<Session>("/sessions"+(range?"?"+analysisRange(range.from,range.to):""),signal);return rows.filter(s=>s.execution_status==="ENDED");},refreshEpoch);
 const rows=view?.data??[],loaded=!!view?.data;
 const noteSession=rows.find(session=>session.session_id===selectedNote);
 return <section className="record-sessions access-list"><header className="record-sessions-heading"><span className="record-sessions-mark" aria-hidden="true"><img className="record-session-icon-light" src="/assets/figma-record-session/chart-column.svg" alt=""/><img className="record-session-icon-dark" src="/assets/figma-record-session/chart-column-dark.svg" alt=""/></span><h4>{embedded?"종료 세션 기록":"종료한 세션"}</h4></header>{view?.pending&&!loaded&&<p role="status">세션 기록을 확인하고 있습니다.</p>}{view?.error&&<div><p role="alert">세션 기록을 불러오지 못했습니다.</p><button type="button" disabled={view?.pending} onClick={()=>setRetry(n=>n+1)}>세션 기록 다시 조회</button></div>}<div className="table-scroll" role="region" aria-label="종료 세션 목록" tabIndex={0}><table className="access-table" aria-label="집중 세션 기록"><colgroup>{[36,24,28,12].map((width,index)=><col key={index} style={{width:width+"%"}}/>)}</colgroup><thead><tr>{["시작–종료","집중 시간","종료 사유","메모"].map(x=><th key={x}>{x}</th>)}</tr></thead><tbody>{loaded&&rows.length===0&&<tr className="statistics-empty-session-row"><td colSpan={4}><span role="status">조회된 종료 세션이 없습니다.</span></td></tr>}{rows.map(s=><tr key={s.session_id}><td><time dateTime={s.started_at} title={dateTime(s.started_at)}>{sessionStart(s.started_at)}</time><small className="record-session-end">종료 <time dateTime={s.ended_at} title={s.ended_at?dateTime(s.ended_at):undefined}>{sessionStart(s.ended_at,"미확인")}</time></small></td><td>{Number.isSafeInteger(s.active_duration_ms)&&s.active_duration_ms>=0&&(s.record_status==="COMPLETE"||s.active_duration_ms>0)?formatFinishedTime(s.active_duration_ms):"미확인"}</td><td title={s.end_reason??"UNKNOWN"}>{sessionEndLabel(s.end_reason)}{s.record_status!=="COMPLETE"&&<small className="record-status-warning">{recordWarning(s.record_status)}</small>}</td><td><button type="button" className="record-note-icon" aria-label="메모 확인" aria-expanded={selectedNote===s.session_id} onClick={()=>setNote(selectedNote===s.session_id?null:{scope,id:s.session_id})}><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M5 4h10l4 4v12H5z M14 4v5h5 M8 12h8 M8 16h6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/></svg></button></td></tr>)}</tbody></table></div>{noteSession&&<RecordNoteDialog key={scope+noteSession.session_id} session={noteSession} close={()=>setNote(null)}/>}</section>;
}

function RecordNoteDialog({session,close}:{session:Session;close:()=>void}){
 const ref=useRef<HTMLDialogElement>(null);
 const [editing,setEditing]=useState(false);
 useEffect(()=>{
  const dialog=ref.current;
  if(dialog&&!dialog.open)dialog.showModal();
  return()=>{if(dialog?.open)dialog.close();};
 },[]);
 useEffect(()=>{
  if(editing)ref.current?.querySelector("textarea")?.focus();
 },[editing]);

 return <dialog ref={ref} className="record-note-dialog" aria-label="세션 메모 보기"
   onCancel={event=>{event.preventDefault();close();}}
   onClick={event=>{
    if(event.target!==event.currentTarget)return;
    const bounds=event.currentTarget.getBoundingClientRect();
    if(event.clientX<bounds.left||event.clientX>bounds.right||event.clientY<bounds.top||event.clientY>bounds.bottom)close();
   }}>
  <header className="record-note-heading">
   <div>
    <h3>집중 세션 메모</h3>
    {session.started_at&&Number.isFinite(Date.parse(session.started_at))&&
     <time dateTime={session.started_at}>{sessionStart(session.started_at)}</time>}
   </div>
   <button type="button" className="record-note-close" autoFocus aria-label="메모 창 닫기" onClick={close}>
    <span aria-hidden="true">×</span>
   </button>
  </header>
  <div className="record-note-content">
   <SessionNote key={String(editing)} sessionId={session.session_id} readOnly={!editing}/>
  </div>
  {!editing&&<footer className="record-note-actions">
   <button type="button" onClick={()=>setEditing(true)}>메모 편집</button>
  </footer>}
 </dialog>;
}
