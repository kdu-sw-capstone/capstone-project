import type {HostScope} from "./HostScopeEditor";
import {useEffect,useMemo,useState} from "react";
import {canonicalDraftHost} from "./AdditionalUi";
type Filter="all"|"base"|"custom"|"exceptions";
const PAGE_SIZE=100;
export const builtInAdultCatalog={artifact_id:"b2778100-0b3c-4f32-9f2c-20d265e357f5",artifact_sha256:"c5de1cc649bb9fa70ab6318aca0ac9c81474b20265057070cffda90d4af6c10c"};
export default function SiteAdultDomains({custom,exceptions,change,onCatalogReady}:{custom:HostScope[];exceptions:HostScope[];change:(patch:{custom_hosts?:HostScope[];exceptions?:HostScope[]})=>void;onCatalogReady?:(ready:boolean)=>void}){
 const [domainInput,setDomainInput]=useState(""),[filter,setFilter]=useState<Filter>("all"),[error,setError]=useState("");
 const [catalog,setCatalog]=useState<string[]|null>(null),[catalogError,setCatalogError]=useState(false),[page,setPage]=useState(0);
 useEffect(()=>{
  const controller=new AbortController();
  void fetch("/catalogs/adult-domains.txt",{signal:controller.signal}).then(response=>{
   if(!response.ok)throw Error("CATALOG_UNAVAILABLE");
   return response.text();
  }).then(async text=>{
   if(controller.signal.aborted)return;
   setCatalog(text.split(/\r?\n/).filter(line=>line&&!line.startsWith("#")));
   if(!onCatalogReady||!globalThis.crypto?.subtle)return;
   const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text));
   const sha=Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,"0")).join("");
   if(!controller.signal.aborted)onCatalogReady(sha===builtInAdultCatalog.artifact_sha256);
  }).catch(()=>{if(!controller.signal.aborted)setCatalogError(true);});
  return ()=>controller.abort();
 },[onCatalogReady]);
 const same=(a:HostScope,b:HostScope)=>a.host===b.host&&a.include_subdomains===b.include_subdomains;
 const rows=useMemo(()=>{
  const key=(scope:HostScope)=>scope.host+"|"+scope.include_subdomains;
  const customKeys=new Set(custom.map(key)),exceptionKeys=new Set(exceptions.map(key)),baseHosts=new Set(catalog??[]);
  const unique=new Map<string,HostScope>();
  for(const scope of [...custom,...exceptions])unique.set(key(scope),scope);
  for(const host of baseHosts){
   const scope={host,include_subdomains:false};
   if(!unique.has(key(scope)))unique.set(key(scope),scope);
  }
  return Array.from(unique,([id,scope])=>({scope,base:!scope.include_subdomains&&baseHosts.has(scope.host),custom:customKeys.has(id),excluded:exceptionKeys.has(id)}));
 },[catalog,custom,exceptions]);
 const visibilityKey="focurve.adult-domains.hidden-catalog";
 const [hiddenCatalog,setHiddenCatalog]=useState<string[]>(()=>{try{const stored:unknown=JSON.parse(localStorage.getItem(visibilityKey)??"[]");return Array.isArray(stored)?stored.filter((host):host is string=>typeof host==="string"):[];}catch{return [];}});
 function updateHidden(hosts:string[]){
  setHiddenCatalog(hosts);
  try{localStorage.setItem(visibilityKey,JSON.stringify(hosts));}catch{/* Keep the current view usable. */}
 }
 const query=domainInput.trim().toLowerCase();
 const deletedHosts=new Set(hiddenCatalog);
 const visible=rows.filter(row=>{
  if(!row.scope.host.toLowerCase().includes(query))return false;
  if(row.base&&!row.custom&&deletedHosts.has(row.scope.host))return false;
  if(filter==="base")return row.base;
  if(filter==="custom")return row.custom;
  if(filter==="exceptions")return row.excluded;
  return true;
 });
 const currentPage=Math.min(page,Math.max(0,Math.ceil(visible.length/PAGE_SIZE)-1));
 function add(){
  let host:string;
  try {host=canonicalDraftHost(domainInput);}
  catch {setError("도메인을 확인하세요. example.com처럼 전체 주소를 입력하세요.");return;}
  if(custom.some(scope=>scope.host===host)){setError("이미 직접 등록한 도메인입니다.");return;}
  if(custom.length>=500){setError("직접 등록은 최대 500개입니다.");return;}
  change({custom_hosts:[...custom,{host,include_subdomains:false}]});
  setDomainInput("");setError("");setPage(0);setFilter("custom");
 }
 function removeCatalogDomain(scope:HostScope,excluded:boolean){
  if(!excluded&&exceptions.length>=500){setError("차단 예외는 최대 500개입니다.");return;}
  if(!excluded)change({exceptions:[...exceptions,{...scope}]});
  if(!hiddenCatalog.includes(scope.host))updateHidden([...hiddenCatalog,scope.host]);
  setError("");
 }
 function restoreCatalogDomains(){
  const remainingExceptions=exceptions.filter(scope=>scope.include_subdomains||!deletedHosts.has(scope.host));
  if(remainingExceptions.length!==exceptions.length)change({exceptions:remainingExceptions});
  updateHidden([]);
  setPage(0);
  setError("");
 }
 function toggleException(scope:HostScope,excluded:boolean){if(!excluded&&exceptions.length>=500){setError("차단 예외는 최대 500개입니다.");return;}change({exceptions:excluded?exceptions.filter(row=>!same(row,scope)):[...exceptions,{...scope}]});if(excluded&&hiddenCatalog.includes(scope.host))updateHidden(hiddenCatalog.filter(host=>host!==scope.host));setError("");}
 return <section className="site-adult-domains" aria-label="성인 사이트 도메인 관리">
  <div className="site-adult-search">
   <label className="site-adult-search-field"><input aria-label="도메인 검색" placeholder="도메인 검색" value={domainInput} onChange={event=>{setDomainInput(event.target.value);setPage(0);setError("");}}/></label>
   <button type="button" onClick={add}>도메인 추가</button>
  </div>
  {error&&<p role="alert">{error}</p>}
  <div className="site-adult-toolbar"><div className="site-adult-filters" aria-label="도메인 출처와 상태 필터">{([["all","전체"],["base","기본 제공"],["custom","직접 등록"],["exceptions","차단 예외"]] as const).map(([key,title])=><button type="button" key={key} aria-pressed={filter===key} onClick={()=>{setFilter(key);setPage(0);}}>{title}</button>)}</div>{filter==="base"&&hiddenCatalog.length>0&&<button type="button" className="site-adult-restore" onClick={restoreCatalogDomains}>기본 목록 복원</button>}</div>
  <div role="table" aria-label="성인 사이트 설정 목록" className="site-adult-table"><div role="rowgroup" className="site-adult-table-head"><div role="row"><span role="columnheader">도메인</span><span role="columnheader">출처</span><span role="columnheader">설정</span><span role="columnheader">관리</span><span role="columnheader">목록</span></div></div>
   <div role="rowgroup" className="site-adult-table-body" tabIndex={0}>{visible.slice(currentPage*PAGE_SIZE,(currentPage+1)*PAGE_SIZE).map(row=>{const scopeName=row.scope.host+" "+(row.scope.include_subdomains?"하위 도메인 포함":"해당 도메인만");return <div role="row" key={JSON.stringify(row.scope)}><span role="cell" className="site-adult-domain-name">{row.scope.host}<small>{row.scope.include_subdomains?"하위 도메인 포함":"해당 도메인만"}</small></span><span role="cell">{row.custom?"직접 등록":row.base?"기본 제공":"직접 예외"}</span><span role="cell">{row.excluded?"차단 예외":"제한 목록"}</span><span role="cell" className="site-adult-actions"><button type="button" aria-label={scopeName+(row.excluded?" 제외 해제":" 차단 제외")} onClick={()=>toggleException(row.scope,row.excluded)}>{row.excluded?"제외 해제":"차단 제외"}</button></span><span role="cell" className="site-adult-actions">{row.custom&&<button type="button" aria-label={scopeName+" 등록 해제"} onClick={()=>{change({custom_hosts:custom.filter(scope=>!same(scope,row.scope))});setError("");}}>등록 해제</button>}{row.base&&!row.custom&&!(row.excluded&&hiddenCatalog.includes(row.scope.host))&&<button type="button" aria-label={scopeName+" 삭제"} onClick={()=>removeCatalogDomain(row.scope,row.excluded)}>삭제</button>}</span></div>;})}{!visible.length&&<p>{filter==="base"&&!catalog?(catalogError?"기본 목록을 불러오지 못했습니다.":"기본 목록 불러오는 중") :"해당 범위에 등록된 도메인이 없습니다."}</p>}</div>
  </div>
  <nav className="site-adult-pagination" aria-label="도메인 목록 페이지">
   <button type="button" disabled={currentPage===0} onClick={()=>setPage(currentPage-1)} aria-label="이전 페이지"><img src="/assets/figma-dashboard/previous.svg" alt=""/></button>
   <span>{currentPage+1}</span>
   <button type="button" disabled={(currentPage+1)*PAGE_SIZE>=visible.length} onClick={()=>setPage(currentPage+1)} aria-label="다음 페이지"><img src="/assets/figma-dashboard/next.svg" alt=""/></button>
  </nav>
 </section>;
}
