import {act,cleanup,render,screen,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import Settings from './Settings';
import {ApiError} from './api';
const api=vi.hoisted(()=>({request:vi.fn()}));
vi.mock('./api',async original=>({...await original<typeof import('./api')>(),request:api.request}));
vi.mock('./GuestImports',()=>({default:()=>null}));vi.mock('./AdditionalSettings',()=>({default:()=>null}));vi.mock('./DailyFocusGoal',()=>({default:()=>null}));vi.mock('./AnalysisConsent',()=>({default:()=>null}));
const user={display_name:'fixture',email:null,providers:[]};
const show=()=>render(<Settings user={user} social={null} refreshUser={async()=>{}} sites={()=>{}} sessions={()=>{}} loggedOut={()=>{}}/>);
afterEach(()=>{cleanup();api.request.mockReset();vi.restoreAllMocks();});
it('late 401 after leaving Settings never expires current authentication',async()=>{
 let reject!:(e:unknown)=>void;api.request.mockImplementation((path:string)=>path==='/extension-installations'?new Promise((_,r)=>{reject=r;}):Promise.resolve(null));
 const expired=vi.fn();window.addEventListener('focurve:authentication-expired',expired);
 try{const view=show();view.unmount();await act(async()=>{reject(new ApiError('UNAUTHENTICATED',401));});expect(expired).not.toHaveBeenCalled();}finally{window.removeEventListener('focurve:authentication-expired',expired);}
});
it('current Settings 401 propagates without waiting for the other pending read',async()=>{
 let reject!:(e:unknown)=>void;api.request.mockImplementation((path:string)=>path==='/extension-installations'?new Promise((_,r)=>{reject=r;}):new Promise(()=>{}));
 const expired=vi.fn();window.addEventListener('focurve:authentication-expired',expired);
 try{show();await act(async()=>{reject(new ApiError('UNAUTHENTICATED',401));});await waitFor(()=>expect(expired).toHaveBeenCalledTimes(1));}finally{window.removeEventListener('focurve:authentication-expired',expired);}
});

it('unmount aborts its own reads; remounted Settings keeps normal results after old rejection',async()=>{
 let reject!:(e:unknown)=>void;let oldSignal:AbortSignal|undefined;let first=true;
 api.request.mockImplementation((path:string,_method:unknown,_body:unknown,options?:{signal?:AbortSignal})=>{
  if(first&&path==='/extension-installations'){first=false;oldSignal=options?.signal;return new Promise((_,r)=>{reject=r;});}
  return Promise.resolve(path==='/extension-installations'?[]:null);
 });
 const expired=vi.fn();window.addEventListener('focurve:authentication-expired',expired);
 try{const old=show();old.unmount();expect(oldSignal?.aborted).toBe(true);show();await screen.findByText('미연결');await act(async()=>reject(new ApiError('UNAUTHENTICATED',401)));expect(expired).not.toHaveBeenCalled();expect(screen.getByRole('button',{name:'로그아웃'})).toBeEnabled();}finally{window.removeEventListener('focurve:authentication-expired',expired);}
});
