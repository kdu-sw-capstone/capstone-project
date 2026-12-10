import {act,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {beforeEach,expect,it,vi} from "vitest";
import SessionNote from "./SessionNote";
import {request,ApiError} from "./api";
vi.mock("./api",async original=>({...await original<typeof import("./api")>(),request:vi.fn()}));
const id="00000000-0000-4000-8000-000000000001",input=()=>screen.getByLabelText("세션 메모 · 선택");
const view=()=>render(<section className="focus-inline-note"><header className="focus-inline-note-heading"><h4>집중 메모</h4><button>닫기</button></header><SessionNote sessionId={id} presentation="focus-inline"/></section>);
beforeEach(()=>{vi.mocked(request).mockReset();});
it("keeps an unstarted draft local with an explicit disabled save and reason",()=>{const onDraft=vi.fn();render(<SessionNote presentation="focus-inline" draft="😀" onDraft={onDraft}/>);expect(screen.getByText("1 / 2000")).toBeInTheDocument();expect(screen.getByText("집중 시작 후 저장할 수 있습니다. 입력은 유지됩니다.")).toBeInTheDocument();expect(screen.getByRole("button",{name:"메모 저장"})).toBeDisabled();fireEvent.click(screen.getByRole("button",{name:"메모 저장"}));fireEvent.change(input(),{target:{value:"local draft"}});expect(onDraft).toHaveBeenCalledWith("local draft");expect(vi.mocked(request)).not.toHaveBeenCalled();});
it("identifies an empty loaded note without inventing persisted content",async()=>{vi.mocked(request).mockResolvedValue({text:"",version:0});view();await waitFor(()=>expect(screen.getByRole("button",{name:"메모 저장"})).toBeEnabled());expect(screen.getByText("이 세션에 저장된 메모")).toBeInTheDocument();expect(screen.getByText("0 / 2000")).toBeInTheDocument();fireEvent.change(input(),{target:{value:"new draft"}});expect(screen.getByText("저장하지 않은 메모")).toBeInTheDocument();expect(vi.mocked(request).mock.calls.filter(c=>c[1]==="PUT")).toHaveLength(0);});
it("keeps current read failure visible and save disabled",async()=>{vi.mocked(request).mockRejectedValue(new ApiError("UNAVAILABLE",503));view();await screen.findByRole("alert");expect(screen.getByText("메모 조회 확인 필요")).toBeInTheDocument();expect(screen.getByRole("button",{name:"메모 저장"})).toBeDisabled();expect(screen.getByRole("button",{name:"메모 다시 확인"})).toBeEnabled();expect(vi.mocked(request).mock.calls.filter(c=>c[1]==="PUT")).toHaveLength(0);});

it("saves a pre-start draft locally and attaches it to the session when one is created",async()=>{
 const saveDraft=vi.fn(),onSaved=vi.fn();
 const page=render(<SessionNote presentation="focus-inline" saveDraft={saveDraft}/>);
 fireEvent.change(input(),{target:{value:"next session note"}});
 fireEvent.click(screen.getByRole("button",{name:"메모 저장"}));
 await screen.findByText(/초안을 저장했습니다/);
 expect(saveDraft).toHaveBeenCalledWith("next session note");
 expect(request).not.toHaveBeenCalled();
 vi.mocked(request).mockImplementation(async(_path,method)=>method==="PUT"?{text:"next session note",version:1}:{text:"",version:0});
 page.rerender(<SessionNote sessionId={id} presentation="focus-inline" initialSavedDraft="next session note" onSaved={onSaved}/>);
 await screen.findByText("메모를 저장했습니다.");
 expect(request).toHaveBeenCalledWith("/sessions/"+id+"/note","PUT",{text:"next session note"},{version:0});
 expect(onSaved).toHaveBeenCalledTimes(1);
});
