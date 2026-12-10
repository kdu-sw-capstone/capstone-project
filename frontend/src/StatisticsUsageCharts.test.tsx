import {cleanup,fireEvent,render,screen} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import {SiteTimeBars,SiteTimeChart,TimeLineChart,validPreview,type SyntheticUsagePreview} from "./StatisticsUsageCharts";
import {parseForegroundUsage,selectForegroundSites} from "./StatisticsUsagePanel";
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
const preview:SyntheticUsagePreview={kind:"SYNTHETIC_PREVIEW",owner:"A",from:"2026-11-18",to:"2026-11-18",flow:[{label:"00시",minutes:0}],hours:[{label:"00시",minutes:0}],sites:[{host:"a.test",minutes:12},{host:"b.test",minutes:0}]};
it("requires explicit synthetic provenance plus exact owner and period",()=>{expect(validPreview(undefined,"A",preview.from,preview.to)).toBe(false);expect(validPreview(preview,"A",preview.from,preview.to)).toBe(true);expect(validPreview(preview,"B",preview.from,preview.to)).toBe(false);expect(validPreview(preview,"A","2026-11-17",preview.to)).toBe(false);expect(validPreview({...preview,hours:[{label:"00시",minutes:-1}]},"A",preview.from,preview.to)).toBe(false);});
it("keeps confirmed zero, missing gaps and touch value inspection distinct",()=>{const {container}=render(<TimeLineChart label="hourly minutes" rows={[{label:"00시",minutes:0},{label:"06시",minutes:null},{label:"12시",minutes:8},{label:"18시",minutes:3}]}/>);expect(container.querySelectorAll('.statistics-chart-point')).toHaveLength(3);expect(container.querySelectorAll('path[data-series=time]')).toHaveLength(1);expect(container.querySelectorAll('.statistics-chart-missing')).toHaveLength(1);fireEvent.click(screen.getByRole('button',{name:'12시 · 8분'}));expect(screen.getByRole('tooltip')).toHaveTextContent('8분');});
it("uses the full known total for percentages and leaves missing time out of the ranking",()=>{const {container}=render(<SiteTimeBars rows={[{host:'unknown.test',minutes:null},{host:'zero.test',minutes:0},{host:'third.test',minutes:3},{host:'second.test',minutes:5},{host:'first.test',minutes:12}]}/>);expect(container.querySelectorAll('.statistics-site-time-row')).toHaveLength(4);expect(screen.queryByText('unknown.test')).toBeNull();expect(screen.getByText('zero.test')).toBeInTheDocument();expect(screen.getByText('first.test')).toBeInTheDocument();expect(container.querySelector('.statistics-site-time-track i')).toHaveStyle({width:'60%'});});

it("draws one continuous curved run for seven valid synthetic points while keeping its exact sum",()=>{const minutes=[8,17,0,6,0,24,10];const {container}=render(<TimeLineChart label="continuous example" rows={minutes.map((minutes,i)=>({label:String(i),minutes}))}/>);const paths=container.querySelectorAll('path[data-series=time]');expect(paths).toHaveLength(1);expect(paths[0].getAttribute('d')).toContain('C');expect(container.querySelectorAll('.statistics-chart-point')).toHaveLength(7);expect(container.querySelectorAll('.statistics-chart-missing')).toHaveLength(0);expect(minutes.reduce((a,b)=>a+b,0)).toBe(65);});
it("uses the local site mark and shows every ranked site's percentage",()=>{const {container}=render(<SiteTimeBars rows={[{host:'youtube.com',minutes:4},{host:'github.com',minutes:3},{host:'instagram.com',minutes:2},{host:'notion.so',minutes:1}]}/>);expect(container.querySelectorAll('.statistics-site-time-row .site-mark img')).toHaveLength(4);expect(screen.getByText('40.0%')).toBeInTheDocument();expect(screen.getByText('4분')).toBeInTheDocument();expect([...container.querySelectorAll('.statistics-site-time-host')].map(e=>e.textContent)).toEqual(['youtube.com','github.com','instagram.com','notion.so']);});

