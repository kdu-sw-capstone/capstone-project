import {render,screen,fireEvent,waitFor,within} from "@testing-library/react";
import {beforeEach,it,expect,vi} from "vitest";
import AdditionalSettings,{unboundContentPatch} from "./AdditionalSettings";
import SiteContentSettings from "./SiteContentSettings";
import {ApiError,request} from "./api";
import {browserAccountStatus,connectExecution,wakeContentSettings} from "./executionWake";
import {internalFeatures} from "./additionalFeatures";
vi.mock("./api",async()=>{const actual=await vi.importActual<typeof import("./api")>("./api");return {...actual,request:vi.fn()};});
vi.mock("./executionWake",()=>({browserAccountStatus:vi.fn().mockResolvedValue(null),connectExecution:vi.fn().mockResolvedValue(null),wakeContentSettings:vi.fn().mockResolvedValue(true)}));
const executor="00000000-0000-4000-8000-000000000001",id="00000000-0000-4000-8000-000000000009",installations=[{executor_id:executor,client_version:"test"}];
function record(){return {config_id:id,executor_id:executor,version:4,saved_state:"SAVED",runtime_apply_state:"PENDING",saved_runtime_revision:4,applied_runtime_revision:null,next_focus_revision:4,deleted_at:null,updated_at:"2026-11-16T00:00:00.000Z",value:{kind:"CONTENT",features:internalFeatures.map(([feature_id])=>({feature_id,enabled:false,required:true})),keyword:{enabled:true,terms:["game"],exceptions:[],match_profile:"URL_BOUNDARY_1",scope:"FOCUS_FROZEN"},adult:{enabled:false,artifact_id:null,artifact_sha256:null,custom_hosts:[],exceptions:[],scope:"FOCUS_FROZEN"},blur:{enabled:false,sensitivity:"HIGH",model_profile_id:null,profile_sha256:null,scope:"FOCUS_FROZEN"}}};}
let saved=record();
beforeEach(()=>{vi.mocked(browserAccountStatus).mockReset().mockResolvedValue(null);vi.mocked(connectExecution).mockClear();vi.mocked(wakeContentSettings).mockReset().mockResolvedValue(true);vi.mocked(request).mockReset();saved=record();vi.mocked(request).mockImplementation(async(path,method,body)=>{
 if(path==="/extension-installations")return installations;
 if(path.startsWith('/amvp/configs?'))return {items:[saved],next_cursor:null,has_more:false};
 if(path===`/amvp/configs/${id}`){if(method==="PUT")saved={...saved,version:5,value:(body as {value:typeof saved.value}).value};return saved;}
 throw Error("Unexpected path: "+path);
});});
async function open(view:"features"|"keywords"|"adult"="keywords"){
 const result=render(<AdditionalSettings installations={installations} contentView={view}/>);
 chooseConnection();
 await screen.findByRole("button",{name:"설정 저장"});return result;
}
it("keeps the installation explicit and preserves the config draft across the three content views",async()=>{
 const result=await open();fireEvent.change(screen.getByLabelText("키워드 등록"),{target:{value:"study"}});fireEvent.click(screen.getByRole("button",{name:"추가"}));
 result.rerender(<AdditionalSettings installations={installations} contentView="features"/>);fireEvent.click(screen.getByRole("button",{name:/YouTube/}));expect(screen.getAllByRole("switch")).toHaveLength(10);fireEvent.click(screen.getByRole("switch",{name:"Shorts 숨기기"}));
 result.rerender(<AdditionalSettings installations={installations} contentView="keywords"/>);expect(screen.getByText("study")).toBeInTheDocument();fireEvent.click(screen.getByRole("button",{name:"설정 저장"}));await screen.findByText("설정을 저장하고 다시 조회했습니다. 브라우저 적용 상태는 별도 확인이 필요합니다.");
 const write=vi.mocked(request).mock.calls.find(c=>c[1]==="PUT")!;expect(write[3]).toMatchObject({version:4});expect(saved.value.keyword.terms).toEqual(["game","study"]);expect(saved.value.features.find(f=>f.feature_id==="YT-02")?.enabled).toBe(true);expect(saved.value.adult).toEqual(record().value.adult);
 expect(vi.mocked(request).mock.calls.filter(c=>c[0]===`/amvp/configs/${id}`).map(c=>c[1]??"GET")).toEqual(["PUT","GET"]);
});
it("does not report save success when the official readback fails and preserves the same retry key",async()=>{
 await open();let first=true;const original=vi.mocked(request).getMockImplementation()!;
 vi.mocked(request).mockImplementation(async(...args)=>{if(args[0]===`/amvp/configs/${id}`&&args[1]!=="PUT"&&first){first=false;throw new Error("read unavailable");}return original(...args);});
 fireEvent.click(screen.getByRole("button",{name:"설정 저장"}));await screen.findByRole("alert");expect(screen.queryByText(/설정을 저장하고 다시 조회했습니다/)).not.toBeInTheDocument();fireEvent.click(screen.getByRole("button",{name:"같은 저장 요청 결과 다시 확인"}));await screen.findByText(/설정을 저장하고 다시 조회했습니다/);
 const writes=vi.mocked(request).mock.calls.filter(c=>c[1]==="PUT");expect(writes).toHaveLength(2);expect(writes[0][3]?.key).toBe(writes[1][3]?.key);
});
it("cancels only the local edit and never writes or fabricates an adult catalog/model",async()=>{
 const result=await open();const before=vi.mocked(request).mock.calls.length;fireEvent.change(screen.getByLabelText("키워드 등록"),{target:{value:"extra"}});fireEvent.click(screen.getByRole("button",{name:"추가"}));fireEvent.click(screen.getByRole("button",{name:"취소"}));expect(screen.queryByText("extra")).not.toBeInTheDocument();expect(request).toHaveBeenCalledTimes(before);
 result.rerender(<AdditionalSettings installations={installations} contentView="adult"/>);expect(screen.getByRole("switch",{name:"성인 사이트 차단"})).toBeDisabled();expect(screen.getByRole("switch",{name:"민감 이미지 블러"})).toBeDisabled();expect(screen.getByText(/해당 범위에 등록된 도메인이 없습니다/)).toBeInTheDocument();
});
it("never selects a different installation automatically or applies another installation's pending draft",async()=>{
 await open();fireEvent.change(screen.getByLabelText("키워드 등록"),{target:{value:"other-draft"}});fireEvent.click(screen.getByRole("button",{name:"추가"}));fireEvent.click(screen.getByRole("button",{name:"저장 연결 변경"}));fireEvent.click(screen.getByRole("button",{name:"선택 없이 편집"}));expect(screen.getByRole("button",{name:"설정 저장"})).toBeEnabled();expect(vi.mocked(request).mock.calls.some(c=>c[1]==="PUT")).toBe(false);
});
it("rejects duplicate keywords without changing the stored content or dispatching a write",async()=>{
 await open();fireEvent.change(screen.getByLabelText("키워드 등록"),{target:{value:" GAME "}});fireEvent.click(screen.getByRole("button",{name:"추가"}));expect(await screen.findByRole("alert")).toHaveTextContent("이미 등록한 키워드입니다.");expect(saved.value.keyword.terms).toEqual(["game"]);expect(vi.mocked(request).mock.calls.some(c=>c[1]==="PUT")).toBe(false);
});
it("isolates a retired installation lookup's late 401 while keeping a current 401 effective",async()=>{
 let reject!:(error:unknown)=>void;vi.mocked(request).mockImplementation(()=>new Promise((_resolve,fail)=>{reject=fail;}));const expired=vi.fn();window.addEventListener("focurve:authentication-expired",expired);
 try{const a=render(<SiteContentSettings view="keywords"/>);a.unmount();reject(new ApiError("AUTHENTICATION_REQUIRED",401));await Promise.resolve();expect(expired).not.toHaveBeenCalled();
 vi.mocked(request).mockRejectedValueOnce(new ApiError("AUTHENTICATION_REQUIRED",401));render(<SiteContentSettings view="keywords"/>);await screen.findByRole("alert");expect(expired).toHaveBeenCalledTimes(1);
 }finally{window.removeEventListener("focurve:authentication-expired",expired);}
});

