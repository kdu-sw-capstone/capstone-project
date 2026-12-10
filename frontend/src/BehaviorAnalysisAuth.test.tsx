import {act,render,screen,waitFor,cleanup} from '@testing-library/react';
import {afterEach,it,expect,vi} from 'vitest';
import BehaviorAnalysis from './BehaviorAnalysis';import {ApiError,request} from './api';
vi.mock('./api',async original=>({...await original<typeof import('./api')>(),request:vi.fn()}));
const call=vi.mocked(request),at='2026-11-12T00:00:00.000Z';
const row=(n=3)=>({total_access:n,repeat_access:0,blocked_access:0,repeat_ratio:0,active_duration_ms:null,quality:'PARTIAL',as_of:at});
const hours=(n=3)=>Array.from({length:24},()=>row(n));
const props={ownerKey:'A',from:'2026-11-11',to:'2026-11-12'};
afterEach(()=>{cleanup();call.mockReset();});
it.each(['summary','hourly'])('current %s401 expires authentication before its sibling completes and rejects later success',async path=>{
 let resolve!:(v:unknown)=>void;const pending=new Promise(r=>resolve=r),expired=vi.fn();window.addEventListener('focurve:authentication-expired',expired);
 try{
  call.mockImplementation((url)=>url.includes('/'+path)?Promise.reject(new ApiError('UNAUTHENTICATED',401)):pending);
  render(<BehaviorAnalysis {...props}/>);await waitFor(()=>expect(expired).toHaveBeenCalledTimes(1));
  await act(async()=>{resolve(path==='summary'?hours(999):row(999));});expect(screen.queryByText('999')).not.toBeInTheDocument();expect(screen.queryByRole('table')).not.toBeInTheDocument();expect(call).toHaveBeenCalledTimes(2);
 }finally{window.removeEventListener('focurve:authentication-expired',expired);}
});
it('a retired owner401 cannot expire the new owner or replace its completed snapshot',async()=>{
 let reject!:(v:unknown)=>void,resolve!:(v:unknown)=>void;const oldSummary=new Promise((_r,j)=>reject=j),oldHours=new Promise(r=>resolve=r),expired=vi.fn();window.addEventListener('focurve:authentication-expired',expired);
 try{
  call.mockImplementation(url=>url.includes('/summary')?oldSummary:oldHours);const view=render(<BehaviorAnalysis {...props}/>);
  call.mockImplementation(async url=>url.includes('/summary')?row(3):hours(3));view.rerender(<BehaviorAnalysis {...props} ownerKey="B"/>);await screen.findByRole('table');
  await act(async()=>{reject(new ApiError('UNAUTHENTICATED',401));resolve(hours(999));});expect(expired).not.toHaveBeenCalled();expect(screen.getByLabelText('접근 지표')).toHaveTextContent('3');expect(screen.queryByText('999')).not.toBeInTheDocument();
 }finally{window.removeEventListener('focurve:authentication-expired',expired);}
});
