import {useEffect, useRef, useState} from "react";
import {request, webAuthGeneration} from "./api";
import {retiredFocusCleanupMessage} from "./executionWake";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const validId = (value: unknown): value is string => typeof value === "string" && uuid.test(value);
type Stage = "hidden" | "ready" | "working" | "unconfirmed" | "released";

export default function RetiredFocusCleanup({owner, refresh = 0}: {owner: string; refresh?: number}) {
  const [stage, setStage] = useState<Stage>("hidden");
  const page = useRef<AbortController | null>(null);
  const busy = useRef(false);
  const released = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    page.current = controller;
    return () => controller.abort();
  }, [owner]);

  useEffect(() => {
    let current = true;
    if (!busy.current && !released.current) {
      void retiredFocusCleanupMessage("STATUS", owner, crypto.randomUUID()).then(status => {
        if (current && !busy.current && !released.current) setStage(status?.available === true ? "ready" : "hidden");
      });
    }
    return () => { current = false; };
  }, [owner, refresh]);

  async function release() {
    const signal = page.current?.signal;
    if (!signal || signal.aborted || busy.current) return;
    busy.current = true;
    setStage("working");
    const auth = webAuthGeneration();
    const isCurrent = () => !signal.aborted && auth === webAuthGeneration();
    try {
      const id = crypto.randomUUID();
      const begin = await retiredFocusCleanupMessage("BEGIN", owner, id);
      if (!isCurrent()) return;
      if (!begin || !validId(begin.executor_id) || !validId(begin.session_id) || !validId(begin.writer_fence_id)
          || typeof begin.code_challenge !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(begin.code_challenge)) {
        throw Error("CLEANUP_SCOPE_UNCONFIRMED");
      }
      const {executor_id, session_id, writer_fence_id, code_challenge} = begin;
      const approval = await request<{approval_id: string; expires_at: string}>(
        "/extension-installations/" + executor_id + "/focus-cleanup/approval",
        "POST", {session_id, writer_fence_id, code_challenge}, {signal},
      );
      if (!isCurrent()) return;
      if (!validId(approval?.approval_id) || typeof approval.expires_at !== "string"
          || !Number.isFinite(Date.parse(approval.expires_at))) throw Error("CLEANUP_APPROVAL_UNCONFIRMED");
      const result = await retiredFocusCleanupMessage("REDEEM", owner, id, approval.approval_id);
      if (!isCurrent()) return;
      if (result?.local_release_observed !== true || result.session_id !== session_id) {
        throw Error("CLEANUP_RELEASE_UNCONFIRMED");
      }
      released.current = true;
      setStage("released");
    } catch {
      if (isCurrent()) setStage("unconfirmed");
    } finally {
      if (!signal.aborted && !isCurrent()) setStage("hidden");
      busy.current = false;
    }
  }

  if (stage === "hidden") return null;
  if (stage === "released") return <p role="status">이 Chrome에서 이전 집중 세션의 차단을 해제했습니다.</p>;
  return <div className="settings-action-note">
    <p>이 Chrome에 이전 집중 세션의 기록이 남아 있습니다. 남아 있는 차단을 확인하고 해제할 수 있습니다.</p>
    <button type="button" disabled={stage === "working"} onClick={() => void release()}>
      {stage === "working" ? "차단 해제 확인 중" : "이전 집중 세션의 차단 해제"}
    </button>
    {stage === "unconfirmed" && <p role="alert">차단 해제를 확인하지 못했습니다. 이 계정의 연결 상태를 확인한 뒤 다시 시도해 주세요.</p>}
  </div>;
}