it("does not open a malformed persisted content value or invent missing fields",async()=>{
 vi.mocked(request).mockResolvedValue({items:[{...record(),value:{kind:"CONTENT"}}],has_more:false,next_cursor:null});render(<AdditionalSettings installations={installations} contentView="keywords"/>);chooseConnection();expect(await screen.findByRole("alert")).toHaveTextContent("원본을 보존합니다");expect(screen.queryByRole("button",{name:"수정"})).not.toBeInTheDocument();expect(screen.queryByRole("button",{name:"설정 저장"})).not.toBeInTheDocument();expect(vi.mocked(request).mock.calls.some(c=>c[1]==="PUT")).toBe(false);
});

it("shows editable unbound content without inventing ownership, saved state or writes",()=>{const view=render(<AdditionalSettings installations={installations} contentView="keywords"/>);expect(screen.getByRole("button",{name:"설정 저장"})).toBeEnabled();fireEvent.change(screen.getByLabelText("키워드 등록"),{target:{value:"local-only"}});fireEvent.click(screen.getByRole("button",{name:"추가"}));expect(screen.getByText("local-only")).toBeInTheDocument();view.rerender(<AdditionalSettings installations={installations} contentView="features"/>);expect(screen.getByRole("button",{name:"YouTube 설정"})).toBeInTheDocument();view.rerender(<AdditionalSettings installations={installations} contentView="keywords"/>);expect(screen.getByText("local-only")).toBeInTheDocument();expect(screen.queryByLabelText("설치 선택")).not.toBeInTheDocument();expect(request).not.toHaveBeenCalled();});

