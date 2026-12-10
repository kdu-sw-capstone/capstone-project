import {waitFor,render,screen,fireEvent,cleanup,act} from "@testing-library/react";
import {afterEach,it,expect,vi} from "vitest";
import {createRef} from "react";
import CadenceSettingsSummary,{type CadenceStartSettings} from "./CadenceSettingsSummary";
import {configWrite,listConfigs,type ConfigRecord} from "./additionalConfigApi";
import {cadenceDraftKey,cadenceDraftResetKey,confirmCadenceDraftReset} from "./cadenceDraftReset";
vi.mock("./additionalConfigApi",()=>({listConfigs:vi.fn(),configWrite:vi.fn()}));
afterEach(()=>{cleanup();localStorage.clear();vi.mocked(listConfigs).mockReset();});
it("shows saved cycles separately from actual execution and opens existing settings",async()=>{
 const settings=vi.fn(),executor=crypto.randomUUID();const row:ConfigRecord={executor_id:executor,config_id:crypto.randomUUID(),version:2,deleted_at:null,saved_state:"SAVED",runtime_apply_state:"PENDING",saved_runtime_revision:2,applied_runtime_revision:null,next_focus_revision:2,updated_at:"2026-10-30T00:00:00.000Z",value:{kind:"CADENCE",enabled:true,focus_minutes:25,rest_minutes:5,cycles:3,auto_start_next:false,rest_clock:"ELAPSED_WALL_CLOCK",missed_focus:"WAIT_USER",deadline_at:null}};vi.mocked(listConfigs).mockResolvedValue([row]);
 render(<CadenceSettingsSummary executor={executor} settings={settings} managed={false}/>);await screen.findByText(/집중 25분 · 휴식 5분 · 3주기/);expect(screen.getByText(/저장된 반복 종료 기한\(UTC\): 없음/)).toBeInTheDocument();expect(screen.getByText(/Core CADENCE 연결 대기/)).toBeInTheDocument();fireEvent.click(screen.getByRole("button",{name:"반복 설정 확인·수정"}));expect(settings).toHaveBeenCalledOnce();expect(screen.queryByText(/실제 적용 확인/)).not.toBeInTheDocument();
});
it("keeps frozen execution distinct when its current setting was deleted",async()=>{vi.mocked(listConfigs).mockResolvedValue([]);render(<CadenceSettingsSummary executor={crypto.randomUUID()} settings={()=>{}} managed/>);await screen.findByText("저장된 반복 설정이 없습니다.");expect(screen.getByText(/최초 값으로 고정/)).toBeInTheDocument();});

it("compact fields show saved cycles and rest with automatic continuation",async()=>{
 const executor=crypto.randomUUID(),settings=vi.fn();vi.mocked(listConfigs).mockResolvedValue([{executor_id:executor,config_id:crypto.randomUUID(),version:2,deleted_at:null,saved_state:"SAVED",runtime_apply_state:"PENDING",saved_runtime_revision:2,applied_runtime_revision:null,next_focus_revision:2,updated_at:"2026-10-30T00:00:00.000Z",value:{kind:"CADENCE",enabled:true,focus_minutes:25,rest_minutes:5,cycles:3,auto_start_next:false}}]);
 render(<CadenceSettingsSummary executor={executor} settings={settings} managed={false} compact/>);
 await waitFor(()=>expect(screen.getByLabelText("총 집중 횟수 (회)")).toHaveValue(3));
 expect(screen.getByLabelText("세션 사이 휴식 (분)")).toHaveValue(5);
 expect(screen.getByText("휴식이 끝나면 다음 집중이 자동으로 시작됩니다.")).toBeVisible();
 expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
 expect(listConfigs).toHaveBeenCalledTimes(1);
});
it("compact absent setting shows the default rest and cycles",async()=>{
 vi.mocked(listConfigs).mockResolvedValue([]);render(<CadenceSettingsSummary executor={crypto.randomUUID()} settings={()=>{}} managed={false} compact/>);
 await waitFor(()=>expect(screen.getByLabelText("총 집중 횟수 (회)")).toBeEnabled());
 expect(screen.queryByRole("button",{name:"타이머 설정 저장"})).not.toBeInTheDocument();
 expect(screen.getByLabelText("총 집중 횟수 (회)")).toHaveValue(2);
 expect(screen.getByLabelText("세션 사이 휴식 (분)")).toHaveValue(5);
});

it("restores drafts only for the same account and installation",async()=>{
 const owner=crypto.randomUUID(),executor=crypto.randomUUID();
 const props={settings:()=>{},managed:false,compact:true,repeatMode:"coordinated" as const};
 const rest=()=>screen.getByLabelText("세션 사이 휴식 (분)");
 const cycles=()=>screen.getByLabelText("총 집중 횟수 (회)");
 vi.mocked(listConfigs).mockResolvedValue([]);
 const view=render(<CadenceSettingsSummary {...props} owner={owner} executor={executor}/>);
 await waitFor(()=>expect(rest()).toBeEnabled());
 fireEvent.change(rest(),{target:{value:"7"}});
 fireEvent.change(cycles(),{target:{value:"5"}});
 view.rerender(<CadenceSettingsSummary {...props} owner="different-owner" executor={executor}/>);
 await waitFor(()=>expect(rest()).toBeEnabled());
 expect(rest()).toHaveValue(5);
 expect(cycles()).toHaveValue(2);
 view.rerender(<CadenceSettingsSummary {...props} owner={owner} executor={crypto.randomUUID()}/>);
 await waitFor(()=>expect(rest()).toBeEnabled());
 expect(rest()).toHaveValue(5);
 expect(cycles()).toHaveValue(2);
 view.rerender(<CadenceSettingsSummary {...props} owner={owner} executor={executor}/>);
 await waitFor(()=>expect(rest()).toBeEnabled());
 expect(rest()).toHaveValue(7);
 expect(cycles()).toHaveValue(5);
});

