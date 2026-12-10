import { useEffect, useRef, useState } from "react";
import { ApiError, request } from "./api";
import { useWork } from "./FocusShared";
type Note = {text:string;version:number};
type Props={sessionId?:string;draft?:string;onDraft?:(s:string)=>void;presentation?:"focus-inline";readOnly?:boolean;saveDraft?:(text:string)=>void;onSaved?:()=>void;initialSavedDraft?:string};
export default function SessionNote(props:Props){return <NoteEditor key={props.sessionId??"unsaved"} {...props}/>;}
function NoteEditor({sessionId,draft,onDraft,presentation,readOnly=false,saveDraft,onSaved,initialSavedDraft}:Props) {
  const work=useWork();const [text,setText]=useState(draft??""),[note,setNote]=useState<Note|null>(null),[latest,setLatest]=useState<Note|null>(null),[notice,setNotice]=useState("");
  const [conflictVersion,setConflictVersion]=useState<number|null>(null);
  const [saving,setSaving]=useState(false);
  const generation=useRef(0),edits=useRef(0),attemptedDraft=useRef(false);
  async function load(signal?:AbortSignal){const current=++generation.current;try{const n=await request<Note>(`/sessions/${sessionId}/note`,"GET",undefined,{signal});if(current!==generation.current)return;setNote(n);if(edits.current===0)setText(n.version===0?(draft||initialSavedDraft||n.text):n.text);}catch(error){if(current!==generation.current||signal?.aborted)return;throw error;}}
  useEffect(()=>{const abort=new AbortController();void Promise.resolve().then(()=>{if(sessionId&&!abort.signal.aborted)void work.run(()=>load(abort.signal));});return()=>{++generation.current;abort.abort();};},[sessionId]);
  async function loadConflict(version:number){const current=generation.current;try{const n=await request<Note>(`/sessions/${sessionId}/note`);if(current!==generation.current)return;
    if(!n||typeof n.text!=="string"||!Number.isSafeInteger(n.version)||!(n.version>version))throw Error("충돌한 메모의 최신 버전을 확인하지 못했습니다. 입력을 보존합니다.");
    setLatest({text:n.text,version:n.version});
  }catch(error){if(current!==generation.current)return;throw error;}}
  async function save(submitted=text){const current=generation.current,revision=edits.current,version=note!.version;setNotice("");try{const n=await request<Note>(`/sessions/${sessionId}/note`,"PUT",{text:submitted},{version});if(current!==generation.current)return;
    if(!n||n.text!==submitted||!Number.isSafeInteger(n.version)||n.version!==version+1)throw Error("메모 저장 응답을 확인하지 못했습니다. 입력을 보존합니다.");
    setNote(n);setLatest(null);setConflictVersion(null);const currentInputSaved=revision===edits.current&&submitted===text;
    setNotice(currentInputSaved?"메모를 저장했습니다.":"요청한 메모를 저장했습니다. 이후 편집한 현재 입력은 아직 저장되지 않았습니다.");
    onSaved?.();if(currentInputSaved)onDraft?.("");}catch(e){if(current!==generation.current)return;if(e instanceof ApiError&&e.status===412){setConflictVersion(version);await loadConflict(version);}throw e;}}
  async function saveWithPresentation(submitted=text){
    if(!sessionId){
      saveDraft?.(text);
      setNotice("초안을 저장했습니다. 이 화면에서 집중을 시작하면 세션 메모에 저장됩니다.");
      return;
    }
    setSaving(true);try{await save(submitted);}finally{setSaving(false);}
  }
  useEffect(()=>{
    if(!initialSavedDraft||note?.version!==0||work.busy||attemptedDraft.current)return;
    attemptedDraft.current=true;
    void work.run(()=>saveWithPresentation(initialSavedDraft));
  },[initialSavedDraft,note,work.busy]);
  if(readOnly)return <section className="session-note session-note-readonly" aria-label="세션 메모"><h5>세션 메모</h5>{work.error?<><p role="alert">메모를 불러오지 못했습니다.</p><button type="button" onClick={()=>{void work.run(()=>load());}}>다시 확인</button></>:note?<p style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere",lineHeight:1.7}}>{note.text.trim()?note.text:"작성된 메모가 없습니다."}</p>:<p role="status">메모를 확인하고 있습니다.</p>}</section>;
  const focusSaving=presentation==="focus-inline"&&saving;
  return <div className="session-note" data-note-state={presentation==="focus-inline"?(saving?"saving":work.busy?"reading":"idle"):undefined} aria-busy={presentation==="focus-inline"?work.busy:undefined}><label htmlFor="session-note">세션 메모 · 선택</label><textarea id="session-note" rows={3} value={text} placeholder="이번 집중에서 할 일을 적어 보세요." onChange={e=>{++edits.current;setText(e.target.value);if(!sessionId)onDraft?.(e.target.value);setNotice("");}} aria-describedby="note-help"/>
    {presentation==="focus-inline"?<div className="note-saving-footer"><div className="note-saving-context"><small id="note-help">{[...text].length} / 2000</small></div><div className="note-saving-actions">{!sessionId&&<span>{saveDraft?"집중 시작 전에는 초안으로 저장됩니다.":"집중 시작 후 저장할 수 있습니다. 입력은 유지됩니다."}</span>}{sessionId&&<span>{focusSaving?(text!==note?.text?"저장하지 않은 메모":"저장 결과 확인 중"):!note?"메모 조회 확인 필요":text!==note.text?"저장하지 않은 메모":"이 세션에 저장된 메모"}</span>}{<button type="button" disabled={work.busy||(sessionId?!note:!saveDraft)||[...text].length>2000||!!latest||conflictVersion!==null} onClick={()=>{void work.run(()=>saveWithPresentation());}}>{focusSaving?"저장 중…":"메모 저장"}</button>}</div></div>:<div className="note-footer"><small id="note-help">{[...text].length}/2000자 · {sessionId?"이 세션에 저장":"시작 후 메모 저장을 눌러 저장하세요"}</small>{sessionId&&<button disabled={work.busy||!note||[...text].length>2000||!!latest||conflictVersion!==null} onClick={()=>{void work.run(()=>save());}}>메모 저장</button>}</div>}
    {conflictVersion!==null&&!latest&&<button disabled={work.busy} onClick={()=>{void work.run(()=>loadConflict(conflictVersion));}}>충돌한 메모 다시 확인</button>}
    {latest&&<div className="note-conflict" role="status"><p>최신 메모: {latest.text||"(빈 메모)"}</p><p>입력한 편집값은 위에 보존했습니다.</p><button onClick={()=>{setNote(latest);setLatest(null);setConflictVersion(null);}}>최신 버전 기준으로 내 편집 계속</button><button onClick={()=>{setText(latest.text);setNote(latest);setLatest(null);setConflictVersion(null);}}>최신 메모 사용</button></div>}
    {work.busy&&<p className={focusSaving?"note-saving-progress":undefined} role="status">{focusSaving?"메모를 저장하고 있습니다.":"메모를 확인하고 있습니다."}</p>}{work.error&&<><p role="alert">{work.error}</p>{!note&&sessionId&&<button onClick={()=>{void work.run(()=>load());}}>메모 다시 확인</button>}</>}{notice&&<p role="status">{notice}</p>}
  </div>;
}
