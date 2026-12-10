import {render,screen,fireEvent,within,waitFor,cleanup} from '@testing-library/react';
import {afterEach,it,expect,vi} from 'vitest';import MemberApp from './MemberApp';import {clearCsrf} from './api';import {analysisRange} from './behaviorMetrics';import {todayKst,shiftDay} from './DashboardDatePicker';
const at='2026-11-12T00:00:00.000Z';
const metric={total_access:3,repeat_access:1,blocked_access:1,repeat_ratio:1/3,active_duration_ms:null,quality:'PARTIAL',as_of:at};
const unknown={total_access:null,repeat_access:null,blocked_access:null,repeat_ratio:null,active_duration_ms:null,quality:'NOT_COLLECTED',as_of:at};
const json=(v:unknown)=>new Response(JSON.stringify(v),{headers:{'Content-Type':'application/json'}});
afterEach(()=>{cleanup();clearCsrf();vi.unstubAllGlobals();window.history.replaceState(null,'','/');});
it('the authenticated Statistics slot reads official default dates then only the applied explicit range (HTTP mock)',async()=>{
 const access:string[]=[];vi.stubGlobal('fetch',vi.fn(async(url:string)=>{
  if(url.endsWith('/auth/me'))return json({user_id:'42',display_name:'Synthetic',email:null,providers:[]});
  if(url.endsWith('/extension-installations'))return json([]);
  if(url.endsWith('/dashboard'))return json({current_session:null,recent_sessions:[],recent_access:[],summary:{quality:'NO_DATA'}});
  if(url.endsWith('/daily-focus-goal/today'))return json({goal_minutes:null,timezone:null,version:0,confirmed_ms:null,goal_effective_date:null,updated_at:null,last_confirmed_at:null,date:null,time_status:'TIMEZONE_NOT_SET'});
  if(url.includes('/access-events?')&&url.includes('limit=100')){access.push(url);return json({items:[],next_cursor:null});}
  if(url.includes('/statistics/summary'))return json(metric);
  if(url.includes('/statistics/targets')||url.startsWith('/api/v1/sites'))return json({items:[],next_cursor:null,has_more:false});
  return json({items:[],next_cursor:null});
 }));render(<MemberApp/>);
 const today=todayKst(),start=shiftDay(today,-2),end=shiftDay(today,-1);
 await screen.findByRole("button",{name:"00시 · 기록된 접근 없음"},{timeout:4000});
 const afterDashboard=access.length;
 fireEvent.click(screen.getByRole("button",{name:"통계 분석"}));
 await waitFor(()=>expect(access.length).toBeGreaterThan(afterDashboard));
 const matches=(u:string,from:string,to:string)=>{
  const query=new URL(u,"https://fixture.invalid").searchParams;
  return query.get("from_date")===from&&query.get("to_date")===to;
 };
 expect(access.slice(afterDashboard).some(u=>matches(u,today,today))).toBe(true);
 fireEvent.click(screen.getByRole("button",{name:"통계 기간 선택"}));
 const calendar=within(screen.getByRole("dialog",{name:"통계 기간 선택"}));
 if(start.slice(0,7)!==today.slice(0,7))fireEvent.click(calendar.getByRole("button",{name:"통계 이전 달"}));
 fireEvent.click(calendar.getByRole("button",{name:start}));
 if(start.slice(0,7)!==end.slice(0,7))fireEvent.click(calendar.getByRole("button",{name:"통계 다음 달"}));
 fireEvent.click(calendar.getByRole("button",{name:end}));
 expect(access.some(u=>matches(u,start,end))).toBe(false);
 fireEvent.click(calendar.getByRole("button",{name:"적용"}));
 await waitFor(()=>expect(access.some(u=>matches(u,start,end))).toBe(true));
});

it('empty date pair delegates to the existing Server default; a partial pair stays invalid',()=>{expect(analysisRange('','')).toBe('');expect(()=>analysisRange('2026-11-10','')).toThrow();expect(()=>analysisRange('','2026-11-11')).toThrow();});