it("requires explicit transfer of an unbound draft and retains existing provenance and CAS",async()=>{render(<AdditionalSettings installations={installations} contentView="keywords"/>);fireEvent.change(screen.getByLabelText("키워드 등록"),{target:{value:"local-only"}});fireEvent.click(screen.getByRole("button",{name:"추가"}));chooseConnection();await screen.findByRole("button",{name:"선택 전 초안 반영"});expect(screen.getByText("game")).toBeInTheDocument();expect(screen.queryByText("local-only")).not.toBeInTheDocument();fireEvent.click(screen.getByRole("button",{name:"선택 전 초안 반영"}));expect(screen.getByText("local-only")).toBeInTheDocument();expect(saved.value.keyword.terms).toEqual(["game"]);expect(vi.mocked(request).mock.calls.some(c=>c[1]==="PUT")).toBe(false);});
it("draft merge never fabricates or erases catalog and model provenance",()=>{const current={...record().value,kind:"CONTENT" as const,adult:{...record().value.adult,artifact_id:"trusted-original",artifact_sha256:"a".repeat(64)}};const draft={...structuredClone(record().value),kind:"CONTENT" as const,adult:{enabled:false,artifact_id:null,artifact_sha256:null,custom_hosts:[{host:"example.org",include_subdomains:false}],exceptions:[],scope:"FOCUS_FROZEN"}};const patch=unboundContentPatch(draft,current);expect(patch.adult).toMatchObject({artifact_id:"trusted-original",artifact_sha256:"a".repeat(64),custom_hosts:[{host:"example.org",include_subdomains:false}]});});

function chooseConnection(){fireEvent.click(screen.getByRole("button",{name:"설정 저장"}));fireEvent.click(screen.getByRole("button",{name:"이 설치에서 저장 · test · 1"}));}

it("opens the first feature editor after a verified empty read and saves only after a switch changes",async()=>{
 vi.mocked(request).mockImplementation(async(path,method,body)=>{
  if(path.startsWith("/amvp/configs?"))return {items:[],next_cursor:null,has_more:false};
  if(method==="PUT"){
   const configId=path.split("/").at(-1)!;
   return saved={...record(),config_id:configId,version:1,value:(body as {value:typeof saved.value}).value};
  }
  return saved;
 });
 render(<AdditionalSettings installations={installations} contentView="features" autoSaveContent currentExecutor={executor}/>);
 fireEvent.click(await screen.findByRole("button",{name:"YouTube 설정"}));
 expect(request).toHaveBeenCalledTimes(1);
 fireEvent.click(screen.getByRole("switch",{name:"흑백 모드"}));
 await screen.findByText(/설정을 저장하고 다시 조회했습니다/);
 expect(saved.value.features.find(feature=>feature.feature_id==="YT-09")?.enabled).toBe(true);
 expect(wakeContentSettings).toHaveBeenCalledExactlyOnceWith(executor);
});

