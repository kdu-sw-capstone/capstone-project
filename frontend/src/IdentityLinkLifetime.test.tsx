import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import Settings from './Settings';import MemberApp from './MemberApp';import {ApiError} from './api';
const api=vi.hoisted(()=>({request:vi.fn(),refreshCsrf:vi.fn(async()=>{})}));vi.mock('./api',async original=>({...await original<typeof import('./api')>(),...api}));
vi.mock('./GuestImports',()=>({default:()=>null}));vi.mock('./AdditionalSettings',()=>({default:()=>null}));vi.mock('./DailyFocusGoal',()=>({default:()=>null}));vi.mock('./AnalysisConsent',()=>({default:()=>null}));vi.mock('./AnalysisFeedbackPanel',()=>({default:()=>null}));vi.mock('./SocialButtons',()=>({default:()=>null}));vi.mock('./analysisDeployment',()=>({useDeploymentAnalysisNotice:()=>undefined}));
const ownerA={user_id:'fixture-owner-a',display_name:'fixture-profile-a',email:null,providers:['GOOGLE']};const ownerB={user_id:'fixture-owner-b',display_name:'fixture-profile-b',email:null,providers:['GOOGLE']};
const ticket=(n:number)=>String.fromCharCode(96+n).repeat(24);const route=(n:number)=>'/#social-link?ticket='+ticket(n);
let linkResolve!:(v:unknown)=>void,linkReject!:(e:unknown)=>void,readResolve!:(v:unknown)=>void,readReject!:(e:unknown)=>void,reads=0;const expired=vi.fn();
beforeEach(()=>{reads=0;sessionStorage.clear();window.history.replaceState(null,'',route(1));window.addEventListener('focurve:authentication-expired',expired);api.request.mockImplementation((path:string)=>{
 if(path==='/auth/identities/link')return new Promise((a,b)=>{linkResolve=a;linkReject=b;});
 if(path==='/auth/me'){reads++;if(reads===1)return Promise.resolve(ownerA);if(reads===2)return new Promise((a,b)=>{readResolve=a;readReject=b;});return Promise.resolve(ownerB);}
 if(path==='/auth/login')return Promise.resolve({});if(path==='/extension-installations')return Promise.resolve([]);if(path==='/sessions/current')return Promise.resolve(null);
 if(path==='/dashboard')return Promise.resolve({current_session:null,recent_sessions:[],recent_access:[],summary:{quality:'NO_DATA'}});
 throw new Error('unexpected mocked path');
});});
afterEach(()=>{cleanup();api.request.mockReset();api.refreshCsrf.mockClear();expired.mockReset();window.removeEventListener('focurve:authentication-expired',expired);window.history.replaceState(null,'','/');sessionStorage.clear();});
const props=(user=ownerA,refreshUser:()=>Promise<void>=async()=>{})=>({user,social:null,refreshUser,sites:()=>{},sessions:()=>{},loggedOut:()=>{}});
async function direct(refreshUser=vi.fn(async()=>{})){const view=render(<Settings {...props(ownerA,refreshUser)}/>);await screen.findByText('미연결');fireEvent.click(screen.getByRole('button',{name:'새 소셜 계정 연결 확정'}));return {view,refreshUser};}
async function parent(){render(<MemberApp/>);fireEvent.click(await screen.findByRole('button',{name:'새 소셜 계정 연결 확정'}));await act(async()=>linkResolve({}));await waitFor(()=>expect(reads).toBe(2));}
it('retired link ACK cannot clear the new ticket URL or invoke obsolete account refresh',async()=>{const old=await direct();old.view.unmount();window.history.replaceState(null,'',route(2));render(<Settings {...props(ownerB)}/>);await screen.findByText('미연결');const current=window.location.href;await act(async()=>linkResolve({}));expect(window.location.href===current).toBe(true);expect(old.refreshUser).not.toHaveBeenCalled();expect(screen.queryByText('소셜 계정 연결을 저장했습니다.')).not.toBeInTheDocument();});
it('retired link 401 cannot expire the new screen authentication',async()=>{const old=await direct();old.view.unmount();window.history.replaceState(null,'',route(2));render(<Settings {...props(ownerB)}/>);await screen.findByText('미연결');await act(async()=>linkReject(new ApiError('UNAUTHENTICATED',401)));expect(expired).not.toHaveBeenCalled();});
it('same mounted Settings owner change retires the original link result',async()=>{const old=await direct();old.view.rerender(<Settings {...props(ownerB)}/>);const current=window.location.href;await act(async()=>linkResolve({}));expect(window.location.href===current).toBe(true);expect(old.refreshUser).not.toHaveBeenCalled();expect(screen.queryByText('소셜 계정 연결을 저장했습니다.')).not.toBeInTheDocument();});
it('current link 401 propagates once and retains the ticket URL without refresh',async()=>{const current=await direct();const href=window.location.href;await act(async()=>linkReject(new ApiError('UNAUTHENTICATED',401)));await waitFor(()=>expect(expired).toHaveBeenCalledTimes(1));expect(window.location.href===href).toBe(true);expect(current.refreshUser).not.toHaveBeenCalled();});
it('current parent refresh publishes the same owner update and preserves exact ticket consent once',async()=>{await parent();await act(async()=>readResolve({...ownerA,display_name:'fixture-updated-a',providers:['GOOGLE','EMAIL']}));await screen.findByText('소셜 계정 연결을 저장했습니다.');expect(screen.queryAllByText('fixture-updated-a').length>0).toBe(true);expect(window.location.hash.length).toBe(0);const links=api.request.mock.calls.filter(c=>c[0]==='/auth/identities/link');expect(links).toHaveLength(1);expect((links[0][2] as {ticket:string;consent:boolean}).ticket===ticket(1)&&(links[0][2] as {consent:boolean}).consent===true).toBe(true);});
it('parent refuses an unexpected owner returned by the awaited refresh',async()=>{await parent();await act(async()=>readResolve(ownerB));expect(screen.queryAllByText(ownerB.display_name).length===0).toBe(true);expect(screen.queryByText('소셜 계정 연결을 저장했습니다.')).not.toBeInTheDocument();expect(api.request.mock.calls.filter(c=>c[0]==='/auth/identities/link')).toHaveLength(1);});
it('old refresh completion after explicit new login cannot overwrite the new current owner',async()=>{await parent();await act(async()=>{window.history.replaceState(null,'','/#login');window.dispatchEvent(new HashChangeEvent('hashchange'));});await screen.findByRole('button',{name:'이메일 로그인'});fireEvent.change(screen.getByLabelText('이메일'),{target:{value:['synthetic','example.invalid'].join('@')}});fireEvent.change(screen.getByLabelText('비밀번호'),{target:{value:'x'.repeat(16)}});fireEvent.click(screen.getByRole('button',{name:'이메일 로그인'}));await waitFor(()=>expect(screen.queryAllByText(ownerB.display_name).length>0).toBe(true));await act(async()=>readResolve({...ownerA,display_name:'fixture-retired-profile-a'}));expect(screen.queryAllByText(ownerB.display_name).length>0).toBe(true);expect(screen.queryAllByText('fixture-retired-profile-a').length).toBe(0);});
it('current post-ACK parent refresh 401 still expires authentication, without resending the confirmed link',async()=>{await parent();await act(async()=>readReject(new ApiError('UNAUTHENTICATED',401)));await waitFor(()=>expect(expired).toHaveBeenCalledTimes(1));await screen.findByRole('button',{name:'이메일 로그인'});expect(api.request.mock.calls.filter(c=>c[0]==='/auth/identities/link')).toHaveLength(1);});