it("shows all ranked sites in a single scrollable list and calculates their share of the total",()=>{
 const rows=Array.from({length:28},(_,i)=>({host:`site-${i}.test`,minutes:1}));
 const siteHours=rows.map(({host})=>({host,minutes:[1,...Array<number>(23).fill(0)]}));
 const {container}=render(<SiteTimeChart from="2026-11-24" to="2026-11-24" rows={rows} siteHours={siteHours} observed/>);
 expect(container.querySelectorAll(".statistics-site-time-scroll .statistics-site-time-row")).toHaveLength(28);
 expect(screen.getByText("28분")).toBeInTheDocument();
 expect(screen.queryByRole("navigation",{name:"사이트 목록 페이지"})).not.toBeInTheDocument();
 expect(screen.getByText("site-27.test")).toBeInTheDocument();
 expect(screen.getAllByText("3.6%")).toHaveLength(28);
 fireEvent.click(screen.getByText("막대",{selector:"summary"}));
 fireEvent.click(screen.getByRole("button",{name:"선 그래프"}));
 expect(screen.queryByRole("navigation",{name:"사이트 목록 페이지"})).not.toBeInTheDocument();
 expect(screen.getByRole("list",{name:"그래프에 표시된 사이트"}).querySelectorAll("li")).toHaveLength(28);
});

it("shortens only axis text while preserving complete date-range tooltip, values and curve",()=>{const rows=[{label:'2026-11-01 ~ 2026-11-03',axisLabel:'11/01',minutes:5},{label:'2026-11-04 ~ 2026-11-06',axisLabel:'11/04',minutes:8}];const {container}=render(<TimeLineChart rows={rows} label="focus dates"/>);expect(container.querySelector('.statistics-x-axis')).toHaveTextContent('11/01');expect(container.querySelector('.statistics-x-axis')).not.toHaveTextContent('2026-11-01');expect(container.querySelectorAll('path[data-series=time]')).toHaveLength(1);expect(container.querySelectorAll('.statistics-chart-point')).toHaveLength(2);fireEvent.focus(screen.getByRole('button',{name:'2026-11-01 ~ 2026-11-03 · 5분'}));expect(screen.getByRole('tooltip')).toHaveTextContent('2026-11-01 ~ 2026-11-03 · 5분');});

it("shows hourly site time with zero minutes and one hour, expanding for totals above one hour",()=>{
 const chart=(minutes:number)=><SiteTimeChart from="2026-11-23" to="2026-11-24"
  rows={[{host:"example.test",minutes}]} siteHours={[{host:"example.test",minutes:[minutes,...Array(23).fill(null)]}]} observed/>;
 const {container,rerender}=render(chart(30));
 fireEvent.click(screen.getByText("막대",{selector:"summary"}));
 fireEvent.click(screen.getByRole("button",{name:"선 그래프"}));
 const ticks=()=>[...container.querySelectorAll(".statistics-y-axis span")].map(node=>node.textContent);
 expect(ticks()).toEqual(["0분","1시간"]);
 const hourLabels=[...container.querySelectorAll(".statistics-x-axis span")];
 expect(hourLabels.map(node=>node.textContent)).toEqual(
  Array.from({length:24},(_,hour)=>String(hour).padStart(2,"0")+"시"));
 expect(hourLabels.every(node=>!node.hasAttribute("data-mobile-hide"))).toBe(true);
 expect(screen.getByTitle("example.test · 00시 · 30분")).toHaveStyle({top:"48%"});
 expect(screen.getByRole("list",{name:"그래프에 표시된 사이트"})).toHaveAttribute("tabindex","0");
 rerender(chart(90));
 expect(ticks()).toEqual(["0분","2시간"]);
});

it("shows short real usage in seconds and applies the site's chart color to its bar",()=>{
 const {container}=render(<SiteTimeBars rows={[{host:"youtube.com",minutes:8/60}]}/>);
 expect(screen.getByText("8초")).toBeInTheDocument();
 const bar=container.querySelector<HTMLElement>(".statistics-site-time-track > i")!;
 expect(bar.style.backgroundColor).toBe("var(--site-color-0)");
 expect(bar.style.width).toBe("100%");
});

