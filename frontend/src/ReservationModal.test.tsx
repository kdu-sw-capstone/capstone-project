import {render,screen,fireEvent,waitFor,within} from "@testing-library/react";
import {beforeEach,expect,it,vi} from "vitest";
import Settings from "./AdditionalSettings";import {request} from "./api";import type {ConfigRecord} from "./additionalConfigApi";
vi.mock("./api",async original=>({...await original<typeof import("./api")>(),request:vi.fn()}));
const executor="00000000-0000-4000-8000-000000000001";let stored:ConfigRecord|null=null;
beforeEach(()=>{stored=null;vi.mocked(request).mockReset().mockImplementation(async(path,method,body)=>{if(path.startsWith('/amvp/configs?'))return {items:stored?[stored]:[],next_cursor:null,has_more:false};if(method==='PUT'){const value=(body as {value:ConfigRecord['value']}).value;stored={config_id:path.split('/').at(-1)!,executor_id:executor,version:1,value:{...value,version:1},saved_state:'SAVED',runtime_apply_state:'PENDING',saved_runtime_revision:1,applied_runtime_revision:null,next_focus_revision:1,deleted_at:null,updated_at:'2026-11-18T00:00:00.000Z'};return stored;}if(stored&&path.endsWith(stored.config_id))return stored;throw Error(path);});});
async function open(){render(<Settings installations={[{executor_id:executor,client_version:'test'}]} scheduleView/>);fireEvent.change(screen.getByLabelText('설치 선택'),{target:{value:executor}});await waitFor(()=>expect(screen.getByRole('button',{name:'예약 추가'})).toBeEnabled());const trigger=screen.getByRole('button',{name:'예약 추가'});trigger.focus();fireEvent.click(trigger);return {dialog:screen.getByRole('dialog',{name:'예약 추가'}),trigger};}
it('keeps the list behind a modal, traps focus and restores a retained draft on close',async()=>{const {dialog,trigger}=await open();expect(document.querySelector('.reservation-context')).toHaveAttribute('inert');expect(document.querySelector('.reservation-context')).toHaveAttribute('aria-hidden','true');const close=within(dialog).getByRole('button',{name:'예약 닫기'});expect(close).toHaveFocus();fireEvent.change(screen.getByLabelText('묶음에 추가할 사이트'),{target:{value:'youtube.com'}});fireEvent.click(dialog);expect(dialog).toBeInTheDocument();fireEvent.keyDown(dialog,{key:'Tab',shiftKey:true});expect(dialog.contains(document.activeElement)).toBe(true);expect(close).not.toHaveFocus();fireEvent.keyDown(dialog,{key:'Tab'});expect(close).toHaveFocus();fireEvent.keyDown(dialog,{key:'Escape'});expect(screen.queryByRole('dialog')).not.toBeInTheDocument();expect(trigger).toHaveFocus();fireEvent.click(trigger);expect(screen.getByLabelText('묶음에 추가할 사이트')).toHaveValue('youtube.com');expect(vi.mocked(request).mock.calls.some(c=>c[1]==='PUT')).toBe(false);});
it("opens a new reservation while list confirmation is running and keeps it when the response arrives",async()=>{
 const transport=vi.mocked(request).getMockImplementation()!;
 let finish:()=>void=()=>{};
 vi.mocked(request).mockImplementation(async(...args)=>{
  if(args[0].startsWith("/amvp/configs?"))await new Promise<void>(resolve=>{finish=resolve;});
  return transport(...args);
 });
 render(<Settings installations={[{executor_id:executor,client_version:"test"}]} currentExecutor={executor} scheduleView/>);
 await screen.findByText("설정 확인 중");
 const trigger=screen.getByRole("button",{name:"예약 추가"});
 expect(trigger).toBeEnabled();
 fireEvent.click(trigger);
 const dialog=screen.getByRole("dialog",{name:"예약 추가"});
 expect(within(dialog).getByText("초안은 Chrome 연결이 확인되면 저장할 수 있습니다.")).toBeInTheDocument();
 finish();
 await waitFor(()=>expect(screen.queryByText("설정 확인 중")).not.toBeInTheDocument());
 expect(screen.getByRole("dialog",{name:"예약 추가"})).toBe(dialog);
 expect(vi.mocked(request).mock.calls.some(c=>c[1]==="PUT")).toBe(false);
});

it('footer submits the real form and returns to the refreshed list only after acknowledged readback',async()=>{await open();fireEvent.change(screen.getByLabelText('묶음에 추가할 사이트'),{target:{value:'youtube.com'}});fireEvent.click(screen.getByRole('button',{name:'사이트 추가'}));const save=screen.getByRole('button',{name:'예약 추가'});expect(save.closest('form')).toBeNull();expect((save as HTMLButtonElement).form).not.toBeNull();fireEvent.click(save);await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument());expect(within(screen.getByRole('table',{name:'등록한 예약'})).getByText('youtube.com')).toBeInTheDocument();expect(stored?.value.scope).toEqual({host:'youtube.com',include_subdomains:true});expect(vi.mocked(request).mock.calls.filter(c=>c[1]==='PUT')).toHaveLength(1);expect(vi.mocked(request).mock.calls.every(c=>c[0].startsWith('/amvp/configs'))).toBe(true);});

it('does not dismiss or retry an unconfirmed save through Escape or the close control',async()=>{const {dialog}=await open();fireEvent.change(screen.getByLabelText('묶음에 추가할 사이트'),{target:{value:'youtube.com'}});const original=vi.mocked(request).getMockImplementation()!;vi.mocked(request).mockImplementation(async(...args)=>{if(args[1]==='PUT')throw Error('synthetic response loss');return original(...args);});fireEvent.click(screen.getByRole('button',{name:'예약 추가'}));await within(dialog).findByRole('alert');expect(screen.getByRole('button',{name:'예약 닫기'})).toBeDisabled();fireEvent.keyDown(dialog,{key:'Escape'});expect(dialog).toBeInTheDocument();expect(screen.getByRole('button',{name:'같은 저장 요청 결과 다시 확인'})).toBeEnabled();expect(vi.mocked(request).mock.calls.filter(c=>c[1]==='PUT')).toHaveLength(1);});
