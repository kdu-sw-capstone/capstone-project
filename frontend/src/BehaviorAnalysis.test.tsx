import {act,fireEvent,render,screen,within} from '@testing-library/react';
import {beforeEach,expect,it,vi} from 'vitest';
import BehaviorAnalysis from './BehaviorAnalysis';
import {analysisRange,parseMetrics,parseHourly} from './behaviorMetrics';
const api=vi.hoisted(()=>vi.fn());vi.mock('./api',async original=>({...await original<typeof import('./api')>(),request:api,message:(e:Error)=>e.message}));
const at='2026-11-12T00:00:00.000Z';
const row=(n:number|null=null)=>({total_access:n,repeat_access:n===null?null:0,blocked_access:n===null?null:0,repeat_ratio:n===null||n===0?null:0,active_duration_ms:null,quality:n===null?'NOT_COLLECTED':n===0?'NO_DATA':'PARTIAL',as_of:at});
const hours=()=>Array.from({length:24},()=>row());
const props={ownerKey:'owner-A',from:'2026-11-11',to:'2026-11-12'};
beforeEach(()=>{api.mockReset();api.mockImplementation((path:string)=>Promise.resolve(path.includes('/hourly')?hours():row(2)));});
it('replaces unavailable placeholder with existing summary/hourly reads and preserves all unknown hours',async()=>{render(<BehaviorAnalysis {...props}/>);const table=await screen.findByRole('table');expect(within(table).getAllByRole('row')).toHaveLength(25);expect(within(table).getAllByText('미수집')).toHaveLength(24);expect(within(table).getAllByText('미확인')).toHaveLength(120);expect(api).toHaveBeenCalledTimes(2);expect(api.mock.calls.map(c=>c[0])).toEqual(['/statistics/summary?from_date=2026-11-11&to_date=2026-11-12','/statistics/hourly?from_date=2026-11-11&to_date=2026-11-12']);});
it('late receipt requery replaces whole snapshot, not appends, and does not average ratios',async()=>{let response=hours();api.mockImplementation((path:string)=>Promise.resolve(path.includes('/hourly')?response:row(2)));render(<BehaviorAnalysis {...props}/>);await screen.findByRole('table');response=hours();response[0]={...row(2),repeat_access:1,repeat_ratio:.5};fireEvent.click(screen.getByRole('button',{name:'분석 다시 조회'}));await screen.findByText('50.0%');expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(25);fireEvent.click(screen.getByRole('button',{name:'분석 다시 조회'}));await screen.findByText('50.0%');expect(within(screen.getByRole('table')).getAllByText('50.0%')).toHaveLength(1);});
it('rejects invalid denominator/counts and never turns null into zero',()=>{expect(parseMetrics(row()).total_access).toBeNull();expect(parseMetrics(row(0)).repeat_ratio).toBeNull();for(const bad of [{...row(2),repeat_access:3},{...row(2),repeat_ratio:.5},{...row(),repeat_ratio:0},{...row(0),repeat_ratio:0},{...row(2),quality:'NOT_COLLECTED'},{...row(2),total_access:Number.MAX_SAFE_INTEGER+1}])expect(()=>parseMetrics(bad)).toThrow();});
it('rejects missing/duplicate positional hours and mixed retrieval snapshots',()=>{expect(()=>parseHourly(hours().slice(1))).toThrow();const mixed=hours();mixed[3]={...mixed[3],as_of:'2026-11-12T01:00:00.000Z'};expect(()=>parseHourly(mixed)).toThrow();});
it('strict dates and inclusive 366-day request range; no UI timezone conversion',()=>{expect(()=>analysisRange('2026-02-30','2026-03-01')).toThrow();expect(()=>analysisRange('2026-11-12','2026-11-11')).toThrow();expect(analysisRange('2026-01-01','2027-01-01')).toContain('from_date');expect(()=>analysisRange('2026-01-01','2027-01-02')).toThrow();});
it('isolates summary failure from hourly success and hourly failure from summary',async()=>{api.mockImplementation((path:string)=>path.includes('/summary')?Promise.reject(Error('summary failed')):Promise.resolve(hours()));const v=render(<BehaviorAnalysis {...props}/>);await screen.findByRole('table');expect(screen.getByRole('alert')).toHaveTextContent('summary failed');v.unmount();api.mockImplementation((path:string)=>path.includes('/hourly')?Promise.reject(Error('hourly failed')):Promise.resolve(row(2)));render(<BehaviorAnalysis {...props}/>);await screen.findByRole('alert');expect(screen.getByLabelText('접근 지표')).toHaveTextContent('2');expect(screen.queryByRole('table')).not.toBeInTheDocument();});
it('owner/period change discards fully completed old snapshot and immediately hides stale values',async()=>{const pending:{path:string;resolve:(v:unknown)=>void}[]=[];api.mockImplementation((path:string)=>new Promise(r=>pending.push({path,resolve:r})));const v=render(<BehaviorAnalysis {...props}/>);api.mockImplementation((path:string)=>Promise.resolve(path.includes('/hourly')?hours():row(3)));v.rerender(<BehaviorAnalysis {...props} ownerKey="owner-B" from="2026-11-12"/>);await screen.findByRole('table');expect(pending).toHaveLength(2);await act(async()=>{for(const p of pending)p.resolve(p.path.includes('/hourly')?Array.from({length:24},()=>row(999)):row(999));});expect(screen.queryByText('999')).not.toBeInTheDocument();expect(screen.getByLabelText('접근 지표')).toHaveTextContent('3');});
it('no owner or invalid range sends no request',async()=>{render(<BehaviorAnalysis {...props} ownerKey=""/>);await screen.findAllByRole('alert');expect(api).not.toHaveBeenCalled();});
it('accepts existing Java Instant precision but rejects invalid dates and offsets',()=>{for(const as_of of ['2026-11-12T00:00:00Z','2026-11-12T00:00:00.123456789Z'])expect(parseMetrics({...row(),as_of}).as_of).toBe(as_of);for(const as_of of ['2026-02-30T00:00:00Z','2026-11-12T25:00:00Z','2026-11-12T00:00:00+09:00'])expect(()=>parseMetrics({...row(),as_of})).toThrow();});
it('independent counterexample: NO_DATA cannot describe a positive access denominator',()=>{expect(()=>parseMetrics({...row(2),quality:'NO_DATA'})).toThrow();});
it('valid zero remains no-data; partial and review labels do not claim complete',async()=>{const rows=hours();rows[0]=row(0);rows[1]={...row(1),quality:'REVIEW_REQUIRED'};api.mockImplementation((path:string)=>Promise.resolve(path.includes('/hourly')?rows:row(2)));render(<BehaviorAnalysis {...props}/>);await screen.findByRole('table');expect(screen.getByText('자료 없음')).toBeInTheDocument();expect(screen.getByText('추가 확인 필요')).toBeInTheDocument();expect(screen.queryByText('수집 완료')).not.toBeInTheDocument();});

