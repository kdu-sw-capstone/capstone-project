import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type FormEvent } from "react";
import {logoutBrowserAccount, notifyBrowserAccountChanged, type BrowserAccountState} from "./useBrowserAccount";
import { ApiError, clearCsrf, request } from "./api";
import { readFocusDisplayStatus } from "./cadenceControlApi";
import { dateTime, label, useWork, type Session } from "./FocusShared";
import GuestImports from "./GuestImports";
import ThemeSettings from "./ThemeSettings";
import DailyFocusGoal from "./DailyFocusGoal";
import AnalysisConsent, {type ApprovedAnalysisNotice} from "./AnalysisConsent";
import AdditionalSettings from "./AdditionalSettings";
import "./settings.css";
import SettingsDetail, {SettingsLogoutDialog} from "./SettingsDetail";
import RetiredFocusCleanup from "./RetiredFocusCleanup";

type AccountUser = { user_id?: string; display_name: string; email: string | null; email_verified?: boolean; providers: string[] };
type Installation = { executor_id: string; last_seen_at: string | null; client_version: string; execution_status: string };

export default function Settings({ user, browserAccount, browserExecutorId, social, refreshUser, sites, sessions, reservations, loggedOut, analysisNotice, initialAnalysisConsent=false, initialConnection=false }: {
  browserAccount?:BrowserAccountState; browserExecutorId?:string; user: AccountUser; social: ReactNode; refreshUser: (isCurrent?: () => boolean, signal?: AbortSignal) => Promise<boolean | void>;
  sites: () => void; sessions: () => void; reservations?: () => void; loggedOut: () => void; analysisNotice?:ApprovedAnalysisNotice; initialAnalysisConsent?:boolean; initialConnection?:boolean;
}) {
  const connection = useWork(), account = useWork(), logout = useWork();
  const [connectionRefresh, setConnectionRefresh] = useState(0);
  const reauthForm=useRef<HTMLFormElement>(null);
  const reauthScope = useRef({current: true});
  useEffect(() => {
    const scope = {current: true}; reauthScope.current = scope;
    const form = reauthForm.current;
    return () => { scope.current = false; form?.reset(); };
  }, []);
  async function submitPasswordReauthentication(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget, data = new FormData(form), scope = reauthScope.current;
    setNotice("");
    try {
      await account.run(async () => {
        try {
          await request("/auth/reauthenticate", "POST", {password: data.get("password")});
          if (!scope.current) return;
          form.reset(); setNotice("현재 계정을 재인증했습니다. 5분 이내에 소셜 계정 연결을 완료하세요.");
        } catch (error) {
          if (!scope.current) return;
          if (error instanceof ApiError && error.status === 401 && error.code === "INVALID_CREDENTIALS") {
            account.setError("비밀번호가 맞지 않습니다. 다시 입력해 주세요.");
            return;
          }
          throw error;
        }
      });
    } finally { data.delete("password"); }
  }
  const [installations, setInstallations] = useState<Installation[]>([]);
  const [active, setActive] = useState<Session | null>(null), [loaded, setLoaded] = useState(false);
  const [connectionsCurrent, setConnectionsCurrent] = useState(false);
  const [notice, setNotice] = useState(""), [connectionNotice, setConnectionNotice] = useState("");
  const [disconnecting, setDisconnecting] = useState<string | null>(null);
  const [ticket, setTicket] = useState(() => new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("ticket"));
  const connectionScope = useRef<{current: boolean; controller: AbortController} | null>(null);
  async function load() {
    const scope = connectionScope.current;
    if (!scope?.current) return;
    try {
      const [links, current] = await Promise.all([
        request<Installation[]>("/extension-installations", "GET", undefined, {signal: scope.controller.signal}),
        request<Session | null>("/sessions/current", "GET", undefined, {signal: scope.controller.signal}),
      ]);
      if (!scope.current || scope.controller.signal.aborted) return;
      const activeSession=current?{...current,execution_status:await readFocusDisplayStatus(current,scope.controller.signal)}:null;
      if (!scope.current || scope.controller.signal.aborted) return;
      setInstallations(links); setActive(activeSession); setLoaded(true); setConnectionsCurrent(true);
    } catch (error) {
      // Abort is advisory: a late 401 must be discarded before useWork handles it.
      if (!scope.current || scope.controller.signal.aborted) return;
      throw error;
    }
  }
  useEffect(() => {
    const scope = {current: true, controller: new AbortController()};
    connectionScope.current = scope;
    void connection.run(load);
    const timer = setInterval(() => { void connection.run(load); }, 5000);
    return () => { scope.current = false; scope.controller.abort(); clearInterval(timer); };
  }, []);
  useEffect(() => { if (connection.error) setConnectionsCurrent(false); }, [connection.error]);
  function disconnectInstallation() {
    const executor = disconnecting, scope = connectionScope.current;
    if (!executor || !scope?.current) return;
    void connection.run(async () => {
      try {
        await request(`/extension-installations/${executor}/connection`, "DELETE");
        // Acknowledged server state still invalidates current readers after leaving.
        notifyBrowserAccountChanged();
        if (!scope.current) return;
        setDisconnecting(null);
        setConnectionNotice("선택한 설치의 회원 연결을 종료했습니다. 로컬 자료 보존과 비회원 전환은 확장 프로그램에서 확인하세요.");
        await load();
      } catch (error) {
        if (!scope.current) return;
        throw error;
      }
    });
  }
  const socialRoute = useRef({href: window.location.href});
  function observeSocialRoute() {
    const href = window.location.href;
    // A new observed selection never reuses an earlier object's identity.
    if (socialRoute.current.href !== href) socialRoute.current = {href};
    return socialRoute.current;
  }
  useEffect(() => {
    if (!ticket) return;
    observeSocialRoute();
    window.addEventListener("hashchange", observeSocialRoute);
    window.addEventListener("popstate", observeSocialRoute);
    return () => {
      window.removeEventListener("hashchange", observeSocialRoute);
      window.removeEventListener("popstate", observeSocialRoute);
    };
  }, [ticket]);
  const identityOwner = useRef({id: user.user_id, live: false});
  const identityRead = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    const selection = {id: user.user_id, live: true}; identityOwner.current = selection;
    return () => {
      selection.live = false;
      identityRead.current?.abort(); identityRead.current = null;
    };
  }, [user.user_id]);
  function linkSocialIdentity() {
    const originalOwner = user.user_id, originalTicket = ticket, scope = reauthScope.current;
    const ownerSelection = identityOwner.current;
    const selection = observeSocialRoute(), originalUrl = new URL(selection.href);
    const ownerCurrent = () => scope.current && ownerSelection.live &&
      identityOwner.current === ownerSelection && ownerSelection.id === originalOwner;
    const requestCurrent = () => ownerCurrent() && socialRoute.current === selection &&
      window.location.href === originalUrl.href &&
      new URLSearchParams(originalUrl.hash.split("?")[1] ?? "").get("ticket") === originalTicket;
    if (!originalOwner || !originalTicket || !requestCurrent()) return;
    const clearedUrl = new URL(originalUrl.href); clearedUrl.hash = "";
    let consume = requestCurrent, acknowledged = false, readController: AbortController | null = null;
    setNotice("");
    void account.run(async () => {
      try {
        await request("/auth/identities/link", "POST", {ticket: originalTicket, consent: true});
        acknowledged = true;
        if (!consume()) return;
        clearTicket();
        const completedSelection = observeSocialRoute();
        consume = () => ownerCurrent() && socialRoute.current === completedSelection &&
          completedSelection.href === clearedUrl.href && window.location.href === clearedUrl.href;
        if (!consume()) return;
        readController = new AbortController(); identityRead.current = readController;
        const refreshed = await refreshUser(consume, readController.signal);
        if (refreshed !== true || !consume()) return;
        setNotice("소셜 계정 연결을 저장했습니다.");
      } catch (error) {
        if (!consume()) return;
        if (acknowledged) setNotice("소셜 계정 연결 저장 응답은 확인했지만, 현재 계정 정보 재조회는 완료하지 못했습니다.");
        throw error;
      } finally {
        if (readController && identityRead.current === readController) identityRead.current = null;
      }
    });
  }
  function reauthenticateSocialAccount() {
    const originalTicket = ticket, scope = reauthScope.current;
    const originalSelection = observeSocialRoute();
    const originalUrl = new URL(originalSelection.href);
    const isCurrent = () => scope.current && socialRoute.current === originalSelection && window.location.href === originalUrl.href &&
      new URLSearchParams(originalUrl.hash.split("?")[1] ?? "").get("ticket") === originalTicket;
    if (!originalTicket || !isCurrent()) return;
    const clearedUrl = new URL(originalUrl.href); clearedUrl.hash = "";
    setNotice("");
    void account.run(async () => {
      try {
        await request("/auth/reauthenticate", "POST", {ticket: originalTicket});
        if (!isCurrent()) return;
        clearTicket();
        if (scope.current && window.location.href === clearedUrl.href)
          setNotice("기존 연결된 계정으로 재인증했습니다.");
      } catch (error) {
        if (!isCurrent()) return;
        throw error;
      }
    });
  }
  function clearTicket() {
    setTicket(null); window.history.replaceState(null, "", window.location.pathname + window.location.search);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  }
  const canLogout = loaded && !connection.error && !active &&
    (installations.length === 0 || browserAccount==="linked" || browserAccount==="unlinked");
  const additionalReady = loaded && connectionsCurrent && !connection.error;
  const [detail,setDetail]=useState<"connection"|"imports"|"retention"|"additional"|"account"|null>(()=>ticket?"account":initialAnalysisConsent?"retention":initialConnection?"connection":null),[goalExpanded,setGoalExpanded]=useState(false),[logoutOpen,setLogoutOpen]=useState(false);
  const entry=useRef<HTMLElement|null>(null),returning=useRef(false),mainHeading=useRef<HTMLHeadingElement|null>(null);
  useLayoutEffect(()=>{if(detail===null&&returning.current){returning.current=false;if(entry.current?.isConnected)entry.current.focus();else mainHeading.current?.focus();}},[detail]);
  function openDetail(next:typeof detail){entry.current=document.activeElement as HTMLElement|null;setDetail(next);const body=entry.current?.closest(".workspace-body");if(body)body.scrollTop=0;window.scrollTo?.(0,0);}
  function closeDetail(){returning.current=true;setDetail(null);}
  const connectionSummary=browserAccount==="linked"?"이 브라우저의 확장에 로그인했습니다.":connection.error?"연결 상태 미확인":!loaded?"연결 상태 확인 중":installations.length?`회원 연결 ${installations.length}개 · 현재 브라우저 별도 확인`:"회원 연결 없음";
  const currentInstallation = browserAccount === "linked" && connectionsCurrent
    ? installations.find(i => i.executor_id === browserExecutorId) : undefined;
  const currentInstallationText = currentInstallation
    ? `이 Chrome의 확장 연결 확인 · ${currentInstallation.client_version}`
    : browserAccount === "unlinked" ? "이 Chrome의 확장에 회원 연결이 없습니다." : "이 Chrome의 확장 연결을 확인하지 못했습니다.";
  return <section className={`page settings-page${detail?" settings-has-detail":""}`}>
   <div className="settings-main" hidden={detail!==null}>
    <header className="settings-heading"><h3 ref={mainHeading} tabIndex={-1}>설정</h3><p>화면, 계정 연결, 기록과 개인정보를 관리하세요.</p></header>
    {connection.error&&<p role="alert">{connection.error}</p>}
    <section className="settings-card settings-screen-summary"><h4>화면</h4><ThemeSettings/></section>
    {user.user_id&&<section className="settings-card settings-goal-summary"><div className="settings-row"><h4>하루 집중 목표</h4><button type="button" aria-expanded={goalExpanded} onClick={()=>setGoalExpanded(v=>!v)}>목표 수정</button></div><div hidden={!goalExpanded}><DailyFocusGoal owner={user.user_id} editor compact openEditor={goalExpanded&&detail===null} onEditorClose={()=>{if(detail===null)setGoalExpanded(false);}}/></div></section>}
    <section className="settings-card settings-account-summary"><h4>계정과 연결</h4><div className="settings-row"><div><strong>{user.display_name} · 회원 계정</strong><p>현재 웹에 로그인한 계정입니다.</p></div><button type="button" disabled={!canLogout||logout.busy} aria-describedby={active?"settings-logout-release":undefined} title={!canLogout?"먼저 집중 세션 해제와 대상 설치 연결 종료를 확인하세요.":"로그아웃 전 보존·종료 조건 확인"} onClick={()=>setLogoutOpen(true)}>로그아웃</button></div>
    {active&&<div className="settings-row settings-row-divided"><div id="settings-logout-release" role="status"><strong>현재 집중 상태 · {label(active.execution_status)}</strong><p>집중 세션 종료와 차단 해제가 확인되면 로그아웃할 수 있습니다.</p></div><button type="button" onClick={sessions}>집중 세션 열기</button></div>}
    <div className="settings-row settings-row-divided"><div><strong>Chrome 확장 연결</strong><p>{connectionSummary}</p></div><button type="button" id="settings-connection-trigger" onClick={()=>openDetail("connection")}>연결 관리</button></div><details className="settings-account-extra"><summary>계정 인증·소셜 연결</summary><button type="button" onClick={()=>openDetail("account")}>계정 관리</button></details></section>
    <section className="settings-card settings-privacy-summary"><h4>기록과 개인정보</h4><div className="settings-row"><div><strong>비회원 자료 가져오기</strong><p>완료 기록·설정을 직접 선택합니다. 로그인만으로 업로드하지 않습니다.</p></div><button type="button" onClick={()=>openDetail("imports")}>자료 선택</button></div><div className="settings-row settings-row-divided"><div><strong>기록과 저장 위치</strong><p>비회원 종료 기록 30일 · 설정은 별도 보관 · 미전송 자료 보존</p></div><button type="button" onClick={()=>openDetail("retention")}>보관 안내</button></div></section>
    <details className="settings-additional-entry"><summary>추가 집중 설정</summary><p>반복 집중·휴식과 설치별 추가 정책을 관리합니다. 사이트 시간대 예약과 하루 한도는 예약 관리에서 확인하세요.</p><div className="settings-actions">{reservations&&<button type="button" onClick={reservations}>예약·사이트 한도 관리</button>}<button type="button" onClick={()=>openDetail("additional")}>추가 설정 관리</button><button type="button" onClick={sites}>사이트 관리 열기</button></div></details>
   </div>
   <SettingsDetail title="계정 관리" open={detail==="account"} close={closeDetail}>    <section className="settings-card" aria-labelledby="account-title">
      <h4 id="account-title">계정</h4>
      <div className="settings-row"><div><strong>{user.display_name}</strong><p>{user.email ?? "제공된 이메일 없음"}</p></div><span className="settings-badge">{user.providers.includes("EMAIL") ? "이메일 계정" : "소셜 계정"}</span></div>
      <p className="muted">{user.providers.includes("EMAIL") ? (user.email_verified ? "이메일 인증 완료" : "이메일 인증 상태 확인 필요") : "소셜 제공자의 인증으로 로그인한 계정입니다."}</p>
      <details className="settings-details" open={ticket ? true : undefined}>
        <summary>계정 재인증 · 소셜 연결 전 본인 확인</summary>
        <p>새 소셜 계정 연결은 현재 계정의 재인증 후 5분 이내에 완료하세요. 이메일이 같아도 자동으로 합쳐지지 않습니다.</p>
        {user.providers.includes("EMAIL") && <form ref={reauthForm} className="reauth-form" onSubmit={event => { void submitPasswordReauthentication(event); }}><label>현재 계정 비밀번호<input name="password" type="password" maxLength={128} required autoComplete="current-password" /></label><button disabled={account.busy}>비밀번호로 재인증</button></form>}
        {!user.providers.includes("EMAIL") && <p>아래에서 이미 연결된 제공자로 인증한 뒤 ‘현재 계정 재인증’을 선택하세요.</p>}
        {ticket && <div className="settings-action-note"><h5>소셜 인증 결과 확인</h5><p>기존 연결 계정이면 재인증을, 새 제공자 계정이면 연결 확정을 선택하세요. 서버에서 현재 계정과의 일치를 확인합니다.</p><div className="settings-actions">
          <button disabled={account.busy} onClick={reauthenticateSocialAccount}>현재 계정 재인증</button>
          <button disabled={account.busy} onClick={linkSocialIdentity}>새 소셜 계정 연결 확정</button>
        </div></div>}
      </details>
      {account.busy && <p role="status">계정 인증 결과를 확인하고 있습니다.</p>}{notice && <p role="status">{notice}</p>}{account.error && <p role="alert">{account.error}</p>}
    </section>
    <section className="settings-card" aria-label="소셜 계정 연결">{social}<p className="muted">소셜 연결은 로그인 수단을 추가합니다. 확장 프로그램 연결과는 별개입니다.</p></section>
