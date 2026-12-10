import {isAccessRecordsChanged} from "./accessRecordsSignal";
import { PURPOSES, PURPOSE_LABEL } from "./StatisticsPurposeCharts";
import {DashboardRefreshContext} from "./DashboardRefreshContext";
import AuthBrand from "./AuthBrand";
import StatisticsPage from "./StatisticsPage";
import {StatisticsErrorBoundary} from "./StatisticsErrorBoundary";
import {focusChartRanges} from "./StatisticsFocusPanel";
import SiteContentSettings from "./SiteContentSettings";
import type {ContentView} from "./SiteContentEditor";
import DashboardDatePicker,{todayKst} from "./DashboardDatePicker";
import {DailyFocusBars,RepeatTargets,DashboardActivity,useDashboardData,useDashboardSummary,useDashboardCompletedSessions} from "./DashboardCharts";
import DashboardSurface from "./DashboardSurface";
import { SiteMark } from "./FocusShared";
import DailyFocusGoal from "./DailyFocusGoal";
import AnalysisFeedbackPanel from "./AnalysisFeedbackPanel";
import BehaviorAnalysis from "./BehaviorAnalysis";
import type {ApprovedAnalysisNotice} from "./AnalysisConsent";
import {useDeploymentAnalysisNotice} from "./analysisDeployment";
import { requestedWorkspaceView, type WorkspaceView } from "./workspaceNavigation";
import { submittedSiteHost } from "./siteHostConfirmation";
import { metricPercentage } from "./metricPercentage";
import {SocialSignup, SocialEmailVerify} from "./SocialSignup";
import SocialButtons from "./SocialButtons";
import {browserSitesRuntime,finishBrowserLogin} from "./executionWake";
import {siteDisplayNameError} from "./siteDisplayName";
import EmailSignup, {clearSignupProgress} from "./EmailSignup";
import Sessions from "./FocusSessions";

import QueryTimestamp from "./QueryTimestamp";
import "./focus-screens.css";
import { useEffect, useLayoutEffect, useMemo, useState, useRef, useContext, useCallback, type FormEvent } from "react";
import Settings from "./Settings";
import ReservationPage from "./ReservationPage";
import { Login, MailRequest, VerifyPending, TokenForm, AuthComplete } from "./AuthFlow";
import {notifyBrowserAccountChanged, useBrowserAccountEvidence} from "./useBrowserAccount";
import { Sidebar, WorkspaceHeader } from "./UiLayout";
import {
  ApiError,
  UiError,
  message,
  refreshCsrf,
  clearCsrf,
  request,
} from "./api";

