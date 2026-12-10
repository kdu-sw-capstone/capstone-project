import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import RecordSessions,{sessionEndLabel} from './RecordSessions';
import {request} from './api';
vi.mock('./api',async()=>({...await vi.importActual<typeof import('./api')>('./api'),request:vi.fn()}));
const dialogPrototype=HTMLDialogElement.prototype;
const dialogMethods={showModal:Object.getOwnPropertyDescriptor(dialogPrototype,'showModal'),close:Object.getOwnPropertyDescriptor(dialogPrototype,'close')};
afterEach(()=>{
 cleanup();
 for(const name of ['showModal','close'] as const){
  const descriptor=dialogMethods[name];
  if(descriptor)Object.defineProperty(dialogPrototype,name,descriptor);
  else Reflect.deleteProperty(dialogPrototype,name);
 }
});
function supportDialog(){
 Object.defineProperty(dialogPrototype,'showModal',{configurable:true,value:function(this:HTMLDialogElement){this.open=true;}});
 Object.defineProperty(dialogPrototype,'close',{configurable:true,value:function(this:HTMLDialogElement){this.open=false;}});
}
it('keeps session quantities, hides empty goal/normal status columns and opens existing note by accessible icon',async()=>{supportDialog();vi.mocked(request).mockImplementation(async p=>p.includes('/note')?{text:p==='/sessions/s/note'?'기존 메모':'다른 세션 메모',version:1}:{items:[{session_id:'s',execution_status:'ENDED',record_status:'COMPLETE',active_duration_ms:120000,started_at:'2026-11-18T00:00:00Z',end_reason:'USER_END'}],next_cursor:null});render(<RecordSessions owner="A" range={{from:'2026-11-18',to:'2026-11-18'}} embedded/>);await screen.findByText('직접 종료');expect(screen.getAllByRole('columnheader').map(e=>e.textContent)).toEqual(['시작–종료','집중 시간','종료 사유','메모']);expect(screen.queryByText('수집 완료')).toBeNull();expect(screen.getByText('2분')).toBeInTheDocument();const icon=screen.getByRole('button',{name:'메모 확인'});expect(icon.querySelector('svg')).not.toBeNull();expect(icon.textContent).toBe('');fireEvent.click(icon);await screen.findByText('기존 메모');expect(vi.mocked(request).mock.calls.filter(([path])=>path.endsWith('/note')).map(([path,method])=>[path,method])).toEqual([['/sessions/s/note','GET']]);});
it('does not claim unsupported USER or unknown reasons as normal/manual success',()=>{expect(sessionEndLabel('USER_END')).toBe('직접 종료');expect(sessionEndLabel('TIME_LIMIT')).toBe('자동 종료');expect(sessionEndLabel('MANUAL')).toBe('직접 종료');expect(sessionEndLabel('EXPIRED')).toBe('자동 종료');expect(sessionEndLabel('USER')).toBe('종료 사유 미확인');expect(sessionEndLabel('OTHER')).toBe('종료 사유 미확인');});
it('keeps incomplete record warning next to the end reason',async()=>{vi.mocked(request).mockResolvedValue({items:[{session_id:'s',execution_status:'ENDED',record_status:'PARTIAL',active_duration_ms:0,end_reason:'TIME_LIMIT'}],next_cursor:null});render(<RecordSessions/>);await screen.findByText('일부 기록 미확인');expect(screen.getByText('자동 종료')).toBeInTheDocument();});

it('renders only supplied ended_at and leaves a missing end unconfirmed',async()=>{vi.mocked(request).mockResolvedValue({items:[{session_id:'a',execution_status:'ENDED',record_status:'COMPLETE',active_duration_ms:60000,started_at:'2026-11-18T00:00:00Z',ended_at:'2026-11-18T00:01:00Z',end_reason:'USER_END'},{session_id:'b',execution_status:'ENDED',record_status:'COMPLETE',active_duration_ms:9999999,started_at:'2026-11-18T01:00:00Z',end_reason:'USER_END'}],next_cursor:null});const {container}=render(<RecordSessions embedded/>);await screen.findByRole('heading',{name:'종료 세션 기록'});await screen.findByText('미확인',{selector:'.record-session-end time'});expect(container.querySelector('time[datetime="2026-11-18T00:01:00Z"]')).not.toBeNull();expect(container.querySelectorAll('.record-session-end time[datetime]')).toHaveLength(1);});