</SettingsDetail>
   <SettingsDetail title="확장 연결 관리" open={detail==="connection"} close={closeDetail}>    <section className="settings-card" aria-labelledby="extension-title">
      <div className="settings-row"><h4 id="extension-title">확장 프로그램 연결</h4><span className="settings-badge">{connection.error ? "상태 확인 실패" : !loaded ? "확인 중" : installations.length ? `회원 연결 ${installations.length}개` : "미연결"}</span></div>
      <dl className="settings-connection-evidence"><div><dt>현재 설치</dt><dd>{currentInstallationText}</dd></div><div><dt>다른 설치</dt><dd>설치별 마지막 서버 기록과 집중 상태를 아래에서 확인할 수 있습니다.</dd></div></dl>
      {installations.length > 0 && <ul className="settings-installations">{installations.map(i => {
        const status=active?.execution_mode==="COORDINATED"&&active.executor_id===i.executor_id?active.execution_status:i.execution_status;
        return <li key={i.executor_id}><div className="settings-row"><strong>{i.client_version}{i === currentInstallation && " · 이 Chrome"}</strong><span className="settings-badge">{status === "IDLE" ? "활성 세션 없음" : label(status)}</span></div><p>설치 ID <code>{i.executor_id}</code></p><p>{i === currentInstallation ? "이 브라우저에서 확장 응답을 확인했습니다." : `마지막 서버 기록 · ${i.last_seen_at ? dateTime(i.last_seen_at) : "아직 없음"}`}</p><button disabled={connection.busy || i.execution_status !== "IDLE"} onClick={() => { setConnectionNotice(""); setDisconnecting(i.executor_id); }}>이 설치의 회원 연결 종료</button></li>;
      })}</ul>}
      {disconnecting && <div className="settings-action-note" role="group" aria-label="회원 연결 종료 확인"><strong>선택한 설치의 회원 연결을 종료할까요?</strong><p>설치 ID: <code>{disconnecting}</code></p><p>선택한 설치의 회원 토큰을 폐기합니다. 확장 프로그램 삭제나 계정 자료 삭제가 아닙니다. 실제 제한이 해제됐는지 먼저 확장 프로그램에서 확인하세요.</p><div className="settings-actions"><button disabled={connection.busy} onClick={disconnectInstallation}>연결 종료 확인</button><button disabled={connection.busy} onClick={() => setDisconnecting(null)}>취소</button></div></div>}
      {detail === "connection" && user.user_id && <RetiredFocusCleanup key={user.user_id} owner={user.user_id} refresh={connectionRefresh} />}
      <div className="settings-actions"><button disabled={connection.busy} onClick={() => { setConnectionRefresh(n => n + 1); notifyBrowserAccountChanged(); void connection.run(load); }}>연결 상태 새로고침</button><button onClick={sessions}>집중 세션 상태 확인</button></div>
      {connectionNotice && <p role="status">{connectionNotice}</p>}{connection.error && <p role="alert">{connection.error}</p>}
    </section>