it("reuses the same content save after the linked extension negotiates capability",async()=>{
 let negotiated=false;
 vi.mocked(wakeContentSettings).mockImplementation(async()=>{negotiated=true;return true;});
 vi.mocked(request).mockImplementation(async(path,method,body)=>{
  if(path.startsWith("/amvp/configs?"))return {items:[],next_cursor:null,has_more:false};
  if(method==="PUT"){
   if(!negotiated)throw new ApiError("CAPABILITY_NOT_VERIFIED",503);
   return saved={...record(),config_id:path.split("/").at(-1)!,version:1,value:(body as {value:typeof saved.value}).value};
  }
  return saved;
 });
 render(<AdditionalSettings installations={installations} contentView="features" autoSaveContent currentExecutor={executor}/>);
 fireEvent.click(await screen.findByRole("button",{name:"YouTube 설정"}));
 fireEvent.click(screen.getByRole("switch",{name:"흑백 모드"}));
 await screen.findByText(/설정을 저장하고 다시 조회했습니다/);
 const writes=vi.mocked(request).mock.calls.filter(([,method])=>method==="PUT");
 expect(writes).toHaveLength(2);
 expect(writes[0][3]?.key).toBe(writes[1][3]?.key);
 expect(writes[0][2]).toEqual(writes[1][2]);
 expect(screen.queryByRole("button",{name:"저장 연결 변경"})).not.toBeInTheDocument();
});

it("keeps unlinked changes in the draft and prompts for an explicit save connection",()=>{
 render(<AdditionalSettings installations={installations} contentView="features" autoSaveContent currentExecutor={null}/>);
 fireEvent.click(screen.getByRole("button",{name:"YouTube 설정"}));
 fireEvent.click(screen.getByRole("switch",{name:"흑백 모드"}));
 expect(screen.getByRole("status")).toHaveTextContent("아직 저장하지 않았습니다");
 fireEvent.click(screen.getByRole("button",{name:"저장 연결 선택"}));
 expect(screen.getByRole("dialog",{name:"설정 저장 연결"})).toBeVisible();
 expect(request).not.toHaveBeenCalled();
});

it("shows the capability error and retries the read without sending a save",async()=>{
 vi.mocked(wakeContentSettings).mockResolvedValueOnce(false);
 vi.mocked(request).mockRejectedValueOnce(new ApiError("CAPABILITY_NOT_VERIFIED",503));
 render(<AdditionalSettings installations={installations} contentView="features" autoSaveContent currentExecutor={executor}/>);
 expect(await screen.findByRole("alert")).toHaveTextContent("HTTP 503 · CAPABILITY_NOT_VERIFIED");
 fireEvent.click(screen.getByRole("button",{name:"저장 설정 다시 조회"}));
 expect(await screen.findByRole("button",{name:"YouTube 설정"})).toBeVisible();
 expect(vi.mocked(request).mock.calls.some(call=>call[1]==="PUT")).toBe(false);
});

it("auto-saves adult restriction switches for the verified current installation",async()=>{
 vi.mocked(connectExecution).mockResolvedValueOnce(executor);
 Object.assign(saved.value.adult,{artifact_id:"catalog-test",artifact_sha256:"a".repeat(64)});
 Object.assign(saved.value.blur,{model_profile_id:"model-test",profile_sha256:"b".repeat(64)});
 const readConfig=vi.mocked(request).getMockImplementation()!;
 vi.mocked(request).mockImplementation((path,...args)=>path==="/extension-installations"
  ? Promise.resolve(installations)
  : readConfig(path,...args));
 render(<SiteContentSettings view="adult"/>);
 const switches=()=>screen.getAllByRole("switch");
 await waitFor(()=>expect(switches()[0]).toBeEnabled());
 fireEvent.click(switches()[0]);
 await waitFor(()=>expect(saved.value.adult.enabled).toBe(true));
 await waitFor(()=>expect(switches()[1]).toBeEnabled());
 fireEvent.click(switches()[1]);
 await waitFor(()=>expect(saved.value.blur.enabled).toBe(true));
 expect(saved.value.adult).toMatchObject({enabled:true,artifact_id:"catalog-test",artifact_sha256:"a".repeat(64)});
 expect(saved.value.blur).toMatchObject({enabled:true,model_profile_id:"model-test",profile_sha256:"b".repeat(64)});
});

