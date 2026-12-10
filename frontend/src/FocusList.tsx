import {useEffect, useMemo, useState} from "react";
import {allPages, seoulDay, type Session} from "./FocusShared";
import {shiftDay} from "./DashboardDatePicker";
import {focusChartRanges} from "./StatisticsFocusPanel";
import {ApiError, request} from "./api";
import {focusListChanged, readFocusItems, readSessionGoal, readSessionGoalDraft, storeFocusItem, type FocusItem} from "./sessionGoalStorage";
import "./focus-list.css";

const periods = [["day", "일일"], ["week", "주간"], ["month", "월간"], ["year", "연도별"]] as const;
type Period = typeof periods[number][0];

type ListRow = Pick<FocusItem, "day" | "name" | "savedAt">;

function combineGoals(saved: FocusItem[], sessions: Session[], owner: string, from: string, to: string) {
  const rows = new Map<string, ListRow>();
  for (const row of saved) {
    const previous = rows.get(row.name);
    if (!previous || row.day > previous.day || (row.day === previous.day && row.savedAt > previous.savedAt)) rows.set(row.name, {...row});
  }
  const seen = new Set<string>();
  for (const session of sessions) {
    if (seen.has(session.session_id) || session.execution_status !== "ENDED") continue;
    seen.add(session.session_id);
    const name = readSessionGoal(owner, session.session_id);
    const started = Date.parse(session.started_at ?? session.ended_at ?? "");
    if (!name || !Number.isFinite(started)) continue;
    const day = seoulDay(new Date(started));
    if (day < from || day > to) continue;
    const row = rows.get(name) ?? {day, name, savedAt: started};
    if (day > row.day) row.day = day;
    row.savedAt = Math.max(row.savedAt, started);
    rows.set(name, row);
  }
  return Array.from(rows.values())
    .sort((a, b) => b.day.localeCompare(a.day) || b.savedAt - a.savedAt || a.name.localeCompare(b.name, "ko"));
}

