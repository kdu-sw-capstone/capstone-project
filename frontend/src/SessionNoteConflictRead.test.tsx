import {act,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {beforeEach,expect,it,vi} from "vitest";
import SessionNote from "./SessionNote";
import {ApiError,request} from "./api";
vi.mock("./api",async original=>({...await original<typeof import("./api")>(),request:vi.fn()}));
const a="00000000-0000-4000-8000-000000000001",b="00000000-0000-4000-8000-000000000002";
const input=()=>screen.getByLabelText("세션 메모 · 선택");
beforeEach(()=>{vi.mocked(request).mockReset();});
it.each([2,3])("rejects stale conflict GET version %i without offering it as the latest edit base",async version=>{
 let reads=0;const onDraft=vi.fn();
 vi.mocked(request).mockImplementation(async(_path,method)=>{
  if(method==="PUT")throw new ApiError("VERSION_CONFLICT",412);
  return ++reads===1?{text:"stored",version:3}:{text:"stale conflict",version};
 });
 render(<SessionNote sessionId={a} onDraft={onDraft}/>);await waitFor(()=>expect(input()).toHaveValue("stored"));
 fireEvent.change(input(),{target:{value:"my draft"}});fireEvent.click(screen.getByRole("button",{name:"메모 저장"}));
 await screen.findByRole("alert");await waitFor(()=>expect(reads).toBe(2));
 expect(screen.queryByRole("button",{name:"최신 버전 기준으로 내 편집 계속"})).not.toBeInTheDocument();
 expect(input()).toHaveValue("my draft");expect(onDraft).not.toHaveBeenCalled();
 expect(screen.getByRole("button",{name:"메모 저장"})).toBeDisabled();
 expect(screen.getByRole("button",{name:"충돌한 메모 다시 확인"})).toBeEnabled();
 expect(vi.mocked(request).mock.calls.filter(c=>c[1]==="PUT")).toHaveLength(1);
});
it("explicit conflict reread restores a verified newer CAS base and saves the preserved draft",async()=>{
 let reads=0,puts=0;const onDraft=vi.fn();
 vi.mocked(request).mockImplementation(async(_path,method,body,options)=>{
  if(method==="PUT"){
   if(++puts===1)throw new ApiError("VERSION_CONFLICT",412);
   expect(options?.version).toBe(4);expect(body).toEqual({text:"my draft"});return {text:"my draft",version:5};
  }
  return ++reads===1?{text:"stored",version:3}:reads===2?{text:"stale",version:2}:{text:"other tab",version:4};
 });
 render(<SessionNote sessionId={a} onDraft={onDraft}/>);await waitFor(()=>expect(input()).toHaveValue("stored"));
 fireEvent.change(input(),{target:{value:"my draft"}});fireEvent.click(screen.getByRole("button",{name:"메모 저장"}));
 await screen.findByRole("alert");fireEvent.click(screen.getByRole("button",{name:"충돌한 메모 다시 확인"}));
 await screen.findByText("최신 메모: other tab");expect(input()).toHaveValue("my draft");expect(onDraft).not.toHaveBeenCalled();expect(puts).toBe(1);
 fireEvent.click(screen.getByRole("button",{name:"최신 버전 기준으로 내 편집 계속"}));
 fireEvent.click(screen.getByRole("button",{name:"메모 저장"}));await screen.findByText("메모를 저장했습니다.");
 expect(onDraft).toHaveBeenCalledOnce();expect(onDraft).toHaveBeenCalledWith("");expect(puts).toBe(2);
});
it.each([false,true])("conflict reread401 follows current request lifetime (retired=%s)",async retired=>{
 let reads=0,reject!:(e:unknown)=>void;const expired=vi.fn();window.addEventListener("focurve:authentication-expired",expired);
 try{
  vi.mocked(request).mockImplementation(async(path,method)=>{
   if(path.includes(b))return {text:"B current",version:1};
   if(method==="PUT")throw new ApiError("VERSION_CONFLICT",412);
   if(++reads===1)return {text:"stored",version:3};
   if(reads===2)return {text:"stale",version:2};
   return new Promise((_resolve,j)=>{reject=j;});
  });
  const view=render(<SessionNote sessionId={a}/>);await waitFor(()=>expect(input()).toHaveValue("stored"));
  fireEvent.change(input(),{target:{value:"my draft"}});fireEvent.click(screen.getByRole("button",{name:"메모 저장"}));
  await screen.findByRole("alert");fireEvent.click(screen.getByRole("button",{name:"충돌한 메모 다시 확인"}));
  await waitFor(()=>expect(reject).toBeTypeOf("function"));
  if(retired){view.rerender(<SessionNote sessionId={b}/>);await waitFor(()=>expect(input()).toHaveValue("B current"));}
  await act(async()=>reject(new ApiError("UNAUTHENTICATED",401)));
  expect(expired).toHaveBeenCalledTimes(retired?0:1);
  if(retired){expect(input()).toHaveValue("B current");expect(screen.queryByRole("alert")).not.toBeInTheDocument();}
  else{expect(input()).toHaveValue("my draft");expect(screen.getByRole("alert")).toBeInTheDocument();}
 }finally{window.removeEventListener("focurve:authentication-expired",expired);}
});
