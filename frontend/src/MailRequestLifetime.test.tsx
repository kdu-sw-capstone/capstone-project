import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import MemberApp from './MemberApp';import {ApiError} from './api';
const api=vi.hoisted(()=>({request:vi.fn()}));
vi.mock('./api',async original=>({...await original<typeof import('./api')>(),request:api.request}));
vi.mock('./SocialButtons',()=>({default:()=>null}));vi.mock('./analysisDeployment',()=>({useDeploymentAnalysisNotice:()=>undefined}));
let resolve!:(v:unknown)=>void,reject!:(e:unknown)=>void;
beforeEach(()=>{window.history.replaceState(null,'','/#verification-request');sessionStorage.clear();api.request.mockImplementation((path:string)=>{
 if(path==='/auth/me')return Promise.reject(new ApiError('UNAUTHENTICATED',401));
 if(path==='/auth/email/verification-requests'||path==='/auth/password/reset-requests')return new Promise((a,b)=>{resolve=a;reject=b;});
 throw new Error('unexpected mocked request');
});});
afterEach(()=>{cleanup();api.request.mockReset();sessionStorage.clear();window.history.replaceState(null,'','/');});
async function submit(reset=false){if(reset)window.history.replaceState(null,'','/#password-request');render(<MemberApp/>);const button=await screen.findByRole('button',{name:reset?'재설정 메일 요청':'인증 메일 요청'});const field=screen.getByLabelText('이메일') as HTMLInputElement;fireEvent.change(field,{target:{value:['synthetic','example.invalid'].join('@')}});fireEvent.click(button);return field;}
async function loginRoute(){await act(async()=>{window.history.replaceState(null,'','/#login');window.dispatchEvent(new HashChangeEvent('hashchange'));});await screen.findByRole('button',{name:'이메일 로그인'});}
it('late verification success cannot call actual parent pending/navigate or retain the old email after leaving',async()=>{await submit();await loginRoute();await act(async()=>resolve({}));expect(window.location.hash).toBe('#login');expect(screen.queryByRole('button',{name:'이메일 로그인'})).toBeInTheDocument();expect(sessionStorage.getItem('focurve:verification-email')===null).toBe(true);});
it('current verification success still reaches actual pending parent and stores only the submitted address for that view',async()=>{await submit();await act(async()=>resolve({}));await screen.findByRole('heading',{name:'이메일 인증 대기'});expect(window.location.hash).toBe('#verify-pending');expect(sessionStorage.getItem('focurve:verification-email')!==null).toBe(true);expect(api.request.mock.calls.filter(c=>c[0]==='/auth/email/verification-requests')).toHaveLength(1);});
it('current reset request keeps generic non-enumerating receipt notice and uses the existing reset path',async()=>{await submit(true);await act(async()=>resolve({}));await screen.findByText(/해당 이메일로 등록된 계정이 있다면 재설정 안내/);expect(window.location.hash).toBe('#password-request');expect(sessionStorage.getItem('focurve:verification-email')===null).toBe(true);expect(api.request.mock.calls.filter(c=>c[0]==='/auth/password/reset-requests')).toHaveLength(1);});
it('current request failure keeps editable email and never announces success or navigates',async()=>{const field=await submit();await act(async()=>reject(new ApiError('MAIL_DELIVERY_UNAVAILABLE',503)));await screen.findByRole('alert');expect(field.value.length).toBeGreaterThan(0);expect(window.location.hash).toBe('#verification-request');expect(screen.queryByRole('heading',{name:'이메일 인증 대기'})).not.toBeInTheDocument();await waitFor(()=>expect(screen.getByRole('button',{name:'인증 메일 요청'})).toBeEnabled());});
