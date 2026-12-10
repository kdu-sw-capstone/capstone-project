import type {TimeCompositionRow} from "./TimeComposition";

export type DonutSlice = TimeCompositionRow & {start: number; percent: number; angle: number; right: boolean};
const cx = 210, cy = 120, outer = 84, inner = 60;
const radians = (percent: number) => (percent / 100 * 2 - 0.5) * Math.PI;
const point = (angle: number, radius: number) => ({
  x: cx + Math.cos(angle) * radius,
  y: cy + Math.sin(angle) * radius
});
const xy = (p: {x: number; y: number}) => p.x + "," + p.y;

function sector(slice: DonutSlice, innerRadius:number) {
  const start = radians(slice.start), end = radians(slice.start + slice.percent);
  const large = slice.percent > 50 ? 1 : 0;
  return [
    "M", xy(point(start, outer)), "A", outer, outer, 0, large, 1, xy(point(end, outer)),
    "L", xy(point(end, innerRadius)), "A", innerRadius, innerRadius, 0, large, 0, xy(point(start, innerRadius)), "Z"
  ].join(" ");
}

function labelLayout(slices: DonutSlice[], showSmallLabels: boolean) {
  const candidates = slices.filter(slice => showSmallLabels || slice.percent >= 2)
    .sort((a,b) => b.percent - a.percent).slice(0, 6);
  return [false, true].flatMap(right => {
    const side = candidates.filter(slice => slice.right === right).map(slice => {
      const anchor = point(slice.angle, outer + 4);
      const elbow = point(slice.angle, outer + 14);
      return {slice, anchor, elbow, y: elbow.y};
    }).sort((a,b) => a.y - b.y);
    // Keep the natural radial elbow unless two labels would overlap.
    const gap = 35;
    for (let i = 1; i < side.length; ++i) side[i].y = Math.max(side[i].y, side[i-1].y + gap);
    for (let i = side.length-1; i >= 0; --i)
      side[i].y = Math.min(side[i].y, i+1 === side.length ? 220 : side[i+1].y - gap);
    return side;
  });
}

export default function GoalDonut({slices, formatAmount, showSmallLabels = false}: {
  slices: DonutSlice[]; formatAmount: (ms:number) => string; showSmallLabels?: boolean;
}) {
  const innerRadius=showSmallLabels?57:inner;
  return <>
    <g aria-hidden="true">{slices.map(slice => slices.length === 1
      ? <circle key={slice.key} cx={cx} cy={cy} r={(innerRadius+outer)/2} fill="none" stroke={slice.color} strokeWidth={outer-innerRadius}/>
      : <path key={slice.key} d={sector(slice,innerRadius)} fill={slice.color}/>)}</g>
    {labelLayout(slices, showSmallLabels).map(({slice, anchor, elbow, y}) => {
      const sign = slice.right ? 1 : -1, end = slice.right ? 406 : 14;
      const line = [anchor, elbow];
      // Shift crowded labels only after the line has cleared the ring.
      if (y !== elbow.y) line.push({x:cx + sign*100, y:elbow.y}, {x:cx + sign*114, y});
      line.push({x:end,y});
      const amount = formatAmount(slice.ms), textX = end - sign*4;
      const letters = Array.from(slice.name);
      const name = letters.length > 11 ? letters.slice(0,10).join("") + "…" : slice.name;
      return <g key={slice.key} data-goal-leader={slice.name}>
        <title>{slice.name + " · " + amount}</title>
        <polyline points={line.map(xy).join(" ")} fill="none" stroke={slice.color} strokeWidth="1.25"/>
        <circle cx={end} cy={y} r="2.5" fill={slice.color}/>
        <text x={textX} y={y-5} textAnchor={slice.right ? "end" : "start"} fill="var(--stat-ink)">
          <tspan x={textX}>{amount}</tspan>
          <tspan x={textX} dy="19">{name}</tspan>
        </text>
      </g>;
    })}
  </>;
}
