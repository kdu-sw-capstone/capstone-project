import {render,screen,fireEvent,waitFor,within} from "@testing-library/react";
import {beforeEach,it,expect,vi} from "vitest";
import AdditionalSettings from "./AdditionalSettings";
import SiteContentSettings from "./SiteContentSettings";
import {ApiError,request} from "./api";
import {internalFeatures} from "./additionalFeatures";
vi.mock("./api",async()=>{const actual=await vi.importActual<typeof import("./api")>("./api");return {...actual,request:vi.fn()};});
const executor="00000000-0000-4000-8000-000000000001",id="00000000-0000-4000-8000-000000000009",installations=[{executor_id:executor,client_version:"test"}];
function record(){return {config_id:id,executor_id:executor,version:4,saved_state:"SAVED",runtime_apply_state:"PENDING",saved_runtime_revision:4,applied_runtime_revision:null,next_focus_revision:4,deleted_at:null,updated_at:"2026-11-16T00:00:00.000Z",value:{kind:"CONTENT",features:internalFeatures.map(([feature_id])=>({feature_id,enabled:false,required:true})),keyword:{enabled:true,terms:["game"],exceptions:[],match_profile:"URL_BOUNDARY_1",scope:"FOCUS_FROZEN"},adult:{enabled:false,artifact_id:null,artifact_sha256:null,custom_hosts:[],exceptions:[],scope:"FOCUS_FROZEN"},blur:{enabled:false,sensitivity:"HIGH",model_profile_id:null,profile_sha256:null,scope:"FOCUS_FROZEN"}}};}
type Scope={host:string;include_subdomains:boolean};
let saved={...record(),value:{...record().value,adult:{...record().value.adult,custom_hosts:[] as Scope[],exceptions:[] as Scope[]}}};
beforeEach(()=>{vi.mocked(request).mockReset();saved={...record(),value:{...record().value,adult:{...record().value.adult,custom_hosts:[] as Scope[],exceptions:[] as Scope[]}}};vi.mocked(request).mockImplementation(async(path,method,body)=>{
 if(path.startsWith('/amvp/configs?'))return {items:[saved],next_cursor:null,has_more:false};
 if(path===`/amvp/configs/${id}`){if(method==="PUT")saved={...saved,version:5,value:(body as {value:typeof saved.value}).value};return saved;}
 throw Error("Unexpected path: "+path);
});});
async function open(view:"features"|"keywords"|"adult"="keywords"){
 const result=render(<AdditionalSettings installations={installations} currentExecutor={executor} contentView={view}/>);
 await waitFor(()=>expect(screen.getByRole("button",{name:"설정 저장",hidden:true})).toBeInTheDocument());return result;
}

