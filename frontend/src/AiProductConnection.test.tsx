import {afterEach,it,expect,vi} from 'vitest';
import {cleanup,render,screen,fireEvent,within} from '@testing-library/react';
import MemberApp from './MemberApp';import {clearCsrf} from './api';
const reply=(x:unknown,status=200)=>new Response(JSON.stringify(x),{status,headers:{'Content-Type':'application/json'}});
afterEach(()=>{cleanup();clearCsrf();vi.unstubAllGlobals();vi.unstubAllEnvs();window.history.replaceState(null,'','/');});
it('renders saved dashboard feedback and navigates to statistics without generation (HTTP mock)',async()=>{
 let analysisReads=0,posts=0;const fetch=vi.fn(async(url:string,init?:RequestInit)=>{
  if(url.endsWith('/auth/me'))return reply({user_id:'1',display_name:'Synthetic',email:null,providers:[]});
  if(url.endsWith('/extension-installations'))return reply([]);
  if(url.endsWith('/sessions/current'))return reply(null);
  if(url.endsWith('/dashboard'))return reply({current_session:null,recent_sessions:[],recent_access:[],summary:{quality:'NO_DATA'}});
  if(url.endsWith('/daily-focus-goal/today'))return reply({goal_minutes:null,timezone:null,version:0,goal_effective_date:null,updated_at:null,confirmed_ms:null,last_confirmed_at:null,date:null,time_status:'TIMEZONE_NOT_SET'});
  if(url.endsWith('/analysis-consent'))return reply({accepted:false,notice_version:null,version:0,provider_configured:false});
  if(url.startsWith('/api/v1/analysis-jobs')){
   if(init?.method==='POST'){posts++;throw Error('Opening or navigating must not submit');}
   analysisReads++;const query=new URL(url,'https://fixture.invalid').searchParams;return reply({items:[{job_id:'00000000-0000-4000-8000-000000000001',from_date:query.get('from_date'),to_date:query.get('to_date'),status:'SUCCEEDED',result:{observations:[{text:'합성 저장 결과 · 1800000 ms',metric_ids:['active_duration_ms']}],suggestions:[],metrics:[{metric_id:'active_duration_ms',value:1800000,unit:'ms'}],limitations:['Synthetic saved fixture; not a model call'],generated_at:'2026-11-07T12:00:00Z'}}],next_cursor:null,has_more:false});
  }
  if(url.startsWith('/api/v1/sites'))return reply({items:[],next_cursor:null,has_more:false});
  if(url.includes('/statistics/targets'))return reply({items:[],next_cursor:null,has_more:false});
  if(url.includes('/access-events')||url.includes('/sessions?'))return reply({items:[],next_cursor:null,has_more:false});
  if(url.includes('/statistics/'))return reply({quality:'NO_DATA'});
  return reply({error:{code:'UNAVAILABLE'}},503);
 });vi.stubGlobal('fetch',fetch);render(<MemberApp/>);
 const launch=await screen.findByRole('button',{name:'AI 피드백 보기'});expect(analysisReads).toBe(0);fireEvent.click(launch);
 const panel=await screen.findByRole('dialog',{name:'AI 집중 피드백'});
 await within(panel).findByRole('heading',{name:/30분 동안 집중했어요/});
 expect(analysisReads).toBe(1);
 expect(within(panel).queryByRole('button',{name:'새 피드백 생성'})).not.toBeInTheDocument();
 expect(within(panel).queryByText('분석 정보 · 다시 조회')).not.toBeInTheDocument();
 fireEvent.click(within(panel).getByRole('button',{name:'통계 열기'}));
 expect(await screen.findByRole('heading',{name:'통계 분석'})).toBeVisible();
 expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
 expect(posts).toBe(0);
});
