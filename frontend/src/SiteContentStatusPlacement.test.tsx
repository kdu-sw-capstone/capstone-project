import {render,screen,fireEvent,waitFor,within} from "@testing-library/react";
import {beforeEach,it,expect,vi} from "vitest";
import AdditionalSettings from "./AdditionalSettings";
import SiteContentSettings from "./SiteContentSettings";
import {ApiError,request} from "./api";
import {internalFeatures} from "./additionalFeatures";
vi.mock("./api",async()=>{const actual=await vi.importActual<typeof import("./api")>("./api");return {...actual,request:vi.fn()};});
const executor="00000000-0000-4000-8000-000000000001",id="00000000-0000-4000-8000-000000000009",installations=[{executor_id:executor,client_version:"test"}];
function record(){return {config_id:id,executor_id:executor,version:4,saved_state:"SAVED",runtime_apply_state:"PENDING",saved_runtime_revision:4,applied_runtime_revision:null,next_focus_revision:4,deleted_at:null,updated_at:"2026-11-16T00:00:00.000Z",value:{kind:"CONTENT",features:internalFeatures.map(([feature_id])=>({feature_id,enabled:false,required:true})),keyword:{enabled:true,terms:["game"],exceptions:[],match_profile:"URL_BOUNDARY_1",scope:"FOCUS_FROZEN"},adult:{enabled:false,artifact_id:null,artifact_sha256:null,custom_hosts:[],exceptions:[],scope:"FOCUS_FROZEN"},blur:{enabled:false,sensitivity:"HIGH",model_profile_id:null,profile_sha256:null,scope:"FOCUS_FROZEN"}}};}
let saved=record();
beforeEach(()=>{vi.mocked(request).mockReset();saved=record();vi.mocked(request).mockImplementation(async(path,method,body)=>{
 if(path.startsWith('/amvp/configs?'))return {items:[saved],next_cursor:null,has_more:false};
 if(path===`/amvp/configs/${id}`){if(method==="PUT")saved={...saved,version:5,value:(body as {value:typeof saved.value}).value};return saved;}
 throw Error("Unexpected path: "+path);
});});
async function open(view:"features"|"keywords"|"adult"="keywords"){
 const result=render(<AdditionalSettings installations={installations} contentView={view} currentExecutor={executor}/>);
 await screen.findByRole("note");return result;
}
it("shows a first-time Instagram configuration as empty before the user edits it",async()=>{
 vi.mocked(request).mockResolvedValue({items:[],next_cursor:null,has_more:false});
 render(<AdditionalSettings installations={installations} contentView="features" currentExecutor={executor} autoSaveContent/>);
 fireEvent.click(await screen.findByRole("button",{name:"Instagram 설정"}));
 const note=await screen.findByRole("note");
 expect(note).toHaveTextContent("아직 저장한 설정이 없습니다.");
 expect(screen.getByRole("switch",{name:"게시물 숨기기"})).toHaveAttribute("aria-checked","false");
 expect(vi.mocked(request).mock.calls.some(c=>c[1]==="PUT")).toBe(false);
});
it.each(['light','dark'].flatMap(theme=>['saved','dirty','failure'].map(state=>({theme,state}))))('$theme $state keeps status outside the card with the original draft and error meaning',async({theme,state})=>{document.documentElement.dataset.theme=theme;const {container}=await open('features');fireEvent.click(screen.getByRole('button',{name:'YouTube 설정'}));if(state!=='saved')fireEvent.click(screen.getByRole('switch',{name:'댓글 숨기기'}));if(state==='failure'){const original=vi.mocked(request).getMockImplementation()!;vi.mocked(request).mockImplementation(async(...args)=>{if(args[1]==='PUT')throw new Error('test transport unavailable');return original(...args)});fireEvent.click(screen.getByRole('button',{name:'변경사항 저장'}));await screen.findByRole('alert');expect(screen.queryByText(/설정을 저장하고 다시 조회했습니다/)).not.toBeInTheDocument();}const note=screen.getByText(/현재 세션의 설정은 유지됩니다\./);expect(note).toHaveAttribute('role','note');expect(note.closest('form')).toBeNull();expect(note.closest('.additional-panel')).toBeNull();expect(note.parentElement).toBe(container.querySelector('.site-content-settings'));expect(note).toHaveTextContent(state==='saved'?'저장된 설정을 보고 있습니다.':'저장 전 변경사항이 있습니다.');expect(screen.getByRole('switch',{name:'댓글 숨기기'})).toHaveAttribute('aria-checked',state==='saved'?'false':'true');if(state!=='failure')expect(vi.mocked(request).mock.calls.filter(c=>c[1]==='PUT')).toHaveLength(0);delete document.documentElement.dataset.theme;});

