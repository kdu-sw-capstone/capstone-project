import type {ConfigRecord} from "./additionalConfigApi";
import {quotaLockText} from "./quotaLock";
import {quotaScheduleText} from "./quotaSchedule";
import {configDelivery} from "./runtimeDeliveryState";
import {reservationWindowLabel, reservationWindowValid} from "./SiteReservationEditor";
import type {TimeWindow} from "./TimeRuleEditor";

type Props = {
  row: ConfigRecord;
  window: TimeWindow | null;
  quotaSchedule: ReturnType<typeof quotaScheduleText> | null;
  windowStatus: string | null;
  quotaStatus: string | null;
  disabled: boolean;
  showQuota?: boolean;
  open: (trigger: HTMLButtonElement) => void;
};

const weekdayLabels = ["월", "화", "수", "목", "금", "토", "일"];

function windowTime(window: TimeWindow) {
  if (!reservationWindowValid(window)) return "시간 설정 확인 필요";
  const when = window.when;
  if (when.recurrence !== "WEEKLY") return reservationWindowLabel(window);
  return when.start_local + "–" + (when.end_day_offset ? "다음 날 " : "") + when.end_local;
}

export default function ReservationListRow({row, window, quotaSchedule, windowStatus, quotaStatus, disabled, open, showQuota=true}: Props) {
  const {value} = row;
  const scope = value.scope as {host?: string} | undefined;
  const reservation = value.reservation as {
    name?: string;
    additional_scopes?: {host: string}[];
    start_date?: string;
    end_date?: string;
  } | undefined;
  const host = scope?.host || "사이트 미확인";
  const extraSites = reservation?.additional_scopes ?? [];
  const showSites = Boolean(reservation?.name || extraSites.length);
  const hasLimit = showQuota && typeof value.daily_limit_ms === "number";
  const enabled = value.enabled && (window?.enabled ?? true);
  const when = window?.when;
  let days = quotaSchedule?.days ?? "매일";
  if (window) {
    days = when?.recurrence === "WEEKLY" && Array.isArray(when.weekdays)
      ? when.weekdays.map(day => weekdayLabels[day - 1]).join("·")
      : "날짜 지정";
  }
  const period = window
    ? reservation?.start_date && reservation.end_date && reservation.start_date + " ~ " + reservation.end_date
    : quotaSchedule?.period;

  return <div
    className="reservation-index-row"
    role="row"
    onClick={event => {
      if (disabled || (event.target as HTMLElement).closest("button")) return;
      event.currentTarget.querySelector<HTMLButtonElement>("button")?.click();
    }}
  >
    <div role="cell" className="reservation-index-site">
      <button className="reservation-row-trigger" type="button" data-reservation-row={row.config_id} data-reservation-kind={window?"window":"quota"}
        disabled={disabled} onClick={event => open(event.currentTarget)}>
        {reservation?.name || host}
      </button>
      {showSites && <small>{[host, ...extraSites.map(site => site.host)].join(" · ")}</small>}
    </div>
    <div role="cell" className="reservation-index-rule">
      {window && <><span>시간대 제한</span><small>{windowTime(window)}</small></>}
      {hasLimit && <><span>하루 {Number(value.daily_limit_ms) / 60000}분</span><small>한도 도달 후 {quotaLockText(value.quota_lock)}</small></>}
      {!window && !hasLimit && <span>시간대 없음</span>}
    </div>
    <div role="cell" className="reservation-index-calendar">
      <span>{days}</span>
      {!window && quotaSchedule && <small>{quotaSchedule.time}</small>}
      {period && <small>{period}</small>}
      {window && quotaSchedule && value.quota_schedule !== undefined &&
        <small>한도 적용 · {quotaSchedule.days} · {quotaSchedule.time}{quotaSchedule.period && " · " + quotaSchedule.period}</small>}
    </div>
    <div role="cell" className="reservation-index-status">
      <span className="reservation-index-switch" data-enabled={Boolean(enabled)}>{enabled ? "저장 켜짐" : "저장 꺼짐"}</span>
      <small>{windowStatus ?? quotaStatus ?? configDelivery(row).label}</small>
      {window && quotaStatus && <small>{quotaStatus}</small>}
    </div>
  </div>;
}
