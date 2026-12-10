import {act,renderHook,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {ApiError} from './api';
import {useWork} from './FocusShared';
import {useCadenceControl} from './useCadenceControl';
import {readFocusControl,focusControlWrite,type FocusView} from './cadenceControlApi';
vi.mock('./cadenceControlApi',async original=>({...await original<typeof import('./cadenceControlApi')>(),readFocusControl:vi.fn(),focusControlWrite:vi.fn()}));
const sid='10000000-0000-4000-8000-000000000001',executor='10000000-0000-4000-8000-000000000002';
function frame(session=sid):FocusView{return {state:{operation_id:crypto.randomUUID(),focus_ref:{session_id:session,snapshot_id:crypto.randomUUID(),snapshot_format:'1.1',snapshot_sha256:'a'.repeat(64),desired_revision:1},state:'RUNNING',confirmed_ms:1000,remaining_ms:1499000,runtime_policy_unchanged:true,last_error_code:null},context:{owner_binding_id:crypto.randomUUID(),executor_id:executor,owner_epoch:1,capability_receipt_id:crypto.randomUUID(),attachment_id:null,version:3,start_allowed:false,execute_before:'2026-11-12T12:00:05.000Z'}};}
function deferred<T>(){let resolve!:(v:T)=>void,reject!:(e:unknown)=>void;const promise=new Promise<T>((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
let expired:import("vitest").Mock<(event:Event)=>void>;
beforeEach(()=>{vi.mocked(readFocusControl).mockReset();vi.mocked(focusControlWrite).mockReset();expired=vi.fn<(event:Event)=>void>();window.addEventListener('focurve:authentication-expired',expired);});
afterEach(()=>{window.removeEventListener('focurve:authentication-expired',expired);});
it('current state 401 reaches authentication expiry once and stops polling',async()=>{
 vi.mocked(readFocusControl).mockRejectedValue(new ApiError('UNAUTHENTICATED',401));const {result}=renderHook(()=>useCadenceControl(sid,executor));await waitFor(()=>expect(expired).toHaveBeenCalledTimes(1));expect(result.current.error).not.toBe('');await new Promise(r=>setTimeout(r,1100));expect(readFocusControl).toHaveBeenCalledTimes(1);
});
it('retired state 401 does not expire the new session or discard its frame',async()=>{
 const old=deferred<FocusView|null>(),next=frame(crypto.randomUUID());vi.mocked(readFocusControl).mockReturnValueOnce(old.promise).mockResolvedValue(next);const v=renderHook(({session})=>useCadenceControl(session,executor),{initialProps:{session:sid}});v.rerender({session:next.state.focus_ref.session_id});await waitFor(()=>expect(v.result.current.frame).toEqual(next));await act(async()=>{old.reject(new ApiError('UNAUTHENTICATED',401));});expect(expired).not.toHaveBeenCalled();expect(v.result.current.frame).toEqual(next);expect(v.result.current.error).toBe('');
});
it('retired PAUSE 401 cannot escape through the real outer work auth handler',async()=>{
 const first=frame(),next=frame(crypto.randomUUID()),old=deferred<FocusView['state']>();vi.mocked(readFocusControl).mockResolvedValueOnce(first).mockResolvedValue(next);vi.mocked(focusControlWrite).mockReturnValue({send:()=>old.promise});const v=renderHook(({session})=>({control:useCadenceControl(session,executor),work:useWork()}),{initialProps:{session:sid}});await waitFor(()=>expect(v.result.current.control.managed).toBe(true));let task!:Promise<void>;act(()=>{task=v.result.current.work.run(()=>v.result.current.control.send('PAUSE'));});v.rerender({session:next.state.focus_ref.session_id});await waitFor(()=>expect(v.result.current.control.frame).toEqual(next));await act(async()=>{old.reject(new ApiError('UNAUTHENTICATED',401));await task;});expect(expired).not.toHaveBeenCalled();expect(v.result.current.control.frame).toEqual(next);expect(v.result.current.control.busy).toBe(false);expect(v.result.current.work.error).toBe('');expect(focusControlWrite).toHaveBeenCalledTimes(1);
});
it('unmounted control discards its pending command 401 instead of logging out later',async()=>{
 const first=frame(),old=deferred<FocusView['state']>();vi.mocked(readFocusControl).mockResolvedValue(first);vi.mocked(focusControlWrite).mockReturnValue({send:()=>old.promise});const v=renderHook(()=>({control:useCadenceControl(sid,executor),work:useWork()}));await waitFor(()=>expect(v.result.current.control.managed).toBe(true));let task!:Promise<void>;act(()=>{task=v.result.current.work.run(()=>v.result.current.control.send('PAUSE'));});v.unmount();await act(async()=>{old.reject(new ApiError('UNAUTHENTICATED',401));await task;});expect(expired).not.toHaveBeenCalled();expect(focusControlWrite).toHaveBeenCalledTimes(1);
});
it('current PAUSE 401 still propagates to the existing work handler without pretending PAUSED',async()=>{
 const first=frame();vi.mocked(readFocusControl).mockResolvedValue(first);vi.mocked(focusControlWrite).mockReturnValue({send:async()=>{throw new ApiError('UNAUTHENTICATED',401);}});const v=renderHook(()=>({control:useCadenceControl(sid,executor),work:useWork()}));await waitFor(()=>expect(v.result.current.control.managed).toBe(true));await act(()=>v.result.current.work.run(()=>v.result.current.control.send('PAUSE')));expect(expired).toHaveBeenCalledTimes(1);expect(v.result.current.control.frame).toEqual(first);expect(v.result.current.control.managed).toBe(true);expect(v.result.current.control.error).not.toBe('');await expect(v.result.current.control.send('PAUSE')).rejects.toThrow();expect(focusControlWrite).toHaveBeenCalledTimes(1);
});
