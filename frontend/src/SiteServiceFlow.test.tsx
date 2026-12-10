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
 let featureNavigation=0;
 const settings=()=> <AdditionalSettings installations={installations} currentExecutor={executor} contentView={view} featureNavigation={featureNavigation}/>;
 const ui=render(settings());
 await screen.findByRole("heading",{name:"콘텐츠 제한 편집"});
 return {reopenFeatures:()=>{featureNavigation+=1;ui.rerender(settings());}};
}
it("separates service identity from description and enters the exact service settings",async()=>{
 await open("features");
 const button=screen.getByRole("button",{name:"YouTube 설정"});
 expect(within(button).getByText("youtube.com",{exact:true})).toBeInTheDocument();
 expect(within(button).getByText("Shorts · 추천 콘텐츠 · 댓글 · 자동재생",{exact:true})).toBeInTheDocument();
 fireEvent.click(button);expect(screen.getAllByRole("switch")).toHaveLength(10);
 expect(screen.getByRole("heading",{name:"YouTube"})).toBeInTheDocument();
 expect(screen.queryByRole("button",{name:"서비스 목록"})).not.toBeInTheDocument();
});
it("preserves all feature drafts across service return, cancel, save readback and reentry",async()=>{
 const {reopenFeatures}=await open("features");fireEvent.click(screen.getByRole("button",{name:/YouTube/}));
 fireEvent.click(screen.getByRole("switch",{name:"Shorts 숨기기"}));reopenFeatures();
 fireEvent.click(screen.getByRole("button",{name:/Instagram/}));expect(screen.getAllByRole("switch")).toHaveLength(7);
 fireEvent.click(screen.getByRole("switch",{name:"Reels 숨기기"}));reopenFeatures();
 fireEvent.click(screen.getByRole("button",{name:/YouTube/}));expect(screen.getByRole("switch",{name:"Shorts 숨기기"})).toHaveAttribute("aria-checked","true");
 fireEvent.click(screen.getByRole("button",{name:"취소"}));fireEvent.click(screen.getByRole("button",{name:/YouTube/}));expect(screen.getByRole("switch",{name:"Shorts 숨기기"})).toHaveAttribute("aria-checked","false");
 fireEvent.click(screen.getByRole("switch",{name:"Shorts 숨기기"}));fireEvent.click(screen.getByRole("button",{name:"변경사항 저장"}));await screen.findByText(/설정을 저장하고 다시 조회했습니다/);
 reopenFeatures();fireEvent.click(screen.getByRole("button",{name:/YouTube/}));expect(screen.getByRole("switch",{name:"Shorts 숨기기"})).toHaveAttribute("aria-checked","true");
 const write=vi.mocked(request).mock.calls.find(c=>c[1]==="PUT")!;expect(write[3]).toMatchObject({version:4});expect(saved.value.features).toHaveLength(17);expect(saved.value.keyword).toEqual(record().value.keyword);expect(saved.value.features.find(f=>f.feature_id==="IG-02")?.enabled).toBe(false);
 expect(vi.mocked(request).mock.calls.filter(c=>c[0]===`/amvp/configs/${id}`).map(c=>c[1]??"GET")).toEqual(["PUT","GET"]);
});

it("returns to service selection and keeps the draft when features navigation changes", () => {
 const ui = render(<AdditionalSettings installations={[]} contentView="features" featureNavigation={0}/>);
 for (const [index, service] of ["YouTube 설정", "Instagram 설정"].entries()) {
  const serviceButton = () => screen.getByRole("button", {name: service});
  fireEvent.click(serviceButton());
  const firstSwitch = () => screen.getAllByRole("switch")[0];
  fireEvent.click(firstSwitch());
  expect(firstSwitch()).toBeChecked();
  ui.rerender(<AdditionalSettings installations={[]} contentView="features" featureNavigation={index * 2 + 1}/>);
  expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  fireEvent.click(serviceButton());
  expect(firstSwitch()).toBeChecked();
  ui.rerender(<AdditionalSettings installations={[]} contentView="features" featureNavigation={index * 2 + 2}/>);
 }
});