it('preserves a confirmed sessionless visit when repeat classification is unavailable',()=>{
 const visit={...row(1),repeat_access:null,repeat_ratio:null};
 expect(parseMetrics(visit)).toMatchObject({total_access:1,blocked_access:0,repeat_access:null,repeat_ratio:null});
 const interval=hours().map((value,hour)=>hour===18?visit:value);
 expect(parseHourly(interval)[18].total_access).toBe(1);
 for(const bad of [{...visit,repeat_ratio:0},{...visit,quality:'COMPLETE'},{...visit,total_access:0}])expect(()=>parseMetrics(bad)).toThrow();
});

it('shows the received General visit from the second page at its KST hour with repeat unclassified',async()=>{
 const visit={...row(1),repeat_access:null,repeat_ratio:null};
 const hourly=hours().map((r,h)=>h===18?visit:r);
 api.mockImplementation((path:string)=>Promise.resolve(path.startsWith('/statistics/hourly')?hourly:path.startsWith('/statistics/summary')?visit:path.includes('cursor=next')?{items:[{event_id:'receipt',purpose:'GENERAL',occurred_at:'2026-11-12T09:04:00.000Z'}],next_cursor:null}:{items:[],next_cursor:'next'}));
 render(<BehaviorAnalysis {...props} compact/>);
 expect(await screen.findByRole('button',{name:'일반 1회'})).toBeInTheDocument();
 fireEvent.click(screen.getByRole("button",{name:"18시 · 1회"}));
   expect(screen.getByRole("tooltip")).toHaveTextContent("일반 1회");
   expect(screen.getByRole("tooltip")).not.toHaveTextContent("04분");
 expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