export default function FocusList({owner, selected, disabled, onSelect}: {
  owner: string; selected: string; disabled: boolean; onSelect: (name: string) => void;
}) {
  const [{period, offset}, setWindow] = useState<{period: Period; offset: number}>({period: "day", offset: 0});
  const [saved, setSaved] = useState<FocusItem[]>([]);
  const [result, setResult] = useState<{owner: string; range: string; retry: number; rows: Session[] | null}>();
  const [sync, setSync] = useState<{owner: string; range: string; rows: FocusItem[]; failed: boolean}>();
  const [storageError, setStorageError] = useState(false);
  const [retry, setRetry] = useState(0);
  const today = seoulDay();
  const weekEnd = shiftDay(today, offset * 7);
  const weekStart = shiftDay(weekEnd, -6);
  const shortDate = (day: string) => `${Number(day.slice(5, 7))}월 ${Number(day.slice(8))}일`;
  const {from, to, axisLabel} = period === "week"
    ? {from: weekStart, to: weekEnd, axisLabel: `${shortDate(weekStart)}~${offset === 0 ? "오늘" : shortDate(weekEnd)}`}
    : focusChartRanges(period, today, offset, 1)[0];
  const range = from + "/" + to;
  const matching = result?.owner === owner && result.range === range && result.retry === retry;
  const status = !matching ? "loading" : result.rows === null ? "failed" : "ready";
  const caption = period === "day" && to === today ? "오늘" : axisLabel;

  useEffect(() => {
    function load() {
      try { setSaved(readFocusItems(owner, from, to)); setStorageError(false); }
      catch { setSaved([]); setStorageError(true); }
    }
    // A goal saved by the previous version has a draft but no list row yet.
    try {
      const draft = readSessionGoalDraft(owner).trim();
      if (draft && !readFocusItems(owner).some(row => row.name === draft)) storeFocusItem(owner, today, draft);
    } catch { /* load will report unavailable storage. */ }
    load();
    const changed = (event: Event) => { if ((event as CustomEvent<string>).detail === owner) load(); };
    window.addEventListener(focusListChanged, changed);
    window.addEventListener("storage", load);
    return () => { window.removeEventListener(focusListChanged, changed); window.removeEventListener("storage", load); };
  }, [owner, today, from, to]);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({status: "ENDED", limit: "100", from_date: from, to_date: to});
    allPages<Session>("/sessions?" + query, controller.signal).then(rows => {
      if (!controller.signal.aborted) setResult({owner, range, retry, rows});
    }).catch(error => {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.status === 401) window.dispatchEvent(new Event("focurve:authentication-expired"));
      setResult({owner, range, retry, rows: null});
    });
    return () => controller.abort();
  }, [owner, from, to, range, retry]);

  useEffect(() => {
    const controller = new AbortController();
    const options = {signal: controller.signal};
    const query = new URLSearchParams({from_date: from, to_date: to});
    async function synchronize() {
      try {
        const remote = await request<{items: FocusItem[]}>("/focus-goal-items?" + query, "GET", undefined, options);
        if (!Array.isArray(remote?.items)) throw new Error("Invalid goal list");
        const rows = remote.items.filter(row => row && typeof row.name === "string" && typeof row.day === "string" && Number.isFinite(row.savedAt));
        const keys = new Set(rows.map(row => JSON.stringify([row.day, row.name])));
        for (const item of saved) {
          if (controller.signal.aborted) return;
          if (item.day < from || item.day > to || keys.has(JSON.stringify([item.day, item.name]))) continue;
          await request<FocusItem>("/focus-goal-items", "PUT",
            {day: item.day, name: item.name, savedAt: item.savedAt}, options);
          rows.push(item);
        }
        if (!controller.signal.aborted) setSync({owner, range, rows, failed: false});
      } catch {
        if (!controller.signal.aborted) setSync(current => ({
          owner, range, rows: current?.owner === owner && current.range === range ? current.rows : [], failed: true
        }));
      }
    }
    void synchronize();
    return () => controller.abort();
  }, [owner, range, from, to, saved, retry]);

  const serverGoals = sync?.owner === owner && sync.range === range ? sync : undefined;
  const history = matching ? result.rows : null;
  const rows = useMemo(() => combineGoals([...saved.filter(row => row.day >= from && row.day <= to), ...(serverGoals?.rows ?? [])], history ?? [], owner, from, to),
    [saved, serverGoals, history, owner, from, to]);
  return <section className="focus-list" aria-label="집중 목표 선택">
    <header><h4>집중 목표 선택</h4>
      <div className="focus-list-controls">
      <div className="focus-list-periods" role="group" aria-label="집중 목표 조회 기간">
        {periods.map(([key, label]) => <button type="button" key={key} aria-pressed={period === key}
          onClick={() => setWindow({period: key, offset: 0})}>{label}</button>)}
      </div>
      <div className="focus-list-navigation" role="group" aria-label="집중 목표 날짜 이동">
        <button type="button" aria-label="이전 날짜" onClick={() => setWindow(w => ({...w, offset: w.offset - 1}))}><span aria-hidden="true"/></button>
        <span aria-live="polite" title={from === to ? from : from + " ~ " + to}>{caption}</span>
        <button type="button" aria-label="다음 날짜" disabled={offset === 0} onClick={() => setWindow(w => ({...w, offset: Math.min(0, w.offset + 1)}))}><span aria-hidden="true"/></button>
      </div>
      </div>
    </header>
    <div key={range} className="focus-list-cards" role="region" aria-label="선택한 기간의 집중 목표" tabIndex={rows.length ? 0 : undefined}>
      {rows.map(row => <button key={row.name} type="button" className="focus-list-select" aria-label={row.name}
        aria-pressed={selected === row.name} disabled={disabled} onClick={() => onSelect(row.name)}>
        <span>{row.name}</span>
      </button>)}
    {rows.length === 0 && status !== "failed" && <p className="focus-list-empty">{status === "loading" ? "집중 기록을 불러오는 중…" : "저장한 집중 목표가 없습니다."}</p>}
    {status === "failed" && <p role="status">이전 집중 기록을 불러오지 못했습니다. <button type="button" onClick={() => setRetry(n => n + 1)}>다시 보기</button></p>}
    {serverGoals?.failed && <p role="status">서버에 저장된 집중 목표를 확인하지 못했습니다. <button type="button" onClick={()=>setRetry(n=>n+1)}>다시 조회</button></p>}
    {storageError && <p role="alert">이 브라우저에서 집중 목표를 저장하거나 불러올 수 없습니다.</p>}
    </div>
  </section>;
}
