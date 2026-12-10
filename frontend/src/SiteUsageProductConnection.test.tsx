import {fireEvent,render,screen,within} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import DailyUsagePanel from './DailyUsagePanel';import {listConfigs} from './additionalConfigApi';
const executor='00000000-0000-4000-8000-000000000001',policy='00000000-0000-4000-8000-000000000002';
const stored={config_id:policy,executor_id:executor,version:3,value:{kind:'SITE_TIME',policy_id:policy,version:3,scope:{host:'example.org'},enabled:true},deleted_at:null,saved_state:'SAVED',runtime_apply_state:'PENDING',saved_runtime_revision:3,applied_runtime_revision:null,next_focus_revision:3,updated_at:'2026-11-12T00:00:00.000Z'};
const json=(body:unknown)=>new Response(JSON.stringify(body),{headers:{'Content-Type':'application/json'}});
afterEach(()=>vi.unstubAllGlobals());
it('existing saved-config read feeds the selected daily and explicit period UI through actual client parsers',async()=>{
 const dates:string[]=[];const fetcher=vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{
  const u=new URL(String(input),'https://synthetic.invalid');expect(init?.method??'GET').toBe('GET');
  if(u.pathname==='/api/v1/amvp/configs'){expect(u.searchParams.get('executor_id')).toBe(executor);return json({items:[stored],has_more:false,next_cursor:null});}
  expect(u.pathname).toBe('/api/v1/amvp/site-time-policies/'+policy+'/usage');expect(u.searchParams.get('executor_id')).toBe(executor);const date=u.searchParams.get('date')!;dates.push(date);const base=Date.parse(date+'T00:00:00.000Z');
  return json({policy_id:policy,executor_id:executor,day_start_at:new Date(base-9*3600000).toISOString(),day_end_at:new Date(base+15*3600000).toISOString(),timezone:'Asia/Seoul',timezone_version:1,day_kind:'NORMAL',confirmed_ms:5000,budget_carry_debit_ms:7000,remaining_ms:null,daily_limit_ms:60000,active_reasons:[],enforcement_state:'UNKNOWN',next_usable_at:null,next_usable_status:'UNKNOWN',quality:'PARTIAL',as_of:'2026-11-12T00:00:05.000Z'});
 });vi.stubGlobal('fetch',fetcher);const rows=await listConfigs(executor);expect(rows[0].version).toBe(3);render(<DailyUsagePanel executor={executor} records={rows}/>);await screen.findByText('0분 5초');
 const field=screen.getByRole('group',{name:'선택한 사이트 정책의 기간별 기록'});const before=dates.length;fireEvent.click(within(field).getByRole('button',{name:'최근 7일'}));expect(dates).toHaveLength(before);
 fireEvent.change(within(field).getByLabelText('정책 기록 시작일'),{target:{value:'2026-11-10'}});fireEvent.change(within(field).getByLabelText('정책 기록 종료일'),{target:{value:'2026-11-11'}});fireEvent.click(within(field).getByRole('button',{name:'기간 기록 조회'}));const result=await screen.findByLabelText('사이트 정책 기간 기록');expect(result).toHaveTextContent('0분 10초');expect(result).toHaveTextContent('기간 전체 수집 완료를 뜻하지 않습니다');expect(result).not.toHaveTextContent('0분 24초');expect(dates.slice(before)).toEqual(['2026-11-10','2026-11-11']);expect(screen.getByText(/실제 제한: 미확인/)).toBeInTheDocument();expect(fetcher).toHaveBeenCalledTimes(4);
});
