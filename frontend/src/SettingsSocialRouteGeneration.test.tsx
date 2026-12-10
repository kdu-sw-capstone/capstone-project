import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import Settings from './Settings';import {ApiError} from './api';
const api=vi.hoisted(()=>({request:vi.fn()}));vi.mock('./api',async original=>({...await original<typeof import('./api')>(),request:api.request}));
vi.mock('./GuestImports',()=>({default:()=>null}));vi.mock('./AdditionalSettings',()=>({default:()=>null}));vi.mock('./DailyFocusGoal',()=>({default:()=>null}));vi.mock('./AnalysisConsent',()=>({default:()=>null}));
const syntheticTicket=(n:number)=>String.fromCharCode(96+n).repeat(24);const route=(n:number)=>'/#social-link?ticket='+syntheticTicket(n);
let resolve!:(v:unknown)=>void,reject!:(e:unknown)=>void;const expired=vi.fn();
beforeEach(()=>{window.history.replaceState(null,'',route(1));window.addEventListener('focurve:authentication-expired',expired);api.request.mockImplementation((path:string)=>{
 if(path==='/auth/reauthenticate')return new Promise((a,b)=>{resolve=a;reject=b;});if(path==='/extension-installations')return Promise.resolve([]);if(path==='/sessions/current')return Promise.resolve(null);throw new Error('unexpected mock path');
});});
afterEach(()=>{cleanup();api.request.mockReset();expired.mockReset();window.removeEventListener('focurve:authentication-expired',expired);window.history.replaceState(null,'','/');});
const show=()=>{const result=render(<Settings user={{display_name:'fixture',email:null,providers:['GOOGLE']}} social={null} refreshUser={async()=>{}} sites={()=>{}} sessions={()=>{}} loggedOut={()=>{}}/>);if(!screen.queryByRole("heading",{name:"계정 관리"})){fireEvent.click(screen.getByText("계정 인증·소셜 연결",{selector:"summary"}));fireEvent.click(screen.getByRole("button",{name:"계정 관리"}));}return result;};
async function begin(){const view=show();await screen.findByText('미연결');fireEvent.click(screen.getByRole('button',{name:'현재 계정 재인증'}));expect(api.request.mock.calls.some(c=>c[0]==='/auth/reauthenticate'&&c[1]==='POST'&&(c[2] as {ticket?:string})?.ticket===syntheticTicket(1))).toBe(true);return view;}

async function observedRoundTrip(kind:'hashchange'|'popstate'){
 await act(async()=>{window.history.replaceState(null,'',route(2));window.dispatchEvent(new Event(kind));});
 await act(async()=>{window.history.replaceState(null,'',route(1));window.dispatchEvent(new Event(kind));});
}
it('observed hashchange A-B-A cannot reuse old success even when the original URL is restored',async()=>{await begin();await observedRoundTrip('hashchange');const current=window.location.href;await act(async()=>resolve({}));expect(window.location.href===current).toBe(true);expect(screen.queryByText('기존 연결된 계정으로 재인증했습니다.')).not.toBeInTheDocument();});
it('observed popstate A-B-A cannot propagate the retired request 401',async()=>{await begin();await observedRoundTrip('popstate');await act(async()=>reject(new ApiError('UNAUTHENTICATED',401)));expect(expired).not.toHaveBeenCalled();expect(window.location.hash.length>0).toBe(true);});
it('a duplicate routing event with the same URL does not retire a current valid request',async()=>{await begin();await act(async()=>{window.dispatchEvent(new Event('hashchange'));window.dispatchEvent(new Event('popstate'));});await act(async()=>resolve({}));await screen.findByText('기존 연결된 계정으로 재인증했습니다.');expect(window.location.hash.length).toBe(0);expect(expired).not.toHaveBeenCalled();});
it('after retiring an observed old request, explicit current resubmission gets a fresh selection and succeeds once',async()=>{await begin();await observedRoundTrip('hashchange');await act(async()=>resolve({}));expect(window.location.hash.length>0).toBe(true);expect(api.request.mock.calls.filter(c=>c[0]==='/auth/reauthenticate')).toHaveLength(1);fireEvent.click(screen.getByRole('button',{name:'현재 계정 재인증'}));await act(async()=>resolve({}));await screen.findByText('기존 연결된 계정으로 재인증했습니다.');expect(api.request.mock.calls.filter(c=>c[0]==='/auth/reauthenticate')).toHaveLength(2);expect(expired).not.toHaveBeenCalled();});