function statusLabel(value: unknown): string {
  const labels: Record<string,string> = {STARTING:"시작 확인 중",NATIVE_VERIFYING:"문서 전환 확인 중",EFFECT_VERIFYING:"제한 적용 확인 중",RUNNING:"집중 진행 중",RELEASE_UNVERIFIED:"해제 미확인",ENDING:"해제 확인 중",UNKNOWN:"결과 확인 필요",ENDED:"종료",FAILED:"시작 실패",START_FAILED:"시작 실패",UNCONFIRMED:"미확인",NOT_COLLECTED:"미수집",BLOCKED_SITE_ACCESS:"사이트 차단",RECORDED_ACCESS:"허용",BLOCKED_FEATURE_ACCESS:"기능 차단",SITE:"사이트",FEATURE:"사이트 내부 기능",YOUTUBE_SHORTS:"YouTube Shorts",COMPLETE:"수집 완료",PARTIAL:"일부 수집",PENDING:"반영 대기",REVIEW_REQUIRED:"추가 확인 필요",NO_DATA:"자료 없음",CONFIRMED:"확인됨",FOCUS:"집중",DISTRACTION:"방해",GENERAL:"일반",ALLOW:"허용",BLOCK:"전체 차단",RECORD:"허용"};
  return value == null ? "미확인 / 자료 없음" : labels[String(value)] ?? String(value);
}
type User = {
  user_id: string;
  display_name: string;
  email: string | null;
  providers: string[];
};
const extensionLinkHash = /^#link\?id=[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const expiredSessionMessage = "로그인 세션이 만료되었습니다. 다시 로그인해 주세요.";
const socialLinkKey = "focurve:extension-login-return";
function takeSocialLink(){
  const raw=sessionStorage.getItem(socialLinkKey);
  sessionStorage.removeItem(socialLinkKey);
  if(!raw)return "";
  try {
    const {hash,expires}=JSON.parse(raw);
    return typeof hash==="string"&&extensionLinkHash.test(hash)&&typeof expires==="number"&&Date.now()<expires&&expires<=Date.now()+300000?hash:"";
  }catch{return "";}
}
type Site = {
  site_id: string;
  canonical_host: string;
  created_at?: string;
  display_name: string;
  include_subdomains: boolean;
  block_timing?: "ALWAYS" | "FOCUS";
  purpose: string;
  access_policy: string;
  version: number;
  feature_policies: { feature_code: string; enabled: boolean }[];
};
type Page<T> = { items: T[]; next_cursor: string | null; has_more: boolean };
type Session = {
  session_id: string;
  execution_status: string;
  record_status: string;
  duration_minutes: number;
  active_duration_ms: number;
  started_at?: string;
  ended_at?: string;
  overrun_ms?: number;
};
function useAction() {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(message(e));
      if (e instanceof ApiError && e.status === 401 && e.code === "UNAUTHENTICATED") window.dispatchEvent(new Event("focurve:authentication-expired"));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run, clearError: () => setError("") };
}
export default function MemberApp({analysisNotice}:{analysisNotice?:ApprovedAnalysisNotice}={}) {
  const [sessionsNavigation,setSessionsNavigation]=useState(0);
  const [dashboardWorkspaceOwner,setDashboardWorkspaceOwner]=useState<string|null>(null);
  const [sessionWorkspaceOwner,setSessionWorkspaceOwner]=useState<string|null>(null);
  const deployedAnalysisNotice=useDeploymentAnalysisNotice();
  const resolvedAnalysisNotice=analysisNotice??deployedAnalysisNotice;
  const [user, setUser] = useState<User | null>(null),
    [tab, setTab] = useState("login");
  useEffect(() => {
    if (!user) {
      setSessionWorkspaceOwner(null);
      setDashboardWorkspaceOwner(null);
    } else if (tab === "sessions") {
      setSessionWorkspaceOwner(String(user.user_id));
    } else if (tab === "dashboard") {
      setDashboardWorkspaceOwner(String(user.user_id));
    }
  }, [tab, user?.user_id]);
  const [settingsDetail,setSettingsDetail]=useState<"connection"|"analysis-consent"|null>(null);
  useEffect(()=>{if(tab!=="account")setSettingsDetail(null);},[tab]);
  const [authError, setAuthError] = useState("");
  const authGeneration = useRef(0);
  const recoveringOwner = useRef<string | null>(null);
  const [authFormEpoch,setAuthFormEpoch]=useState(0);
  const authFields=useRef<HTMLDivElement>(null);
  const workspaceBody=useRef<HTMLDivElement>(null);
  function clearAuthInputs(){clearSignupProgress(); setPendingEmail(""); for(const key of ["focurve:verification-email","focurve:verified","focurve:password-complete"])sessionStorage.removeItem(key); setAuthFormEpoch(value=>value+1);}
  const [hash, setHash] = useState(window.location.hash);
  const browserEvidence = useBrowserAccountEvidence(hash.startsWith("#link?") ? undefined : user?.user_id);
  const browserAccount = browserEvidence.state;
  const authObservedHref = useRef(window.location.href);
  // Navigation intent only: never persist credentials, proof, or an approval decision.
  const linkReturn = useRef<{linkHash:string; authHash:string} | null>(null);
  const signedInView = useRef({hash, epoch: authFormEpoch, href: window.location.href, live: false});
  const signedInTask = useRef<{view: typeof signedInView.current; controller: AbortController} | null>(null);
  useLayoutEffect(() => {
    const view = {hash, epoch: authFormEpoch, href: window.location.href, live: true}; signedInView.current = view;
    authObservedHref.current = view.href;
    return () => {
      view.live = false;
      const task = signedInTask.current;
      if (task && task.view === view) task.controller.abort();
    };
  }, [hash, authFormEpoch]);
  useEffect(() => {
    window.scrollTo(0, 0);
    if (workspaceBody.current) workspaceBody.current.scrollTop=0;
  }, [tab, hash]);
  useEffect(() => {
    const changed = (event: Event) => {
      const intent = linkReturn.current, nextHash = window.location.hash;
      if (intent && (event.type === "popstate" || nextHash !== intent.authHash)) {
        // EmailSignup's completion link uses native hash navigation.
        if (event.type === "hashchange" && intent.authHash === "#signup" && nextHash === "#login") intent.authHash = nextHash;
        else linkReturn.current = null;
      }
      const href = window.location.href;
      if (authObservedHref.current !== href) {
        authObservedHref.current = href;
        setAuthFormEpoch(value => value + 1);
      }
      if (event.type === "popstate" && !nextHash) {
        setTab(current => current === "login" || current === "signup" ? current : requestedWorkspaceView(window.location.search));
      }
      if(window.location.hash.split('?')[0]!=='#signup')clearSignupProgress();
      setHash(window.location.hash); setAuthError("");
    };
    window.addEventListener("hashchange", changed);
    window.addEventListener("popstate", changed);
    return () => { window.removeEventListener("hashchange", changed); window.removeEventListener("popstate", changed); };
  }, []);
  const [recordHost, setRecordHost] = useState("");
  const [recordSession,setRecordSession]=useState("");
  const [recordKind,setRecordKind]=useState<"access"|"repeats"|"sessions">("access");
  const [recordRange, setRecordRange] = useState({from:"",to:""});
  const [analysisRange,setAnalysisRange]=useState({from:"",to:""});
  const [statisticsEntry,setStatisticsEntry]=useState(0);
  useEffect(() => {
    const controller = new AbortController();
    if(!window.location.hash.startsWith("#social-complete?")&&
       !(window.location.pathname==="/dashboard"&&!window.location.hash))sessionStorage.removeItem(socialLinkKey);
    let disposed = false;
    const generation = authGeneration.current;
    let retry: ReturnType<typeof setTimeout> | undefined;
    function restoreSession(){
    if(disposed||generation!==authGeneration.current)return;
    void request<User>("/auth/me", "GET", undefined, {
      signal: controller.signal,
    })
      .then((result) => {
        if (disposed || generation !== authGeneration.current) return;
        setUser(result);
        setAuthError("");
        if(window.location.pathname==="/dashboard"&&!window.location.hash){
          const returnHash=takeSocialLink();
          if(returnHash){window.history.replaceState(null,"","/"+returnHash);setHash(returnHash);}
        }
        if (window.location.hash.startsWith("#social-link")) setTab("account");
        else setTab(current => current === "login" || current === "signup" ? requestedWorkspaceView(window.location.search) : current);
      })
      .catch((e) => {
        if (disposed || generation !== authGeneration.current) return;
        if(e instanceof ApiError && e.status===401){setAuthError("");return;}
        setAuthError(message(e));
        if(e instanceof TypeError || e instanceof ApiError && e.status>=500)
          retry=setTimeout(restoreSession,5000);
      });
    }
    restoreSession();
    return () => {
      disposed = true;
      clearTimeout(retry);
      controller.abort();
    };
  }, []);
  useEffect(() => {
    const expired = () => {
      linkReturn.current = null;
      if (!user) return;
      recoveringOwner.current = user.user_id;
      authGeneration.current++;
      clearCsrf();
      clearAuthInputs();
      setUser(null);
      setTab("login");
      setAuthError(expiredSessionMessage);
    };
    window.addEventListener("focurve:authentication-expired", expired);
    return () => window.removeEventListener("focurve:authentication-expired", expired);
  }, [user]);
  useEffect(() => {
    if (user || hash || authError !== expiredSessionMessage) return;
    const controller = new AbortController();
    const generation = authGeneration.current;
    const owner = recoveringOwner.current;
    let pending = false;
    async function recheckSession() {
      if (document.hidden || pending || window.location.hash) return;
      pending = true;
      try {
        const current = await request<User>("/auth/me", "GET", undefined, {signal: controller.signal});
        if (controller.signal.aborted || generation !== authGeneration.current || window.location.hash || current.user_id !== owner) return;
        recoveringOwner.current = null;
        setUser(current);
        setTab(requestedWorkspaceView(window.location.search));
        setAuthError("");
      } catch {
        // Keep the login form available when the session is still invalid.
      } finally {
        pending = false;
      }
    }
    void recheckSession();
    window.addEventListener("focus", recheckSession);
    document.addEventListener("visibilitychange", recheckSession);
    return () => {
      controller.abort();
      window.removeEventListener("focus", recheckSession);
      document.removeEventListener("visibilitychange", recheckSession);
    };
  }, [user, hash, authError]);
  const incoming = new URLSearchParams(hash.split("?")[1] ?? "");
  const action = hash.split("?")[0];
  const authRoutes = ["#login", "#signup", "#verify-pending", "#verification-request", "#password-request", "#verify", "#reset", "#verified", "#password-complete", "#social-email-verify", "#social-error", "#social-canceled"];
  const authView = action === "#social-error" || action === "#social-canceled" ? "login" : authRoutes.includes(action) ? action.slice(1) : tab === "signup" ? "signup" : "login";
  const showAuth = !user || authRoutes.includes(action) || action === "#social-complete";
  useEffect(() => {
    const body = workspaceBody.current;
    if (!body || !window.matchMedia) return;
    const smoothWheel = window.matchMedia("(min-width: 901px) and (prefers-reduced-motion: no-preference)");
    let target = body.scrollTop;
    let lastWheel = -Infinity;

    function onWheel(event: WheelEvent) {
      if (!body || !smoothWheel.matches || event.defaultPrevented || event.ctrlKey || event.shiftKey ||
          Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? body.clientHeight : 1;
      const delta = event.deltaY * unit;
      if (Math.abs(delta) < 40 || !event.cancelable) return;
      for (let node = event.target; node instanceof HTMLElement && node !== body; node = node.parentElement) {
        if (node.matches("select") || (node.scrollHeight > node.clientHeight &&
            /^(auto|scroll)$/.test(getComputedStyle(node).overflowY))) return;
      }
      const now = performance.now();
      if (now - lastWheel > 180) target = body.scrollTop;
      lastWheel = now;
      target = Math.max(0, Math.min(body.scrollHeight - body.clientHeight, target + delta));
      event.preventDefault();
      body.scrollTo({ top: target, behavior: "smooth" });
    }

    body.addEventListener("wheel", onWheel, { passive: false });
    return () => body.removeEventListener("wheel", onWheel);
  }, [showAuth, tab, hash]);

  useEffect(()=>{const root=authFields.current;return()=>{root?.querySelectorAll<HTMLInputElement>('input[type=email],input[name=password],input[type=password],input[name=confirmation],input[name=verification_code]').forEach(input=>{input.value='';});};},[hash,authFormEpoch,showAuth]);
  const [pendingEmail, setPendingEmail] = useState(() => sessionStorage.getItem("focurve:verification-email") ?? "");
  useEffect(()=>{if(authView!=='signup')clearSignupProgress();},[authView]);
  function openWorkspace(view: WorkspaceView) {
    const url = new URL(window.location.href);
    if (!url.hash && requestedWorkspaceView(url.search) !== view) {
      url.searchParams.set("view", view);
      window.history.pushState(null, "", url);
    }
    setTab(view);
  }
  function navigate(view: string) {
    const currentHash = window.location.hash, nextHash = "#" + view;
    if (!user && (view === "signup" || view === "login")) {
      const params = new URLSearchParams(currentHash.split("?")[1] ?? ""), id = params.get("id");
      if (currentHash.split("?")[0] === "#link" && [...params].length === 1 &&
          id && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)) {
        linkReturn.current = {linkHash: "#link?id=" + encodeURIComponent(id), authHash: nextHash};
      } else if (linkReturn.current?.authHash === currentHash) linkReturn.current.authHash = nextHash;
      else linkReturn.current = null;
    } else linkReturn.current = null;
    if(view!=='signup')clearSignupProgress();
    setAuthError("");
    setAuthFormEpoch(value=>value+1);
    window.history.pushState(null, "", "#" + view);
    setHash("#" + view);
  }
  function pending(email: string) {
    setPendingEmail(email);
    sessionStorage.setItem("focurve:verification-email", email);
    navigate("verify-pending");
  }
  function openSocialProvider(path:string){
    const here=window.location.hash;
    const target=extensionLinkHash.test(here)?here:linkReturn.current?.authHash===here?linkReturn.current.linkHash:"";
    if(target)sessionStorage.setItem(socialLinkKey,JSON.stringify({hash:target,expires:Date.now()+300000}));
    else sessionStorage.removeItem(socialLinkKey);
    window.location.assign(path);
  }
  async function signedIn(originHash: string, originEpoch: number, completedSocial = false) {
    const view = signedInView.current;
    if (!view.live || view.hash !== originHash || view.epoch !== originEpoch) return;
    const admittedUrl = new URL(view.href);
    if (completedSocial) {
      // Existing SocialSignup clears query/hash before invoking done().
      if (originHash.split("?")[0] !== "#social-complete") return;
      admittedUrl.hash = ""; admittedUrl.search = "";
    }
    if (window.location.href !== admittedUrl.href) return;
    authObservedHref.current = window.location.href;
    signedInTask.current?.controller.abort();
    const generation = ++authGeneration.current, href = window.location.href;
    const task = {view, controller: new AbortController()}; signedInTask.current = task;
    const current = () => view.live && signedInView.current === view && signedInTask.current === task &&
      generation === authGeneration.current && window.location.href === href && !task.controller.signal.aborted;
    setAuthError("");
    try {
      // Shared serialized CSRF preparation has other consumers; never cancel it here.
      await refreshCsrf();
      if (!current()) return;
      const currentUser = await request<User>("/auth/me", "GET", undefined, {signal: task.controller.signal});
      if (!current()) return;
      // Publish only the identity belonging to this still-current authentication intent.
      setUser(currentUser);
      setTab(requestedWorkspaceView(window.location.search));
      const intent = linkReturn.current;
      linkReturn.current = null;
      const socialReturn=completedSocial?takeSocialLink():"";
      if(socialReturn){
        window.history.replaceState(null,"","/"+socialReturn);
      }else if (intent && intent.authHash === originHash && !completedSocial) {
        window.history.replaceState(null, "", window.location.pathname + window.location.search + intent.linkHash);
      } else if (!window.location.hash.startsWith("#link?")) window.history.replaceState(null, "", window.location.pathname + window.location.search);
      setHash(window.location.hash);
    } catch (error) {
      if (!current()) return;
      throw error;
    } finally {
      if (signedInTask.current === task) signedInTask.current = null;
      task.controller.abort();
    }
  }
  return (
    <section className={showAuth ? "auth-page auth-current" : "workspace"} aria-labelledby="member-heading">
      <h2 id="member-heading" className="sr-only">FOCURVE</h2>
      {!showAuth && authError && <p role="alert">{authError}</p>}
      {showAuth ? (
        <>
          <a className="auth-brand-link" href="#login" aria-label="FOCURVE 로그인" onClick={event=>{event.preventDefault();navigate('login');}}><AuthBrand /></a>
          <div className="auth-columns"><div className="auth-card" data-auth-view={authView}>
          {authError&&<p role="alert">{authError}</p>}
          <div ref={authFields} key={`${hash || authView}:${authFormEpoch}`} className="auth-screen">
          {action === "#social-complete" ? <SocialSignup ticket={incoming.get("ticket") ?? ""} done={()=>signedIn(hash,authFormEpoch,true)} terms={<DevTerms compact/>} analysisNotice={deployedAnalysisNotice} />
            : action === "#social-email-verify" ? <SocialEmailVerify token={incoming.get("token") ?? ""}/>
            : authView === "signup" ? <EmailSignup terms={<DevTerms compact/>} analysisNotice={deployedAnalysisNotice} social={<SocialButtons signup navigate={openSocialProvider} key={`social-${hash || authView}`}/>} />
            : authView === "verify-pending" ? <VerifyPending email={pendingEmail} />
            : authView === "verification-request" ? <MailRequest verification initialEmail={pendingEmail} done={pending} />
            : authView === "password-request" ? <MailRequest />
            : authView === "verify" || authView === "reset" ? <TokenForm reset={authView === "reset"} token={incoming.get("token") ?? ""} initialEmail={pendingEmail} verificationRequested={pending} done={() => {
                if (authView === "reset") { authGeneration.current++; clearCsrf(); setUser(null); }
                sessionStorage.setItem(authView === "reset" ? "focurve:password-complete" : "focurve:verified", "1");
                if (authView === "verify") { sessionStorage.removeItem("focurve:verification-email"); setPendingEmail(""); }
                window.history.replaceState(null, "", window.location.pathname + window.location.search + (authView === "reset" ? "#password-complete" : "#verified"));
                setHash(authView === "reset" ? "#password-complete" : "#verified");
              }} />
            : authView === "verified" || authView === "password-complete" ? <AuthComplete reset={authView === "password-complete"} />
            : <Login compact done={()=>signedIn(hash,authFormEpoch)} unverified={pending} starting={() => { authGeneration.current++; setUser(null); }} />}
          {action === "#social-error" && <p role="alert">{message(new ApiError(incoming.get("code") ?? "INVALID_IDENTITY",400))} 다시 시도하거나 다른 로그인 방법을 선택해 주세요.</p>}
          {action === "#social-canceled" && <p role="alert">소셜 로그인이 취소되었습니다. 로그인 방법을 다시 선택해 주세요.</p>}
          </div>
          {authView === "login" && action !== "#social-complete" && <SocialButtons compact navigate={openSocialProvider} key={`social-${hash || authView}`} />}
          {authView === "signup" ? <nav aria-label="인증">이미 계정이 있나요? <a href="#login" onClick={event=>{event.preventDefault();navigate("login");}}>로그인</a></nav> : authView === "login" && action !== "#social-complete" && <nav className="auth-current-navigation" aria-label="인증"><button aria-label="회원가입" onClick={() => navigate("signup")}>계정 만들기</button><a href="#password-request">비밀번호 찾기</a></nav>}
          </div></div>
        </>
      ) : (
        <>
          <Sidebar browserAccount={browserAccount} name={user.display_name} tab={tab} onSelect={value => { if(value === "sessions")setSessionsNavigation(n=>n+1); if(value === "statistics"){setAnalysisRange({from:"",to:""});setStatisticsEntry(current=>current+1);} if(value === "logs") { setRecordKind("access");setRecordHost("");setRecordSession(""); setRecordRange({from:"",to:""}); } openWorkspace(value); }} />
          <div className="workspace-body" ref={workspaceBody}>
          <WorkspaceHeader name={user.display_name} tab={tab} />
          <p className="sr-only">{user.display_name} · {user.providers.join(", ")}</p>
          {action !== "#link" && (tab === "dashboard" || dashboardWorkspaceOwner === String(user.user_id)) && (
            <div className="retained-workspace" hidden={tab !== "dashboard"} inert={tab !== "dashboard"}>
              <Dashboard
                key={user.user_id}
              visible={tab === "dashboard"}
              owner={user.user_id}
              automaticNoticeVersion={deployedAnalysisNotice?.version}
              browserUnlinked={browserAccount==="unlinked"}
              settings={()=>openWorkspace("account")}
              feedback={(screen,range)=>{
                if(screen==="ANALYSIS-CONSENT"){setSettingsDetail("analysis-consent");openWorkspace("account");}
                else if(screen==="SETTING-01")openWorkspace("account");
                else if(screen==="SITE-01")openWorkspace("sites");
                else if(screen==="FOCUS-01")openWorkspace("sessions");
                else if(screen==="LOG-01"||screen==="LOG-REPEAT"){setRecordKind(screen==="LOG-REPEAT"?"repeats":"access");setRecordRange(range);setRecordHost("");setRecordSession("");openWorkspace("logs");}
                else if(screen==="ANALYSIS-01"){setAnalysisRange(range);openWorkspace("statistics");}
              }}
              sites={() => openWorkspace("sites")}
              sessions={() => openWorkspace("sessions")}
              records={(range,repeatOnly) => {
                setRecordKind(repeatOnly?"repeats":"access");setRecordHost("");setRecordSession("");
                setRecordRange(range??{from:"",to:""});
                openWorkspace("logs");
              }}
            />
            </div>
          )}
          {action !== "#link" && (tab === "sessions" || sessionWorkspaceOwner === String(user.user_id)) && (
            <div className="retained-workspace" hidden={tab !== "sessions"} inert={tab !== "sessions"}>
              <Sessions key={user.user_id} visible={tab === "sessions"} browserAccount={browserAccount} navigation={sessionsNavigation} owner={user.user_id} history={()=>{setRecordKind("sessions");setRecordSession("");setRecordHost("");setRecordRange({from:"",to:""});openWorkspace("logs");}} settings={()=>openWorkspace("sites")} cadenceSettings={()=>openWorkspace("account")} openConnection={()=>{setSettingsDetail("connection");openWorkspace("account");}} records={(id,from,to)=>{setRecordKind("access");setRecordSession(id);setRecordHost("");setRecordRange({from,to});openWorkspace("logs");}} />
            </div>
          )}
          {action === "#link" ? (
            <ExtensionLinkConfirmation
              key={user.user_id+":"+hash}
              account={user.display_name}
              id={incoming.get("id") ?? ""}
              close={() => {
                window.history.replaceState(null, "", window.location.pathname);
                setHash("");
                setTab("dashboard");
              }}
            />
          ) : tab === "sites" ? (
            <Sites key={user.user_id} owner={user.user_id} browserLinked={browserAccount==="linked"} settings={()=>openWorkspace("account")} />
          ) : tab === "sessions" ? null : tab === "statistics" || tab === "logs" ? (
            <StatisticsErrorBoundary key={`${user.user_id}:${tab}:${statisticsEntry}:${JSON.stringify(tab==="logs"?[recordKind,recordHost,recordSession,recordRange]:analysisRange)}`}>
            <StatisticsPage initialRange={tab==="logs"?recordRange:analysisRange} recordEntry={tab==="logs"?{kind:recordKind,host:recordHost,session:recordSession}:undefined} owner={user.user_id}
              records={(host,range)=>{setRecordKind("access");setRecordRange(range);setRecordHost(host);setRecordSession("");openWorkspace("logs");}}
              settings={()=>openWorkspace("sites")} quotaSettings={()=>openWorkspace("reservations")}/>
            </StatisticsErrorBoundary>
          ) : tab === "reservations" ? (
            <ReservationPage key={user.user_id} owner={user.user_id} browserLinked={browserAccount==="linked"} sites={()=>openWorkspace("sites")}/>
          ) : tab === "account" ? (
            <Settings initialAnalysisConsent={settingsDetail==="analysis-consent"} initialConnection={settingsDetail==="connection"} browserAccount={browserAccount} browserExecutorId={browserEvidence.executorId} analysisNotice={resolvedAnalysisNotice} user={user} social={<SocialButtons link providers={user.providers} />} refreshUser={async (isCurrent, signal) => {
                const generation = authGeneration.current, owner = user.user_id, href = window.location.href;
                let routeCurrent = true, observing = false;
                const current = () => routeCurrent && !signal?.aborted && window.location.href === href &&
                  generation === authGeneration.current && isCurrent?.() !== false;
                const detach = () => {
                  if (!observing) return;
                  observing = false;
                  window.removeEventListener("hashchange", changed);
                  window.removeEventListener("popstate", changed);
                  signal?.removeEventListener("abort", retire);
                };
                const retire = () => { routeCurrent = false; detach(); };
                const changed = () => { if (!current()) retire(); };
                window.addEventListener("hashchange", changed);
                window.addEventListener("popstate", changed);
                signal?.addEventListener("abort", retire, {once: true});
                observing = true;
                try {
                  if (!current()) return false;
                  const refreshed = await request<User>("/auth/me", "GET", undefined, {signal});
                  if (!current() || refreshed.user_id !== owner) return false;
                  setUser(refreshed);
                  return true;
                } catch (error) {
                  if (!current()) return false;
                  throw error;
                } finally { detach(); }
              }} sites={()=>openWorkspace("sites")} sessions={()=>openWorkspace("sessions")} reservations={()=>openWorkspace("reservations")}
              loggedOut={() => {
                linkReturn.current = null;
                authGeneration.current++;
                setAuthError("");
                clearAuthInputs();
                window.history.replaceState(null,"",window.location.pathname+window.location.search+"#login");
                setHash("#login");
                setUser(null);
                setTab("login");
              }}
            />
          ) : null}
          </div>
        </>
      )}
    </section>
  );
}
function ExtensionLinkConfirmation({
  id,
  account,
  close,
}: {
  id: string;
  account:string;
  close: () => void;
}) {
  const state = useAction();
  const [notice, setNotice] = useState("");
  const [accepted,setAccepted]=useState(false);
  const live=useRef(false),running=useRef(false);
  useEffect(()=>{live.current=true;return ()=>{live.current=false;};},[]);
  const valid=extensionLinkHash.test(window.location.hash)&&window.location.hash==="#link?id="+id;
  async function choose(approve: boolean) {
    if(running.current||!valid)return;
    running.current=true;
    const href=window.location.href,current=()=>live.current&&window.location.href===href;
    try{await state.run(async () => {
      if(!accepted){
        await request(`/extension-link-requests/${encodeURIComponent(id)}/approval`, "POST", {approve});
        if(!current())return;
        if(!approve){close();return;}
        setAccepted(true);
      }
      const linked=await finishBrowserLogin(id);
      if(!current())return;
      if(linked){notifyBrowserAccountChanged();close();}
      else setNotice("승인은 저장됐습니다. 확장 응답을 다시 확인해 주세요.");
    });}finally{running.current=false;}
  }
  return (
    <section>
      <h3>FOCURVE 로그인</h3>
      <p>{account} 계정으로 이 Chrome 확장을 사용합니다.</p>
      {!valid && <p role="alert">유효한 연결 요청을 다시 열어주세요.</p>}
      <button
        disabled={!valid || state.busy}
        onClick={() => {
          void choose(true);
        }}
      >
        {accepted?"다시 확인":"이 계정으로 계속"}
      </button>
      <button
        disabled={!valid || state.busy || accepted}
        onClick={() => {
          void choose(false);
        }}
      >
        취소
      </button>
      <button onClick={close}>회원 화면으로 돌아가기</button>
      {state.busy && <p role="status">연결 요청 확인 중</p>}
      {state.error && <p role="alert">{state.error}</p>}
      {notice && <p aria-live="polite">{notice}</p>}
    </section>
  );
}