it.each([false,true])("reconciles a stale adult switch while preserving newer settings (already enabled: %s)",async alreadyEnabled=>{
 const initial=record();
 Object.assign(initial.value.adult,{artifact_id:"catalog-test",artifact_sha256:"a".repeat(64)});
 saved=structuredClone(initial);
 vi.mocked(request).mockImplementation(async(path,method,body,options)=>{
  if(path.startsWith("/amvp/configs?"))return {items:[saved],next_cursor:null,has_more:false};
  if(method==="PUT"){
   if(options?.version!==saved.version)throw new ApiError("VERSION_CONFLICT",412);
   saved={...saved,version:saved.version+1,value:(body as {value:typeof saved.value}).value};
  }
  return saved;
 });
 render(<AdditionalSettings installations={installations} contentView="adult" autoSaveContent currentExecutor={executor}/>);
 const adultSwitch=await screen.findByRole("switch",{name:"성인 사이트 차단"});
 await waitFor(()=>expect(adultSwitch).toBeEnabled());

 saved={...saved,version:5,value:{...saved.value,
  adult:{...saved.value.adult,enabled:alreadyEnabled,custom_hosts:[{host:"example.org",include_subdomains:false}] as typeof saved.value.adult.custom_hosts},
  keyword:{...saved.value.keyword,terms:["updated-in-another-tab"]},
 }};
 fireEvent.click(adultSwitch);

 await screen.findByText(/설정을 저장하고 다시 조회했습니다/);
 expect(screen.queryByText(/다른 변경이 있습니다/)).not.toBeInTheDocument();
 expect(adultSwitch).toHaveAttribute("aria-checked","true");
 expect(saved.value.adult).toMatchObject({enabled:true,custom_hosts:[{host:"example.org",include_subdomains:false}]});
 expect(saved.value.keyword.terms).toEqual(["updated-in-another-tab"]);
 const writes=vi.mocked(request).mock.calls.filter(([,method])=>method==="PUT");
 expect(writes.map(call=>call[3]?.version)).toEqual(alreadyEnabled?[4]:[4,5]);
 if(!alreadyEnabled)expect(writes[0][3]?.key).not.toBe(writes[1][3]?.key);
});

it("preserves a conflicting keyword list draft for explicit resolution",async()=>{
 render(<AdditionalSettings installations={installations} contentView="keywords" autoSaveContent currentExecutor={executor}/>);
 const input=await screen.findByRole("textbox",{name:"키워드 등록"});
 await waitFor(()=>expect(input).toBeEnabled());
 saved={...saved,version:5,value:{...saved.value,keyword:{...saved.value.keyword,terms:["other-tab"]}}};
 vi.mocked(request).mockImplementation(async(_path,method)=>{
  if(method==="PUT")throw new ApiError("VERSION_CONFLICT",412);
  return saved;
 });
 fireEvent.change(input,{target:{value:"my-draft"}});
 fireEvent.click(screen.getByRole("button",{name:"추가"}));
 expect(await screen.findByRole("group",{name:"설정 버전 충돌"})).toBeVisible();
 expect(screen.getByText("my-draft")).toBeVisible();
 expect(saved.value.keyword.terms).toEqual(["other-tab"]);
 expect(vi.mocked(request).mock.calls.filter(([,method])=>method==="PUT")).toHaveLength(1);
});

it("refreshes the same Chrome once when initial content readiness is pending",async()=>{
 vi.mocked(request).mockRejectedValueOnce(new ApiError("CAPABILITY_NOT_VERIFIED",503));
 render(<AdditionalSettings installations={installations} contentView="features" autoSaveContent currentExecutor={executor}/>);
 expect(await screen.findByRole("button",{name:"YouTube 설정"})).toBeEnabled();
 await waitFor(()=>expect(vi.mocked(request).mock.calls.filter(([path])=>path.startsWith("/amvp/configs?"))).toHaveLength(2));
 expect(wakeContentSettings).toHaveBeenCalledExactlyOnceWith(executor);
});

