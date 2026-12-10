import {useEffect,useState,type ReactNode} from "react";
import {ApiError,message,request} from "./api";
import {useCurrentExecution} from "./useCurrentExecution";
import AdditionalSettings from "./AdditionalSettings";
import type {ContentView} from "./SiteContentEditor";
import type {LegacyContentEvidence} from "./contentSourceEvidence";

type Installation={executor_id:string;client_version:string};
export function InstallationSettings({children,currentExecutor,draftWhileUnbound=false}:{children:(rows:Installation[])=>ReactNode;currentExecutor?:string|null;draftWhileUnbound?:boolean}){
 const [rows,setRows]=useState<Installation[]|null>(null),[error,setError]=useState(""),[retry,setRetry]=useState(0);
 useEffect(()=>{let live=true;const controller=new AbortController();setError("");void request<Installation[]>("/extension-installations","GET",undefined,{signal:controller.signal}).then(data=>{
  if(!live||controller.signal.aborted)return;
  if(!Array.isArray(data)||data.some(row=>!row||typeof row.executor_id!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(row.executor_id)||typeof row.client_version!=="string")||new Set(data.map(row=>row.executor_id)).size!==data.length)throw new Error("연결된 설치 목록을 확인하지 못했습니다.");
  setRows(data);
 }).catch(e=>{if(!live||controller.signal.aborted)return;setError(message(e));if(e instanceof ApiError&&e.status===401){live=false;controller.abort();window.dispatchEvent(new Event("focurve:authentication-expired"));}});return()=>{live=false;controller.abort();};},[currentExecutor,retry]);
 if(error&&draftWhileUnbound)return <>{children([])}<p role="alert">확장 연결을 확인하지 못했습니다. 입력은 가능하며 저장은 보류됩니다.</p></>;
 if(error)return <section className="site-content-failure"><p role="alert">{error}</p><button type="button" onClick={()=>setRetry(n=>n+1)}>연결된 설치 다시 조회</button></section>;
 if(rows===null&&draftWhileUnbound)return <>{children([])}</>;
 if(rows===null)return <p role="status">연결된 회원 설치를 확인하고 있습니다.</p>;
 return <>{children(rows)}</>;
}

export default function SiteContentSettings({view,owner,browserLinked,legacy,featureNavigation=0}:{view:ContentView;owner?:string;browserLinked?:boolean;featureNavigation?:number;legacy?:LegacyContentEvidence}){const currentExecutor=useCurrentExecution(owner,browserLinked);return <InstallationSettings currentExecutor={currentExecutor}>{rows=><AdditionalSettings installations={rows} contentView={view} currentExecutor={currentExecutor} featureNavigation={featureNavigation} autoSaveContent legacy={legacy}/>}</InstallationSettings>;}
