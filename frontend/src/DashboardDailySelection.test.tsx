import {useState,type ReactNode} from "react";
import {DashboardRefreshContext} from "./DashboardRefreshContext";
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {DailyFocusBars} from './DashboardCharts';
const reply=(n:number|null)=>new Response(JSON.stringify({total_access:n===null?null:0,repeat_access:n===null?null:0,blocked_access:n===null?null:0,repeat_ratio:null,active_duration_ms:n,quality:n===null?'NOT_COLLECTED':'PARTIAL',as_of:'2026-11-17T00:00:00Z'}),{status:200,headers:{'Content-Type':'application/json'}});
const ready=()=>screen.findByRole('img',{name:/최근 7일 확인된 집중 시간/});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it('날짜 hover는 조회된 집중량만 표시하고 leave로 닫는다',async()=>{
 const fetch=vi.fn(async()=>reply(167366));vi.stubGlobal('fetch',fetch);renderDaily(<DailyFocusBars owner="A" to="2026-11-17"/>);await ready();expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();const day=screen.getByRole('button',{name:'11월 11일 · 확인된 집중 2.8분'});fireEvent.mouseEnter(day);expect(screen.getByRole('tooltip')).toHaveTextContent('2.8분11월 11일');fireEvent.mouseLeave(day);expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();expect(fetch).toHaveBeenCalledTimes(7);
});
it('0과 미확인은 구분하고 오늘의 미공급 확정/미확정 분해를 만들지 않는다',async()=>{
 vi.stubGlobal('fetch',vi.fn(async(raw:string)=>reply(raw.includes('2026-11-11')?null:0)));renderDaily(<DailyFocusBars owner="A" to="2026-11-17"/>);await ready();fireEvent.click(screen.getByRole('button',{name:'11월 11일 · 집중 시간 미확인'}));expect(screen.getByRole('tooltip')).toHaveTextContent('집중 시간 미확인');expect(screen.getByRole('tooltip')).not.toHaveTextContent('0분');fireEvent.click(screen.getByRole('button',{name:'11월 17일 · 확인된 집중 0분'}));expect(screen.getByRole('tooltip')).toHaveTextContent('0분');expect(screen.getByRole('tooltip')).not.toHaveTextContent('미확정');
});
it('focus/Escape/blur와 다른 날짜의 늦은 leave를 구분한다',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>reply(60000)));renderDaily(<DailyFocusBars owner="A" to="2026-11-17"/>);await ready();const a=screen.getByRole('button',{name:'11월 11일 · 확인된 집중 1분'}),b=screen.getByRole('button',{name:'11월 17일 · 확인된 집중 1분'});fireEvent.mouseEnter(a);fireEvent.focus(b);fireEvent.mouseLeave(a);expect(screen.getByRole('tooltip')).toHaveAttribute('id',b.getAttribute('aria-describedby'));fireEvent.keyDown(b,{key:'Escape'});expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();fireEvent.focus(b);fireEvent.blur(b);expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
});
it('재조회 시작에 선택을 폐기하고 완료 이후 새 값만 선택한다',async()=>{
 let phase=0;const pending:Array<()=>void>=[];vi.stubGlobal('fetch',vi.fn(()=>phase?new Promise<Response>(r=>pending.push(()=>r(reply(120000)))):Promise.resolve(reply(60000))));renderDaily(<DailyFocusBars owner="A" to="2026-11-17"/>);await ready();fireEvent.click(screen.getByRole('button',{name:'11월 17일 · 확인된 집중 1분'}));phase=1;fireEvent.click(screen.getByRole('button',{name:'대시보드 다시 조회'}));expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();await waitFor(()=>expect(pending).toHaveLength(7));pending.forEach(r=>r());await ready();expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();fireEvent.click(screen.getByRole('button',{name:'11월 17일 · 확인된 집중 2분'}));expect(screen.getByRole('tooltip')).toHaveTextContent('2분');
});
it('owner/기간 변경과 언마운트 이후에는 과거 선택을 남기지 않는다',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>reply(60000)));const v=renderDaily(<DailyFocusBars owner="A" to="2026-11-17"/>);await ready();fireEvent.click(screen.getByRole('button',{name:'11월 17일 · 확인된 집중 1분'}));v.rerender(<DailyFocusBars owner="B" to="2026-11-18"/>);expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();await ready();expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();fireEvent.click(screen.getByRole('button',{name:'11월 18일 · 확인된 집중 1분'}));v.unmount();expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
});

function renderDaily(child:ReactNode){function Wrapper(){const [epoch,setEpoch]=useState(0);return <DashboardRefreshContext.Provider value={epoch}><button onClick={()=>setEpoch(n=>n+1)}>대시보드 다시 조회</button>{child}</DashboardRefreshContext.Provider>;}return render(<Wrapper/>);}
