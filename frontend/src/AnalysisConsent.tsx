import {useEffect,useRef,useState} from "react";
import {ApiError,request} from "./api";
import {analysisNoticeWithCurrentLocation} from "./analysisDeployment";
type ConsentIntent={accepted:boolean;version:number;notice:string;key:string};
type Consent={accepted:boolean;notice_version:string|null;version:number;provider_configured:boolean};
function valid(row:Consent){
 if(!row||typeof row.accepted!=="boolean"||!Number.isSafeInteger(row.version)||row.version<0||typeof row.provider_configured!=="boolean"||!(row.notice_version===null||typeof row.notice_version==="string"&&row.notice_version.length>0&&row.notice_version.length<=40)||row.accepted&&(row.notice_version===null||row.version===0))throw Error("동의 결과 확인 필요");return row;
}
export type ApprovedAnalysisNotice={version:string;text:string};
export default function AnalysisConsent({owner,approvedNotice}:{owner:string;approvedNotice?:ApprovedAnalysisNotice}){return <ConsentView key={`${owner}:${approvedNotice?.version??""}`} approvedNotice={approvedNotice}/>;}
function ConsentView({approvedNotice}:{approvedNotice?:ApprovedAnalysisNotice}){
 const noticeReady=!!approvedNotice&&typeof approvedNotice.version==="string"&&approvedNotice.version.length>=1&&approvedNotice.version.length<=40&&typeof approvedNotice.text==="string"&&approvedNotice.text.trim().length>0;
 const [state,setState]=useState<Consent|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
 const needsRenewal=noticeReady&&!!state?.accepted&&state.notice_version!==approvedNotice!.version;
 const life=useRef({current:false}),intents=useRef<{accept:ConsentIntent|null;withdraw:ConsentIntent|null}>({accept:null,withdraw:null}),reload=useRef<()=>void>(()=>{});
 const read=useRef<{generation:number;abort:AbortController|null}>({generation:0,abort:null}),writeEpoch=useRef(0),writing=useRef(false),known=useRef<Consent|null>(null);
 function invalidateReads(){read.current.generation++;read.current.abort?.abort();read.current.abort=null;}
 function observe(row:Consent,ack=false){
  const result=valid(row),prior=known.current;
  if(prior&&result.version<prior.version){if(ack)return;throw Error("이전 동의 revision");}
  if(prior&&result.version===prior.version&&(result.accepted!==prior.accepted||result.notice_version!==prior.notice_version))throw Error("동의 revision 불일치");
  known.current=result;setState(result);
 }
 useEffect(()=>{const active={current:true};life.current=active;
  const load=()=>{
   if(!active.current)return;
   invalidateReads();const generation=read.current.generation,epoch=writeEpoch.current,abort=new AbortController();read.current.abort=abort;
   const current=()=>active.current&&read.current.generation===generation&&writeEpoch.current===epoch;
   void request<Consent>("/analysis-consent","GET",undefined,{signal:abort.signal}).then(row=>{if(!current())return;observe(row);setError("");}).catch(e=>{if(!current())return;setError("동의 상태를 확인하지 못했습니다.");if(e instanceof ApiError&&e.status===401)window.dispatchEvent(new Event("focurve:authentication-expired"));});
  };reload.current=load;load();
  return()=>{active.current=false;invalidateReads();};
 },[]);
 async function save(accepted:boolean){
  const slot=accepted?"accept":"withdraw",pending=intents.current[slot];
  if(!state||writing.current||!pending&&(accepted&&(!noticeReady||!state.provider_configured||state.accepted&&!needsRenewal)||!accepted&&!state.notice_version))return;const active=life.current,epoch=++writeEpoch.current;writing.current=true;invalidateReads();setBusy(true);setError("");
  const saved=intents.current[slot]??={accepted,version:state.version,notice:accepted?approvedNotice!.version:state.notice_version!,key:crypto.randomUUID()};
  try{const result=valid(await request<Consent>("/analysis-consent","PUT",{accepted:saved.accepted,notice_version:saved.notice},{version:saved.version,key:saved.key}));if(!active.current||writeEpoch.current!==epoch)return;if(result.accepted!==saved.accepted||result.notice_version!==saved.notice||result.version!==saved.version+1)throw Error("동의 변경 응답 불일치");
   // GET generation never cancels a valid write. A historical replay ACK may
   // complete its intent, but cannot overwrite a newer Server-confirmed row.
   observe(result,true);writeEpoch.current++;invalidateReads();intents.current[slot]=null;
  }
  catch(e){if(!active.current||writeEpoch.current!==epoch)return;setError(e instanceof ApiError&&e.status===412?"동의 상태가 변경됐습니다. 화면을 다시 열어 현재 상태를 확인해 주세요.":accepted?"동의 저장 결과를 확인하지 못했습니다. 같은 요청으로 다시 확인해 주세요.":"철회 결과를 확인하지 못했습니다. 같은 요청으로 다시 확인해 주세요.");if(e instanceof ApiError&&[412,422,428].includes(e.status))intents.current[slot]=null;if(e instanceof ApiError&&e.status===401)window.dispatchEvent(new Event("focurve:authentication-expired"));}
  finally{if(active.current){writing.current=false;setBusy(false);}}
 }
 return <section className="settings-card" aria-label="AI 분석 동의"><h4>AI 분석 동의</h4><p>{state?needsRenewal?"새 고지 동의 필요":state.accepted?"저장된 동의 있음":"동의 안 함":error?"동의 상태 미확인":"동의 상태 확인 중"}</p><p>{noticeReady?"제공자는 OpenAI · gpt-5.6-luna입니다. 고지 확인·명시적 동의와 실제 연결 승인 후에만 회원 집계를 전송합니다.":"제공자는 OpenAI · gpt-5.6-luna로 선택됐습니다. 고지·전송 동의와 실제 연결 승인 전에는 외부 전송하지 않습니다."}</p><p>회원 집계만 사용하며 원문·메모·이메일·전체 URL은 전송하지 않습니다. AI는 제안만 제공합니다.</p>{noticeReady&&(!state?.accepted||needsRenewal)&&<><p>{analysisNoticeWithCurrentLocation(approvedNotice!.text)}</p><button disabled={busy||!state||!state.provider_configured} onClick={()=>void save(true)}>{busy?"동의 저장 확인 중":"고지를 확인하고 AI 전송에 동의"}</button></>}{state?.accepted&&<button disabled={busy} onClick={()=>void save(false)}>{busy?"철회 확인 중":"AI 동의 철회"}</button>}{!busy&&intents.current.accept&&<button onClick={()=>void save(true)}>이전 동의 저장 결과 확인</button>}{!busy&&intents.current.withdraw&&<button onClick={()=>void save(false)}>이전 동의 철회 결과 확인</button>}{error&&<p role="alert">{error}</p>}{(error||busy)&&<button onClick={()=>reload.current()}>동의 상태 재조회</button>}</section>;
}
