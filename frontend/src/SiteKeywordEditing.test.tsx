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
 const result=render(<AdditionalSettings installations={installations} currentExecutor={executor} contentView={view}/>);
 await screen.findByText("설정 저장",{selector:"button"});return result;
}
it("edits a chip in place and preserves order, save CAS, readback and reentry",async()=>{
 await open();fireEvent.click(screen.getByLabelText("game 키워드 수정"));
 const input=screen.getByRole("textbox",{name:"키워드 수정"});expect(input).toHaveValue("game");expect(input).toHaveFocus();
 fireEvent.change(input,{target:{value:" study "}});fireEvent.click(screen.getByRole("button",{name:"수정 완료"}));
 expect(screen.getByLabelText("study 키워드 수정")).toBeInTheDocument();expect(saved.value.keyword.terms).toEqual(["game"]);
 fireEvent.click(screen.getByRole("button",{name:"설정 저장"}));await screen.findByText(/설정을 저장하고 다시 조회했습니다/);
 expect(saved.value.keyword.terms).toEqual(["study"]);const write=vi.mocked(request).mock.calls.find(c=>c[1]==="PUT")!;expect(write[3]).toMatchObject({version:4});expect(saved.value.features).toEqual(record().value.features);expect(saved.value.adult).toEqual(record().value.adult);
 fireEvent.click(screen.getByLabelText("study 키워드 수정"));expect(screen.getByRole("textbox",{name:"키워드 수정"})).toHaveValue("study");
});
it("cancels only the chip input and blocks global save until that edit is resolved",async()=>{
 await open();fireEvent.click(screen.getByLabelText("game 키워드 수정"));fireEvent.change(screen.getByRole("textbox",{name:"키워드 수정"}),{target:{value:"unconfirmed"}});
 fireEvent.click(screen.getByRole("button",{name:"설정 저장"}));expect(vi.mocked(request).mock.calls.some(c=>c[1]==="PUT")).toBe(false);
 fireEvent.click(screen.getByRole("button",{name:"수정 취소"}));await waitFor(()=>expect(screen.getByLabelText("game 키워드 수정")).toHaveFocus());expect(screen.getByRole("textbox",{name:"키워드 등록"})).toHaveValue("");expect(screen.queryByLabelText("unconfirmed 키워드 수정")).not.toBeInTheDocument();
});
it("keeps duplicate and invalid edit input without losing the original or other drafts",async()=>{
 await open();fireEvent.change(screen.getByLabelText("키워드 등록"),{target:{value:"study"}});fireEvent.click(screen.getByRole("button",{name:"추가"}));fireEvent.click(screen.getByLabelText("study 키워드 수정"));
 fireEvent.change(screen.getByRole("textbox",{name:"키워드 수정"}),{target:{value:" ＧＡＭＥ "}});fireEvent.click(screen.getByRole("button",{name:"수정 완료"}));expect(await screen.findByRole("alert")).toHaveTextContent("이미 등록한 키워드입니다.");expect(screen.getByRole("textbox",{name:"키워드 수정"})).toHaveValue(" ＧＡＭＥ ");expect(screen.getByLabelText("study 키워드 수정")).toBeInTheDocument();
 fireEvent.change(screen.getByRole("textbox",{name:"키워드 수정"}),{target:{value:"x".repeat(81)}});fireEvent.click(screen.getByRole("button",{name:"수정 완료"}));expect(await screen.findByRole("alert")).toHaveTextContent("1~80자");expect(screen.getByRole("textbox",{name:"키워드 수정"})).toHaveValue("x".repeat(81));expect(saved.value.keyword.terms).toEqual(["game"]);
});
it("keeps pending save identity and edited chips after official readback fails",async()=>{
 await open();fireEvent.click(screen.getByLabelText("game 키워드 수정"));fireEvent.change(screen.getByRole("textbox",{name:"키워드 수정"}),{target:{value:"study"}});fireEvent.click(screen.getByRole("button",{name:"수정 완료"}));
 const original=vi.mocked(request).getMockImplementation()!;let fail=true;vi.mocked(request).mockImplementation(async(...args)=>{if(args[0]===`/amvp/configs/${id}`&&args[1]!=="PUT"&&fail){fail=false;throw Error("readback unavailable");}return original(...args);});
 fireEvent.click(screen.getByRole("button",{name:"설정 저장"}));await screen.findByRole("alert");expect(screen.getByLabelText("study 키워드 수정")).toBeInTheDocument();fireEvent.click(screen.getByRole("button",{name:"같은 저장 요청 결과 다시 확인"}));await screen.findByText(/설정을 저장하고 다시 조회했습니다/);const writes=vi.mocked(request).mock.calls.filter(c=>c[1]==="PUT");expect(writes).toHaveLength(2);expect(writes[0][3]?.key).toBe(writes[1][3]?.key);
});
it("keeps the right edit target after deleting a preceding chip from a full list",async()=>{
 saved={...record(),value:{...record().value,keyword:{...record().value.keyword,terms:Array.from({length:200},(_,i)=>"term-"+i)}}};
 await open();fireEvent.click(screen.getByLabelText("term-1 키워드 수정"));fireEvent.click(screen.getByLabelText("term-0 키워드 삭제"));fireEvent.change(screen.getByLabelText("키워드 수정",{selector:"input"}),{target:{value:"replacement"}});fireEvent.click(screen.getByText("수정 완료",{selector:"button"}));expect(screen.getByLabelText("replacement 키워드 수정")).toBeInTheDocument();expect(screen.queryByLabelText("term-1 키워드 수정")).not.toBeInTheDocument();expect(screen.getByLabelText("term-2 키워드 수정")).toBeInTheDocument();
 fireEvent.click(screen.getByText("설정 저장",{selector:"button"}));await screen.findByText(/설정을 저장하고 다시 조회했습니다/);expect(saved.value.keyword.terms).toHaveLength(199);expect(saved.value.keyword.terms.slice(0,2)).toEqual(["replacement","term-2"]);
},15000);

