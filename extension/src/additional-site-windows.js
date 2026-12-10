import {weeklyStart} from './additional-schedule-plan.js';

const day = 86_400_000;
const wallTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const utcTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const fail = () => { throw Error('INVALID_SITE_TIME_WINDOW'); };

function timestamp(value) {
  if (typeof value !== 'string' || !utcTime.test(value)) fail();
  const at = Date.parse(value);
  if (!Number.isFinite(at) || new Date(at).toISOString() !== value) fail();
  return at;
}

function weeklyIntervals(when, now, includeEnded = false, period) {
  const {weekdays, start_local: start, end_local: end, end_day_offset: offset, timezone} = when;
  if (!wallTime.test(start ?? '') || !wallTime.test(end ?? '') || ![0,1].includes(offset)
      || (offset === 0 ? end <= start : end > start)
      || when.dst_gap !== 'SKIP' || when.dst_overlap !== 'EARLIER_ONCE') fail();
  const formatter = new Intl.DateTimeFormat('en-CA-u-ca-iso8601-nu-latn', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  });
  const localDate = formatter.format(now);
  const today = timestamp(localDate + 'T00:00:00.000Z');
  const intervals = [];
  const fromDate=period?.start_date,toDate=period?.end_date;
  const first=fromDate?timestamp(fromDate+'T00:00:00.000Z'):null;
  const last=toDate?timestamp(toDate+'T00:00:00.000Z'):null;
  if((first===null)!==(last===null)||first!==null&&first>last)fail();
  const firstDay=first===null?today-day:Math.max(today-day,first);
  const lastDay=last===null?firstDay+15*day:Math.min(last,firstDay+15*day);
  // Yesterday can still be active for an overnight window. A second week
  // supplies the next boundary if this week's occurrence crosses a DST gap.
  for (let startDay = firstDay; startDay <= lastDay; startDay += day) {
    const date = new Date(startDay).toISOString().slice(0,10);
    const opening = weeklyStart({localDate:date,startLocal:start,timezone,weekdays});
    if (opening.status !== 'SCHEDULED') continue;
    const endDay = startDay + offset * day;
    const closing = weeklyStart({
      localDate:new Date(endDay).toISOString().slice(0,10),startLocal:end,timezone,
      weekdays:[new Date(endDay).getUTCDay() || 7],
    });
    if (closing.status !== 'SCHEDULED') continue;
    const from = timestamp(opening.startAt);
    const until = timestamp(closing.startAt);
    if (until <= from || !includeEnded && until <= now) continue;
    intervals.push([from,until]);
    if (from > now) break;
  }
  return intervals;
}

export function reservationWindowPhase(window, now, period) {
  if (window.enabled === false) return 'DISABLED';
  const {when} = window;
  if (when.recurrence === 'ONCE') {
    if (now >= timestamp(when.end_at)) return 'ENDED';
    return now >= timestamp(when.start_at) ? 'ACTIVE' : 'WAITING';
  }
  const intervals = weeklyIntervals(when,now,true,period);
  if (intervals.some(([start,end]) => start <= now && now < end)) return 'ACTIVE';
  const date = new Intl.DateTimeFormat('en-CA',{timeZone:when.timezone,dateStyle:'short'});
  if(intervals.some(([,end]) => end <= now && date.format(end) === date.format(now)))return 'ENDED';
  return period?.end_date&&intervals.every(([,end])=>end<=now)&&
    new Intl.DateTimeFormat('en-CA-u-ca-iso8601-nu-latn',{timeZone:when.timezone,year:'numeric',month:'2-digit',day:'2-digit'}).format(now)>period.end_date?'ENDED':'WAITING';
}

/** Projects one already-validated site policy at the supplied time. The
 * resulting reasons and deadline do not constitute an application receipt. */
export function evaluateSiteWindows(windows, now, period) {
  if (!Array.isArray(windows) || !Number.isSafeInteger(now) || !Number.isFinite(new Date(now).getTime())) fail();
  let inBlock = false, hasAllow = false, inAllow = false, next = Infinity;
  for (const {enabled,kind,when} of windows) {
    if (enabled === false) continue;
    if (enabled !== true || !['BLOCK_WINDOW','ALLOW_WINDOW'].includes(kind) || !when) fail();
    let intervals;
    if (when.recurrence === 'ONCE') {
      const start = timestamp(when.start_at), end = timestamp(when.end_at);
      if (end <= start) fail();
      intervals = [[start,end]];
    } else if (when.recurrence === 'WEEKLY') intervals = weeklyIntervals(when,now,false,kind==='BLOCK_WINDOW'?period:undefined);
    else fail();
    let active = false;
    for (const [start,end] of intervals) {
      active ||= start <= now && now < end;
      if (start > now) next = Math.min(next,start);
      if (end > now) next = Math.min(next,end);
    }
    if (kind === 'BLOCK_WINDOW') inBlock ||= active;
    else { hasAllow = true; inAllow ||= active; }
  }
  const reasons = [];
  if (inBlock) reasons.push('BLOCK_WINDOW');
  if (hasAllow && !inAllow) reasons.push('OUTSIDE_ALLOW_WINDOW');
  return {reasons,nextCheckAtMs:Number.isFinite(next) ? next : null};
}
