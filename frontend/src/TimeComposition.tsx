import {useId} from "react";
import GoalDonut from "./GoalDonut";
export type TimeCompositionRow={key:string;name:string;ms:number;color:string;textColor?:string;selected?:boolean};
export function formatTimeAmount(ms:number){const total=Number((ms/60000).toFixed(1));return Math.floor(total/60)+"시간 "+Number((total%60).toFixed(1))+"분";}
function formatCompositionShare(ms:number,total:number){
 const percent=total?ms/total*100:0;
 if(percent>0&&percent<0.05)return "<0.1%";
 if(percent>99.95&&percent<100)return ">99.9%";
 return percent.toFixed(1)+"%";
}
/** Supplied quantities only. This view neither attributes events nor invents session records. */
export default function TimeComposition({rows,label,emptyMessage,footer,onToggle,unavailable=false,emptyBreakdown=false,formatAmount=formatTimeAmount,goalLabels=false,purposeLabels=false}:{rows:TimeCompositionRow[]|undefined;label:string;emptyMessage:string;footer:string;onToggle?:(key:string)=>void;unavailable?:boolean;emptyBreakdown?:boolean;formatAmount?:(ms:number)=>string;goalLabels?:boolean;purposeLabels?:boolean}){
 const id=useId(),known=rows??[],visible=known.filter(r=>r.selected!==false&&r.ms>0),total=visible.reduce((n,r)=>n+r.ms,0);let offset=0;
 const leaderLabels=goalLabels||purposeLabels;
 const shares=visible.map(row=>row.ms/total*100);
 const minimum=2.25;
 const needsMinimum=purposeLabels&&shares.length>1&&shares.length*minimum<100&&shares.some(share=>share<minimum);
 const available=100-shares.length*minimum;
 const excess=shares.reduce((sum,share)=>sum+Math.max(0,share-minimum),0);
 const slices = visible.map((row,index) => {
  const share=shares[index];
  // Keep the thinnest slivers legible while showing the measured share in the legend.
  const percent=needsMinimum?minimum+available*Math.max(0,share-minimum)/excess:share;
  const start=offset;
  offset += percent;
  const single = visible.length === 1;
  const angle = single ? (leaderLabels ? Math.PI/2 : 0) : (start+percent/2)/100*2*Math.PI-Math.PI/2;
  return {...row, start, percent, angle, right: single ? !leaderLabels : Math.cos(angle)>=0};
 });
 const legend = goalLabels ? [...known].sort((a,b)=>b.ms-a.ms) : known;
 const totalText=formatAmount(total);
 const totalParts=leaderLabels&&/^\d+(?:시간|분|초)(?: \d+(?:시간|분|초))*$/.test(totalText)
   ? [...totalText.matchAll(/(\d+)(시간|분|초)/g)] : [];
 return <div className={goalLabels?"statistics-session-composition statistics-goal-composition":"statistics-purpose-composition"+(purposeLabels?" statistics-purpose-donut":"")}>{total>0?<div className="statistics-session-donut" role="img" aria-labelledby={id} aria-describedby={purposeLabels?id+"-breakdown":undefined}><svg className="chart-motion-round" viewBox={leaderLabels?"0 0 420 240":"110 20 200 200"} aria-hidden="true">{leaderLabels ? <GoalDonut slices={slices} formatAmount={formatAmount} showSmallLabels={purposeLabels}/> : <><circle cx="210" cy="120" r="72" fill="none" stroke="var(--stat-border)" strokeWidth="20"/>{slices.map(s=><circle key={s.key} cx="210" cy="120" r="72" fill="none" stroke={s.color} strokeWidth="20" pathLength="100" strokeDasharray={`${s.percent} ${100-s.percent}`} strokeDashoffset={-s.start} transform="rotate(-90 210 120)"/>)}</>}</svg><span id={id}><strong className={leaderLabels?"statistics-goal-donut-total":undefined} aria-label={leaderLabels?totalText:undefined}>{totalParts.length?totalParts.map((part)=><span key={part[2]} aria-hidden="true">{part[1]}<small>{part[2]}</small></span>):totalText}</strong><small className={leaderLabels?"sr-only":undefined}>{label}</small></span>{purposeLabels&&<div className="sr-only" id={id+"-breakdown"}>{visible.map(row=>formatAmount(row.ms)+" "+row.name+" "+formatCompositionShare(row.ms,total)).join(" · ")}</div>}</div>:unavailable?<div className="statistics-session-donut" role="img" aria-label={label+" 미수집"}><svg viewBox={leaderLabels?"0 0 420 240":"110 20 200 200"} aria-hidden="true"><circle cx="210" cy="120" r="72" fill="none" stroke="var(--stat-border)" strokeWidth={purposeLabels?"24":"20"}/></svg><span><strong>—</strong><small>{label}</small></span></div>:<div className="statistics-reference-empty" role="status">{emptyMessage}</div>}{known.length>0&&<ul tabIndex={goalLabels?0:undefined} aria-label={goalLabels?"목표별 집중시간 구성 목록":undefined}>{legend.map(row=>{const selected=row.selected!==false;return <li key={row.key}><i style={{background:row.color}}/><span>{onToggle?<button type="button" className="composition-legend-toggle" aria-pressed={selected} aria-describedby={goalLabels?undefined:id+"-"+row.key} onClick={()=>onToggle(row.key)}>{row.name}</button>:row.name}{goalLabels?<small>{unavailable?"—":formatAmount(row.ms)+" · "+(selected?formatCompositionShare(row.ms,total):"선택 제외")}</small>:<small id={id+"-"+row.key}>
     <strong>{unavailable?"—":formatAmount(row.ms)}</strong>
     {!unavailable&&<>{" "}<span>{selected?formatCompositionShare(row.ms,total):"선택 제외"}</span></>}
    </small>}</span></li>;})}</ul>}{emptyBreakdown&&known.length===0&&<ul className="statistics-composition-empty-breakdown"><li>표시할 집중 기록이 없습니다.</li></ul>}{footer&&<small>{footer}</small>}</div>;
}