it("allows a valid in-place replacement at the full 200 keyword limit",async()=>{
 saved={...record(),value:{...record().value,keyword:{...record().value.keyword,terms:Array.from({length:200},(_,i)=>"term-"+i)}}};
 await open();fireEvent.click(screen.getByLabelText("term-199 키워드 수정"));fireEvent.change(screen.getByLabelText("키워드 수정",{selector:"input"}),{target:{value:"replacement"}});fireEvent.click(screen.getByText("수정 완료",{selector:"button"}));expect(screen.queryByRole("alert")).not.toBeInTheDocument();
 fireEvent.click(screen.getByText("설정 저장",{selector:"button"}));await screen.findByText(/설정을 저장하고 다시 조회했습니다/);expect(saved.value.keyword.terms).toHaveLength(200);expect(saved.value.keyword.terms[0]).toBe("term-0");expect(saved.value.keyword.terms[199]).toBe("replacement");
},15000);

it("blocks unresolved keyword edits across content tabs and restores both edit and global cancel",async()=>{
 const result=await open();fireEvent.click(screen.getByLabelText("game 키워드 수정"));fireEvent.change(screen.getByRole("textbox",{name:"키워드 수정"}),{target:{value:"replacement"}});
 result.rerender(<AdditionalSettings installations={installations} currentExecutor={executor} contentView="adult"/>);expect(screen.getByRole("button",{name:"설정 저장",hidden:true})).toBeDisabled();fireEvent.submit(screen.getByRole("button",{name:"설정 저장",hidden:true}).closest("form")!);expect(vi.mocked(request).mock.calls.some(c=>c[1]==="PUT")).toBe(false);expect(screen.getByText(/키워드 탭에서 수정을 완료/)).toBeInTheDocument();
 result.rerender(<AdditionalSettings installations={installations} currentExecutor={executor} contentView="features"/>);expect(screen.getByRole("button",{name:"변경사항 저장",hidden:true})).toBeDisabled();result.rerender(<AdditionalSettings installations={installations} currentExecutor={executor} contentView="keywords"/>);expect(screen.getByRole("textbox",{name:"키워드 수정"})).toHaveValue("replacement");fireEvent.click(screen.getByRole("button",{name:"수정 완료"}));expect(screen.getByRole("button",{name:"설정 저장"})).toBeEnabled();
 fireEvent.click(screen.getByLabelText("replacement 키워드 수정"));fireEvent.change(screen.getByRole("textbox",{name:"키워드 수정"}),{target:{value:"not-applied"}});result.rerender(<AdditionalSettings installations={installations} currentExecutor={executor} contentView="adult"/>);fireEvent.click(screen.getByRole("button",{name:"취소",hidden:true}));expect(screen.getByRole("button",{name:"설정 저장",hidden:true})).toBeEnabled();result.rerender(<AdditionalSettings installations={installations} currentExecutor={executor} contentView="keywords"/>);expect(screen.getByLabelText("game 키워드 수정")).toBeInTheDocument();expect(screen.getByRole("textbox",{name:"키워드 등록"})).toHaveValue("");
});
