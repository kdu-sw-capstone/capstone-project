import {useLayoutEffect,useRef,useState} from "react";

type Sample = Readonly<Record<string, number | null>>;
type Snapshot = {owner:string;period:string;bars:boolean;rows:readonly Sample[];max:number};
type Motion = {target:Snapshot;source:Snapshot|null;progress:number};
type Painted = {snapshot:Snapshot;motion:Motion|null};

function drawValue(motion:Motion,hour:number,series:string,value:number,max:number){
 const source=motion.source;
 const old=source?.rows[hour]?.[series];
 const from=source&&old!=null?old/source.max*max:0;
 return from+(value-from)*motion.progress;
}

function snapshotAtFrame({snapshot,motion}:Painted):Snapshot{
 if(!motion)return snapshot;
 return {...snapshot,rows:snapshot.rows.map((row,hour)=>Object.fromEntries(
  Object.entries(row).map(([series,value])=>
   [series,value===null?null:drawValue(motion,hour,series,value,snapshot.max)])))};
}

/** Only the drawing interpolates. Labels, totals and tooltips use the reported values. */
export function useHourlyChartMotion(owner:string,period:string,bars:boolean,ready:boolean,
                                     rows:readonly Sample[],max:number) {
 const last=useRef<Snapshot|null>(null);
 const painted=useRef<Painted|null>(null);
 const animation=useRef<number|undefined>(undefined);
 const [motion,setMotion]=useState<Motion|null>(null);

 useLayoutEffect(()=>()=>{
  if(animation.current!==undefined)window.cancelAnimationFrame(animation.current);
  last.current=null;
  painted.current=null;
 },[]);
 useLayoutEffect(()=>{
  const previous=last.current;
  if(previous&&previous.owner!==owner){last.current=null;painted.current=null;}
  if(!ready){
   window.cancelAnimationFrame(animation.current??0);
   if(motion)setMotion(null);
   return;
  }
  const target={owner,period,bars,rows,max};
  last.current=target;
  if(previous?.owner===owner&&previous.period===period&&previous.bars===bars){
   const active=motion?.target.period===period&&motion.target.owner===owner&&motion.target.bars===bars?motion:null;
   painted.current={snapshot:target,motion:active};
   return;
  }
  window.cancelAnimationFrame(animation.current??0);
  const preference=window.matchMedia?.("(prefers-reduced-motion: reduce)");
  if(!preference||preference.matches){painted.current={snapshot:target,motion:null};if(motion)setMotion(null);return;}
  const prior=painted.current;
  const source=prior?.snapshot.owner===owner&&!prior.snapshot.bars&&!bars&&prior.snapshot.rows.length===rows.length
   ?snapshotAtFrame(prior):null;
  const start=performance.now();
  const duration=440;
  setMotion({target,source,progress:0});
  const frame=(now:number)=>{
   const time=Math.min(1,Math.max(0,(now-start)/duration));
   if(time===1||preference.matches){setMotion(null);return;}
   setMotion({target,source,progress:1-(1-time)**3});
   animation.current=window.requestAnimationFrame(frame);
  };
  animation.current=window.requestAnimationFrame(frame);
 });

 return (hour:number,series:string,value:number)=>{
  if(!ready||!motion||motion.target.owner!==owner||motion.target.period!==period||motion.target.bars!==bars)return value;
  return drawValue(motion,hour,series,value,max);
 };
}
