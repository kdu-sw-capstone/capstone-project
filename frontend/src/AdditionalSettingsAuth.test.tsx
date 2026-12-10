import {act,cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import AdditionalSettings from "./AdditionalSettings";
import {ApiError,request} from "./api";
vi.mock("./api",async original=>({...await original<typeof import("./api")>(),request:vi.fn()}));
const executor="00000000-0000-4000-8000-000000000001",installations=[{executor_id:executor,client_version:"test"}];
afterEach(()=>{cleanup();vi.mocked(request).mockReset();});
it.each([false,true])("expires only a current settings read (retired=%s)",async retired=>{
 let reject!:(error:unknown)=>void;vi.mocked(request).mockImplementation(()=>new Promise((_,r)=>{reject=r;}));
 const expired=vi.fn();window.addEventListener("focurve:authentication-expired",expired);
 try{const view=render(<AdditionalSettings installations={installations}/>);fireEvent.change(screen.getByLabelText("설치 선택"),{target:{value:executor}});await waitFor(()=>expect(reject).toBeTypeOf("function"));if(retired)view.unmount();await act(async()=>reject(new ApiError("UNAUTHENTICATED",401)));expect(expired).toHaveBeenCalledTimes(retired?0:1);}finally{window.removeEventListener("focurve:authentication-expired",expired);}
});
it("expires a current save without announcing a saved configuration",async()=>{
 vi.mocked(request).mockImplementation(async(_path,method)=>{if(method==="PUT")throw new ApiError("UNAUTHENTICATED",401);return {items:[],has_more:false,next_cursor:null};});
 const expired=vi.fn();window.addEventListener("focurve:authentication-expired",expired);
 try{render(<AdditionalSettings installations={installations}/>);fireEvent.change(screen.getByLabelText("설치 선택"),{target:{value:executor}});fireEvent.click(await screen.findByText("반복 집중·휴식 추가"));fireEvent.click(screen.getByRole("button",{name:"설정 저장"}));await waitFor(()=>expect(expired).toHaveBeenCalledTimes(1));expect(screen.queryByText("설정을 저장하고 다시 조회했습니다. 브라우저 적용 상태는 별도 확인이 필요합니다.")).not.toBeInTheDocument();}finally{window.removeEventListener("focurve:authentication-expired",expired);}
});
