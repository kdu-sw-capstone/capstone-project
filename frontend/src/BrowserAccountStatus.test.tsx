import {act,renderHook,waitFor} from "@testing-library/react";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {request} from "./api";
import {logoutBrowserAccount,useBrowserAccount} from "./useBrowserAccount";

vi.mock("./api",async importOriginal=>({...await importOriginal<typeof import("./api")>(),request:vi.fn()}));
const executor="858fbbd2-3f8f-4c04-81b5-6df237c3e775", link="fa500fe6-b938-436a-b41d-9007fb614dc8";
const LOCAL="FOCURVE_BROWSER_ACCOUNT_";
let linked:boolean,owner:string,messages:string[];
beforeEach(()=>{
  linked=false;owner="12";messages=[];
  vi.mocked(request).mockReset().mockImplementation(async path=>{
    if(path==="/auth/me") return {user_id:owner};
    if(path==="/extension-installations")return [{executor_id:executor}];
    if(path==="/extension-link-requests/"+link+"/approval"||path==="/auth/logout")return {};
    throw Error("unexpected "+path);
  });
  vi.stubEnv("VITE_EXTENSION_ID","a".repeat(32));
  vi.stubGlobal("chrome",{runtime:{sendMessage:(id:string,msg:{type:string;request_id:string;owner_user_id:string;link_request_id?:string},cb:(data:unknown)=>void)=>{
    expect(id).toBe("a".repeat(32));messages.push(msg.type);
    const reply=(data:unknown)=>cb({request_id:msg.request_id,status:"OK",data});
    if(msg.type===LOCAL+"STATUS")reply({linked:linked&&msg.owner_user_id===owner,executor_id:linked&&msg.owner_user_id===owner?executor:null});
    else if(msg.type===LOCAL+"PREPARE")reply(linked?{linked:true,executor_id:executor}:{link_request_id:link});
    else if(msg.type==="FOCURVE_BROWSER_LOGIN_APPROVED"){expect(msg.link_request_id).toBe(link);linked=true;reply({linked:true});}
    else if(msg.type===LOCAL+"SIGN_OUT"){linked=false;reply({linked:false,executor_id:executor});}
    else throw Error("unexpected "+msg.type);
  }}});
});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});

it("automatically approves only the request issued by this installation, then rechecks the member and installation",async()=>{
  const {result}=renderHook(()=>useBrowserAccount("12"));
  await waitFor(()=>expect(result.current).toBe("linked"));
  expect(messages).toEqual([LOCAL+"STATUS",LOCAL+"PREPARE","FOCURVE_BROWSER_LOGIN_APPROVED",LOCAL+"STATUS"]);
  const approvals=()=>vi.mocked(request).mock.calls.filter(([,method])=>method==="POST");
  expect(approvals()).toEqual([["/extension-link-requests/"+link+"/approval","POST",{approve:true},{signal:expect.any(AbortSignal)}]]);
  act(()=>window.dispatchEvent(new Event("focus")));
  await waitFor(()=>expect(result.current).toBe("linked"));
  expect(approvals()).toHaveLength(1);
});
it("keeps the confirmed link during a window-focus refresh",async()=>{
  linked=true;
  const {result}=renderHook(()=>useBrowserAccount("12"));
  await waitFor(()=>expect(result.current).toBe("linked"));
  let resolveCheck!:(value:unknown)=>void;
  vi.mocked(request).mockImplementationOnce(()=>new Promise(resolve=>{resolveCheck=resolve;}));
  act(()=>window.dispatchEvent(new Event("focus")));
  await waitFor(()=>expect(resolveCheck).toBeTypeOf("function"));
  expect(result.current).toBe("linked");
  await act(async()=>resolveCheck([]));
  expect(result.current).toBe("unlinked");
});
it("does not prepare or approve for a stale web account and ignores another installation",async()=>{
  owner="13";
  const {result,rerender}=renderHook(({id})=>useBrowserAccount(id),{initialProps:{id:"12"}});
  await waitFor(()=>expect(result.current).toBe("unknown"));
  expect(messages).toEqual([LOCAL+"STATUS"]);
  linked=true;
  vi.mocked(request).mockResolvedValue([{executor_id:"different-browser"}]);
  rerender({id:"13"});
  await waitFor(()=>expect(result.current).toBe("unlinked"));
  expect(messages).toEqual([LOCAL+"STATUS",LOCAL+"STATUS"]);
});
it("retires an outstanding owner check after logout without creating a request",async()=>{
  let resolved!:(v:unknown)=>void;
  vi.mocked(request).mockImplementationOnce(()=>new Promise(resolve=>{resolved=resolve;}));
  const {rerender}=renderHook(({id}:{id?:string})=>useBrowserAccount(id),{initialProps:{id:"12"} as {id?:string}});
  await waitFor(()=>expect(resolved).toBeTypeOf("function"));rerender({id:undefined});
  await act(async()=>resolved({user_id:"12"}));
  expect(messages).toEqual([LOCAL+"STATUS"]);
});
it("signs out only the current account's installation before the web session",async()=>{
  linked=true;
  await logoutBrowserAccount("12",true);
  expect(messages).toEqual([LOCAL+"STATUS",LOCAL+"SIGN_OUT"]);
  expect(request).toHaveBeenCalledWith("/auth/logout","POST",{},{logoutExecutor:executor});
  owner="13";await expect(logoutBrowserAccount("12",true)).rejects.toThrow();
  expect(messages).toHaveLength(2);
});
it("logs out of the web when this browser is not linked to the current account",async()=>{
  await logoutBrowserAccount("12");
  expect(messages).toEqual([LOCAL+"STATUS"]);
  expect(request).toHaveBeenCalledWith("/auth/logout","POST",{},undefined);
});
it("serializes simultaneous tabs so that an existing approval is reused",async()=>{
  let tail=Promise.resolve();
  const original=Object.getOwnPropertyDescriptor(navigator,"locks");
  Object.defineProperty(navigator,"locks",{configurable:true,value:{request:(_name:string,work:()=>Promise<void>)=>{
    const result=tail.then(work);tail=result.catch(()=>{});return result;
  }}});
  try {
    const one=renderHook(()=>useBrowserAccount("12")),two=renderHook(()=>useBrowserAccount("12"));
    await waitFor(()=>{expect(one.result.current).toBe("linked");expect(two.result.current).toBe("linked");});
    expect(vi.mocked(request).mock.calls.filter(([,method])=>method==="POST")).toHaveLength(1);
  } finally {
    if(original)Object.defineProperty(navigator,"locks",original);
    else Reflect.deleteProperty(navigator,"locks");
  }
});