function DevTerms({compact=false}:{compact?:boolean}) {
  return (
    <>

      <details className={compact?"signup-terms-details":"dev-terms-details"} open={compact?undefined:true}><summary>내용 보기</summary><p>
        개발·테스트용 임시 약관 dev-v1: 테스트 계정·설정·집중 기록을 개발 검증
        목적으로 저장합니다. 실제 개인정보나 실제 서비스 이용을 위한 약관이
        아니며, 서비스용 약관은 미확정입니다.
      </p></details>
      <label>
        <input type="checkbox" required /> 이용약관에 동의합니다.
      </label>
    </>
  );
}
function Sites({owner,settings,browserLinked}:{owner:string;settings:()=>void;browserLinked:boolean}) {
  const [runtime,setRuntime]=useState<{owner:string;status:"ready"|"unsupported"}|null>(null);
  const runtimeRequest=useRef(0);
  const refreshRuntime=useCallback((changed:boolean)=>{
    const revision=++runtimeRequest.current;
    if(changed||!browserLinked)setRuntime(null);
    if(!browserLinked)return;
    void Promise.all([
      request<{items:{feature_code:string;status:string}[]}>("/capabilities"),
      browserSitesRuntime(owner,changed)
    ]).then(async ([capabilities,installed])=>{
      if(revision!==runtimeRequest.current)return;
      const capability=capabilities.items?.find(item=>item.feature_code==="BROWSER_SITE_POLICY_CATALOGUE");
      if(capability?.status!=="SUPPORTED"){
        setRuntime(capability?.status==="DISABLED"?{owner,status:"unsupported"}:null);
        return;
      }
      // Chrome can confirm the rules after its next background refresh.
      const retryDelays=changed?[300,1000,2500,5000]:[5000];
      while(!installed&&!document.hidden){
        await new Promise<void>(resolve=>window.setTimeout(resolve,retryDelays.shift()??10000));
        if(revision!==runtimeRequest.current||document.hidden)return;
        installed=await browserSitesRuntime(owner,false);
        if(revision!==runtimeRequest.current)return;
      }
      setRuntime(installed?{owner,status:"ready"}:null);
    }).catch(()=>{if(revision===runtimeRequest.current)setRuntime(null);});
  },[owner,browserLinked]);
  useEffect(()=>{
    const check=()=>refreshRuntime(false);
    const checkWhenVisible=()=>{if(!document.hidden)check();};
    check();
    window.addEventListener("focus",check);
    document.addEventListener("visibilitychange",checkWhenVisible);
    return ()=>{
      runtimeRequest.current++;
      window.removeEventListener("focus",check);
      document.removeEventListener("visibilitychange",checkWhenVisible);
    };
  },[refreshRuntime]);
  const runtimeStatus=browserLinked&&runtime?.owner===owner?runtime.status:null;
  const alwaysSupported=runtimeStatus==="ready";
  function changed() {refreshRuntime(true);}
  const timingStorage = import.meta.env.VITE_SITE_BLOCK_TIMING_STORAGE === "true";
  const [siteView,setSiteView]=useState<"sites"|ContentView>("sites"),[contentOpened,setContentOpened]=useState(false);
  const [featureNavigation,setFeatureNavigation]=useState(0);
  const state = useAction();
  const [editorOpen,setEditorOpen]=useState(false);
  const [siteQuery,setSiteQuery]=useState("");
  const [sitePurpose,setSitePurpose]=useState("ALL");
  const [siteOrder,setSiteOrder]=useState("asc");
  const [items, setItems] = useState<Site[]>([]),
    [loaded, setLoaded] = useState(false),
    [deleteKeys] = useState(() => new Map<string, string>()),
    [selected, setSelected] = useState<Site | null>(null),
    [latest, setLatest] = useState<Site | null>(null),
    [notice, setNotice] = useState("");
  const [url, setUrl] = useState(""),
    [name, setName] = useState(""),
    [includeSubdomains, setIncludeSubdomains] = useState(true),
    [purpose, setPurpose] = useState("DISTRACTION"),
    [policy, setPolicy] = useState("BLOCK"),
    [blockTiming,setBlockTiming]=useState<"FOCUS"|"ALWAYS">("FOCUS"),
    [key, setKey] = useState(() => crypto.randomUUID());
  const hasRegistrationDates=items.length>0&&items.every(site=>typeof site.created_at==="string"&&Number.isFinite(Date.parse(site.created_at)));
  const visibleSites=items.filter(site=>(sitePurpose==="ALL"||site.purpose===sitePurpose)&&
    (site.display_name+" "+site.canonical_host).toLocaleLowerCase().includes(siteQuery.trim().toLocaleLowerCase()))
     .sort((a,b)=>siteOrder==="registration"?0:siteOrder==="newest"||siteOrder==="oldest"?(siteOrder==="newest"?-1:1)*(hasRegistrationDates?Date.parse(a.created_at!)-Date.parse(b.created_at!):0):(siteOrder==="asc"?1:-1)*(a.display_name||a.canonical_host).localeCompare(b.display_name||b.canonical_host,"ko"));
  const backgroundRead = useRef<AbortController | null>(null);
  const deferredListRefresh = useRef(false);
  async function readAllSites(signal?: AbortSignal) {
    const rows = new Map<string, Site>();
    const cursors = new Set<string>();
    let next: string | null = null;
    do {
      const page: Page<Site> = await request("/sites" + (next ? "?cursor=" + encodeURIComponent(next) : ""), "GET", undefined, {signal});
      for (const site of page.items) rows.set(site.site_id, site);
      next = page.next_cursor;
      if (next && cursors.has(next)) throw new ApiError("INVALID_CURSOR", 400);
      if (next) cursors.add(next);
    } while (next && !signal?.aborted);
    return [...rows.values()];
  }
  async function load() {
    backgroundRead.current?.abort();
    const rows = await readAllSites();
    setItems(rows);
    setLoaded(true);
    return rows;
  }
  useEffect(() => {
    void state.run(async () => { await load(); });
  }, []);
  useLayoutEffect(() => {
    if (siteView !== "sites" || editorOpen) {
      deferredListRefresh.current = false;
      return;
    }
    async function refreshVisibleList() {
      if (document.hidden || backgroundRead.current) return;
      if (!loaded || state.busy) {
        deferredListRefresh.current = true;
        return;
      }
      deferredListRefresh.current = false;
      const controller = new AbortController();
      backgroundRead.current = controller;
      try {
        const rows = await readAllSites(controller.signal);
        if (controller.signal.aborted) return;
        const member = await request<User>("/auth/me", "GET", undefined, {signal:controller.signal});
        if (controller.signal.aborted) return;
        if (member.user_id !== owner) {
          window.dispatchEvent(new Event("focurve:authentication-expired"));
          return;
        }
        setItems(rows);
      } catch (error) {
        if (!controller.signal.aborted && error instanceof ApiError && error.status === 401 && error.code === "UNAUTHENTICATED") {
          window.dispatchEvent(new Event("focurve:authentication-expired"));
        }
        // Keep the last complete list on a failed background read.
      } finally {
        if (backgroundRead.current === controller) backgroundRead.current = null;
      }
    }
    window.addEventListener("focus", refreshVisibleList);
    document.addEventListener("visibilitychange", refreshVisibleList);
    if (deferredListRefresh.current && loaded && !state.busy) void refreshVisibleList();
    const timer = window.setInterval(refreshVisibleList, 5000);
    return () => {
      window.removeEventListener("focus", refreshVisibleList);
      document.removeEventListener("visibilitychange", refreshVisibleList);
      window.clearInterval(timer);
      backgroundRead.current?.abort();
      backgroundRead.current = null;
    };
  }, [loaded, siteView, editorOpen, state.busy, owner]);
  function edit(site: Site | null) {
    setEditorOpen(site !== null);
    setSelected(site);
    setLatest(null);
    setUrl(site?.canonical_host ?? "");
    setName(site?.display_name ?? "");
    setIncludeSubdomains(site?.include_subdomains ?? true);
    setPurpose(site?.purpose ?? "DISTRACTION");
    setPolicy(site?.access_policy ?? "BLOCK");
    setBlockTiming(site?.block_timing ?? "FOCUS");
    setKey(crypto.randomUUID());
    setNotice("");
  }
  function deleteSite(site: Site) {
    void state.run(async () => {
      const { site_id: id, version } = site;
      const path = "/sites/" + id;
      if (!deleteKeys.has(id)) deleteKeys.set(id, crypto.randomUUID());
      await request(path, "DELETE", undefined, { key: deleteKeys.get(id), version });

      const unconfirmed = () => new UiError(
        "삭제 결과를 확인하지 못했습니다. 사이트 목록에서 현재 상태를 확인해 주세요."
      );
      try {
        await request<Site>(path);
        throw unconfirmed();
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 404)) throw error;
      }
      const sites = await load();
      if (sites.some(item => item.site_id === id)) throw unconfirmed();

      deleteKeys.delete(id);
      if (selected?.site_id === id) edit(null);
      changed();
      setNotice("사이트를 삭제했습니다. 과거 기록과 현재 세션 정책은 유지됩니다.");
    });
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if(!timingStorage&&policy==="BLOCK"&&blockTiming==="ALWAYS")return;
    setNotice("");
    await state.run(async () => {
      const body = {
        url,
        display_name: name,
        purpose,
        access_policy: policy,
        ...(timingStorage&&policy==="BLOCK"?{block_timing:blockTiming}:{}),
        include_subdomains: includeSubdomains,
        feature_policies: selected?.feature_policies ?? [],
      };
      const nameError = siteDisplayNameError(name);
      if (nameError) throw new UiError(nameError);
      let saved: Site;
      try {
        saved = await request<Site>(
          selected ? "/sites/" + selected.site_id : "/sites",
          selected ? "PATCH" : "POST",
          body,
          { key, version: selected?.version },
        );
      } catch (e) {
        if (e instanceof ApiError && e.status === 412 && selected)
          setLatest(await request<Site>("/sites/" + selected.site_id));
        throw e;
      }
      const unconfirmed = () => new UiError(
        "저장 응답의 목록 반영을 확인하지 못했습니다. 입력을 보존했습니다. 다시 저장하지 말고 현재 상태를 확인하세요.",
      );
      if (!saved || !/^[1-9][0-9]*$/.test(saved.site_id) || !Number.isInteger(saved.version)
          || saved.version < 1 || !Array.isArray(saved.feature_policies)) throw unconfirmed();
      // A matching response and readback can both contain a silently changed policy.
      // Confirm the submitted intent before clearing the form or announcing success.
      const policies = (features: Site['feature_policies']) => {
        if (features.some(feature => !feature || typeof feature.feature_code !== "string" || typeof feature.enabled !== "boolean")) throw unconfirmed();
        return features.map(feature => JSON.stringify([feature.feature_code, feature.enabled])).sort().join('|');
      };
      const expectedTiming = body.block_timing ?? (policy === "BLOCK" ? "FOCUS" : undefined);
      const returnedTiming = saved.block_timing ?? (!timingStorage && policy === "BLOCK" ? "FOCUS" : undefined);
      if (saved.canonical_host !== submittedSiteHost(body.url) || selected && (saved.site_id !== selected.site_id || saved.version <= selected.version) || saved.display_name !== body.display_name
          || saved.purpose !== body.purpose || saved.access_policy !== body.access_policy
          || returnedTiming !== expectedTiming
          || saved.include_subdomains !== body.include_subdomains
          || policies(saved.feature_policies) !== policies(body.feature_policies)) throw unconfirmed();
      changed();
      const rows = await load();
      const observed = rows.find(site => site.site_id === saved.site_id);
      if (!observed || !Array.isArray(observed.feature_policies) || observed.site_id !== saved.site_id
          || observed.version < saved.version || observed.canonical_host !== saved.canonical_host
          || observed.display_name !== saved.display_name || observed.purpose !== saved.purpose
          || observed.access_policy !== saved.access_policy || observed.block_timing !== saved.block_timing || observed.include_subdomains !== saved.include_subdomains
          || policies(observed.feature_policies) !== policies(saved.feature_policies)) throw unconfirmed();
      edit(null);
      setNotice(
        saved.block_timing==="ALWAYS"
          ? "상시 차단 설정을 저장했습니다."
          : "설정을 저장했습니다. 현재 세션은 유지하고 다음 세션에 적용합니다.",
      );
    });
  }
  const openNew = () => { edit(null); setEditorOpen(true); };
  const purposes = [["ALL","전체"],["FOCUS","집중"],["DISTRACTION","방해"],["GENERAL","일반"]];
  const policyLabels:Record<string,string>={ALLOW:"허용",BLOCK:"전체 차단",RECORD:"허용"};
  return <section className={"page sites site-current"+(editorOpen?" site-editing":"")}>
    <header className="focus-heading"><h3>{editorOpen ? selected ? "사이트 수정" : "사이트 추가" : "사이트 관리"}</h3><p>{editorOpen ? "사이트의 이용 목적과 접근 방식을 설정하세요." : "사이트 접근과 콘텐츠 제한을 관리합니다."}</p></header>
    {!editorOpen && <>
    <nav className="site-kind-tabs" aria-label="제한 종류">{([["sites","사이트 목록"],["features","내부 기능 제한"],["keywords","키워드 차단"],["adult","성인 콘텐츠 제한"]] as const).map(([view,label])=><button key={view} type="button" aria-current={siteView===view?"page":undefined} onClick={()=>{setSiteView(view);if(view==="features")setFeatureNavigation(previous=>previous+1);if(view!=="sites")setContentOpened(true);}}>{label}</button>)}</nav>
    {contentOpened&&<div hidden={siteView==="sites"} inert={siteView==="sites"}><SiteContentSettings owner={owner} browserLinked={browserLinked} featureNavigation={featureNavigation} legacy={{items,complete:loaded&&!state.busy&&!state.error}} view={siteView==="sites"?"features":siteView}/></div>}
    <div hidden={siteView!=="sites"} inert={siteView!=="sites"}>
    <section className="site-list-panel" aria-label="등록 사이트">
      <header className="site-list-heading"><h4>등록 사이트 <strong>{loaded ? items.length+"개" : "확인 중"}</strong></h4><button type="button" className="site-add" disabled={state.busy} onClick={openNew}>사이트 추가</button></header>
      <div className="site-controls"><div className="site-purpose-tabs" role="group" aria-label="사이트 분류 필터">{purposes.map(([value,text])=><button key={value} type="button" aria-label={text} aria-pressed={sitePurpose===value} onClick={()=>setSitePurpose(value)}>{text}<span aria-hidden="true">{loaded ? (value==="ALL"?items.length:items.filter(site=>site.purpose===value).length)+"개" : "—"}</span></button>)}</div>
      <label className="site-search"><span className="sr-only">사이트 검색</span><img src="/assets/figma-site/search.svg" alt=""/><input type="search" value={siteQuery} onChange={e=>setSiteQuery(e.target.value)} placeholder="이름 또는 도메인으로 검색"/></label>
      <label className="site-sort"><span className="sr-only">사이트 정렬</span><select aria-label="사이트 정렬" value={siteOrder} onChange={e=>{setSiteOrder(e.target.value);const list=e.currentTarget.closest(".site-current")?.querySelector(".site-list-scroll");if(list)list.scrollTop=0;}}><option value="registration">등록한 순서</option><option value="asc">이름 오름차순</option><option value="desc">이름 내림차순</option><option value="newest" disabled={!hasRegistrationDates}>최근 등록순</option><option value="oldest" disabled={!hasRegistrationDates}>오래된 등록순</option></select></label></div>
      <div className="site-list-scroll">
      <div className="site-table-heading" aria-hidden="true"><span>사이트명</span><span>사이트 분류</span><span>접근 정책</span><span>관리</span></div>
      <ul className="site-list">
      {!loaded && !state.error && <li className="empty-state" role="status">사이트를 확인하고 있습니다.</li>}
      {!loaded && state.error && <li className="empty-state" role="alert"><h4>사이트 목록을 불러오지 못했어요</h4><p>{state.error}</p><button type="button" disabled={state.busy} onClick={()=>{void state.run(async()=>{await load();});}}>다시 조회</button></li>}
      {loaded && items.length===0 && <li className="empty-state site-list-empty"><h4>아직 등록한 사이트가 없어요</h4><p>집중에 필요한 사이트부터 추가해 보세요.</p></li>}
      {loaded && items.length>0 && visibleSites.length===0 && <li className="empty-state site-list-empty" role="status">검색 조건에 맞는 사이트가 없습니다.</li>}
      {visibleSites.map(site=><li key={site.site_id}>
        <div className="site-identity"><SiteMark host={site.canonical_host}/><span><strong><button type="button" className="site-row-edit" aria-label={site.canonical_host+" 수정"} disabled={state.busy} onClick={()=>edit(site)}>{site.display_name || site.canonical_host}</button></strong>{site.display_name && site.display_name.toLowerCase() !== site.canonical_host.toLowerCase() && <small>{site.canonical_host}</small>}</span></div>
        <span className="site-purpose-cell"><span className="badge">{({FOCUS:"집중",DISTRACTION:"방해",GENERAL:"일반"} as Record<string,string>)[site.purpose]}</span></span>
        <span className="site-policy-cell">{site.access_policy==="BLOCK"?(site.block_timing==="ALWAYS"?(alwaysSupported?"전체 차단 · 상시 적용":<>전체 차단 · 상시 설정<br/><span style={{whiteSpace:"nowrap"}}>{runtimeStatus==="unsupported"?"(실행 미지원)":"(적용 상태 미확인)"}</span></>):"전체 차단 · 집중 세션"):(policyLabels[site.access_policy]??site.access_policy)}</span>
        <span className="site-row-actions"><button type="button" aria-label={site.canonical_host+" 삭제"} disabled={state.busy} onClick={() => {
          state.clearError();
          setNotice("");
          deleteSite(site);
        }}>삭제</button></span>
      </li>)}
      </ul></div>
    </section></div></>}
    {editorOpen && <div className="site-editor-layout"><form className="site-editor" onSubmit={submit} onChange={()=>{setKey(crypto.randomUUID());setNotice("");}}>
      <label>사이트 이름<input aria-label="사이트 이름" disabled={state.busy} value={name} placeholder="사이트 이름을 입력하세요" onChange={e=>setName(e.target.value)} ref={node=>{if(node)node.setCustomValidity(siteDisplayNameError(name));}} required maxLength={200}/></label>
      <label>사이트 주소<input disabled={state.busy} value={url} placeholder="예: example.com" onChange={e=>setUrl(e.target.value)} required maxLength={2048}/></label>
      <label className="site-subdomains"><input type="checkbox" disabled={state.busy} checked={includeSubdomains} onChange={e=>setIncludeSubdomains(e.target.checked)}/>하위 도메인 포함</label>
      <fieldset><legend>이용 목적</legend><div className="site-choice-row">{purposes.slice(1).map(([value,text])=><label key={value} className={"site-choice"+(purpose===value?" selected":"")}><input disabled={state.busy} type="radio" name="site-purpose" value={value} checked={purpose===value} onChange={()=>{setPurpose(value);setPolicy(value==="DISTRACTION"?"BLOCK":"ALLOW");}}/><img src={"/assets/figma-site/radio-"+(purpose===value?"selected":"default")+".svg"} alt=""/><span>{text}</span></label>)}</div></fieldset>
      {purpose==="DISTRACTION"?<fieldset><legend>사이트 접근 시</legend><div className="site-choice-row">{["BLOCK","RECORD"].map(value=><label key={value} className={"site-choice"+(policy===value?" selected":"")}><input disabled={state.busy} type="radio" name="site-policy" value={value} checked={policy===value} onChange={()=>setPolicy(value)}/><img src={"/assets/figma-site/radio-"+(policy===value?"selected":"default")+".svg"} alt=""/><span>{policyLabels[value]}</span></label>)}</div></fieldset>:null}
      {purpose==="DISTRACTION"&&policy==="BLOCK"&&<fieldset>
        <legend>전체 차단 적용 시점</legend>
        {blockTiming==="ALWAYS"&&!alwaysSupported&&<p>{runtimeStatus==="unsupported"?"브라우저 상시 차단은 현재 지원되지 않습니다.":"이 브라우저에서 상시 차단의 적용 상태를 확인하지 못했습니다."}</p>}
        <div className="site-choice-row">{([["ALWAYS","상시 적용"],["FOCUS","집중 세션"]] as const).map(([value,label])=><label key={value} className={"site-choice"+(blockTiming===value?" selected":"")}><input disabled={state.busy||(!timingStorage&&value==="ALWAYS")} type="radio" name="site-block-timing" value={value} checked={blockTiming===value} onChange={()=>setBlockTiming(value)}/><img src={"/assets/figma-site/radio-"+(blockTiming===value?"selected":"default")+".svg"} alt=""/><span>{label}</span></label>)}</div>
      </fieldset>}
      <div className="site-editor-actions"><button type="submit" className="primary" disabled={state.busy||(!timingStorage&&policy==="BLOCK"&&blockTiming==="ALWAYS")} aria-label="저장">{selected ? "변경사항 저장" : "사이트 등록"}</button><button type="button" disabled={state.busy} onClick={()=>edit(null)}>취소</button></div>
    </form></div>}
      {latest && (
        <section className="site-conflict">
          <h4>서버 최신 값</h4>
          <p>
            {latest.display_name} · {latest.canonical_host} · {latest.purpose} ·{" "}
            {latest.access_policy}
          </p>
          <p>편집 입력은 위에 보존했습니다.</p>
          <button
            onClick={() => {
              setSelected(latest);
              setLatest(null);
              setKey(crypto.randomUUID());
            }}
          >
            최신 버전 기준으로 편집값 다시 저장 준비
          </button>
        </section>
      )}
     {state.busy && <p role="status">결과 확인 중 — 입력을 유지합니다.</p>}
     {state.error && (editorOpen || loaded) && <p role="alert">{state.error}</p>}
    {notice && <p aria-live="polite">{notice}</p>}
  </section>;
}
function DateRange({
  from,
  to,
  onFrom,
  onTo,
}: {
  from: string;
  to: string;
  onFrom: (v: string) => void;
  onTo: (v: string) => void;
}) {
  return (
    <>
      <label>
        시작 날짜{" "}
        <input
          type="date"
          value={from}
          onChange={(e) => onFrom(e.target.value)}
          onInput={(e) => onFrom(e.currentTarget.value)}
        />
      </label>
      <label>
        종료 날짜{" "}
        <input type="date" value={to} onChange={(e) => onTo(e.target.value)} onInput={(e) => onTo(e.currentTarget.value)} />
      </label>
    </>
  );
}
function Metrics({ data }: { data: Record<string, unknown> }) {
  return (
    <dl className="metrics">
      {[
        ["active_duration_ms", "확인된 집중 시간"],
        ["total_access", "전체 접근"],
        ["blocked_access", "차단 접근"],
        ["repeat_access", "반복 접근"],
        ["repeat_ratio", "반복 비율(%)"],
        ["quality", "기록 상태"],
        ["as_of", "조회 기준 시각"],
      ].map(([key, label]) => (
        <div key={key} className={key === "as_of" ? "metric-as-of" : undefined}>
          <dt>{label}</dt>
          <dd>
            {data[key] === null || data[key] === undefined
              ? "미확인 / 자료 없음"
              : key === "active_duration_ms" && typeof data[key] === "number"
                ? Math.floor(Number(data[key]) / 3600000) + "시간 " + Math.floor(Number(data[key]) % 3600000 / 60000) + "분"
              : key === "repeat_ratio" && typeof data[key] === "number"
                ? metricPercentage(data[key]) ?? "미확인 / 자료 없음"
                : key === "quality" ? statusLabel(data[key]) : key === "as_of" ? <QueryTimestamp value={data[key]} /> : String(data[key])}
          </dd>
        </div>
      ))}
    </dl>
  );
}
export function SiteClassification({open}:{open:()=>void}) {
 const refreshEpoch=useContext(DashboardRefreshContext);
  const [active,setActive]=useState<number|null>(null);
  const [counts,setCounts]=useState<number[]|null>(null);
  const [error,setError]=useState("");
  useEffect(()=>{const controller=new AbortController();async function load(){setError("");
    const all:Site[]=[];let cursor:string|null=null;const seen=new Set<string>();
    do {const page:Page<Site>=await request("/sites?"+new URLSearchParams({limit:"100",...(cursor?{cursor}:{})}),"GET",undefined,{signal:controller.signal});
      if(!Array.isArray(page.items))throw new ApiError("SERVER_RESPONSE_INVALID",502);
      all.push(...page.items);cursor=page.next_cursor;if(cursor&&seen.has(cursor))throw new ApiError("INVALID_CURSOR",400);if(cursor)seen.add(cursor);
    }while(cursor&&!controller.signal.aborted);
    if(!controller.signal.aborted)setCounts(PURPOSES.map(p=>all.filter(s=>s.purpose===p).length));
  }void load().catch(e=>{if(!controller.signal.aborted)setError(message(e));});return()=>controller.abort();},[refreshEpoch]);
  const total=counts?.reduce((a,b)=>a+b,0)??0;
  const first=counts&&total?counts[0]/total*100:0,second=counts&&total?(counts[0]+counts[1])/total*100:0;
  return <section className="card site-classification"><div className="panel-heading"><h4><img src="/assets/figma-dashboard/pie.svg" alt=""/>등록한 사이트 분류</h4><button onClick={open}>사이트 관리</button></div><p className="muted">현재 등록한 사이트 · 이용 목적 기준</p>
    {error?<p role="alert">{error}</p>:counts===null?<p role="status">사이트 분류를 확인하고 있습니다.</p>:<div className="distribution">
      <div className="donut chart-motion-round" role="img" aria-label={"등록 사이트 "+total+"개"} style={{background:total===0?"var(--border)":`conic-gradient(var(--purpose-FOCUS) 0% ${first}%, var(--purpose-DISTRACTION) ${first}% ${second}%, var(--purpose-GENERAL) ${second}% 100%)`}}
        onPointerMove={event=>{
          if(total===0)return;
          const ring=event.currentTarget;
          if(ring.firstElementChild?.contains(event.target as Node)){setActive(null);return;}
          const rect=ring.getBoundingClientRect();
          const angle=Math.atan2(event.clientX-rect.left-rect.width/2,rect.top+rect.height/2-event.clientY);
          const percent=((angle/(2*Math.PI)+1)%1)*100;
          setActive(percent<first?0:percent<second?1:2);
        }} onPointerLeave={()=>setActive(null)}>
        <div><strong>{active===null?total:counts[active]}</strong><small>{active===null?"등록 사이트":PURPOSE_LABEL[PURPOSES[active]]}</small></div>
      </div>
      <ul>{PURPOSES.map((purpose,i)=><li key={purpose} data-active={active===i}>
        <button type="button" className="site-purpose-key text-button" aria-label={PURPOSE_LABEL[purpose]+" "+counts[i]+"개"} onPointerEnter={()=>setActive(i)} onPointerLeave={()=>setActive(null)} onFocus={()=>setActive(i)} onBlur={()=>setActive(null)} onClick={()=>setActive(i)} onKeyDown={event=>{if(event.key==="Escape")setActive(null);}}>
          <i aria-hidden="true" className={"purpose-dot purpose-"+purpose}/>{PURPOSE_LABEL[purpose]}
        </button><strong>{counts[i]}개</strong><small>{(total===0?0:counts[i]/total*100).toFixed(1)}%</small>
      </li>)}</ul></div>}
  </section>;
}
function AccessPattern({ owner, from = "", to = "" }: { owner: string; from?: string; to?: string }) {
  return <BehaviorAnalysis ownerKey={owner} from={from} to={to}/>;
}
type DashboardProps = { owner:string; visible?:boolean; browserUnlinked:boolean; settings:()=>void; sessions: () => void; records: (range?:{from:string;to:string},repeatOnly?:boolean) => void; sites: () => void; feedback:(screen:string,range:{from:string;to:string})=>void; automaticNoticeVersion?:string };
function Dashboard(props:DashboardProps){
 const [epoch,setEpoch]=useState(0);
 useEffect(()=>{
  if(props.visible===false)return;
  let timer:ReturnType<typeof setTimeout>|undefined;
  const refreshVisible=()=>{
   if(document.visibilityState!=="visible"||timer!==undefined)return;
   timer=setTimeout(()=>{
    timer=undefined;
    if(document.visibilityState==="visible")setEpoch(value=>value+1);
   },50);
  };
  const accessSaved=(event:MessageEvent)=>{if(isAccessRecordsChanged(event))refreshVisible();};
  window.addEventListener("message",accessSaved);
  window.addEventListener("focus",refreshVisible);
  document.addEventListener("visibilitychange",refreshVisible);
  return ()=>{
   clearTimeout(timer);
   window.removeEventListener("message",accessSaved);
   window.removeEventListener("focus",refreshVisible);
   document.removeEventListener("visibilitychange",refreshVisible);
  };
 },[props.visible]);
 return <DashboardRefreshContext.Provider value={epoch}><DashboardContent {...props} refresh={()=>setEpoch(n=>n+1)}/></DashboardRefreshContext.Provider>;
}
function DashboardContent({ owner,visible,browserUnlinked,settings,sessions,records,sites,feedback,refresh,automaticNoticeVersion }:DashboardProps&{refresh:()=>void}) {
  const day=todayKst();const [selectedDay,setSelectedDay]=useState(day);
  const [cardRevision,setCardRevision]=useState(0);
  useEffect(()=>{
    if(visible===false||selectedDay!==day)return;
    const timer=setInterval(()=>{
      if(document.visibilityState==="visible")setCardRevision(value=>value+1);
    },10000);
    return ()=>clearInterval(timer);
  },[day,selectedDay,visible]);
  const base=useDashboardData(owner),summary=useDashboardSummary(owner,selectedDay,cardRevision);
  const completed=useDashboardCompletedSessions(owner,selectedDay,cardRevision);
  const data=base.data,selectedSummary=summary.view?.data??null;
  const selectedCompleted=completed.view?.data??null;
  const summaryPending=selectedSummary===null&&(!summary.view||summary.view.pending);
  const completedPending=selectedCompleted===null&&(!completed.view||completed.view.pending);
  const state={busy:(!data&&(!base.view||base.view.pending))||summaryPending,error:base.view?.error||summary.view?.error||completed.view?.error||""};
  const feedbackFrom=selectedDay;
  const focusRanges=useMemo(()=>focusChartRanges("day",selectedDay,0,7),[selectedDay]);
  return <section className="page dashboard"><div className="page-heading focus-heading dashboard-heading"><div><h3>대시보드</h3></div><div className="dashboard-header-actions"><DashboardDatePicker value={selectedDay} today={day} onChange={setSelectedDay}/></div></div>
    <DashboardSurface owner={owner} current={data?.current_session??null} loaded={data!==null} summary={selectedSummary} summaryPending={summaryPending} completed={selectedCompleted} completedPending={completedPending} openFocus={sessions} goal={<DailyFocusGoal owner={owner} compact confirmedTodayMs={selectedDay===day?selectedSummary?.active_duration_ms:null}/>}/>
    {browserUnlinked&&<p className="dashboard-connection-notice" role="status"><span>이 Chrome의 FoCurve 확장이 연결되지 않아 새 접근이 기록되지 않아요.</span><button type="button" className="text-button" onClick={settings}>연결 상태 보기</button></p>}
    <div className="dashboard-primary-charts"><BehaviorAnalysis ownerKey={owner} from={selectedDay} to={selectedDay} compact/><DailyFocusBars owner={owner} to={selectedDay} periods={focusRanges} compactBars dashboardPlot/></div>
    <div className="dashboard-secondary-panels"><SiteClassification open={sites}/><RepeatTargets owner={owner} from={selectedDay} to={selectedDay} revision={cardRevision} records={()=>records({from:selectedDay,to:selectedDay},true)}/>
    <DashboardActivity owner={owner} date={selectedDay} revision={cardRevision} records={()=>records({from:selectedDay,to:selectedDay})}/>
</div>
    {state.busy && <p role="status">결과 확인 중 — 입력을 유지합니다.</p>}{state.error && <><p role="alert">{state.error}</p><button type="button" disabled={state.busy} onClick={refresh}>대시보드 다시 조회</button></>}
    <AnalysisFeedbackPanel includeAccessEvidence basicMetrics={selectedSummary} owner={owner} from={feedbackFrom} to={selectedDay} onNavigate={screen=>feedback(screen,{from:feedbackFrom,to:selectedDay})}
      automaticNoticeVersion={automaticNoticeVersion} readyForAutomatic={visible!==false&&!summary.view?.error&&(selectedSummary?.active_duration_ms??0)>=1800000}/>
  </section>;
}
