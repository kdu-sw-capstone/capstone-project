import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ApiError, clearCsrf } from "./api";
import { readExtensionInstallations } from "./extensionInstallationRead";
import FocusSessions from "./FocusSessions";

afterEach(() => {
  cleanup();
  clearCsrf();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function limited(retryAfter?:string) {
  const headers = new Headers({"Content-Type":"text/html"});
  if (retryAfter) headers.set("Retry-After", retryAfter);
  return new Response("<h1>429 Too Many Requests</h1>", {status:429, headers});
}

it.each([
  ["120",120],
  ["Wed, 02 Dec 2026 00:02:00 GMT",120],
  [undefined,30],
] as const)("shares the in-flight read and observes the HTTP 429 cooldown (%s)", async (header, seconds) => {
  let now = Date.parse("Wed, 02 Dec 2026 00:00:00 GMT");
  vi.spyOn(Date, "now").mockImplementation(() => now);
  const fetch = vi.fn().mockResolvedValueOnce(limited(header)).mockResolvedValueOnce(
    Response.json([{executor_id:"this-installation"}]),
  );
  vi.stubGlobal("fetch", fetch);

  const first = readExtensionInstallations("42");
  const second = readExtensionInstallations("42");
  expect(first).toBe(second);
  await expect(first).rejects.toMatchObject({status:429, code:"RATE_LIMITED", retryAfter:seconds});
  expect(fetch).toHaveBeenCalledTimes(1);

  now += (seconds - 1) * 1000;
  await expect(readExtensionInstallations("42")).rejects.toMatchObject({status:429, retryAfter:1});
  expect(fetch).toHaveBeenCalledTimes(1);

  now += 1000;
  await expect(readExtensionInstallations("42")).resolves.toEqual([{executor_id:"this-installation"}]);
  await expect(readExtensionInstallations("42", 30_000)).resolves.toEqual([{executor_id:"this-installation"}]);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("cancels the network only after the last reader leaves, without carrying its stale response forward", async () => {
  let complete!: (value:Response)=>void;
  const fetch = vi.fn((_url:string,_options:RequestInit)=>new Promise<Response>(resolve=>{complete=resolve;}));
  vi.stubGlobal("fetch",fetch);
  const closed = new AbortController(), remaining = new AbortController();
  const first = readExtensionInstallations("42",0,closed.signal);
  const second = readExtensionInstallations("42",0,remaining.signal);
  expect(fetch).toHaveBeenCalledTimes(1);
  const signal = fetch.mock.calls[0][1].signal;
  closed.abort();
  await expect(first).rejects.toMatchObject({name:"AbortError"});
  expect(signal?.aborted).toBe(false);

  remaining.abort();
  await expect(second).rejects.toMatchObject({name:"AbortError"});
  expect(signal?.aborted).toBe(true);
  fetch.mockResolvedValueOnce(Response.json([{executor_id:"fresh"}]));
  await expect(readExtensionInstallations("42")).resolves.toEqual([{executor_id:"fresh"}]);
  complete(Response.json([{executor_id:"stale"}]));
  await expect(readExtensionInstallations("42",30_000)).resolves.toEqual([{executor_id:"fresh"}]);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("does not reuse a verified installation across accounts or a renewed web auth generation", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json([{executor_id:"first-owner"}]))
    .mockResolvedValueOnce(Response.json([{executor_id:"other-owner"}]))
    .mockResolvedValueOnce(Response.json([]));
  vi.stubGlobal("fetch", fetch);
  await expect(readExtensionInstallations("42",30_000)).resolves.toEqual([{executor_id:"first-owner"}]);
  await expect(readExtensionInstallations("19",30_000)).resolves.toEqual([{executor_id:"other-owner"}]);
  clearCsrf();
  await expect(readExtensionInstallations("19",30_000)).resolves.toEqual([]);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("keeps observing server-confirmed focus release while the installation response is rate limited", async () => {
  const id = "10000000-0000-4000-8000-000000000001";
  const session = {
    session_id:id, executor_id:"other-installation", duration_minutes:20,
    started_at:new Date().toISOString(), active_duration_ms:65000, record_status:"PARTIAL",
  };
  let phase = "RUNNING";
  const fetch = vi.fn(async (url:string) => {
    if (url.endsWith("/sessions/current")) return Response.json(phase ? {...session,execution_status:phase}:null);
    if (url.endsWith("/sessions/"+id)) return Response.json({...session, execution_status:"ENDED", record_status:"COMPLETE"});
    if (url.endsWith("/extension-installations")) return limited("120");
    if (url.endsWith("/note")) return Response.json({text:"",version:0});
    return Response.json({items:[],next_cursor:null});
  });
  vi.stubGlobal("fetch", fetch);
  render(<FocusSessions owner="42" settings={()=>{}} records={()=>{}}/>);

  expect(await screen.findByText("집중 세션 진행")).toBeVisible();
  expect(await screen.findByText("확장 연결 확인 요청이 많아 잠시 후 다시 확인합니다.")).toBeVisible();
  phase = "ENDING";
  fireEvent(window,new Event("focus"));
  await waitFor(()=>expect(fetch.mock.calls.filter(([url])=>url.endsWith("/sessions/current")).length).toBeGreaterThanOrEqual(2));
  expect(await screen.findByText("세션 종료 확인 중")).toBeVisible();
  phase = "";
  fireEvent(window,new Event("focus"));
  expect(await screen.findByText("1분 5초",{selector:"[role=status] strong"})).toBeVisible();
  expect(screen.getByRole("button",{name:"집중 시작"})).toBeDisabled();
  expect(fetch.mock.calls.filter(([url])=>url.endsWith("/extension-installations"))).toHaveLength(1);
});

it("uses a fresh installation check before the start request when polling has a cached link", async () => {
  const executor = "11111111-1111-4111-8111-111111111111";
  vi.stubEnv("VITE_EXTENSION_ID", "a".repeat(32));
  vi.stubGlobal("chrome", {runtime:{sendMessage: (_id:string, message:{type:string;request_id:string}, reply:(response:unknown)=>void) => {
    if (message.type === "FOCURVE_EXECUTION_CONNECT") {
      reply({request_id:message.request_id,status:"OK",data:{executor_id:executor}});
    } else reply(null);
  }}});
  let installationReads = 0;
  const fetch = vi.fn(async (url:string, options?:RequestInit) => {
    if (url.endsWith("/sessions/current")) return Response.json(null);
    if (url.endsWith("/extension-installations")) {
      return ++installationReads === 1 ? Response.json([{executor_id:executor}]) : limited();
    }
    if (url.endsWith("/sessions") && options?.method === "POST") throw new Error("start must stay blocked");
    return Response.json({items:[],next_cursor:null});
  });
  vi.stubGlobal("fetch", fetch);
  render(<FocusSessions owner="42" settings={()=>{}} records={()=>{}}/>);
  const start = await screen.findByRole("button",{name:"집중 시작"});
  await waitFor(()=>expect(start).toBeEnabled());
  await act(async () => fireEvent.click(start));
  expect(await screen.findByText("요청이 너무 많습니다. 잠시 후 다시 시도하세요.")).toBeVisible();
  expect(start).toBeDisabled();
  expect(fetch.mock.calls.filter(([url])=>url.endsWith("/extension-installations"))).toHaveLength(2);
  expect(fetch.mock.calls.some(([url,options])=>url.endsWith("/sessions")&&options?.method==="POST")).toBe(false);
});