it("opens site detail and displays measured interval start, end and duration",async()=>{
 const started="2026-11-23T18:00:00Z",ended="2026-11-23T18:00:20Z";
 const fetch=vi.fn(async(_url:RequestInfo|URL)=>Response.json({items:[{started_at:started,ended_at:ended,duration_ms:20000,purpose:"GENERAL"}],has_more:false}));
 vi.stubGlobal("fetch",fetch);
 const {container}=render(<SiteTimeChart owner="A" from="2026-11-24" to="2026-11-24" rows={[{host:"example.org",minutes:20/60}]}
  siteHours={[{host:"example.org",minutes:[20/60,...Array(23).fill(null)]}]} observed/>);
 fireEvent.click(screen.getByRole("button",{name:/example\.org/}));
 const table=await screen.findByRole("table",{name:"사이트 이용 구간"});
 expect([...table.querySelectorAll("time")].map(time=>time.getAttribute("datetime"))).toEqual([started,ended]);
 expect(table).toHaveTextContent("20초");
 expect(table).toHaveTextContent("일반");
 expect([...container.querySelectorAll(".statistics-y-axis span")].map(node=>node.textContent)).toEqual(["0분","1시간"]);
 expect(String(fetch.mock.calls[0]?.[0])).toContain("host=example.org");
});

it("connects measured site hours through the recorded zero baseline",()=>{
 const zeros=Array<number>(24).fill(0),local=[...zeros];
 local[4]=600000;
 local[7]=300000;
 const range={from:"2026-11-24",to:"2026-11-24"};
 const observed=parseForegroundUsage({from_date:range.from,to_date:range.to,collection_enabled:true,
  purpose_hours_ms:{FOCUS:zeros,DISTRACTION:zeros,GENERAL:local},site_hours_ms:{localhost:{GENERAL:local}}},range);
 const sites=selectForegroundSites(observed,["FOCUS","DISTRACTION","GENERAL"]);
 const {container,rerender}=render(<SiteTimeChart {...range} rows={sites.rows} siteHours={sites.hours} observed/>);
 fireEvent.click(screen.getByText("막대",{selector:"summary"}));
 fireEvent.click(screen.getByRole("button",{name:"선 그래프"}));
 const line=()=>container.querySelector('[data-site-series="localhost"]')?.getAttribute("d")??"";
 expect(line().match(/M /g)).toHaveLength(1);
 expect(line()).toContain(` ${2+96*5/23},94`);
 expect(line()).toContain(` ${2+96*6/23},94`);
 expect(container.querySelectorAll(".statistics-site-hour-point")).toHaveLength(2);
 expect(screen.getByTitle("localhost · 07시 · 5분")).toBeInTheDocument();
 const unconfirmed=[...sites.hours[0].minutes];
 unconfirmed[5]=null;
 rerender(<SiteTimeChart {...range} rows={sites.rows} siteHours={[{host:"localhost",minutes:unconfirmed}]}/>);
 expect(line().match(/M /g)).toHaveLength(2);
});


it("shows the exact site totals by hour and ends today's line at the current hour",()=>{
 const local=Array<number>(24).fill(0),site=[...local];
 local[10]=8/60;
 site[10]=12/60;
 const {container}=render(<SiteTimeChart from="2026-11-24" to="2026-11-24" lastElapsedHour={10} observed
  rows={[{host:"localhost",minutes:local[10]},{host:"example.org",minutes:site[10]}]}
  siteHours={[{host:"localhost",minutes:local},{host:"example.org",minutes:site}]}/>);
 fireEvent.click(screen.getByText("막대",{selector:"summary"}));
 fireEvent.click(screen.getByRole("button",{name:"선 그래프"}));
 const hour=screen.getByRole("button",{name:"10시 사이트 이용시간"});
 fireEvent.focus(hour);
 expect(screen.getByRole("tooltip")).toHaveTextContent(/합계 20초.*example.org12초.*localhost8초/);
 expect(screen.getByRole("tooltip")).toHaveAttribute("id",hour.getAttribute("aria-describedby"));
 const line=container.querySelector('[data-site-series="localhost"]')?.getAttribute("d")??"";
 expect(Number(line.split(" ").at(-1)?.split(",")[0])).toBeCloseTo(2+96*10/23);
 fireEvent.focus(screen.getByRole("button",{name:"11시 사이트 이용시간"}));
 expect(screen.getByRole("tooltip")).toHaveTextContent("이용 기록 없음");
});
