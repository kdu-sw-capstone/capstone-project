import { useId, type CSSProperties } from "react";
import type {WorkspaceView} from "./workspaceNavigation";
import type {BrowserAccountState} from "./useBrowserAccount";
const asset = (name: string) => "/assets/figma/" + name;
const currentAsset = (name: string) => "/assets/figma-current/" + name + ".svg";
export function FocurveSymbol() {
  return (
    <svg width="36" height="36" viewBox="7 7 50 50" aria-hidden="true" focusable="false">
      <path fill="currentColor" d="M8 32A24 24 0 0 1 55 24C42 20 38 34 29 37C20 40 14 34 8 32ZM9 40C16 43 23 47 32 44C43 40 47 31 56 32A24 24 0 0 1 9 40Z" />
    </svg>
  );
}
function DashboardIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path fill="currentColor" d="M3 10.25 12 2.75l9 7.5V21h-6v-7H9v7H3z" />
    </svg>
  );
}
function MenuIcon({name}:{name:string}){return <span className="sidebar-menu-icon" aria-hidden="true" style={{"--sidebar-icon-light":`url("${currentAsset(name)}")`,"--sidebar-icon-dark":`url("/assets/figma-sidebar-dark/${name}.svg")`} as CSSProperties}/>;}
export function Brand() { return <div className="brand current-brand"><span className="current-brand-symbol"><FocurveSymbol/></span><strong>FoCurve</strong></div>; }
export function ForestPanel({ auth = false }: { auth?: boolean }) { return <aside className={auth ? "auth-forest" : "sidebar-forest"} aria-label="FOCURVE 브랜드">
  <img className={auth ? "auth-forest-image auth-forest-light" : "forest-light"} src={asset(auth ? "auth-imgBrandForestImage.png" : "light-imgBrandForestSidebar.png")} alt="" />
  <img className={auth ? "auth-forest-image auth-forest-dark" : "forest-dark"} src={asset("dark-imgBrandForestSidebar.png")} alt="" />
  <div className="forest-copy"><small>FOCUS, YOUR WAY</small>{auth ? <><span className="brand-mark large">FC</span><h2>더 나은 집중을 위한 시작</h2><p>집중에 필요한 사이트는 남기고,<br/>방해되는 접근은 직접 관리하세요.<br/>기록을 살펴보며 다음 집중을 준비해요.</p><p className="muted">확장 프로그램에서 집중을 시작하고,<br/>웹에서 설정과 기록을 자세히 확인하세요.</p></> : <strong>작은 집중이<br/>더 나은 내일을<br/>만듭니다.</strong>}</div>
</aside>; }
const menu = [["dashboard","집중 현황","대시보드","Dashboard"],["sites","사이트 관리","사이트 관리","Globe"],["sessions","집중 세션","집중 세션","Target"],["statistics","통계","통계","Chart"],["account","계정·연결","설정","Settings"]];
export function Sidebar({tab,onSelect,name="",browserAccount}:{tab:string;onSelect:(tab:WorkspaceView)=>void;name?:string;browserAccount?:BrowserAccountState}) {
 const profileNameId=useId();
 const connection={linked:"확장 사용 중",unlinked:"확장 상태 미확인",checking:"확장 확인 중",unknown:"확장 상태 미확인"}[browserAccount??"checking"];
 const destinations = [["dashboard", "대시보드"], ["sessions", "집중 세션"], ["sites", "사이트 관리"], ["statistics", "통계 분석"]] as const;
 return <aside className="sidebar current-sidebar"><Brand/>
   <nav aria-label="회원 메뉴">{destinations.map(([id,label])=><button key={id} type="button" aria-pressed={(tab==="logs"?"statistics":tab)===id} onClick={()=>onSelect(id)}><span className="nav-icon">{id==="dashboard" ? <DashboardIcon/> : <MenuIcon name={id}/>}</span>{label}</button>)}
   <button type="button" aria-pressed={tab==="reservations"} onClick={()=>onSelect("reservations")}><span className="nav-icon"><MenuIcon name="schedule"/></span>예약 관리</button></nav>
   <div className="sidebar-bottom"><button className="sidebar-settings" type="button" aria-pressed={tab==="account"} onClick={()=>onSelect("account")}><span className="nav-icon"><MenuIcon name="settings"/></span>설정</button>
   <button className="sidebar-profile" type="button" onClick={()=>onSelect("account")} aria-label="계정·연결" aria-describedby={profileNameId} title={name?name+"님":"계정·연결"}><span className="sidebar-profile-icon" aria-hidden="true"><i>{name.slice(0,1)}</i></span><span className="sidebar-profile-details"><span id={profileNameId} className="sidebar-profile-name">{name ? name+"님" : "계정·연결"}</span><small role="status" className="sidebar-browser-account">{connection}</small></span></button>
   </div></aside>;

}
export function WorkspaceHeader({name,tab}:{name:string;tab:string}){ return <header className="workspace-header current-workspace-header sr-only"><span>{menu.find(m=>m[0]===tab)?.[2]??"대시보드"}</span><span>{name}</span></header>; }

export function MailHelp({reset=false}:{reset?:boolean;environment?:{DEV?:boolean;VITE_MAIL_MODE?:string;VITE_DEV_MAILBOX_URL?:string}}){return <div className="mail-help"><p>{reset ? "가입한 이메일이라면 재설정 메일의 링크를 열어 새 비밀번호를 저장하세요. 링크는 30분 동안 한 번만 사용할 수 있습니다." : "이메일의 인증 링크를 열어 인증을 완료한 다음 로그인하세요. 메일이 없다면 인증 메일 재발송을 요청할 수 있습니다."}</p></div>;}
