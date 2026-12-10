import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {SocialSignup} from './SocialSignup';
import MemberApp from './MemberApp';
import {ApiError} from './api';
const api=vi.hoisted(()=>({request:vi.fn(),refreshCsrf:vi.fn()}));
vi.mock('./api',async original=>({...await original<typeof import('./api')>(),...api}));
vi.mock('./DailyFocusGoal',()=>({default:()=>null}));
vi.mock('./AnalysisFeedbackPanel',()=>({default:()=>null}));
vi.mock('./SocialButtons',()=>({default:()=>null}));
vi.mock('./analysisDeployment',async original=>({...await original<typeof import('./analysisDeployment')>(),useDeploymentAnalysisNotice:()=>undefined}));
const ticket=()=>String.fromCharCode(97).repeat(24);
const route=()=>'/entry?view=fixture#social-complete?ticket='+ticket();
const done=vi.fn<()=>Promise<void>>();
let resolve!:(v:unknown)=>void,reject!:(e:unknown)=>void;
let reads=0;
const user={user_id:'fixture-social-owner',display_name:'fixture-social-member',email:null,providers:['GOOGLE']};
beforeEach(()=>{sessionStorage.clear();window.history.replaceState(null,'',route());done.mockResolvedValue();reads=0;api.refreshCsrf.mockResolvedValue('fixture');api.request.mockImplementation((path:string)=>{
 if(path==='/auth/social/signup-info')return Promise.resolve({provider:'GOOGLE',email:null,email_verified:true});
 if(path==='/auth/social/complete')return new Promise((a,b)=>{resolve=a;reject=b;});
 if(path==='/auth/me'){reads++;return reads===1?Promise.reject(new ApiError('UNAUTHENTICATED',401)):Promise.resolve(user);}
 if(path==='/extension-installations')return Promise.resolve([]);
 if(path==='/sessions/current')return Promise.resolve(null);
 if(path==='/dashboard')return Promise.resolve({current_session:null,recent_sessions:[],recent_access:[],summary:{quality:'NO_DATA'}});
 throw new Error('unexpected fixture path');
});});
afterEach(()=>{cleanup();done.mockReset();api.request.mockReset();api.refreshCsrf.mockReset();sessionStorage.clear();window.history.replaceState(null,'','/');});
const terms=<label><input type="checkbox" required/>약관 동의 fixture</label>;
function leaf(t=ticket()){return <SocialSignup ticket={t} done={done} terms={terms}/>;}
async function submit(parent=false){const button=await screen.findByRole('button',{name:'가입 확정'});await waitFor(()=>expect(button).toBeEnabled());fireEvent.change(screen.getByLabelText('표시명'),{target:{value:'fixture-display'}});fireEvent.click(screen.getByRole('checkbox',{name:parent?/이용약관에 동의합니다/:/약관 동의 fixture/}));fireEvent.click(button);await waitFor(()=>expect(api.request.mock.calls.some(c=>c[0]==='/auth/social/complete')).toBe(true));}
it('retired successful complete cannot erase a newer screen URL or call done',async()=>{const view=render(leaf());await submit();view.unmount();window.history.replaceState(null,'','/new-screen?keep=1#login');const href=window.location.href;await act(async()=>resolve({}));expect(window.location.href===href).toBe(true);expect(done).not.toHaveBeenCalled();});
it('changed URL in a still-mounted leaf is never cleaned by the older success',async()=>{render(leaf());await submit();window.history.replaceState(null,'','/other?keep=1#login');const href=window.location.href;await act(async()=>resolve({}));expect(window.location.href===href).toBe(true);expect(done).not.toHaveBeenCalled();});
it('committed ticket A-B-A cannot revive the old complete request',async()=>{const view=render(leaf());await submit();view.rerender(leaf(String.fromCharCode(98).repeat(24)));view.rerender(leaf());const href=window.location.href;await act(async()=>resolve({}));expect(window.location.href===href).toBe(true);expect(done).not.toHaveBeenCalled();});
it('retired 401 leaves the next ticket draft and error state unchanged',async()=>{const view=render(leaf());await submit();view.unmount();window.history.replaceState(null,'','/new#social-complete');render(leaf(String.fromCharCode(98).repeat(24)));await waitFor(()=>expect(screen.getByRole('button',{name:'가입 확정'})).toBeEnabled());fireEvent.change(screen.getByLabelText('표시명'),{target:{value:'new-draft'}});await act(async()=>reject(new ApiError('UNAUTHENTICATED',401)));expect(screen.queryByRole('alert')).toBeNull();expect(screen.getByLabelText('표시명')).toHaveValue('new-draft');expect(done).not.toHaveBeenCalled();});
it('current completion preserves payload consent and pathname-only handoff exactly once',async()=>{render(leaf());await submit();const call=api.request.mock.calls.find(c=>c[0]==='/auth/social/complete')!;expect(call[1]==='POST').toBe(true);expect(JSON.stringify(call[2])===JSON.stringify({ticket:ticket(),terms_version:'dev-v1',display_name:'fixture-display'})).toBe(true);expect(screen.getByRole('checkbox')).toBeChecked();expect((screen.getByRole('checkbox') as HTMLInputElement).required).toBe(true);await act(async()=>resolve({}));expect(window.location.pathname==='/entry'&&window.location.search===''&&window.location.hash==='').toBe(true);expect(done).toHaveBeenCalledTimes(1);});
it('sends the analysis notice version only when a social signup user opts in',async()=>{
  render(<SocialSignup ticket={ticket()} done={done} terms={terms} analysisNotice={{version:'auto-v2',text:'자동 생성 안내'}}/>);
  const choice=screen.getByRole('checkbox',{name:/자동 생성에 동의/});
  expect(choice).not.toBeChecked();
  fireEvent.click(choice);
  await submit();
  expect(api.request.mock.calls.find(c=>c[0]==='/auth/social/complete')?.[2]).toMatchObject({analysis_notice_version:'auto-v2'});
});
it.each([401,503])('current complete %s preserves the draft URL and visible failure without retry',async status=>{render(leaf());await submit();const href=window.location.href;await act(async()=>reject(new ApiError(status===401?'UNAUTHENTICATED':'UNAVAILABLE',status)));await screen.findByRole('alert');expect(screen.getByLabelText('표시명')).toHaveValue('fixture-display');expect(window.location.href===href).toBe(true);expect(done).not.toHaveBeenCalled();expect(api.request.mock.calls.filter(c=>c[0]==='/auth/social/complete').length).toBe(1);});
it('current leaf still hands off to actual parent signedIn and publishes the verified member',async()=>{render(<MemberApp/>);await submit(true);await act(async()=>resolve({}));await waitFor(()=>expect(screen.queryAllByText(user.display_name).length>0).toBe(true));expect(reads).toBe(2);expect(api.refreshCsrf).toHaveBeenCalledTimes(1);expect(window.location.search===''&&window.location.hash==='').toBe(true);});