it("retries an interrupted extension check without a reload or a second approval",async()=>{
 const runtime=(globalThis as unknown as {chrome:{runtime:{sendMessage:(...args: any[])=>void}}}).chrome.runtime;
 const original=runtime.sendMessage;
 let failed=false;
 runtime.sendMessage=(...args)=>{
  if(!failed){failed=true;args[2](null);return;}
  original(...args);
 };
 const view=renderHook(()=>useBrowserAccount("12"));
 try{
  await waitFor(()=>expect(view.result.current).toBe("unknown"));
  await waitFor(()=>expect(view.result.current).toBe("linked"),{timeout:2000});
  expect(vi.mocked(request).mock.calls.filter(([,method])=>method==="POST")).toHaveLength(1);
 }finally{view.unmount();}
},15000);

it("rechecks an already open dashboard when the extension finishes loading",async()=>{
 const runtime=(globalThis as unknown as {chrome:{runtime:{sendMessage:(...args: any[])=>void}}}).chrome.runtime;
 const original=runtime.sendMessage;
 let pending!:(reply:unknown)=>void;
 runtime.sendMessage=(...args)=>{pending=args[2];};
 const view=renderHook(()=>useBrowserAccount("12"));
 await waitFor(()=>expect(pending).toBeTypeOf("function"));
 const signal=(origin:string)=>window.dispatchEvent(new MessageEvent("message",{
  source:window,origin,data:"FOCURVE_EXTENSION_READY"
 }));
 act(()=>signal("https://other.example"));
 expect(view.result.current).toBe("checking");
 runtime.sendMessage=original;
 act(()=>{signal(window.location.origin);pending(null);});
 await waitFor(()=>expect(view.result.current).toBe("linked"));
 expect(messages).toEqual([LOCAL+"STATUS",LOCAL+"PREPARE","FOCURVE_BROWSER_LOGIN_APPROVED",LOCAL+"STATUS"]);
 expect(vi.mocked(request).mock.calls.filter(([,method])=>method==="POST")).toHaveLength(1);
});

it("rechecks a displayed connection and removes its badge before a new link finishes",async()=>{
 vi.useFakeTimers();
 const runtime=(globalThis as unknown as {chrome:{runtime:{sendMessage:(...args:any[])=>void}}}).chrome.runtime;
 const original=runtime.sendMessage;
 linked=true;
 const view=renderHook(()=>useBrowserAccount("12"));
 try{
  await act(async()=>{await vi.advanceTimersByTimeAsync(0);});
  expect(view.result.current).toBe("linked");
  linked=false;
  runtime.sendMessage=(...args)=>{if(args[1]?.type!==LOCAL+"PREPARE")original(...args);};
  await act(async()=>{await vi.advanceTimersByTimeAsync(15000);});
  expect(view.result.current).toBe("unlinked");
  expect(messages.filter(x=>x===LOCAL+"STATUS")).toHaveLength(2);
 }finally{view.unmount();vi.useRealTimers();}
});
