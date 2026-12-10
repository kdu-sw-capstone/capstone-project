import {useEffect,useState} from "react";
import type {ApprovedAnalysisNotice} from "./AnalysisConsent";
type Configuration={version:string;text:string;textSha256:string};
type Digest=(bytes:Uint8Array)=>Promise<ArrayBuffer>;
const previousAutomaticLocation = "통계 분석 화면을 열면 선택한 기간의 집중 기록이 충분할 때 AI 집중 피드백을 자동으로 생성합니다.";
const dashboardAutomaticLocation = "대시보드의 ‘AI 피드백 보기’를 열면 선택한 기간의 집중 기록이 충분할 때 AI 집중 피드백이 자동으로 생성됩니다.";

export function analysisNoticeWithCurrentLocation(text: string) {
 return text.startsWith(previousAutomaticLocation + " ")
  ? dashboardAutomaticLocation + text.slice(previousAutomaticLocation.length)
  : text;
}
/** Public build input only. This never supplies Server consent/authority or reads a credential. */
export async function validateAnalysisNotice(config:unknown,digest:Digest):Promise<ApprovedAnalysisNotice|undefined>{
 if(!config||typeof config!=="object"||Array.isArray(config)||Object.keys(config).sort().join(",")!=="text,textSha256,version")return;
 const {version,text,textSha256}=config as Configuration;
 if(typeof version!=="string"||!version.trim()||version.length>40||typeof text!=="string"||!text.trim()||typeof textSha256!=="string"||!textSha256.match(/^[0-9a-f]{64}$/))return;
 try{const bytes=new TextEncoder().encode(text);const hash=Array.from(new Uint8Array(await digest(bytes)),b=>b.toString(16).padStart(2,"0")).join("");if(hash===textSha256)return{version:version,text:text};}catch{/* Missing/failed WebCrypto refuses; never substitutes an unverified notice. */}
}
export function useDeploymentAnalysisNotice(){
 const [notice,setNotice]=useState<ApprovedAnalysisNotice>();
 const version=import.meta.env.VITE_FOCURVE_ANALYSIS_NOTICE_VERSION??"",text=import.meta.env.VITE_FOCURVE_ANALYSIS_NOTICE_TEXT??"",textSha256=import.meta.env.VITE_FOCURVE_ANALYSIS_NOTICE_SHA256??"";
 useEffect(()=>{let live=true;setNotice(undefined);if(!globalThis.crypto?.subtle)return;void validateAnalysisNotice({version,text,textSha256},bytes=>globalThis.crypto.subtle.digest("SHA-256",bytes as BufferSource)).then(value=>{if(live)setNotice(value);});return()=>{live=false;};},[version,text,textSha256]);
 return notice;
}