function withDomains(){saved={...record(),value:{...record().value,adult:{...record().value.adult,custom_hosts:[{host:"example.test",include_subdomains:true},{host:"other.test",include_subdomains:false}],exceptions:[{host:"example.test",include_subdomains:true},{host:"only-exception.test",include_subdomains:false}]}}};}
it("lists only supplied domains with scope-preserving filters and marks the base catalog unavailable",async()=>{
 withDomains();await open("adult");const table=screen.getByRole("table",{name:"성인 사이트 설정 목록"});expect(within(table).getAllByRole("row")).toHaveLength(4);expect(screen.queryByText(/76,798/)).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole("button",{name:"직접 등록"}));expect(within(table).getAllByRole("row")).toHaveLength(3);expect(within(table).queryByText("only-exception.test")).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole("button",{name:"차단 예외"}));expect(within(table).getAllByRole("row")).toHaveLength(3);fireEvent.change(screen.getByRole("textbox",{name:"도메인 검색"}),{target:{value:"only-exception"}});expect(within(table).getAllByRole("row")).toHaveLength(2);
 fireEvent.click(screen.getByRole("button",{name:"기본 제공"}));expect(screen.getByText(/기본 목록을 불러오지 못했습니다|기본 목록 불러오는 중/)).toBeInTheDocument();expect(within(table).queryByText("only-exception.test")).not.toBeInTheDocument();expect(screen.getByRole("switch",{name:"성인 사이트 차단"})).toBeDisabled();expect(screen.getByRole("switch",{name:"민감 이미지 블러"})).toBeDisabled();
});
it("adds a canonical custom domain to the same CONTENT save/readback without changing exceptions or supply identities",async()=>{
 withDomains();await open("adult");fireEvent.change(screen.getByRole("textbox",{name:"도메인 검색"}),{target:{value:"https://New.Example.test/path"}});fireEvent.click(screen.getByRole("button",{name:"도메인 추가"}));expect(within(screen.getByRole("table",{name:"성인 사이트 설정 목록"})).getByText("new.example.test")).toBeInTheDocument();
 expect(vi.mocked(request).mock.calls.some(c=>c[1]==="PUT")).toBe(false);fireEvent.click(screen.getByRole("button",{name:"설정 저장"}));await screen.findByText(/설정을 저장하고 다시 조회했습니다/);expect(saved.value.adult.custom_hosts).toEqual([{host:"example.test",include_subdomains:true},{host:"other.test",include_subdomains:false},{host:"new.example.test",include_subdomains:false}]);expect(saved.value.adult.exceptions).toEqual([{host:"example.test",include_subdomains:true},{host:"only-exception.test",include_subdomains:false}]);expect(saved.value.adult.artifact_id).toBeNull();expect(saved.value.adult.enabled).toBe(false);expect(saved.value.blur).toEqual(record().value.blur);const put=vi.mocked(request).mock.calls.find(c=>c[1]==="PUT")!;expect(put[3]).toMatchObject({version:4});
});
it("changes only an exact exception scope and global cancel restores the original domain lists",async()=>{
 withDomains();await open("adult");fireEvent.click(screen.getByRole("button",{name:"example.test 하위 도메인 포함 제외 해제"}));expect(screen.getByRole("button",{name:"example.test 하위 도메인 포함 차단 제외"})).toBeInTheDocument();fireEvent.click(screen.getByRole("button",{name:"other.test 해당 도메인만 차단 제외"}));expect(screen.getByRole("button",{name:"other.test 해당 도메인만 제외 해제"})).toBeInTheDocument();
 fireEvent.click(screen.getByRole("button",{name:"설정 저장"}));await screen.findByText(/설정을 저장하고 다시 조회했습니다/);expect(saved.value.adult.exceptions).toEqual([{host:"only-exception.test",include_subdomains:false},{host:"other.test",include_subdomains:false}]);expect(saved.value.adult.custom_hosts[0]).toEqual({host:"example.test",include_subdomains:true});
 fireEvent.click(screen.getByRole("button",{name:"other.test 해당 도메인만 제외 해제"}));fireEvent.click(screen.getByRole("button",{name:"취소"}));expect(screen.getByRole("button",{name:"other.test 해당 도메인만 제외 해제"})).toBeInTheDocument();
});
it("preserves invalid or duplicate add input and never fabricates base data",async()=>{
 withDomains();await open("adult");const input=screen.getByRole("textbox",{name:"도메인 검색"});fireEvent.change(input,{target:{value:"not a domain"}});fireEvent.click(screen.getByRole("button",{name:"도메인 추가"}));expect(await screen.findByRole("alert")).toHaveTextContent("도메인을 확인하세요");expect(input).toHaveValue("not a domain");
 fireEvent.change(input,{target:{value:"EXAMPLE.TEST"}});fireEvent.click(screen.getByRole("button",{name:"도메인 추가"}));expect(await screen.findByRole("alert")).toHaveTextContent("이미 직접 등록한 도메인");expect(input).toHaveValue("EXAMPLE.TEST");expect(saved.value.adult.custom_hosts).toHaveLength(2);expect(vi.mocked(request).mock.calls.some(c=>c[1]==="PUT")).toBe(false);
});
