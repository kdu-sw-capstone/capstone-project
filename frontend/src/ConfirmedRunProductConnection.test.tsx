import {fireEvent,render,screen,within} from '@testing-library/react';
import {beforeEach,expect,it,vi} from 'vitest';
import BehaviorAnalysis from './BehaviorAnalysis';
const api=vi.hoisted(()=>vi.fn());
vi.mock('./api',async original=>({...await original<typeof import('./api')>(),request:api,message:(e:Error)=>e.message}));
const at='2026-11-12T00:00:00.000Z';
const row={total_access:null,repeat_access:null,blocked_access:null,repeat_ratio:null,active_duration_ms:null,quality:'NOT_COLLECTED',as_of:at};
const props={ownerKey:'member-A',from:'2026-11-11',to:'2026-11-12'};
beforeEach(()=>{api.mockReset();});
it('existing summary value reaches the confirmed RUN leaf without filling hourly measurements',async()=>{
 api.mockImplementation((path:string)=>Promise.resolve(path.includes('/hourly')?Array.from({length:24},()=>row):{...row,active_duration_ms:61000}));
 render(<BehaviorAnalysis {...props}/>);const box=await screen.findByLabelText('확정 RUN 집중량');expect(box).toHaveTextContent('1분 1초');expect(box).toHaveTextContent('브라우저 이용시간과 합산하지 않습니다');
 const table=await screen.findByRole('table');expect(within(table).getAllByText('미수집')).toHaveLength(24);expect(api).toHaveBeenCalledTimes(2);
});
it('null remains unknown; an explicit requery replaces it with stored zero, without a coverage claim',async()=>{
 let amount:number|null=null;api.mockImplementation((path:string)=>Promise.resolve(path.includes('/hourly')?Array.from({length:24},()=>row):{...row,active_duration_ms:amount}));
 render(<BehaviorAnalysis {...props}/>);const box=await screen.findByLabelText('확정 RUN 집중량');expect(within(box).getByText('미확인')).toBeInTheDocument();expect(within(box).queryByText('0분 0초')).not.toBeInTheDocument();
 amount=0;fireEvent.click(screen.getByRole('button',{name:'분석 다시 조회'}));expect(await within(await screen.findByLabelText('확정 RUN 집중량')).findByText('0분 0초')).toBeInTheDocument();expect(screen.getByLabelText('확정 RUN 집중량')).toHaveTextContent('0은 미관측 구간이 없다는 뜻이 아닙니다');expect(api).toHaveBeenCalledTimes(4);
});
