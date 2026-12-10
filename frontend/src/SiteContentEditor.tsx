import {useEffect,useRef,useState} from "react";
import {Toggle,addKeyword,canonicalDraftHost} from "./AdditionalUi";
import type {HostScope} from "./HostScopeEditor";
import {internalFeatures} from "./additionalFeatures";
import type {ConfigValue} from "./additionalConfigApi";
import SiteAdultDomains from "./SiteAdultDomains";
import "./site-content.css";

export type ContentView="features"|"keywords"|"adult";
type Nested=Record<string,unknown>;
type Feature={feature_id:string;enabled:boolean;required:true};
type BlurProfile={model_profile_id:string;profile_sha256:string};
export async function loadBlurProfile(signal?:AbortSignal):Promise<BlurProfile|null>{
 const response=await fetch("/catalogs/sensitive-image-profile.json",{signal});
 if(!response.ok)return null;
 const value=await response.json() as Partial<BlurProfile>|null;
 return value&&typeof value.model_profile_id==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value.model_profile_id)&&
  typeof value.profile_sha256==="string"&&/^[a-f0-9]{64}$/.test(value.profile_sha256)?
  {model_profile_id:value.model_profile_id,profile_sha256:value.profile_sha256}:null;
}
export function contentEditorShape(value:ConfigValue):boolean{
 const object=(v:unknown):v is Nested=>!!v&&typeof v==="object"&&!Array.isArray(v);
 const hosts=(v:unknown)=>Array.isArray(v)&&v.every(x=>object(x)&&typeof x.host==="string"&&typeof x.include_subdomains==="boolean");
 return value.kind==="CONTENT"&&Array.isArray(value.features)&&value.features.every(x=>object(x)&&typeof x.feature_id==="string"&&typeof x.enabled==="boolean"&&x.required===true)&&object(value.keyword)&&typeof value.keyword.enabled==="boolean"&&Array.isArray(value.keyword.terms)&&value.keyword.terms.every(x=>typeof x==="string")&&hosts(value.keyword.exceptions)&&object(value.adult)&&typeof value.adult.enabled==="boolean"&&hosts(value.adult.custom_hosts)&&hosts(value.adult.exceptions)&&object(value.blur)&&typeof value.blur.enabled==="boolean";
}
/** Presentation of the existing CONTENT draft. Saving remains configWrite + readConfig. */
export type ContentService="YT"|"IG";
export type ContentServiceSelection={value:ContentService|null;select:(value:ContentService)=>void};
export default function SiteContentEditor({view,value,dirty,change,onPendingEdit,serviceSelection}:{view:ContentView;value:ConfigValue;dirty:boolean;change:(patch:Partial<ConfigValue>)=>void;onPendingEdit?:(pending:boolean)=>void;serviceSelection?:ContentServiceSelection}){
 const [localService,setLocalService]=useState<ContentService|null>(null),[term,setTerm]=useState(""),[error,setError]=useState("");
 const service=serviceSelection?serviceSelection.value:localService;
 const setService=serviceSelection?.select??setLocalService;
 const [catalogReady,setCatalogReady]=useState(false);
 const [blurProfile,setBlurProfile]=useState<BlurProfile|null>(null);
 const [exceptionHost,setExceptionHost]=useState(""),[exceptionSubdomains,setExceptionSubdomains]=useState(false);
 const [exceptionError,setExceptionError]=useState("");
 const [editing,setEditing]=useState<{index:number;original:string;previousInput:string}|null>(null);
 const keywordInput=useRef<HTMLInputElement>(null);
 useEffect(()=>{
  if(view!=="adult")return;
  const controller=new AbortController();
  void loadBlurProfile(controller.signal).then(profile=>{if(!controller.signal.aborted)setBlurProfile(profile);}).catch(()=>{});
  return()=>controller.abort();
 },[view]);
 useEffect(()=>{keywordInput.current?.setCustomValidity(editing?"키워드 수정을 완료하거나 취소하세요.":"");},[editing,term,view]);
 useEffect(()=>{onPendingEdit?.(editing!==null);},[editing,onPendingEdit]);
 useEffect(()=>()=>onPendingEdit?.(false),[onPendingEdit]);
 const keyword=value.keyword as Nested,adult=value.adult as Nested,blur=value.blur as Nested;
 const nested=(field:string,patch:Nested)=>change({[field]:{...(value[field] as Nested),...patch}});
 const terms=keyword.terms as string[];
 const keywordExceptions=keyword.exceptions as HostScope[];
 function addKeywordException(){
  try{
   const host=canonicalDraftHost(exceptionHost);
   if(keywordExceptions.some(scope=>scope.host===host&&scope.include_subdomains===exceptionSubdomains)){
    setExceptionError("이미 등록한 예외입니다.");
    return;
   }
   nested("keyword",{exceptions:[...keywordExceptions,{host,include_subdomains:exceptionSubdomains}]});
   setExceptionHost("");setExceptionSubdomains(false);setExceptionError("");
  }catch{setExceptionError("example.com처럼 도메인을 입력하세요.");}
 }
 function beginEdit(index:number){setEditing({index,original:terms[index],previousInput:editing?.previousInput??term});setTerm(terms[index]);setError("");keywordInput.current?.focus();}
 function endEdit(){const index=editing?.index;setTerm(editing?.previousInput??"");setEditing(null);setError("");if(index!==undefined)queueMicrotask(()=>document.getElementById("site-keyword-edit-"+index)?.focus());}
 function deleteTerm(index:number){
  if(editing?.index===index){setTerm(editing.previousInput);setEditing(null);setError("");}
  else if(editing&&index<editing.index)setEditing({...editing,index:editing.index-1});
  nested("keyword",{terms:terms.filter((_,n)=>n!==index)});
 }
 function addTerm(){try{
  if(editing&&terms[editing.index]!==editing.original){setError("수정할 키워드가 변경됐습니다. 입력을 보존합니다. 수정을 취소한 뒤 목록에서 다시 선택하세요.");return;}
  const checked=addKeyword(editing?terms.filter((_,index)=>index!==editing.index):terms,term);
  const next=editing?terms.map((item,index)=>index===editing.index?checked[checked.length-1]:item):checked;
  nested("keyword",{terms:next});setTerm(editing?.previousInput??"");setEditing(null);setError("");
 }catch(e){const code=(e as Error).message;setError(code==="DUPLICATE_KEYWORD"?"이미 등록한 키워드입니다.":code==="MAX_KEYWORDS"?"키워드는 최대 200개까지 등록할 수 있습니다.":"키워드는 1~80자로 입력하세요.");}}
 if(view==="features")return <div className="site-feature-content" data-figma-node={service==="YT"?"1743:63316":service==="IG"?"1745:57562":"1743:62700"}>
  {service===null&&<><h4>사이트 내부 기능 제한</h4><p>서비스를 선택해 Shorts·추천 콘텐츠 등 방해되는 기능만 설정하세요.</p><div className="site-service-options">{(["YT","IG"] as const).map(code=><button type="button" key={code} aria-pressed={service===code} aria-label={(code==="YT"?"YouTube":"Instagram")+" 설정"} onClick={()=>setService(code)}><span className="site-content-service-icon">{[false,true].map(dark=><img key={String(dark)} className={dark?"content-dark-icon":"content-light-icon"} src={"/assets/figma-site/content-"+(code==="YT"?"youtube":"instagram")+(dark?"-dark":"")+".svg"} alt=""/>)}</span><span className="site-service-copy"><span className="site-service-identity"><strong>{code==="YT"?"YouTube":"Instagram"}</strong><small>{code==="YT"?"youtube.com":"instagram.com"}</small></span><span className="site-service-description">{code==="YT"?"Shorts · 추천 콘텐츠 · 댓글 · 자동재생":"릴스 · 추천 피드"}</span></span><span className="site-content-service-settings">{[false,true].map(dark=><img key={String(dark)} className={dark?"content-dark-icon":"content-light-icon"} src={"/assets/figma-site/content-settings"+(dark?"-dark":"")+".svg"} alt=""/>)}</span></button>)}</div></>}{service!==null&&<><header className="site-feature-heading"><div><h4>{service==="YT"?"YouTube":"Instagram"}</h4><p className="site-service-domain">{service==="YT"?"youtube.com":"instagram.com"}</p></div></header>{internalFeatures.filter(([id])=>id.startsWith(service+"-")).map(([feature_id,title,description])=><Toggle key={feature_id} title={title} description={description} checked={(value.features as Feature[]).find(f=>f.feature_id===feature_id)?.enabled??false} onChange={enabled=>change({features:[...(value.features as Feature[]).filter(f=>f.feature_id!==feature_id),{feature_id,enabled,required:true}]})}/>)}<p>사이트 전체 차단이 풀리면 저장된 내부 기능 제한이 다시 적용됩니다.</p></>}
 </div>;
 if(view==="keywords")return <div className="site-keyword-content" data-figma-node="1743:63932">
  <Toggle heading title="키워드 차단" description="웹주소(URL)에 등록한 키워드가 있으면 접근을 제한합니다." checked={Boolean(keyword.enabled)} onChange={enabled=>nested("keyword",{enabled})}/>
  <div className="site-keyword-layout"><div>
   <label htmlFor="site-keyword-input">{editing?"키워드 수정":"키워드 등록"}</label>
   <div className="site-keyword-entry"><input ref={keywordInput} id="site-keyword-input" aria-describedby="site-keyword-help" aria-invalid={!!error} onInvalid={()=>setError("키워드 수정을 완료하거나 취소한 뒤 설정을 저장하세요.")} onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing){e.preventDefault();addTerm();}else if(e.key==="Escape"&&editing){e.preventDefault();endEdit();}}} value={term} onChange={e=>{setTerm(e.target.value);setError("");}} placeholder="키워드를 입력하세요" maxLength={160}/><button type="button" onClick={addTerm}>{editing?"수정 완료":"추가"}</button>{editing&&<button type="button" onClick={endEdit}>수정 취소</button>}</div>
   <small id="site-keyword-help">1~80자 · 최대 200개 · 같은 키워드는 중복 등록할 수 없어요.</small>{error&&<p role="alert">{error}</p>}
   <h5>{terms.length}개 키워드 · {dirty?"편집 중":"등록됨"}</h5>
   <ul className="site-keyword-chips">{terms.map((item,index)=><li key={index}><button id={"site-keyword-edit-"+index} type="button" className="site-keyword-edit" aria-label={item+" 키워드 수정"} aria-pressed={editing?.index===index} onClick={()=>beginEdit(index)}>{item}</button><button type="button" className="site-keyword-delete" aria-label={item+" 키워드 삭제"} onClick={()=>deleteTerm(index)}>×</button></li>)}</ul>
   {!terms.length&&<p>등록된 키워드가 없습니다.</p>}<p className="site-keyword-hint">키워드를 누르면 수정할 수 있어요. ×를 누르면 목록에서 제외합니다.</p>
   <fieldset><legend>키워드 차단 예외</legend>
    <label htmlFor="site-keyword-exception">예외 도메인</label>
    <div className="site-keyword-entry"><input id="site-keyword-exception" value={exceptionHost} placeholder="example.com" onChange={event=>{setExceptionHost(event.target.value);setExceptionError("");}} onKeyDown={event=>{if(event.key==="Enter"&&!event.nativeEvent.isComposing){event.preventDefault();if(keywordExceptions.length<500)addKeywordException();}}}/><button type="button" onClick={addKeywordException} disabled={keywordExceptions.length>=500}>예외 추가</button></div>
    <label><input type="checkbox" checked={exceptionSubdomains} onChange={event=>setExceptionSubdomains(event.target.checked)}/>하위 도메인도 제외</label>
    {exceptionError&&<p role="alert">{exceptionError}</p>}
    <ul className="site-keyword-chips">{keywordExceptions.map((scope,index)=><li key={JSON.stringify(scope)}><span>{scope.host}{scope.include_subdomains?" · 하위 도메인 포함":""}</span><button type="button" className="site-keyword-delete" aria-label={scope.host+" 키워드 차단 예외 삭제"} onClick={()=>nested("keyword",{exceptions:keywordExceptions.filter((_,n)=>n!==index)})}>×</button></li>)}</ul>
   </fieldset>
  </div><aside><div><p>웹주소만 검사해요</p><p>제목·본문·댓글·직접 작성한 문장은 검사하지 않습니다.</p><p>대소문자는 구분하지 않으며 자동 번역·동의어 확장은 하지 않습니다.</p><p>단어의 일부가 우연히 겹치는 경우는 차단하지 않도록 구분합니다.</p></div><p>저장한 설정은 연결된 브라우저에서 상시 적용됩니다.</p></aside></div>
 </div>;
 const adultReady=typeof adult.artifact_id==="string"&&!!adult.artifact_id&&typeof adult.artifact_sha256==="string"&&/^[a-f0-9]{64}$/.test(adult.artifact_sha256);
 const blurReady=typeof blur.model_profile_id==="string"&&!!blur.model_profile_id&&typeof blur.profile_sha256==="string"&&/^[a-f0-9]{64}$/.test(blur.profile_sha256);
 return <div className="site-adult-content" data-figma-node="1743:64548"><header className="site-feature-heading"><div><h4>성인 콘텐츠 제한</h4><p>성인 사이트 접근을 차단하거나 민감한 이미지를 흐리게 표시하도록 설정할 수 있어요.</p></div></header><div className="site-adult-switches"><section><fieldset disabled={!adultReady&&!catalogReady&&!adult.enabled}><Toggle title="성인 사이트 차단" checked={Boolean(adult.enabled)} onChange={enabled=>nested("adult",{enabled})}/></fieldset></section><section><fieldset disabled={!blurReady&&!blurProfile&&!blur.enabled}><Toggle title="민감 이미지 블러" checked={Boolean(blur.enabled)} onChange={enabled=>nested("blur",enabled&&!blurReady&&blurProfile?{enabled,...blurProfile}:{enabled})}/></fieldset></section></div><SiteAdultDomains custom={adult.custom_hosts as HostScope[]} exceptions={adult.exceptions as HostScope[]} change={patch=>nested("adult",patch)} onCatalogReady={setCatalogReady}/></div>;
}
