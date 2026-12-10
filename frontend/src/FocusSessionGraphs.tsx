import TimeComposition,{formatTimeAmount as focusAmount} from "./TimeComposition";
import {Fragment} from "react";
const clock=(percent:number)=>{const value=Math.min(1440,Math.floor(percent/100*1440+1e-7));return Math.floor(value/60).toString().padStart(2,"0")+":"+(value%60).toString().padStart(2,"0");};
import type {Session} from "./FocusShared";
import {shiftDay} from "./DashboardDatePicker";
import type {StatisticsRange} from "./StatisticsRangePicker";
const DAY=86400000,OFFSET=9*3600000;
export type SessionSpan={id:string;day:string;from:number;to:number};
/** Session elapsed spans are not claimed as measured active-focus intervals. */
export function sessionSpans(sessions:Session[],range:StatisticsRange):SessionSpan[]{const out:SessionSpan[]=[],seen=new Set<string>();for(const s of sessions){if(seen.has(s.session_id))continue;seen.add(s.session_id);if(s.execution_status!=="ENDED"||s.record_status!=="COMPLETE"||!s.started_at||!s.ended_at)continue;const from=Date.parse(s.started_at),to=Date.parse(s.ended_at);if(!Number.isFinite(from)||!Number.isFinite(to)||to<=from)continue;const start=Math.max(from,Date.parse(range.from+"T00:00:00+09:00")),end=Math.min(to,Date.parse(shiftDay(range.to,1)+"T00:00:00+09:00"));for(let t=start;t<end;){const day=new Date(t+OFFSET).toISOString().slice(0,10),midnight=Date.parse(day+"T00:00:00+09:00"),next=Math.min(end,midnight+DAY);out.push({id:s.session_id,day,from:(t-midnight)/DAY*100,to:(next-midnight)/DAY*100});t=next;}}return out;}
export function FocusSessionGrid({sessions,range,readError=false,goalNames}:{sessions:Session[]|undefined;range:StatisticsRange;readError?:boolean;goalNames?:Readonly<Record<string,string|null>>}){const spans=sessionSpans(sessions??[],range),days=(Date.parse(range.to)-Date.parse(range.from))/DAY+1;return <div className="statistics-session-timeline"><div className="statistics-session-axis" aria-hidden="true"><span>날짜</span><div>{Array.from({length:13},(_,i)=>i*2).map(h=><span key={h} data-intermediate-hour={h%4!==0} style={{left:h/24*100+"%"}}>{String(h).padStart(2,"0")}:00</span>)}</div></div><div className="statistics-session-scroll" role="region" aria-label="날짜별 집중 세션 구간" tabIndex={0}>{Array.from({length:days},(_,i)=>shiftDay(range.to,-i)).map((day,i)=><Fragment key={day}>{(i===0||day.slice(0,7)!==shiftDay(day,1).slice(0,7))&&<div className="statistics-session-month">{day.slice(0,4)}년 {Number(day.slice(5,7))}월</div>}<div className="statistics-session-row"><time dateTime={day} aria-label={day}>{Number(day.slice(8))}일</time><div>{spans.filter(s=>s.day===day).map((s,i)=><span key={s.id+":"+i} className="statistics-session-span chart-motion-width" data-goal-state={sessionGoal(s.id,goalNames).state} data-goal-key={sessionGoal(s.id,goalNames).key} style={{left:s.from+"%",width:(s.to-s.from)+"%",backgroundColor:sessionGoal(s.id,goalNames).color}} role="img" aria-label={day+" · "+clock(s.from)+"–"+clock(s.to)+" · 세션 경과 구간"} title={sessionGoal(s.id,goalNames).name+" · 세션 시작–종료 · 일시정지 포함 가능"}/> )}</div></div></Fragment>)}</div>{(sessions===undefined||!spans.length)&&<p className="statistics-session-empty" role="status">{readError?"세션 시간표를 확인하지 못했습니다.":sessions===undefined?"세션 기록 확인 중":"시작·종료가 확인된 세션이 없습니다."}</p>}<small>세션 시작–종료 구간 · 실제 집중량과 별도</small></div>;}
export {focusAmount};

export function goalFocusAmount(ms:number){
 if(ms>0&&ms<1000)return "1초 미만";
 if(ms>=1000&&ms<60000)return `${Math.floor(ms/1000)}초`;
 const total=Math.floor(ms/60000);
 const hours=Math.floor(total/60),minutes=total%60;
 return hours===0?`${minutes}분`:minutes===0?`${hours}시간`:`${hours}시간 ${minutes}분`;
}
export function sessionGoal(id:string,goalNames?:Readonly<Record<string,string|null>>){
 const value=goalNames&&Object.hasOwn(goalNames,id)?goalNames[id]:undefined;
 if(value===null)return {key:"none",name:"목표 없음",state:"NONE" as const,color:"var(--goal-none)"};
 if(typeof value!=="string"||!value.trim())return {key:"unconfirmed",name:"목표 연결 미확인",state:"UNCONFIRMED" as const,color:"var(--goal-unconfirmed)"};
 const name=value.trim();
 let hash=2166136261;
 for(const c of name)hash=Math.imul(hash^c.codePointAt(0)!,16777619);
 const paletteIndex=(hash>>>0)%8;
 return {key:"name:"+name,name,state:"NAMED" as const,color:`var(--goal-color-${paletteIndex})`};
}
export function focusGoalRows(sessions:Session[]|undefined,goalNames?:Readonly<Record<string,string|null>>){const groups=new Map<string,ReturnType<typeof sessionGoal>&{ms:number}>(),seen=new Set<string>();for(const s of sessions??[]){if(seen.has(s.session_id)||s.execution_status!=="ENDED"||s.record_status!=="COMPLETE"||!Number.isFinite(s.active_duration_ms)||s.active_duration_ms<=0)continue;seen.add(s.session_id);const goal=sessionGoal(s.session_id,goalNames),prior=groups.get(goal.key);groups.set(goal.key,{...goal,ms:(prior?.ms??0)+s.active_duration_ms});}return [...groups.values()];}
export function FocusSessionComposition({sessions,goalNames,showFooter=true}:{sessions:Session[]|undefined;goalNames?:Readonly<Record<string,string|null>>;showFooter?:boolean}) {
 return <TimeComposition goalLabels formatAmount={goalFocusAmount} rows={focusGoalRows(sessions,goalNames)}
   label="종료 세션 집중량" emptyMessage="확인된 종료 세션 집중량이 없습니다." unavailable={sessions===undefined}
   emptyBreakdown={sessions===undefined} footer={showFooter?"기록 확인된 종료 세션 기준 · 기간 합계 집계와 별도":""}/>;
}

export function FocusGoalBars({sessions,goalNames}:{sessions:Session[]|undefined;goalNames?:Readonly<Record<string,string|null>>}){const rows=focusGoalRows(sessions,goalNames);return <div className="statistics-focus-goal-bars" aria-label="목표별 집중 시간">{rows.length?<ul>{rows.map(r=><li key={r.key}><div><span>{r.name}</span><strong>{goalFocusAmount(r.ms)}</strong></div><div className="statistics-goal-color-bar chart-motion-width" style={{background:r.color}} aria-hidden="true"/></li>)}</ul>:<p className="sr-only" role="status">표시할 집중 기록이 없습니다.</p>}<small>기록 확인된 종료 세션 기준 · 기간 합계 집계와 별도</small></div>;}
