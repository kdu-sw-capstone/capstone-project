export type QuotaSchedule = {
 weekdays:number[];
 start_local:string;
 end_local:string;
 end_day_offset:0|1;
 timezone:"Asia/Seoul";
 start_date:string|null;
 end_date:string|null;
};

export type QuotaCalendar = Pick<QuotaSchedule,"weekdays"|"start_date"|"end_date">;

const quotaDayNames=["월","화","수","목","금","토","일"];

const defaultQuotaSchedule=():QuotaSchedule=>({
 weekdays:[1,2,3,4,5,6,7],
 start_local:"00:00",
 end_local:"00:00",
 end_day_offset:1,
 timezone:"Asia/Seoul",
 start_date:null,
 end_date:null,
});

function quotaScheduleDraft(value:unknown):QuotaSchedule|null {
 if(value===undefined)return defaultQuotaSchedule();
 if(!value||typeof value!=="object")return null;
 const s=value as Partial<QuotaSchedule>;
 if(Object.keys(s).length!==7||s.timezone!=="Asia/Seoul"||
    !Array.isArray(s.weekdays)||!s.weekdays.every(day=>Number.isInteger(day)&&day>=1&&day<=7)||
    typeof s.start_local!=="string"||typeof s.end_local!=="string"||
    (s.end_day_offset!==0&&s.end_day_offset!==1)||
    (s.start_date!==null&&typeof s.start_date!=="string")||
    (s.end_date!==null&&typeof s.end_date!=="string"))return null;
 return s as QuotaSchedule;
}

const quotaIsAllDay=(s:QuotaSchedule)=>
 s.start_local==="00:00"&&s.end_local==="00:00"&&s.end_day_offset===1;

const validClock=(value:string)=>/^([01]\d|2[0-3]):[0-5]\d$/.test(value);
function validDate(value:string|null):value is string {
 return value!==null&&/^\d{4}-\d\d-\d\d$/.test(value)&&value>="0001-01-01"&&
    Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
}

const quotaPeriodValid=(s:QuotaCalendar)=>
 s.start_date===null&&s.end_date===null||
 validDate(s.start_date)&&validDate(s.end_date)&&s.start_date<=s.end_date;

const validWeekdays=(weekdays:number[])=>
 weekdays.length>0&&new Set(weekdays).size===weekdays.length&&
 weekdays.every(day=>Number.isInteger(day)&&day>=1&&day<=7);

const quotaScheduleValid=(s:QuotaSchedule)=>
 validWeekdays(s.weekdays)&&
 validClock(s.start_local)&&validClock(s.end_local)&&
 s.end_day_offset===(s.end_local<=s.start_local?1:0)&&quotaPeriodValid(s);

export function quotaCalendarForEdit(value:unknown):QuotaCalendar|null {
 const schedule=quotaScheduleDraft(value);
 if(!schedule||!quotaScheduleValid(schedule))return null;
 const {weekdays,start_date,end_date}=schedule;
 return {weekdays:[...weekdays].sort((a,b)=>a-b),start_date,end_date};
}

export function quotaScheduleKey(value:unknown):string|null {
 const s=quotaScheduleDraft(value);
 if(!s||!quotaScheduleValid(s))return null;
 return JSON.stringify([[...s.weekdays].sort((a,b)=>a-b),s.start_local,s.end_local,
  s.end_day_offset,s.timezone,s.start_date,s.end_date]);
}

export function quotaCalendarValid(calendar:QuotaCalendar):boolean {
 if(!validWeekdays(calendar.weekdays)||!quotaPeriodValid(calendar))return false;
 const {start_date,end_date}=calendar;
 if(start_date===null||end_date===null)return true;
 const start=Date.parse(start_date);
 const dayCount=Math.round((Date.parse(end_date)-start)/86_400_000)+1;
 return calendar.weekdays.some(day=>(day-(new Date(start).getUTCDay()||7)+7)%7<dayCount);
}

export function withQuotaCalendar(value:unknown,calendar:QuotaCalendar):QuotaSchedule|undefined {
 const schedule=quotaScheduleDraft(value);
 if(!schedule||!quotaScheduleValid(schedule)||!quotaCalendarValid(calendar)){
  throw new Error("저장된 시간 또는 선택한 요일과 날짜를 확인하세요.");
 }
 const merged={...schedule,...calendar,weekdays:[...calendar.weekdays].sort((a,b)=>a-b)};
 return quotaIsAllDay(merged)&&merged.weekdays.length===7&&merged.start_date===null?undefined:merged;
}

export function quotaScheduleText(value:unknown) {
 const s=quotaScheduleDraft(value);
 if(!s||!quotaScheduleValid(s))return {days:"요일 미확인",time:"적용 시간 미확인",period:null};
 const days=s.weekdays.length===7?"매일":s.weekdays.map(day=>quotaDayNames[day-1]).join("·");
 const time=quotaIsAllDay(s)?"종일":`${s.start_local}–${s.end_day_offset?"다음 날 ":""}${s.end_local}`;
 const period=s.start_date===null?null:`${s.start_date} ~ ${s.end_date}`;
 return {days,time,period};
}
