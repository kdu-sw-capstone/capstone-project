import {afterEach, describe, expect, it, vi} from 'vitest';
import {render, screen, waitFor, cleanup, within, fireEvent, act} from '@testing-library/react';
import {requestedWorkspaceView, workspaceViews} from './workspaceNavigation';
import MemberApp from './MemberApp';
import {clearCsrf} from './api';
afterEach(()=>{cleanup();clearCsrf();vi.unstubAllGlobals();window.history.replaceState(null,'','/');});
describe('Extension → authenticated Web screen contract',()=>{
 it('accepts only one allowlisted view, never arbitrary navigation or an action',()=>{
  for(const view of workspaceViews)expect(requestedWorkspaceView('?view='+view)).toBe(view);
  expect(requestedWorkspaceView('?view=focus')).toBe('sessions');
  for(const query of ['?view=focus&view=sessions','?view=focus&view=focus','?view=javascript:alert(1)','?view=START','?view=https://other.invalid','?view=sites&view=sessions','?view=',''])expect(requestedWorkspaceView(query)).toBe('dashboard');
 });
 it('opens the requested site screen only after the current member is confirmed',async()=>{
  window.history.replaceState(null,'','/?view=sites');const calls:string[]=[];
  vi.stubGlobal('fetch',vi.fn(async(input:string)=>{
   const url=String(input);calls.push(url);
   const body=url.endsWith('/auth/me')?{user_id:'1',display_name:'통합 시험',email:'fixture@example.invalid',providers:['EMAIL']}:
    url.includes('/extension-installations')?[]:url.includes('/sites')?{items:[],next_cursor:null,has_more:false}:{};
   return new Response(JSON.stringify(body),{status:200,headers:{'Content-Type':'application/json'}});
  }));
  render(<MemberApp/>);await screen.findByRole('heading',{name:'사이트 관리'});await screen.findByRole('heading',{name:'아직 등록한 사이트가 없어요'});
  expect(calls.some(x=>x.includes('/sites'))).toBe(true);expect(calls.some(x=>x.includes('/sessions'))).toBe(false);
 });
 it('opens the focus link only after authentication, and keeps the same screen selected on reload',async()=>{
  window.history.replaceState(null,'','/?view=focus');
  stubMember();
  const first=render(<MemberApp/>);
  const menu=await screen.findByRole('navigation',{name:'회원 메뉴'});
  expect(within(menu).getByRole('button',{name:'집중 세션'})).toHaveAttribute('aria-pressed','true');
  expect(await screen.findByRole('heading',{name:'집중 세션',level:3})).toBeVisible();
  first.unmount();
  render(<MemberApp/>);
  expect(await screen.findByRole('heading',{name:'집중 세션',level:3})).toBeVisible();
  expect(window.location.search).toBe('?view=focus');
 });
 it('keeps member views, history and reload in sync without changing other query parameters',async()=>{
  window.history.replaceState(null,'','/?view=dashboard&lang=ko');
  stubMember();
  const first=render(<MemberApp/>);
  await screen.findByRole('heading',{name:'대시보드',level:3});
  const menu=within(screen.getByRole('navigation',{name:'회원 메뉴'}));
  const sessions=menu.getByRole('button',{name:'집중 세션'});
  fireEvent.click(sessions);
  expect(await screen.findByRole('heading',{name:'집중 세션',level:3})).toBeVisible();
  expect(new URLSearchParams(location.search).get('view')).toBe('sessions');
  expect(new URLSearchParams(location.search).get('lang')).toBe('ko');
  const entries=history.length;
  fireEvent.click(sessions);
  expect(history.length).toBe(entries);
  first.unmount();
  render(<MemberApp/>);
  await screen.findByRole('heading',{name:'집중 세션',level:3});
  await act(async()=>history.back());
  expect(await screen.findByRole('heading',{name:'대시보드',level:3})).toBeVisible();
  expect(screen.getByRole('button',{name:'대시보드'})).toHaveAttribute('aria-pressed','true');
  await act(async()=>history.forward());
  expect(await screen.findByRole('heading',{name:'집중 세션',level:3})).toBeVisible();
  expect(screen.getByRole('button',{name:'집중 세션'})).toHaveAttribute('aria-pressed','true');
 });
 it('does not reveal member screens or send a focus request when not authenticated',async()=>{
  window.history.replaceState(null,'','/?view=sessions');const fetch=vi.fn(async()=>new Response(JSON.stringify({error:{code:'AUTH_REQUIRED'}}),{status:401,headers:{'Content-Type':'application/json'}}));vi.stubGlobal('fetch',fetch);
  render(<MemberApp/>);await waitFor(()=>expect(fetch).toHaveBeenCalled());expect(screen.queryByRole('button',{name:'집중 시작'})).not.toBeInTheDocument();
  expect(fetch.mock.calls.every((args:unknown[])=>!String(args[0]).includes('/sessions'))).toBe(true);
 });
});

function stubMember(){
 vi.stubGlobal('fetch',vi.fn(async(input:string)=>{
  const path=String(input);
  const body=path.endsWith('/auth/me')?{user_id:'1',display_name:'회원',email:'member@example.invalid',providers:['EMAIL']}:
   path.endsWith('/extension-installations')?[]:path.endsWith('/sessions/current')?null:
   path.endsWith('/dashboard')?{current_session:null}: {items:[],has_more:false,next_cursor:null};
  return new Response(JSON.stringify(body),{headers:{'Content-Type':'application/json'}});
 }));
}
