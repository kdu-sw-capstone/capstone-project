import type {ConfigRecord} from "./additionalConfigApi";
import {render,screen,fireEvent,cleanup} from '@testing-library/react';import {afterEach,it,expect,vi} from 'vitest';import Editor,{newBlockWindow} from './SiteReservationEditor';afterEach(cleanup);const value={kind:'SITE_TIME' as const,scope:{host:'example.org',include_subdomains:true},enabled:true,daily_limit_ms:null,windows:[newBlockWindow()]};
it('keeps multi-site set as preview and never sends single-host save',()=>{const save=vi.fn(),change=vi.fn();render(<Editor value={value} rows={[]} id="p" creating busy={false} loaded blocked={false} pending={false} change={change} save={save} close={()=>{}} conflict={null} openExisting={()=>{}}/>);expect(screen.queryByLabelText('예약 이름')).not.toBeInTheDocument();fireEvent.change(screen.getByLabelText('묶음에 추가할 사이트'),{target:{value:'https://github.com/'}});fireEvent.click(screen.getByRole('button',{name:'사이트 추가'}));expect(screen.getAllByText('github.com').length).toBeGreaterThan(0);expect(screen.queryByRole('button',{name:'예약 저장'})).toBeNull();fireEvent.click(screen.getByRole('button',{name:'예약 추가'}));expect(screen.getByText(/미리보기를 확인했습니다/)).toHaveTextContent('실제 차단은 적용하지');expect(save).not.toHaveBeenCalled();expect(change).not.toHaveBeenCalled();fireEvent.submit(document.querySelector('form')!);expect(save).not.toHaveBeenCalled();});
it('rejects invalid added host and preserves legacy save when no set is entered',()=>{const save=vi.fn();render(<Editor value={value} rows={[]} id="p" creating busy={false} loaded blocked={false} pending={false} change={()=>{}} save={save} close={()=>{}} conflict={null} openExisting={()=>{}}/>);fireEvent.change(screen.getByLabelText('묶음에 추가할 사이트'),{target:{value:'not a host'}});fireEvent.click(screen.getByRole('button',{name:'사이트 추가'}));expect(screen.getByRole('alert')).toHaveTextContent('사이트 도메인을 확인');expect(save).not.toHaveBeenCalled();fireEvent.change(screen.getByLabelText('묶음에 추가할 사이트'),{target:{value:''}});fireEvent.click(screen.getByRole('button',{name:'예약 저장'}));expect(save).toHaveBeenCalledOnce();});
it("edits all member chips in the same use-time form and applies the saved calendar to new members",()=>{
 const config:ConfigRecord={
  config_id:"source",executor_id:"browser",version:1,value:{
   kind:"SITE_TIME",scope:{host:"a.example",include_subdomains:true},enabled:true,windows:[],
   daily_limit_ms:4_500_000,quota_lock:{duration_ms:90*60000,repeat:true},
   quota_schedule:{weekdays:[2,4],start_local:"19:00",end_local:"21:00",end_day_offset:0,
    timezone:"Asia/Seoul",start_date:"2026-12-01",end_date:"2026-12-10"},
  },saved_state:"SAVED",runtime_apply_state:"PENDING",saved_runtime_revision:1,
  applied_runtime_revision:null,next_focus_revision:1,deleted_at:null,updated_at:"2026-12-01T00:00:00Z",
 };
 const second={...config,config_id:"second",value:{...config.value,scope:{host:"b.example",include_subdomains:true}}};
 const saveQuotas=vi.fn(),save=vi.fn(),change=vi.fn();
 render(<Editor modal persistMetadata value={config.value} quotaMembers={[config,second]} rows={[config,second]}
  id={config.config_id} creating={false} busy={false} loaded blocked={false} pending={false}
  change={change} save={save} saveQuotas={saveQuotas} close={vi.fn()} conflict={null} openExisting={vi.fn()}/>);
 expect(screen.getByRole("tab",{name:"사용시간 제한"})).toHaveAttribute("aria-selected","true");
 const otherTab=screen.getByRole("tab",{name:"시간대 제한"});
 expect(otherTab).toBeDisabled();
 fireEvent.keyDown(screen.getByRole("tab",{name:"사용시간 제한"}),{key:"End"});
 expect(otherTab).toHaveAttribute("aria-selected","false");
 expect(screen.getByLabelText("사용 가능 시간 · 시간")).toHaveValue("1");
 expect(screen.getByLabelText("사용 가능 시간 · 분")).toHaveValue("15");
 expect(screen.getByLabelText("잠금 시간 · 시간")).toHaveValue("1");
 expect(screen.getByLabelText("잠금 시간 · 분")).toHaveValue("30");
 expect(screen.getByLabelText("반복 잠금")).toBeChecked();
 const submit=screen.getByRole("button",{name:"예약 저장"});
 expect(submit).toBeDisabled();
 fireEvent.click(screen.getByRole("button",{name:"a.example 묶음에서 제외"}));
 fireEvent.click(screen.getByRole("button",{name:"b.example 묶음에서 제외"}));
 expect(submit).toBeDisabled();
 const field=screen.getByLabelText("묶음에 추가할 사이트");
 fireEvent.change(field,{target:{value:"c.example"}});
 fireEvent.click(screen.getByRole("button",{name:"사이트 추가"}));
 fireEvent.click(submit);
 expect(saveQuotas).toHaveBeenCalledWith(["c.example"],4_500_000,{duration_ms:90*60000,repeat:true},{
  weekdays:[2,4],start_date:"2026-12-01",end_date:"2026-12-10",
 });
 expect(save).not.toHaveBeenCalled();
 expect(change).not.toHaveBeenCalled();
});
