/** UI labels only. The actor fixes end as scheduled_start_at UTC + duration_minutes. */
export function clockMinutes(value:string){if(!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value))throw Error("시작·종료 시각을 확인하세요.");return Number(value.slice(0,2))*60+Number(value.slice(3));}
export function durationFromClocks(start:string,end:string){const minutes=(clockMinutes(end)-clockMinutes(start)+1440)%1440;if(minutes<1||minutes>180)throw Error("집중 시간은 1분부터 180분까지 설정하세요.");return minutes;}
export function endClock(start:string,duration:number){if(!Number.isInteger(duration)||duration<1||duration>180)throw Error("저장된 집중 시간을 확인하지 못했습니다.");const total=clockMinutes(start)+duration;return {time:String(Math.floor(total/60)%24).padStart(2,"0")+":"+String(total%60).padStart(2,"0"),nextDay:total>=1440};}