it("uses the logged-in account's verified Chrome connection for content settings",async()=>{
 vi.mocked(browserAccountStatus).mockResolvedValue({linked:true,executor_id:executor});
 render(<SiteContentSettings view="features" owner="1"/>);
 await waitFor(()=>expect(request).toHaveBeenCalledWith(expect.stringContaining("/amvp/configs?executor_id="+executor),"GET",undefined,expect.anything()));
 expect(browserAccountStatus).toHaveBeenCalledWith("1");
 expect(connectExecution).not.toHaveBeenCalled();
});

it("rechecks the current installation when Chrome finishes linking while settings are open",async()=>{
 vi.mocked(browserAccountStatus).mockResolvedValue({linked:false});
 const screenState=render(<SiteContentSettings view="features" owner="1" browserLinked={false}/>);
 expect(await screen.findByRole("button",{name:"YouTube 설정"})).toBeEnabled();
 vi.mocked(browserAccountStatus).mockResolvedValue({linked:true,executor_id:executor});
 screenState.rerender(<SiteContentSettings view="features" owner="1" browserLinked/>);
 await waitFor(()=>expect(request).toHaveBeenCalledWith(expect.stringContaining("/amvp/configs?executor_id="+executor),"GET",undefined,expect.anything()));
 expect(connectExecution).not.toHaveBeenCalled();
});

it("rechecks a stale capability error when returning to the same Chrome", async () => {
 const original = vi.mocked(request).getMockImplementation()!;
 let ready = false;
 vi.mocked(request).mockImplementation(async (...args) => {
  if (args[0].startsWith("/amvp/configs?") && !ready) throw new ApiError("CAPABILITY_NOT_VERIFIED",503);
  return original(...args);
 });
 render(<AdditionalSettings installations={installations} contentView="keywords" currentExecutor={executor} autoSaveContent/>);
 expect(await screen.findByRole("alert")).toHaveTextContent("CAPABILITY_NOT_VERIFIED");
 ready = true;
 fireEvent(window,new Event("focus"));
 await screen.findByText("game");
 expect(screen.queryByRole("alert")).not.toBeInTheDocument();
 expect(vi.mocked(request).mock.calls.some(call=>call[1]==="PUT")).toBe(false);
});


it("keeps a return-to-tab refresh until a pending content capability read finishes", async () => {
 const original = vi.mocked(request).getMockImplementation()!;
 let failFirst: ((error: unknown) => void) | undefined;
 vi.mocked(request).mockImplementation(async (...args) => {
  if (args[0].startsWith("/amvp/configs?") && !failFirst) {
   return new Promise((_resolve, reject) => { failFirst = reject; });
  }
  return original(...args);
 });
 vi.mocked(wakeContentSettings).mockResolvedValueOnce(false);
 render(<AdditionalSettings installations={installations} contentView="keywords" currentExecutor={executor} autoSaveContent/>);
 await waitFor(() => expect(failFirst).toBeDefined());
 fireEvent(window,new Event("focus"));
 failFirst!(new ApiError("CAPABILITY_NOT_VERIFIED",503));
 expect(await screen.findByText("game",{}, {timeout:5000})).toBeInTheDocument();
 expect(screen.queryByRole("alert")).not.toBeInTheDocument();
 expect(vi.mocked(request).mock.calls.some(call=>call[1]==="PUT")).toBe(false);
});

it("keeps Instagram open when the initial editor is rebound to the connected installation",async()=>{
 const view=render(<AdditionalSettings installations={installations} contentView="features" autoSaveContent currentExecutor={null}/>);
 fireEvent.click(screen.getByRole("button",{name:"Instagram 설정"}));
 expect(screen.getByRole("switch",{name:"게시물 숨기기"})).toBeVisible();
 view.rerender(<AdditionalSettings installations={installations} contentView="features" autoSaveContent currentExecutor={executor}/>);
 await screen.findByText(/저장된 설정을 보고 있습니다/);
 const toggle=screen.getByRole("switch",{name:"게시물 숨기기"});
 expect(toggle).toBeVisible();
 fireEvent.click(toggle);
 await screen.findByText(/설정을 저장하고 다시 조회했습니다/);
 expect(toggle).toHaveAttribute("aria-checked","true");
 expect(saved.value.features.find(feature=>feature.feature_id==="IG-07")?.enabled).toBe(true);
});
