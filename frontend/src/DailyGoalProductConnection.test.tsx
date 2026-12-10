import {afterEach,it,expect,vi} from 'vitest';
import {cleanup,render,screen,fireEvent,waitFor,within} from '@testing-library/react';
import MemberApp from './MemberApp';import {clearCsrf} from './api';
const reply=(x:unknown,status=200)=>new Response(JSON.stringify(x),{status,headers:{'Content-Type':'application/json'}});
afterEach(()=>{cleanup();clearCsrf();vi.unstubAllGlobals();window.history.replaceState(null,'','/');});
it('existing settings save and dashboard reread use the same account goal resource (HTTP mock)',async()=>{
 let goal={goal_minutes:null as number|null,timezone:null as string|null,version:0,goal_effective_date:null as string|null,updated_at:null as string|null};let writes=0;
 const fetch=vi.fn(async(url:string,init?:RequestInit)=>{
  if(url.endsWith('/auth/csrf'))return reply({csrf_token:'synthetic'});
  if(url.endsWith('/auth/me'))return reply({user_id:'1',display_name:'Synthetic',email:null,providers:[]});
  if(url.endsWith('/extension-installations'))return reply([]);
  if(url.endsWith('/sessions/current'))return reply(null);
  if(url.endsWith('/dashboard'))return reply({current_session:null,recent_sessions:[],recent_access:[],summary:{quality:'NO_DATA'}});
  if(url==='/api/v1/daily-focus-goal'&&init?.method==='PUT'){
   expect(new Headers(init.headers).get('If-Match')).toBe('"0"');expect(new Headers(init.headers).get('Idempotency-Key')).toMatch(/^[a-f0-9-]{36}$/i);
   const body=JSON.parse(String(init.body));expect(body).toEqual({goal_minutes:65,timezone:'Asia/Seoul'});writes++;
   goal={...body,version:1,goal_effective_date:'2026-11-12',updated_at:'2026-11-12T00:00:00Z'};return reply(goal);
  }
  if(url==='/api/v1/daily-focus-goal/today')return reply({...goal,confirmed_ms:goal.timezone?60000:null,date:goal.timezone?'2026-11-12':null,last_confirmed_at:goal.timezone?'2026-11-12T00:01:00Z':null,time_status:goal.timezone?'CONFIRMED_LOWER_BOUND':'TIMEZONE_NOT_SET'});
  if(url.startsWith('/api/v1/sites'))return reply({items:[],next_cursor:null,has_more:false});
  if(url.includes('/statistics/'))return reply({quality:'NO_DATA'});
  return reply({error:{code:'UNAVAILABLE'}},503);
 });vi.stubGlobal('fetch',fetch);render(<MemberApp/>);
 const openGoal = async () => {
  fireEvent.click(await screen.findByRole('button',{name:'설정'}));
  fireEvent.click(await screen.findByRole('button',{name:'목표 수정'}));
  const section=await screen.findByRole('region',{name:'하루 집중 목표 설정'});
  await within(section).findByLabelText('목표 시간');
  return within(section);
 };
 const editor=await openGoal();
 fireEvent.change(editor.getByLabelText('목표 시간'),{target:{value:'1'}});
 fireEvent.change(editor.getByLabelText('목표 분'),{target:{value:'5'}});
 fireEvent.click(editor.getByText('시간대·목표 적용 기준'));
 fireEvent.change(editor.getByLabelText('계정 시간대'),{target:{value:'Asia/Seoul'}});
 fireEvent.click(editor.getByRole('button',{name:'목표 저장'}));
 await waitFor(()=>expect(screen.getByRole('button',{name:'목표 수정'})).toHaveAttribute('aria-expanded','false'),{timeout:4000});
 fireEvent.click(screen.getByRole('button',{name:'대시보드'}));
 const today=within(await screen.findByRole('region',{name:'오늘의 집중 목표'}));
 await today.findByText('0시간 1분');
 expect(today.getByRole('progressbar')).toHaveAttribute('max','3900000');
 const saved=await openGoal();
 expect(saved.getByLabelText('목표 시간')).toHaveValue(1);
 expect(saved.getByLabelText('목표 분')).toHaveValue(5);
 expect(writes).toBe(1);
 expect(fetch.mock.calls.some(([url])=>String(url).includes('analysis-jobs'))).toBe(false);
});
