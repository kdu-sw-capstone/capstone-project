import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError, message, request } from "./api";
import { MailHelp } from "./UiLayout";

function useAuthAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError("");
    try { await work(); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  return { busy, error, run, setError };
}
function Feedback({ state }: { state: ReturnType<typeof useAuthAction> }) {
  return <>{state.busy && <p role="status">처리 중입니다. 잠시 기다려 주세요.</p>}{state.error && <p role="alert">{state.error}</p>}</>;
}
export function Login({ done, unverified, starting, compact=false }: { done: () => Promise<void>; unverified: (email: string) => void; starting: () => void; compact?:boolean }) {
  const state = useAuthAction();
  const formRef=useRef<HTMLFormElement>(null);
  const mounted=useRef(true);
  useEffect(()=>{mounted.current=true;const form=formRef.current; form?.reset(); return ()=>{mounted.current=false;form?.reset();};},[]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=event.currentTarget, data = new FormData(form);
    starting();
    await state.run(async () => {
      try {
        await request("/auth/login", "POST", { email: data.get("email"), password: data.get("password") });
        form.reset();
        if(mounted.current)await done();
      } catch (e) {
        if (e instanceof ApiError && e.code === "EMAIL_UNVERIFIED") { const email=String(data.get("email")); form.reset(); if(mounted.current)unverified(email); return; }
        throw e;
      } finally { data.delete("password"); data.delete("email"); }
    });
  }
  return <>{compact&&state.busy&&<section className="auth-login-pending" role="status" aria-label="로그인 확인 중"><h3>로그인 확인 중</h3><p>로그인 정보를 확인하고 있어요. 잠시만 기다려 주세요.</p><button type="button" disabled>요청 중…</button></section>}<form ref={formRef} hidden={compact&&state.busy} onSubmit={submit}><h3>{compact?"FOCURVE 로그인":"로그인"}</h3>{compact&&<p className="auth-current-intro">계정에 로그인해 설정과 기록을 확인하세요.</p>}
    <label>이메일 <input name="email" type="email" maxLength={254} required autoComplete="username" placeholder="you@example.com" /></label>
    <label>비밀번호 <input name="password" type="password" required maxLength={128} autoComplete="current-password" placeholder="비밀번호를 입력하세요" /></label>
    {!compact&&<a className="auth-forgot" href="#password-request">비밀번호를 잊으셨나요?</a>}
    <button aria-label="이메일 로그인" disabled={state.busy}>{compact?"로그인":"이메일 로그인"}</button><Feedback state={state} />
  </form></>;
}
export function VerifyPending({ email }: { email: string }) {
  const state = useAuthAction();
  const [notice, setNotice] = useState("");
  return <section aria-labelledby="verification-pending-heading"><h3 id="verification-pending-heading">이메일 인증 대기</h3>
    {email ? <p>발송 대상 이메일 <strong className="auth-email">{email}</strong></p> : <p>발송 대상 이메일을 다시 입력해 주세요.</p>}
    <p>메일의 인증 링크를 열고 ‘이메일 인증 완료하기’를 눌러 주세요. 인증을 완료한 뒤 로그인할 수 있습니다.</p>
    {email ? <button className="primary" disabled={state.busy} onClick={() => { setNotice(""); void state.run(async () => {
      await request("/auth/email/verification-requests", "POST", { email });
      setNotice("인증 메일 요청을 접수했습니다. 메일함에서 새 인증 링크를 확인해 주세요.");
    }); }}>인증 메일 다시 받기</button> : <a className="auth-link-button" href="#verification-request">인증 메일 다시 받기</a>}
    <Feedback state={state} />{notice && <p role="status">{notice}</p>}
    <MailHelp /><div className="auth-links"><a href="#verification-request">다른 이메일로 인증 메일 요청</a><a href="#login">로그인으로 돌아가기</a></div>
  </section>;
}
export function MailRequest({ verification = false, initialEmail = "", done, unavailable=false }: { verification?: boolean; initialEmail?: string; done?: (email: string) => void; unavailable?:boolean }) {
  const state = useAuthAction();
  const resetForm=useRef<HTMLFormElement>(null);
  const [notice, setNotice] = useState("");
  const scopeRef = useRef({current: true});
  useEffect(() => {
    const scope = {current: true}; scopeRef.current = scope;
    return () => { scope.current = false; };
  }, [verification]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setNotice("");
    const data = new FormData(event.currentTarget), scope = scopeRef.current;
    try {
      await state.run(async () => {
        try {
          await request(verification ? "/auth/email/verification-requests" : "/auth/password/reset-requests", "POST", { email: data.get("email") });
          if (!scope.current) return;
          if (verification && done) done(String(data.get("email")));
          else setNotice("요청을 접수했습니다. 해당 이메일로 등록된 계정이 있다면 재설정 안내 메일을 확인해 주세요.");
        } catch (error) {
          if (!scope.current) return;
          throw error;
        }
      });
    } finally { data.delete("email"); }
  }
  return <>{!verification&&notice&&<section className="auth-reset-received"><div className="auth-reset-result-body"><h3>재설정 안내를 요청했어요</h3><p className="auth-reset-description">받은편지함과 스팸함을 확인해 주세요. 이메일이 도착하지 않았다면 잠시 후 다시 요청해 주세요.</p><button className="primary" type="button" onClick={()=>resetForm.current?.requestSubmit()}>안내 다시 요청</button><a className="auth-link-button auth-reset-secondary" href="#login">로그인으로</a></div><details className="auth-reset-help"><summary>메일이 도착하지 않나요?</summary><p role="status">{notice}</p><MailHelp reset/></details></section>}<form ref={resetForm} className={verification&&unavailable?"auth-verify-unavailable-form":undefined} hidden={!verification&&!!notice} onSubmit={submit} onChange={() => { setNotice(""); state.setError(""); }}>
    <h3>{verification ? unavailable?"이 링크를 사용할 수 없어요":"인증 메일 다시 받기" : "비밀번호 재설정 요청"}</h3>
    <p>{verification ? unavailable?"만료되었거나 이미 사용한 링크입니다. 새 인증 안내를 요청해 주세요.":"가입할 때 사용한 이메일로 인증 메일을 요청해 주세요." : "가입한 이메일을 입력해 주세요. 계정 존재 여부는 안내하지 않습니다."}</p>
    <label>이메일 <input name="email" type="email" maxLength={254} required defaultValue={initialEmail} autoComplete="email" placeholder="you@example.com" /></label>
    <button disabled={state.busy}>{verification ? unavailable?"새 인증 메일 요청":"인증 메일 요청" : "재설정 메일 요청"}</button>
    <Feedback state={state} />{verification&&notice && <p role="status">{notice}</p>}{verification&&notice && <MailHelp reset />}
    <div className="auth-links"><a href="#login">로그인으로 돌아가기</a></div>
  </form></>;
}
export function TokenForm({ reset, token, done,initialEmail="",verificationRequested }: { reset: boolean; token: string; done: () => void;initialEmail?:string;verificationRequested?:(email:string)=>void }) {
  const state = useAuthAction();
  const viewRef=useRef({reset,token});
  if(viewRef.current.reset!==reset||viewRef.current.token!==token)viewRef.current={reset,token};
  const [unusable,setUnusable]=useState<typeof viewRef.current|null>(null);
  const formRef=useRef<HTMLFormElement>(null),mounted=useRef(true);
  useEffect(()=>{mounted.current=true;const form=formRef.current;form?.reset();return()=>{mounted.current=false;form?.reset();};},[reset,token]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=event.currentTarget,data = new FormData(form),view=viewRef.current;
    if (reset && data.get("password") !== data.get("confirmation")) { data.delete('password');data.delete('confirmation');state.setError("새 비밀번호 확인이 일치하지 않습니다."); return; }
    await state.run(async () => {
      try {
        await request(reset ? "/auth/password/reset" : "/auth/email/verify", "POST", reset ? { token, new_password: data.get("password") } : { token }, { challenge: true });
        form.reset();
        data.delete('password');data.delete('confirmation');
        if(mounted.current&&(reset||viewRef.current===view))done();
      } catch(error) {
        if(!reset&&(!mounted.current||viewRef.current!==view))return;
        if(!reset&&error instanceof ApiError&&((error.status===410&&error.code==="TOKEN_EXPIRED")||(error.status===409&&error.code==="USED_TOKEN")))setUnusable(view);
        throw error;
      } finally {data.delete('password');data.delete('confirmation');}
    });
  }
  if(!reset&&unusable===viewRef.current&&verificationRequested)return <section className="auth-verify-unavailable"><div className="auth-verify-unavailable-body"><MailRequest verification unavailable initialEmail={initialEmail} done={verificationRequested}/></div><nav aria-label="인증 링크 안내"><a className="auth-link-button auth-verify-unavailable-return" href="#login">팝업으로</a></nav></section>;
  return <form ref={formRef} onSubmit={submit} onChange={() => state.setError("")}>
    <h3>{reset ? "새 비밀번호 설정" : "이메일 인증"}</h3>
    <p>{reset ? "새 비밀번호를 두 번 입력해 주세요. 변경하면 기존 로그인 세션은 종료됩니다." : "메일에서 연 인증 링크를 확인한 후 아래 버튼을 눌러 주세요."}</p>
    {!token && <p role="alert">{reset ? "비밀번호 재설정" : "이메일 인증"} 링크가 없습니다. 메일의 전체 링크를 열거나 새 메일을 요청해 주세요.</p>}
    {reset && <><label>새 비밀번호 <input name="password" type="password" minLength={12} maxLength={128} required autoComplete="new-password" placeholder="12~128자로 입력하세요" /></label>
      <label>새 비밀번호 확인 <input name="confirmation" type="password" minLength={12} maxLength={128} required autoComplete="new-password" placeholder="새 비밀번호를 다시 입력하세요" /></label><p className="muted">12~128자로 입력해 주세요.</p></>}
    <button disabled={state.busy || !token}>{reset ? "새 비밀번호 저장하기" : "이메일 인증 완료하기"}</button>
    <Feedback state={state} />
    {(state.error || !token) && <div className="auth-links"><a href={reset ? "#password-request" : "#verification-request"}>{reset ? "재설정 메일 다시 요청" : "인증 메일 다시 받기"}</a></div>}
    <div className="auth-links"><a href="#login">로그인으로 돌아가기</a></div>
  </form>;
}
export function AuthComplete({ reset }: { reset: boolean }) {
  const confirmed = sessionStorage.getItem(reset ? "focurve:password-complete" : "focurve:verified") === "1";
  if (!reset && confirmed) return <section className="auth-verified-complete"><div className="auth-verified-result-body"><h3>이메일 인증이 완료됐어요</h3><p role="status">로그인 후 확장 프로그램을 연결할 수 있어요.</p><a className="auth-link-button" href="#login">로그인</a></div><nav aria-label="인증 완료 탐색"><a className="auth-link-button auth-verified-popup" href="#login">팝업으로</a></nav></section>;
  return <section className={reset&&confirmed?"auth-reset-complete":undefined}><h3>{confirmed ? reset ? "비밀번호를 변경했어요" : "이메일 인증 완료" : "처리 결과 확인"}</h3>
    <p role="status">{confirmed ? reset ? "새 비밀번호로 다시 로그인해 주세요. 진행 중인 집중의 실제 상태는 별도로 확인합니다." : "이메일 인증을 완료했습니다. 로그인하세요." : "이 창에서 완료한 처리 결과가 없습니다. 메일 링크를 확인해 주세요."}</p>
    <a className="auth-link-button" href="#login">{reset&&confirmed?"다시 로그인":"로그인으로 이동"}</a>
  </section>;
}