it('recovers the original account if the server session becomes valid again',async()=>{
  await parent();
  const request=api.request.getMockImplementation()!;
  api.request.mockImplementation((...args)=>args[0]==='/auth/me'?Promise.resolve(ownerA):request(...args));
  await act(async()=>readReject(new ApiError('UNAUTHENTICATED',401)));
  await waitFor(()=>expect(expired).toHaveBeenCalledTimes(1));
  await screen.findByRole('button',{name:'계정·연결'});
  expect(screen.getAllByText('fixture-profile-a').length).toBeGreaterThan(0);
  expect(api.request.mock.calls.filter(c=>c[0]==='/auth/identities/link')).toHaveLength(1);
});

it('owned profile refresh read and temporary route listeners retire immediately on leaving, before a response',async()=>{
 const added=vi.spyOn(window,'addEventListener'),removed=vi.spyOn(window,'removeEventListener');
 try{render(<MemberApp/>);fireEvent.click(await screen.findByRole('button',{name:'새 소셜 계정 연결 확정'}));const mark=added.mock.calls.length;await act(async()=>linkResolve({}));await waitFor(()=>expect(reads).toBe(2));const listeners=added.mock.calls.slice(mark).filter(c=>c[0]==='hashchange'||c[0]==='popstate');expect(listeners.length).toBe(2);const ownRead=api.request.mock.calls.filter(c=>c[0]==='/auth/me')[1];
  await act(async()=>{window.history.replaceState(null,'','/#login');window.dispatchEvent(new HashChangeEvent('hashchange'));});await screen.findByRole('button',{name:'이메일 로그인'});
  expect(Boolean((ownRead[3] as {signal?:AbortSignal})?.signal?.aborted)).toBe(true);
  for(const listener of listeners)expect(removed.mock.calls.some(c=>c[0]===listener[0]&&c[1]===listener[1])).toBe(true);
 }finally{await act(async()=>readResolve(ownerA));added.mockRestore();removed.mockRestore();}
});

it('observed committed owner A-B-A never revives an original pending link result',async()=>{const old=await direct();old.view.rerender(<Settings {...props(ownerB)}/>);old.view.rerender(<Settings {...props(ownerA)}/>);const href=window.location.href;await act(async()=>linkResolve({}));expect(window.location.href===href).toBe(true);expect(old.refreshUser).not.toHaveBeenCalled();expect(screen.queryByText('소셜 계정 연결을 저장했습니다.')).not.toBeInTheDocument();expect(api.request.mock.calls.filter(c=>c[0]==='/auth/identities/link')).toHaveLength(1);});
