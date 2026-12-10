import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {SocialSignup} from './SocialSignup';import {ApiError} from './api';
const api=vi.hoisted(()=>({request:vi.fn()}));vi.mock('./api',async original=>({...await original<typeof import('./api')>(),...api}));
const A=()=>String.fromCharCode(97).repeat(24),B=()=>String.fromCharCode(98).repeat(24);const mail=()=>['fixture','example.invalid'].join('@');
type D={resolve:(v:unknown)=>void;reject:(e:unknown)=>void};let pending:D[]=[];const done=vi.fn<()=>Promise<void>>();
beforeEach(()=>{pending=[];window.history.replaceState(null,'','/entry#social-complete');api.request.mockImplementation((path:string)=>{
 if(path==='/auth/social/signup-info')return Promise.resolve({provider:'GOOGLE',email:null,email_verified:false});
 if(path==='/auth/social/email-requests')return new Promise((resolve,reject)=>{pending.push({resolve,reject});});
 throw new Error('unexpected fixture path');
});});
afterEach(()=>{cleanup();api.request.mockReset();done.mockReset();window.history.replaceState(null,'','/');});
function leaf(t=A()){return <SocialSignup ticket={t} done={done} terms={<label><input type="checkbox" required/>fixture 동의</label>}/>;}
const button=()=>screen.getByRole('button',{name:'이메일 인증 메일 받기'});
const noticed=()=>screen.queryByText(/인증 메일을 요청했습니다/)!==null;
async function send(){await waitFor(()=>expect(button()).toBeEnabled());fireEvent.change(screen.getByLabelText('서비스 이메일'),{target:{value:mail()}});fireEvent.click(button());}
async function start(){const view=render(leaf());await send();await waitFor(()=>expect(pending.length).toBe(1));return view;}
it('new ticket starts a new mail request while the old request remains pending',async()=>{const view=await start();view.rerender(leaf(B()));await waitFor(()=>expect(button()).toBeEnabled());await send();expect(pending.length).toBe(2);await act(async()=>pending[0].resolve({}));expect(noticed()).toBe(false);expect(button()).toBeDisabled();await act(async()=>pending[1].resolve({}));expect(noticed()).toBe(true);});
it('a previous mail acceptance notice is removed when another ticket is selected',async()=>{const view=await start();await act(async()=>pending[0].resolve({}));expect(noticed()).toBe(true);view.rerender(leaf(B()));await waitFor(()=>expect(button()).toBeEnabled());expect(noticed()).toBe(false);});
it('old failure and finally cannot display an error or unlock the new pending send',async()=>{const view=await start();view.rerender(leaf(B()));await send();await waitFor(()=>expect(pending.length).toBe(2));await act(async()=>pending[0].reject(new ApiError('UNAUTHENTICATED',401)));expect(screen.queryByRole('alert')).toBeNull();expect(button()).toBeDisabled();fireEvent.click(button());expect(pending.length).toBe(2);await act(async()=>pending[1].resolve({}));expect(noticed()).toBe(true);});
it('committed ticket A-B-A does not revive the first acceptance notice',async()=>{const view=await start();view.rerender(leaf(B()));view.rerender(leaf());await act(async()=>pending[0].resolve({}));expect(noticed()).toBe(false);await waitFor(()=>expect(button()).toBeEnabled());});
it('unmounted send does not rewrite the new URL or finish signup',async()=>{const view=await start();view.unmount();window.history.replaceState(null,'','/new#login');const href=window.location.href;await act(async()=>pending[0].resolve({}));expect(window.location.href===href).toBe(true);expect(done).not.toHaveBeenCalled();});
it('current mail request keeps its exact payload and acceptance-only notice without granting eligibility',async()=>{await start();const call=api.request.mock.calls.find(c=>c[0]==='/auth/social/email-requests')!;expect(call[1]==='POST').toBe(true);expect(JSON.stringify(call[2])===JSON.stringify({ticket:A(),email:mail()})).toBe(true);await act(async()=>pending[0].resolve({}));expect(noticed()).toBe(true);expect(screen.getByRole('button',{name:'가입 확정'})).toBeDisabled();expect(screen.getByRole('button',{name:'이메일 인증 상태 새로고침'})).toBeEnabled();expect(screen.getByLabelText('서비스 이메일')).toHaveValue(mail());expect(done).not.toHaveBeenCalled();expect(pending.length).toBe(1);});
it.each([401,503])('current send %s keeps email draft and visible failure with no retry',async status=>{await start();const href=window.location.href;await act(async()=>pending[0].reject(new ApiError(status===401?'UNAUTHENTICATED':'UNAVAILABLE',status)));await screen.findByRole('alert');expect(screen.getByLabelText('서비스 이메일')).toHaveValue(mail());expect(button()).toBeEnabled();expect(noticed()).toBe(false);expect(window.location.href===href).toBe(true);expect(pending.length).toBe(1);});
it('a changed URL in a mounted form rejects the old acceptance notice',async()=>{await start();window.history.replaceState(null,'','/new#login');await act(async()=>pending[0].resolve({}));expect(noticed()).toBe(false);});
