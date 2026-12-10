import {Component,type ReactNode} from "react";
import {afterEach,beforeEach,it,expect,vi} from "vitest";
import {cleanup,render,screen,fireEvent,waitFor} from "@testing-library/react";
import GuestImports from "./GuestImports";
import {request} from "./api";
vi.mock("./api",async()=>{const actual=await vi.importActual<typeof import("./api")>("./api");return {...actual,request:vi.fn()};});
class Boundary extends Component<{children:ReactNode},{failed:boolean}>{state={failed:false};static getDerivedStateFromError(){return {failed:true};}render(){return this.state.failed?<p>렌더 오류</p>:this.props.children;}}
const button=()=>screen.getByRole("button",{name:"처리 결과 새로고침"});
function batch():{batch_id:string;status:string;created_at:string;completed_at:string;items:{source_item_id:string;status:string;error_code:null;result_id:string}[]}{return {batch_id:crypto.randomUUID(),status:"SUCCEEDED",created_at:"2026-11-17T00:00:00.000Z",completed_at:"2026-11-17T00:00:01.000Z",items:[{source_item_id:crypto.randomUUID(),status:"SUCCEEDED",error_code:null,result_id:crypto.randomUUID()}]};}
const page=(rows:ReturnType<typeof batch>[],cursor:string|null=null)=>({items:rows,next_cursor:cursor,has_more:cursor!==null});
function open(){return render(<Boundary><GuestImports owner="42"/></Boundary>);}
async function load(){fireEvent.click(button());await waitFor(()=>expect(button()).toBeEnabled());}
beforeEach(()=>{vi.mocked(request).mockReset();});afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.unstubAllEnvs();});
it("rejects malformed history pages before publishing and retains the last successful history",async()=>{
 const original=batch();vi.mocked(request).mockResolvedValueOnce(page([original])).mockResolvedValueOnce({items:{bad:true},next_cursor:null});open();await load();expect(screen.getByText("가져온 자료 · 저장 완료")).toBeInTheDocument();await load();expect(await screen.findByRole("alert")).toHaveTextContent("기존 조회 결과와 선택은 보존됩니다");expect(screen.getByText("가져온 자료 · 저장 완료")).toBeInTheDocument();expect(screen.queryByText("렌더 오류")).not.toBeInTheDocument();expect(request).toHaveBeenCalledTimes(2);
});
it("rejects malformed nested results rather than replacing an established successful history",async()=>{
 const original=batch();vi.mocked(request).mockResolvedValueOnce(page([original])).mockResolvedValueOnce({items:[{...batch(),items:[{source_item_id:crypto.randomUUID(),status:"SUCCEEDED",error_code:{bad:true}}]}],next_cursor:null});open();await load();await load();expect(await screen.findByRole("alert")).toHaveTextContent("이력의 형식");expect(screen.getAllByText("가져온 자료 · 저장 완료")).toHaveLength(1);expect(screen.queryByText("렌더 오류")).not.toBeInTheDocument();
});
it("rejects an overlapping continuation without duplicating or losing previous batches",async()=>{
 const original=batch();vi.mocked(request).mockResolvedValueOnce(page([original],"opaque-a")).mockResolvedValueOnce(page([original],null));open();await load();fireEvent.click(screen.getByRole("button",{name:"이전 처리 결과 더 보기"}));expect(await screen.findByRole("alert")).toHaveTextContent("연속 조회");expect(screen.getAllByText("가져온 자료 · 저장 완료")).toHaveLength(1);expect(screen.getByRole("button",{name:"이전 처리 결과 더 보기"})).toBeInTheDocument();expect(request).toHaveBeenCalledTimes(2);
});
it("rejects a repeated cursor even if the continuation has a new batch",async()=>{
 vi.mocked(request).mockResolvedValueOnce(page([batch()],"opaque-a")).mockResolvedValueOnce(page([batch()],"opaque-a"));open();await load();fireEvent.click(screen.getByRole("button",{name:"이전 처리 결과 더 보기"}));expect(await screen.findByRole("alert")).toHaveTextContent("연속 조회");expect(screen.getAllByText("가져온 자료 · 저장 완료")).toHaveLength(1);expect(request).toHaveBeenCalledTimes(2);
});
it("does not clear the unconfirmed-transfer fence or selection from an invalid history reply",async()=>{
 const source=crypto.randomUUID(),manifest={format_version:"1.0",owner_user_id:"42",executor_id:crypto.randomUUID(),items:[{source_item_id:source,source_hash:"a".repeat(64),type:"SITE",label:"synthetic.invalid"}]};const send=vi.fn((_id:string,value:{type:string},cb:(v:unknown)=>void)=>cb(value.type.endsWith("LIST")?manifest:{error:{code:"UNCONFIRMED"}}));vi.stubEnv("VITE_EXTENSION_ID","a".repeat(32));vi.stubGlobal("chrome",{runtime:{sendMessage:send}});vi.mocked(request).mockResolvedValue({items:[],next_cursor:123});open();fireEvent.click(screen.getByRole("button",{name:"가져올 자료 확인"}));fireEvent.click(await screen.findByRole("checkbox"));fireEvent.click(screen.getByRole("button",{name:"선택한 자료 가져오기"}));await screen.findByRole("alert");await load();expect(await screen.findByRole("alert")).toHaveTextContent("이력의 형식");expect(screen.getByRole("checkbox")).toBeChecked();expect(screen.getByRole("button",{name:"선택한 자료 가져오기"})).toBeDisabled();expect(screen.getByRole("button",{name:"가져올 자료 확인"})).toBeDisabled();expect(send).toHaveBeenCalledTimes(2);
});
it("accepts real DTO fields with an opaque continuation and publishes both distinct batches",async()=>{
 vi.mocked(request).mockResolvedValueOnce(page([batch()],"opaque /+a")).mockResolvedValueOnce(page([batch()]));open();await load();fireEvent.click(screen.getByRole("button",{name:"이전 처리 결과 더 보기"}));await waitFor(()=>expect(screen.getAllByText("가져온 자료 · 저장 완료")).toHaveLength(2));expect(screen.queryByRole("alert")).not.toBeInTheDocument();expect(screen.queryByRole("button",{name:"이전 처리 결과 더 보기"})).not.toBeInTheDocument();expect(vi.mocked(request).mock.calls[1][0]).toBe("/guest-imports?cursor=opaque%20%2F%2Ba");
});