it("drops a draft when a confirmed deletion happened while the empty Focus workspace was hidden",async()=>{
 const owner=crypto.randomUUID(),executor=crypto.randomUUID();
 const props={owner,executor,settings:()=>{},managed:false,compact:true,repeatMode:"coordinated" as const};
 const rest=()=>screen.getByLabelText("세션 사이 휴식 (분)");
 const cycles=()=>screen.getByLabelText("총 집중 횟수 (회)");
 vi.mocked(listConfigs).mockResolvedValue([]);
 const view=render(<CadenceSettingsSummary {...props}/>);
 await waitFor(()=>expect(rest()).toBeEnabled());
 fireEvent.change(rest(),{target:{value:"8"}});
 fireEvent.change(cycles(),{target:{value:"4"}});
 view.rerender(<CadenceSettingsSummary {...props} visible={false}/>);
 confirmCadenceDraftReset(owner,executor);
 view.rerender(<CadenceSettingsSummary {...props}/>);
 await waitFor(()=>expect(rest()).toHaveValue(5));
 expect(cycles()).toHaveValue(2);
 view.unmount();
 render(<CadenceSettingsSummary {...props}/>);
 await waitFor(()=>expect(rest()).toBeEnabled());
 expect(rest()).toHaveValue(5);
 expect(cycles()).toHaveValue(2);
});

it("prevents a stale coordinated editor from persisting or starting after deletion",async()=>{
 const owner=crypto.randomUUID(),executor=crypto.randomUUID(),startSettingsRef=createRef<CadenceStartSettings>();
 const props={owner,executor,settings:()=>{},managed:false,compact:true,repeatMode:"coordinated" as const,startSettingsRef};
 const storageKey="focurve.timer.repeat-draft:"+JSON.stringify([owner,executor]);
 vi.mocked(listConfigs).mockResolvedValue([]);
 render(<CadenceSettingsSummary {...props}/>);
 const rest=()=>screen.getByLabelText("세션 사이 휴식 (분)");
 await waitFor(()=>expect(rest()).toBeEnabled());
 fireEvent.change(rest(),{target:{value:"8"}});
 const draft=localStorage.getItem(storageKey);
 expect(draft).not.toBeNull();
 confirmCadenceDraftReset(owner,executor);
 fireEvent.change(rest(),{target:{value:"9"}});
 expect(localStorage.getItem(storageKey)).toBe(draft);
 await act(async()=>{await expect(startSettingsRef.current?.saveForStart(executor,true,false,new FormData())).rejects.toThrow("타이머 설정이 삭제됐습니다");});
 expect(configWrite).not.toHaveBeenCalled();
 await waitFor(()=>expect(rest()).toHaveValue(5));
});

it("maintains independent basic preferences through a coordinated draft reset",async()=>{
 const owner=crypto.randomUUID(),executor=crypto.randomUUID();
 const props={owner,executor,settings:()=>{},managed:false,compact:true,repeatMode:"basic" as const};
 vi.mocked(listConfigs).mockResolvedValue([]);
 const view=render(<CadenceSettingsSummary {...props}/>);
 const rest=()=>screen.getByLabelText("세션 사이 휴식 (분)");
 await waitFor(()=>expect(rest()).toBeEnabled());
 fireEvent.change(rest(),{target:{value:"8"}});
 confirmCadenceDraftReset(owner,executor);
 view.unmount();
 render(<CadenceSettingsSummary {...props}/>);
 await waitFor(()=>expect(rest()).toBeEnabled());
 expect(rest()).toHaveValue(8);
});

it("clears the retained draft even if writing the reset marker exhausts browser storage",async()=>{
 const owner=crypto.randomUUID(),executor=crypto.randomUUID();
 const props={owner,executor,settings:()=>{},managed:false,compact:true,repeatMode:"coordinated" as const};
 vi.mocked(listConfigs).mockResolvedValue([]);
 const view=render(<CadenceSettingsSummary {...props}/>);
 const rest=()=>screen.getByLabelText("세션 사이 휴식 (분)");
 await waitFor(()=>expect(rest()).toBeEnabled());
 fireEvent.change(rest(),{target:{value:"8"}});
 view.rerender(<CadenceSettingsSummary {...props} visible={false}/>);
 const write=Storage.prototype.setItem;
 const blocked=vi.spyOn(Storage.prototype,"setItem").mockImplementation(function(this:Storage,key,value){
  if(key===cadenceDraftResetKey(owner,executor))throw new DOMException("Storage quota exhausted","QuotaExceededError");
  return write.call(this,key,value);
 });
 try{confirmCadenceDraftReset(owner,executor);}finally{blocked.mockRestore();}
 expect(localStorage.getItem(cadenceDraftKey(owner,executor))).toBeNull();
 view.rerender(<CadenceSettingsSummary {...props}/>);
 await waitFor(()=>expect(rest()).toHaveValue(5));
});