</SettingsDetail>
   <SettingsDetail title="비회원 자료 선택" open={detail==="imports"} close={closeDetail}><GuestImports owner={user.user_id}/></SettingsDetail>
   <SettingsDetail title="기록과 보관 안내" open={detail==="retention"} close={closeDetail}>    <section className="settings-card" aria-labelledby="data-title"><h4 id="data-title">자료 보관·삭제 안내</h4><p>로그아웃·회원 연결 종료로 회원 자료를 삭제하지 않습니다. 비회원의 종료 기록은 종료 후 30일간, 설정은 별도로 보관됩니다.</p><p className="muted">회원 탈퇴·회원 기록 일괄 삭제는 현재 제공 범위에 없습니다. 사이트 삭제는 사이트 관리에서 개별 확인하며 과거 기록을 보존합니다.</p></section>
    {user.user_id&&<details className="settings-details settings-card" open={initialAnalysisConsent||undefined}><summary>AI 피드백 개인정보</summary><AnalysisConsent owner={user.user_id} approvedNotice={analysisNotice}/></details>}
</SettingsDetail>

   <SettingsDetail title="추가 집중 설정" open={detail==="additional"} close={closeDetail}>
    {!additionalReady&&<section className="settings-card"><p role={connection.error?"alert":"status"}>{connection.error?"연결된 설치를 확인하지 못했습니다. 연결 관리에서 다시 확인하세요.":"연결된 설치를 확인하고 있습니다."}</p></section>}
    {loaded&&<div hidden={!additionalReady} inert={!additionalReady}><AdditionalSettings installations={installations} cadenceOwner={user.user_id}/></div>}
   </SettingsDetail>
   <SettingsLogoutDialog open={logoutOpen} close={()=>setLogoutOpen(false)} action={<button disabled={!canLogout || logout.busy} onClick={() => { void logout.run(async () => { await logoutBrowserAccount(user.user_id,browserAccount==="linked"); clearCsrf(); reauthForm.current?.reset(); loggedOut(); notifyBrowserAccountChanged(); }); }}>{logout.busy ? "로그아웃 처리 중" : "로그아웃 진행"}</button>}>
    <div className="settings-logout-step"><strong>현재 브라우저</strong><p>{active?`현재 ${label(active.execution_status)} 상태입니다. 집중 세션에서 해제 결과를 먼저 확인하세요.`:browserAccount==="linked"?"이 브라우저의 웹과 확장에서 함께 로그아웃합니다.":"현재 브라우저에서 로그아웃합니다."}</p></div>
    <div className="settings-logout-step"><strong>2. 자료 보존</strong><p>회원 기록 · 미전송 자료 · 설정 유지</p></div>
    <div className="settings-logout-step"><strong>3. 비회원 전환</strong><p>현재 설치 연결 종료 후 Web 인증 종료</p></div>
    <p>확장은 비회원으로 계속 사용할 수 있습니다. 다른 설치를 일괄 삭제하지 않습니다.</p>{logout.error&&<p role="alert">{logout.error}</p>}
   </SettingsLogoutDialog>
  </section>;
}
