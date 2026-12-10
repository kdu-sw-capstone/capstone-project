import {render,screen,fireEvent,waitFor,within} from "@testing-library/react";
import {beforeEach,it,expect,vi} from "vitest";
import AdditionalSettings from "./AdditionalSettings";
import {contentSourceEvidence,type LegacyContentEvidence} from "./contentSourceEvidence";
import SiteContentSettings from "./SiteContentSettings";
import {ApiError,request} from "./api";
import {internalFeatures} from "./additionalFeatures";
vi.mock("./api",async()=>{const actual=await vi.importActual<typeof import("./api")>("./api");return {...actual,request:vi.fn()};});
const executor="00000000-0000-4000-8000-000000000001",id="00000000-0000-4000-8000-000000000009",installations=[{executor_id:executor,client_version:"test"}];
function record(){return {config_id:id,executor_id:executor,version:4,saved_state:"SAVED" as const,runtime_apply_state:"PENDING" as const,saved_runtime_revision:4,applied_runtime_revision:null,next_focus_revision:4,deleted_at:null,updated_at:"2026-11-16T00:00:00.000Z",value:{kind:"CONTENT" as const,features:internalFeatures.map(([feature_id])=>({feature_id,enabled:false,required:true})),keyword:{enabled:true,terms:["game"],exceptions:[],match_profile:"URL_BOUNDARY_1",scope:"FOCUS_FROZEN"},adult:{enabled:false,artifact_id:null,artifact_sha256:null,custom_hosts:[],exceptions:[],scope:"FOCUS_FROZEN"},blur:{enabled:false,sensitivity:"HIGH",model_profile_id:null,profile_sha256:null,scope:"FOCUS_FROZEN"}}};}
let saved=record();
beforeEach(()=>{vi.mocked(request).mockReset();saved=record();vi.mocked(request).mockImplementation(async(path,method,body)=>{
 if(path.startsWith('/amvp/configs?'))return {items:[saved],next_cursor:null,has_more:false};
 if(path===`/amvp/configs/${id}`){if(method==="PUT")saved={...saved,version:5,value:(body as {value:typeof saved.value}).value};return saved;}
 throw Error("Unexpected path: "+path);
});});
async function open(view:"features"|"keywords"|"adult"="keywords"){
 const result=render(<AdditionalSettings installations={installations} contentView={view}/>);
 chooseConnection();
 await screen.findByRole("button",{name:"설정 저장"});return result;
}
const legacy:LegacyContentEvidence={complete:true,items:[{site_id:'00000000-0000-4000-8000-000000000010',canonical_host:'youtube.com',version:9,feature_policies:[{feature_code:'YOUTUBE_COMMENTS',enabled:true}]}]};
it('does not fabricate a disabled CONTENT source when no record exists',async()=>{vi.mocked(request).mockResolvedValue({items:[],next_cursor:null,has_more:false});render(<AdditionalSettings installations={installations} contentView="features" legacy={legacy} currentExecutor={executor}/>);await waitFor(()=>expect(screen.getByRole("button",{name:"저장 연결 변경"})).toBeEnabled());expect(screen.queryByRole('switch',{name:'댓글 숨기기'})).not.toBeInTheDocument();expect(vi.mocked(request).mock.calls.some(c=>c[1]==='PUT')).toBe(false);});
it('shows preserved legacy conflict and saves only canonical CONTENT with exact requery',async()=>{const original=JSON.stringify(legacy);render(<AdditionalSettings installations={installations} contentView="features" legacy={legacy} currentExecutor={executor}/>);await screen.findByRole("button",{name:"YouTube 설정"});fireEvent.click(screen.getByRole('button',{name:'YouTube 설정'}));fireEvent.click(screen.getByRole('switch',{name:'댓글 숨기기'}));fireEvent.click(screen.getByRole('button',{name:'변경사항 저장'}));await screen.findByText(/설정을 저장하고 다시 조회했습니다/);expect(saved.value.features.find(f=>f.feature_id==='YT-03')?.enabled).toBe(true);expect(JSON.stringify(legacy)).toBe(original);const calls=vi.mocked(request).mock.calls;expect(calls.filter(c=>c[1]==='PUT')).toHaveLength(1);expect(calls.filter(c=>c[0]===`/amvp/configs/${id}`).map(c=>c[1]??'GET')).toEqual(['PUT','GET']);expect(calls.find(c=>c[1]==='PUT')?.[3]).toMatchObject({version:4});expect(calls.some(c=>c[0].startsWith('/sites')&&c[1]==='PUT')).toBe(false);});
it('keeps missing/partial legacy reads distinct from an authoritative empty source',()=>{const r=record();expect(contentSourceEvidence(executor,true,[r],undefined).legacyDescription).toContain('아직 확인하지');expect(contentSourceEvidence(executor,true,[r],{items:[],complete:false}).legacyDescription).toContain('미확인');expect(contentSourceEvidence(executor,true,[],legacy).record).toBeNull();});
it('does not select one of multiple sources or accept malformed feature input',()=>{const r=record();expect(contentSourceEvidence(executor,true,[r,{...r,config_id:'00000000-0000-4000-8000-000000000011'}],legacy).record).toBeNull();const malformed={...r,value:{...r.value,features:{}}};expect(contentSourceEvidence(executor,true,[malformed as unknown as typeof r],legacy).state).toBe('UNCONFIRMED');});

function chooseConnection(){fireEvent.click(screen.getByRole("button",{name:"설정 저장"}));fireEvent.click(screen.getByRole("button",{name:"이 설치에서 저장 · test · 1"}));}
