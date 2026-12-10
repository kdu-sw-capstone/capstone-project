export function hourlyRunDuration(value:number|null){
 return typeof value==='number'&&Number.isSafeInteger(value)&&value>=0?`${Math.floor(value/60000)}분 ${Math.floor(value/1000)%60}초`:'미확인';
}
