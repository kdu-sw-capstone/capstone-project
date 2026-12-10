import { useEffect, useState } from "react";
import { ApiError, request, UiError } from "./api";
import { readExtensionInstallations } from "./extensionInstallationRead";
import { browserAccountStatus, finishBrowserLogin, prepareBrowserAccount, signOutBrowserAccount } from "./executionWake";

export type BrowserAccountState = "checking" | "linked" | "unlinked" | "unknown";
type BrowserAccountEvidence =
  | {state:"linked"; executorId:string}
  | {state:Exclude<BrowserAccountState, "linked">; executorId?:undefined};
const changed = "focurve:connection-changed";
const channelName = "focurve:browser-account";

// All tabs of this origin share one cookie and one extension installation.
async function withBrowserAccountLock<T>(work:() => Promise<T>):Promise<T> {
  return navigator.locks ? navigator.locks.request(channelName, work) : work();
}
async function currentWebOwner(owner:string, signal?:AbortSignal) {
  const me = await request<{user_id:string}>("/auth/me","GET",undefined,{signal});
  return !signal?.aborted && me.user_id === owner;
}
async function syncBrowserAccount(owner:string, signal:AbortSignal, onUnlinked:()=>void) {
  const status = await browserAccountStatus(owner);
  if (!status || status.linked || signal.aborted) return status;
  onUnlinked();
  return withBrowserAccountLock(async () => {
    if (signal.aborted || !await currentWebOwner(owner, signal)) return null;
    const prepared = await prepareBrowserAccount(owner);
    if (signal.aborted) return null;
    if (!prepared) return status;
    if (prepared.executor) return {linked:true as const,executor_id:prepared.executor};
    if (!prepared.request || !await currentWebOwner(owner, signal)) return null;
    // Only a request returned by this extension may be automatically approved.
    // Requests supplied by links continue through their original confirmation.
    await request("/extension-link-requests/"+prepared.request+"/approval","POST",{approve:true},{signal});
    if (signal.aborted || !await finishBrowserLogin(prepared.request) || signal.aborted) return null;
    return browserAccountStatus(owner);
  });
}
export function logoutBrowserAccount(owner?:string, linked=false) {
  return withBrowserAccountLock(async () => {
    let executor:string|null=null;
    if (owner) {
      if (!await currentWebOwner(owner)) throw new UiError("계정이 변경되었습니다. 화면을 다시 열어 주세요.");
      const status=await browserAccountStatus(owner);
      if (linked && !status) throw new UiError("확장 상태를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.");
      if (status?.linked) {
        const released=await signOutBrowserAccount(owner);
        if (!released || released.executor!==status.executor_id) throw new UiError("확장에서 로그아웃하지 못했습니다. 잠시 후 다시 시도해 주세요.");
        executor=released.executor;
      }
    }
    await request("/auth/logout","POST",{},executor?{logoutExecutor:executor}:undefined);
  });
}

export function notifyBrowserAccountChanged() {
  window.dispatchEvent(new Event(changed));
  if (typeof BroadcastChannel === "function") {
    const channel = new BroadcastChannel(channelName);
    channel.postMessage("refresh");
    channel.close();
  }
}

export function useBrowserAccountEvidence(owner?: string): BrowserAccountEvidence {
  const [result, setResult] = useState<{owner:string; evidence:BrowserAccountEvidence}>();
  useEffect(() => {
    if (!owner) return;
    let pending: AbortController | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const startupDelays = [250, 1000, 3000];
    let attempt = 0;
    let installationChanged = false;
    async function refresh() {
      if (!owner) return;
      if (pending) return;
      clearTimeout(retry);
      const controller = pending = new AbortController();
      const set = (evidence:BrowserAccountEvidence, retryAfter=0) => {
        if (controller.signal.aborted) return;
        const {state} = evidence;
        setResult({owner, evidence});
        if (state === "linked") attempt = 0;
        const interval = state === "linked" ? 15000 : startupDelays[attempt++] ?? 10000;
        const delay = Math.min(2147483647, Math.max(interval, retryAfter * 1000));
        retry=setTimeout(()=>{if(document.visibilityState==="visible")void refresh();},delay);
      };
      setResult(previous=>previous?.owner===owner?previous:{owner,evidence:{state:"checking"}});
      try {
        const status = await syncBrowserAccount(owner,controller.signal,()=>{
          if(!controller.signal.aborted)setResult(previous=>previous?.owner===owner && previous.evidence.state==="linked"
            ? {owner,evidence:{state:"unlinked"}} : {owner,evidence:{state:"checking"}});
        });
        if (controller.signal.aborted) return;
        if (!status) { set({state:"unknown"}); return; }
        if (!status.linked) { set({state:"unlinked"}); return; }
        const links = await readExtensionInstallations(owner,0,controller.signal);
        set(links.some(link => link.executor_id === status.executor_id)
          ? {state:"linked",executorId:status.executor_id} : {state:"unlinked"});
      } catch(error) {
        set({state:"unknown"}, error instanceof ApiError && error.status===429 ? error.retryAfter : 0);
      }
      finally {
        if (pending===controller) pending=undefined;
        if (!controller.signal.aborted && installationChanged) {
          installationChanged=false;
          void refresh();
        }
      }
    }
    const onInstallation = (event:MessageEvent) => {
      if (event.source!==window || event.origin!==window.location.origin || event.data!=='FOCURVE_EXTENSION_READY') return;
      // The notification only wakes the ordinary account and installation checks.
      if (pending) installationChanged=true;
      else void refresh();
    };
    const onVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(channelName) : null;
    if (channel) channel.onmessage = event => { if (event.data === "refresh") void refresh(); };
    void refresh();
    window.addEventListener("message", onInstallation);
    window.addEventListener("online", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    window.addEventListener(changed, refresh);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(retry); pending?.abort(); channel?.close();
      window.removeEventListener("message", onInstallation);
      window.removeEventListener("online", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener(changed, refresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [owner]);
  return result && result.owner === owner ? result.evidence : {state:"checking"};
}

export function useBrowserAccount(owner?: string): BrowserAccountState {
  return useBrowserAccountEvidence(owner).state;
}
