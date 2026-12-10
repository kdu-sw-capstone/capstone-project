export type PlotPoint={x:number;y:number};
export type CubicSegment={from:PlotPoint;c1:PlotPoint;c2:PlotPoint;to:PlotPoint};
/** Fritsch–Carlson limited Hermite interpolation of one known run only. */
export function monotoneSegments(points:PlotPoint[]):CubicSegment[]{
 if(points.some(p=>!Number.isFinite(p.x)||!Number.isFinite(p.y))||points.some((p,i)=>i>0&&p.x<=points[i-1]!.x))throw Error("Invalid ordered chart points");
 if(points.length<2)return [];
 const h=points.slice(1).map((p,i)=>p.x-points[i]!.x),d=points.slice(1).map((p,i)=>(p.y-points[i]!.y)/h[i]!);
 const m=points.map((_,i)=>{if(i===0)return d[0]!;if(i===points.length-1)return d.at(-1)!;const left=d[i-1]!,right=d[i]!;if(left*right<=0)return 0;const w1=2*h[i]!+h[i-1]!,w2=h[i]!+2*h[i-1]!;return (w1+w2)/(w1/left+w2/right);});
 for(let i=0;i<d.length;i++){const delta=d[i]!;if(delta===0){m[i]=0;m[i+1]=0;continue;}const a=m[i]!/delta,b=m[i+1]!/delta,ratio=a*a+b*b;if(ratio>9){const scale=3/Math.sqrt(ratio);m[i]=scale*a*delta;m[i+1]=scale*b*delta;}}
 return points.slice(1).map((to,i)=>({from:points[i]!,c1:{x:points[i]!.x+h[i]!/3,y:points[i]!.y+m[i]!*h[i]!/3},c2:{x:to.x-h[i]!/3,y:to.y-m[i+1]!*h[i]!/3},to}));
}
export function monotonePath(points:PlotPoint[]){if(!points.length)return "";const segments=monotoneSegments(points);return `M ${points[0]!.x},${points[0]!.y}`+segments.map(s=>` C ${s.c1.x},${s.c1.y} ${s.c2.x},${s.c2.y} ${s.to.x},${s.to.y}`).join("");}
