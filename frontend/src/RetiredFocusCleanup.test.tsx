import {act, cleanup, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {request} from "./api";
import RetiredFocusCleanup from "./RetiredFocusCleanup";

vi.mock("./api", () => ({request: vi.fn(), webAuthGeneration: () => authGeneration}));

const executor = "00000000-0000-4000-8000-000000000001";
const session = "00000000-0000-4000-8000-000000000002";
const fence = "00000000-0000-4000-8000-000000000003";
const approval = {approval_id: "00000000-0000-4000-8000-000000000004", expires_at: "2030-01-01T00:00:00Z"};
const challenge = "t".repeat(43);
const button = "이전 집중 세션의 차단 해제";
type Message = {type: string; request_id: string; owner_user_id: string; approval_id?: string};
let messages: Message[];
let available: boolean;
let observed: string;
let authGeneration: number;

beforeEach(() => {
  vi.mocked(request).mockReset();
  vi.mocked(request).mockResolvedValue(approval);
  vi.stubEnv("VITE_EXTENSION_ID", "kkjlbdncajkaioepnhcilfchddogklfg");
  available = true;
  authGeneration = 1;
  observed = session;
  messages = [];
  vi.stubGlobal("chrome", {runtime: {sendMessage(id: string, msg: Message, reply: (data: unknown) => void) {
    expect(id).toBe("kkjlbdncajkaioepnhcilfchddogklfg");
    messages.push(msg);
    const data = msg.type.endsWith("_STATUS") ? {available} : msg.type.endsWith("_BEGIN")
      ? {executor_id: executor, session_id: session, writer_fence_id: fence, code_challenge: challenge}
      : {local_release_observed: true, session_id: observed};
    reply({request_id: msg.request_id, status: "OK", data});
  }}});
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("기존 Chrome의 세션 차단 해제", () => {
  it("keeps the regular connection screen quiet on an ineligible install", async () => {
    available = false;
    await act(async () => { render(<RetiredFocusCleanup owner="5" />); });
    expect(screen.queryByRole("button")).toBeNull();
    expect(request).not.toHaveBeenCalled();
    expect(messages.map(m => m.type)).toEqual(["FOCURVE_WEB_RETIRED_CLEANUP_STATUS"]);
  });

  it("requires an explicit click, matches the request pair and waits for the local release", async () => {
    render(<RetiredFocusCleanup owner="5" />);
    const action = await screen.findByRole("button", {name: button});
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(action);
    expect(await screen.findByText("이 Chrome에서 이전 집중 세션의 차단을 해제했습니다.")).toBeVisible();
    expect(request).toHaveBeenCalledWith("/extension-installations/" + executor + "/focus-cleanup/approval",
      "POST", {session_id: session, writer_fence_id: fence, code_challenge: challenge}, {signal: expect.any(AbortSignal)});
    expect(messages.map(m => m.type)).toEqual(["FOCURVE_WEB_RETIRED_CLEANUP_STATUS",
      "FOCURVE_WEB_RETIRED_CLEANUP_BEGIN", "FOCURVE_WEB_RETIRED_CLEANUP_REDEEM"]);
    expect(messages[2]).toMatchObject({owner_user_id: "5", request_id: messages[1].request_id, approval_id: approval.approval_id});
  });

  it("finds the original when the existing refresh control probes a newly ready worker", async () => {
    available = false;
    const view = render(<RetiredFocusCleanup owner="5" refresh={0} />);
    await act(async () => {});
    expect(screen.queryByRole("button")).toBeNull();
    available = true;
    view.rerender(<RetiredFocusCleanup owner="5" refresh={1} />);
    expect(await screen.findByRole("button", {name: button})).toBeEnabled();
    expect(request).not.toHaveBeenCalled();
    expect(messages.map(m => m.type)).toEqual(Array(2).fill("FOCURVE_WEB_RETIRED_CLEANUP_STATUS"));
  });

  it("keeps a mismatched local session unconfirmed", async () => {
    observed = executor;
    render(<RetiredFocusCleanup owner="5" />);
    fireEvent.click(await screen.findByRole("button", {name: button}));
    expect(await screen.findByRole("alert")).toHaveTextContent("차단 해제를 확인하지 못했습니다");
    expect(screen.getByRole("button", {name: button})).toBeEnabled();
  });

  it("does not redeem an approval after leaving the original account view", async () => {
    let finish!: (v: unknown) => void;
    vi.mocked(request).mockImplementation(() => new Promise(resolve => {finish = resolve;}));
    const mounted = render(<RetiredFocusCleanup owner="5" />);
    fireEvent.click(await screen.findByRole("button", {name: button}));
    await waitFor(() => expect(request).toHaveBeenCalled());
    mounted.unmount();
    await act(async () => { finish(approval); });
    expect(messages.some(m => m.type.endsWith("_REDEEM"))).toBe(false);
  });

  it("submits a single approval when the operator clicks twice during a slow request", async () => {
    let finish!: (v: typeof approval) => void;
    vi.mocked(request).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    render(<RetiredFocusCleanup owner="5" />);
    const action = await screen.findByRole("button", {name: button});
    fireEvent.click(action);
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(action).toBeDisabled();
    fireEvent.click(action);
    await act(async () => { finish(approval); });
    expect(await screen.findByRole("status")).toHaveTextContent("차단을 해제했습니다");
    expect(request).toHaveBeenCalledTimes(1);
    expect(messages.filter(m => m.type.endsWith("_REDEEM"))).toHaveLength(1);
  });

  it("discards the original approval if account authentication changes while it is pending", async () => {
    let finish!: (v: typeof approval) => void;
    vi.mocked(request).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    render(<RetiredFocusCleanup owner="5" />);
    fireEvent.click(await screen.findByRole("button", {name: button}));
    await waitFor(() => expect(request).toHaveBeenCalledOnce());
    authGeneration++;
    await act(async () => { finish(approval); });
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(messages.some(m => m.type.endsWith("_REDEEM"))).toBe(false);
  });

  it("allows an explicit retry after a failed approval and reports success only on the confirmed retry", async () => {
    vi.mocked(request).mockRejectedValueOnce(new Error("offline"));
    render(<RetiredFocusCleanup owner="5" />);
    fireEvent.click(await screen.findByRole("button", {name: button}));
    expect(await screen.findByRole("alert")).toHaveTextContent("확인하지 못했습니다");
    expect(messages.some(m => m.type.endsWith("_REDEEM"))).toBe(false);
    fireEvent.click(screen.getByRole("button", {name: button}));
    expect(await screen.findByRole("status")).toHaveTextContent("차단을 해제했습니다");
    expect(request).toHaveBeenCalledTimes(2);
    expect(messages.filter(m => m.type.endsWith("_REDEEM"))).toHaveLength(1);
  });
});