it.each(["batch","item","continuation"])("rejects UUID case aliases in %s identities without changing original response values",async(kind)=>{
 const key="abcdefab-1234-4abc-8def-abcdefabcdef",original=batch();let raw:unknown;
 if(kind==="batch")raw=page([{...original,batch_id:key},{...batch(),batch_id:key.toUpperCase()}]);
 else if(kind==="item")raw=page([{...original,items:[{...original.items[0],source_item_id:key},{...original.items[0],source_item_id:key.toUpperCase()}]}]);
 else raw=page([{...original,batch_id:key.toUpperCase()}]);
 const bytes=JSON.stringify(raw);if(kind==="continuation")vi.mocked(request).mockResolvedValueOnce(page([{...original,batch_id:key}],"CaseSensitive-Cursor")).mockResolvedValueOnce(raw);else vi.mocked(request).mockResolvedValueOnce(raw);
 open();if(kind==="continuation"){await load();fireEvent.click(screen.getByRole("button",{name:"이전 처리 결과 더 보기"}));}else fireEvent.click(button());
 expect(await screen.findByRole("alert")).toHaveTextContent(kind==="continuation"?"연속 조회":"이력의 형식");expect(screen.queryByText("아직 가져오기 요청이 없습니다.")).not.toBeInTheDocument();expect(JSON.stringify(raw)).toBe(bytes);if(kind==="continuation"){expect(screen.getAllByText("가져온 자료 · 저장 완료")).toHaveLength(1);expect(vi.mocked(request).mock.calls[1][0]).toBe("/guest-imports?cursor=CaseSensitive-Cursor");}
});
