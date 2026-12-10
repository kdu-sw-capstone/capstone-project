import { renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { createContext, runInContext } from "node:vm";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash, webcrypto } from "node:crypto";
import { useBrowserAccount } from "./useBrowserAccount";

it("connects the actual dashboard and worker on first web login without a popup, then reuses the account", async () => {
  const id = "a".repeat(32), origin = "https://localhost:18449", owner = "42";
  const executor = webcrypto.randomUUID(), request = webcrypto.randomUUID();
  let listener, record, evidence = false, approved = false, issued = false, challenge, state;
  const openApproval = vi.fn();
  const runtime = {
    id, getURL: path => "chrome-extension://" + id + "/" + path,
    onMessageExternal: { addListener: fn => { listener = fn; } },
    sendMessage(target, message, cb) {
      expect(target).toBe(id);
      const sender = { origin, url: origin + "/dashboard", tab: {id: 1}, frameId: 0 };
      if (listener(message, sender, cb) !== true) cb(null);
    }
  };
  const worker = createContext({
    chrome: { runtime, storage: {local: {get: async () => ({})}} }, URL, AbortController,
    TextEncoder, btoa, setTimeout, clearTimeout, crypto: webcrypto,
    FOCURVE_DEPLOYMENT: {origin, api: origin + "/api/v1", contract:"STANDALONE_API_1", accountMode:"BROWSER"}
  });
  function load(file) {
    runInContext(readFileSync(resolve("../extension", file), "utf8"), worker, {filename:file});
  }
  load("integration/deployment-binding.js");
  load("background/member-auth.js");
  const json = data => new Response(JSON.stringify(data));
  const extensionFetch = async (url, options) => {
    const path = new URL(url).pathname.slice("/api/v1".length);
    const body = options.body && JSON.parse(options.body);
    expect(options.credentials).toBe("omit");
    if (path === "/extension-installations") return json({executor_id:executor, installation_proof:"p".repeat(43)});
    if (path === "/auth/me") {
      expect(issued).toBe(true);
      return json({user_id:owner});
    }
    expect(options.headers["X-Installation-Proof"]).toBe("p".repeat(43));
    if (path === "/extension-link-requests") {
      challenge = body.code_challenge;
      state = body.state;
      return json({link_request_id:request, expires_at:new Date(Date.now()+300000).toISOString(), verification_uri:origin+"/#link?id="+request});
    }
    if (path.endsWith("/evidence")) { evidence = true; return json({accepted:true}); }
    if (path.endsWith("/claim")) {
      expect(body.state).toBe(state);
      return json(approved ? {status:"APPROVED", state, code:"c".repeat(43)} : {status:"PENDING"});
    }
    if (path === "/extension-tokens") {
      expect(approved).toBe(true);
      expect(createHash("sha256").update(body.code_verifier).digest("base64url")).toBe(challenge);
      issued = true;
      return json({access_token:"a".repeat(43),refresh_token:"r".repeat(43),expires_in:900});
    }
    throw new Error("Unexpected extension request " + path);
  };
  worker.__memberIntegration = {auth:new worker.FocurveMemberAuth.MemberAuth({
    crypto:webcrypto, fetch:extensionFetch, openApproval, callbackUri:runtime.getURL("popup/popup.html"),
    clientVersion:"0.1.25", getInstallation:async()=>({installation_id:executor}),
    inspectIdle:async()=>({active_session_id:null,owned_rule_ids:[],pending_action_count:0}),
    store:{get:async()=>structuredClone(record),put:async value=>{record=structuredClone(value);return value;}}
  })};
  load("integration/browser-account.js");
  vi.stubEnv("VITE_EXTENSION_ID", id);
  vi.stubGlobal("chrome",{runtime});
  let approvals = 0;
  vi.stubGlobal("fetch",async(url, options)=>{
    expect(options.credentials).toBe("same-origin");
    if (url === "/api/v1/auth/me") return json({user_id:owner});
    if (url === "/api/v1/auth/csrf") return json({csrf_token:"test-csrf"});
    if (url === "/api/v1/extension-link-requests/"+request+"/approval") {
      expect(evidence).toBe(true);
      expect(options.headers["X-CSRF-Token"]).toBe("test-csrf");
      expect(JSON.parse(options.body).approve).toBe(true);
      approvals++; approved=true;
      return json({approved:true,delivery:"EXTENSION_POLL"});
    }
    if (url === "/api/v1/extension-installations") return json(issued ? [{executor_id:executor}] : []);
    throw new Error("Unexpected dashboard request " + url);
  });
  try {
    const first = renderHook(()=>useBrowserAccount(owner));
    await waitFor(()=>expect(first.result.current).toBe("linked"));
    first.unmount();
    const reopened = renderHook(()=>useBrowserAccount(owner));
    await waitFor(()=>expect(reopened.result.current).toBe("linked"));
    expect(approvals).toBe(1);
    expect(openApproval).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
  }
});
