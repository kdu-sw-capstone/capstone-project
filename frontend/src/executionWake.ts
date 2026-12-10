// The authenticated Server command remains authoritative; bridge replies are not execution evidence.
type Runtime = { lastError?: { message?: string }; sendMessage: (id:string, message:unknown, callback:(reply:unknown)=>void)=>void };
type CleanupReply = {available?: boolean; executor_id?: string|null; session_id?: string|null;
  writer_fence_id?: string; code_challenge?: string; local_release_observed?: boolean};
export type ReservationReadback = {policy_id:string;version:number;window_id:string;phase:"WAITING"|"ACTIVE"|"ENDED"|"DISABLED"};
export type DailyQuotaReadback = {policy_id:string;version:number;date:string;timezone:string;used_ms:number;daily_limit_ms:number;remaining_ms:number;blocked:boolean;in_schedule?:boolean;
  lock_mode?:"TIMED";lock_state?:"CHARGING"|"LOCKED"|"RELEASED";locked_until_ms?:number|null;repeat?:boolean};
export type SiteTimeReadback = {reservations:ReservationReadback[];daily_quotas:DailyQuotaReadback[]};
type Reply = { request_id?:string; status?:string; error?:{code?:string}; data?:{reservations?:unknown;daily_quotas?:unknown;site_runtime_supported?:boolean;coordinated_start_available?:boolean;basic_repeat_available?:boolean;focus_start_available?:boolean;focus_end_available?:boolean;session_id?:string|null;received?:boolean;executor_id?:string|null;linked?:boolean;link_request_id?:string;cadence?:FocusCadence|null} };
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const extensionId = () => import.meta.env.VITE_EXTENSION_ID ?? '';
export const executionBridgeConfigured = () => /^[a-p]{32}$/.test(extensionId());
function send(message:Record<string,unknown>, timeout:number, includeError=false, suppliedId?:string):Promise<Reply|null> {
  const runtime = (globalThis as typeof globalThis & {chrome?:{runtime?:Runtime}}).chrome?.runtime;
  if (!executionBridgeConfigured() || !runtime?.sendMessage) return Promise.resolve(null);
  const requestId = suppliedId ?? crypto.randomUUID();
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), timeout);
    try {
      runtime.sendMessage(extensionId(), {...message,request_id:requestId}, reply => {
        clearTimeout(timer);
        const result = reply as Reply | null;
        resolve(!runtime.lastError && result?.request_id===requestId && (result.status==='OK'||includeError&&result.status==='ERROR') ? result : null);
      });
    } catch { clearTimeout(timer); resolve(null); }
  });
}
export async function retiredFocusCleanupMessage(
  action: "STATUS" | "BEGIN" | "REDEEM", owner: string, requestId: string, approvalId?: string,
): Promise<CleanupReply | null> {
  const message = {type: "FOCURVE_WEB_RETIRED_CLEANUP_" + action, owner_user_id: owner,
    ...(approvalId ? {approval_id: approvalId} : {})};
  return (await send(message, action === "REDEEM" ? 15000 : 5000, false, requestId))?.data ?? null;
}
function bridge(type:string, payload:Record<string,string>, timeout:number) {
  return send({type,owner_context:null,payload},timeout);
}
export async function finishBrowserLogin(linkRequestId:string):Promise<boolean> {
  const reply=await send({type:'FOCURVE_BROWSER_LOGIN_APPROVED',link_request_id:linkRequestId},45000);
  return reply?.data?.linked===true;
}
export async function prepareBrowserAccount(owner:string) {
  const data = (await send({type:"FOCURVE_BROWSER_ACCOUNT_PREPARE",owner_user_id:owner}, 45000))?.data;
  if (typeof data?.link_request_id === "string" && uuid.test(data.link_request_id)) return {request:data.link_request_id};
  if (data?.linked === true && typeof data.executor_id === "string" && uuid.test(data.executor_id)) return {executor:data.executor_id};
  return null;
}
export async function signOutBrowserAccount(owner:string) {
  const data = (await send({type:"FOCURVE_BROWSER_ACCOUNT_SIGN_OUT",owner_user_id:owner},45000))?.data;
  if (data?.linked === false && (data.executor_id === null || typeof data.executor_id === "string" && uuid.test(data.executor_id)))
    return {executor:data.executor_id};
  return null;
}
export async function browserAccountStatus(owner:string):Promise<{linked:true;executor_id:string}|{linked:false}|null> {
  if (!/^[1-9]\d*$/.test(owner)) return null;
  const data = (await send({type:"FOCURVE_BROWSER_ACCOUNT_STATUS", owner_user_id:owner}, 12000))?.data;
  if (data?.linked === false && data.executor_id === null) return {linked:false};
  return data?.linked === true && typeof data.executor_id === "string" &&
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(data.executor_id)
    ? {linked:true, executor_id:data.executor_id} : null;
}
// CONNECT completes an authenticated command lookup (heartbeat) before returning this installation only.
export async function connectExecution():Promise<string|null> {
  const result = await bridge('FOCURVE_EXECUTION_CONNECT', {}, 12000);
  const id = result?.data?.executor_id;
  return typeof id==='string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ? id : null;
}
export async function wakeExecution(executorId:string):Promise<boolean> {
  return (await bridge('FOCURVE_EXECUTION_WAKE', {executor_id:executorId}, 2000))?.data?.received===true;
}
export async function wakeContentSettings(executorId:string):Promise<boolean> {
  if(!uuid.test(executorId))return false;
  return (await bridge('FOCURVE_CONTENT_SETTINGS_WAKE', {executor_id:executorId}, 12000))?.data?.received===true;
}

function reservationReadback(states:unknown):ReservationReadback[]|null {
  if(!Array.isArray(states)||!states.every(row=>row&&uuid.test(row.policy_id)&&uuid.test(row.window_id)&&
     Number.isSafeInteger(row.version)&&row.version>0&&["WAITING","ACTIVE","ENDED","DISABLED"].includes(row.phase)))return null;
  return states;
}

function quotaReadback(quotas:unknown):DailyQuotaReadback[]|null {
  if(!Array.isArray(quotas)||!quotas.every(row=>row&&uuid.test(row.policy_id)&&
     Number.isSafeInteger(row.version)&&row.version>0&&/^\d{4}-\d{2}-\d{2}$/.test(row.date)&&
     typeof row.timezone==="string"&&row.timezone.length>0&&
     Number.isSafeInteger(row.used_ms)&&row.used_ms>=0&&Number.isSafeInteger(row.daily_limit_ms)&&row.daily_limit_ms>0&&
     row.remaining_ms===Math.max(0,row.daily_limit_ms-row.used_ms)&&typeof row.blocked==="boolean"&&
     (row.in_schedule===undefined||typeof row.in_schedule==="boolean")&&
     (!row.blocked||row.remaining_ms===0&&row.in_schedule!==false)&&validQuotaLockReadback(row)))return null;
  return quotas;
}
function validQuotaLockReadback(row:DailyQuotaReadback) {
  const {lock_mode,lock_state,locked_until_ms,repeat}=row;
  if(lock_mode===undefined&&lock_state===undefined&&locked_until_ms===undefined&&repeat===undefined)return true;
  if(lock_mode!=="TIMED"||typeof repeat!=="boolean")return false;
  if(lock_state==="LOCKED")return row.in_schedule===true&&typeof locked_until_ms==="number"&&
    Number.isSafeInteger(locked_until_ms)&&locked_until_ms>0&&locked_until_ms<=8640000000000000;
  return (lock_state==="CHARGING"||lock_state==="RELEASED")&&!row.blocked&&locked_until_ms===null;
}
export async function browserSiteTimeReadback(executorId:string):Promise<SiteTimeReadback|null> {
  if(!uuid.test(executorId))return null;
  const observed=(await send({type:"FOCURVE_RESERVATION_STATES",payload:{executor_id:executorId}},2000))?.data;
  const reservations=reservationReadback(observed?.reservations);
  return reservations?{reservations,daily_quotas:quotaReadback(observed?.daily_quotas)??[]}:null;
}
export async function browserReservationStates(executorId:string):Promise<ReservationReadback[]|null> {
  return (await browserSiteTimeReadback(executorId))?.reservations??null;
}
export async function browserDailyQuotas(executorId:string):Promise<DailyQuotaReadback[]|null> {
  return (await browserSiteTimeReadback(executorId))?.daily_quotas??null;
}

export type WebFocusReceipt = {
  action:"START"|"PAUSE"|"RESUME"|"END"; owner_user_id:string; executor_id:string; session_id:string;
  operation_id:string; request_key:string; minutes?:number; cycles?:number; rest_minutes?:number;
};

export async function browserFocusState(owner:string) {
  const data=(await send({type:"FOCURVE_WEB_FOCUS_STATE",payload:{owner_user_id:owner}},15000))?.data;
  if(!data || typeof data.executor_id!=="string" || !uuid.test(data.executor_id) ||
     typeof data.focus_start_available!=="boolean" || typeof data.focus_end_available!=="boolean" ||
     (data.session_id!==null && (typeof data.session_id!=="string" || !uuid.test(data.session_id)))) return null;
  return {executor:data.executor_id,session:data.session_id,start:data.focus_start_available,end:data.focus_end_available,
    coordinatedStart:data.coordinated_start_available===true,basicRepeat:data.basic_repeat_available===true};
}

export async function wakeBrowserFocus(owner:string,executor:string,session:string,operation:string,action:"START"|"PAUSE"|"RESUME"|"END") {
  if(!/^[1-9]\d*$/.test(owner)||![executor,session,operation].every(id=>uuid.test(id)))return "FOCUS_RESULT_UNCONFIRMED";
  const payload={owner_user_id:owner,executor_id:executor,session_id:session,operation_id:operation,action};
  const reply=await send({type:"FOCURVE_WEB_COORDINATED_FOCUS_WAKE",payload},12000,true);
  if(!reply)return "FOCUS_BRIDGE_NO_REPLY";
  if(reply.status==="OK"&&reply.data?.received===true)return null;
  return reply.error?.code??"FOCUS_RESULT_UNCONFIRMED";
}

export async function drainBrowserFocusAccess(owner:string,executor:string,session:string) {
  if(!/^[1-9]\d*$/.test(owner)||![executor,session].every(id=>uuid.test(id)))return;
  await send({type:"FOCURVE_WEB_FOCUS_ACCESS_DRAIN",
    payload:{owner_user_id:owner,executor_id:executor,session_id:session}},2500);
}

export function focusWakeNotice(code:string|null) {
  switch(code){
    case null:return "";
    case "FOCUS_BRIDGE_NO_REPLY":return "이 Chrome 확장이 집중 요청에 응답하지 않았습니다.";
    case "FOCUS_EXECUTOR_MISMATCH":return "이 세션을 시작한 Chrome에서 집중 세션을 제어할 수 있습니다.";
    case "FOCUS_OWNER_CHANGED":return "FoCurve 웹 계정과 이 Chrome의 연결 상태를 확인해 주세요.";
    case "FOCUS_COMMAND_EXPIRED":return "Chrome이 집중 요청의 실행 기한을 확인하지 못했습니다.";
    case "FOCUS_OBSERVATION_BEFORE_ISSUE":return "Chrome 기록 시각이 서버의 요청 시각보다 앞섭니다. Windows의 날짜 및 시간 동기화를 확인해 주세요.";
    case "RELEASE_UNCONFIRMED":return "서버가 Chrome의 집중 실행 결과를 확인하지 못했습니다.";
    case "FOCUS_PENDING":return "앞선 집중 요청의 결과를 확인하고 있습니다.";
    default:return "Chrome의 집중 요청 처리 결과를 아직 확인하지 못했습니다.";
  }
}

export type FocusCadence={phase:"FOCUS"|"PAUSED"|"ENDING"|"REST"|"REST_PAUSED"|"WAIT_NEXT"|"STARTING_NEXT";index:number;cycles:number;due_at:number|null;session_id?:string;goal_session_id?:string;focus_minutes?:number;rest_minutes:number;rest_remaining_ms?:number};
export async function browserFocusCadence(owner:string,executor:string,action:"STATE"|"NEXT"|"CANCEL"|"REST_PAUSE"|"REST_RESUME"="STATE") {
  if(!/^[1-9]\d*$/.test(owner)||!uuid.test(executor))return undefined;
  const reply=await send({type:"FOCURVE_WEB_FOCUS_CADENCE",payload:{owner_user_id:owner,executor_id:executor,action}},12000);
  return reply?.data?.cadence;
}

export async function acceptWebFocus(receipt:WebFocusReceipt) {
  if (![receipt.executor_id,receipt.operation_id,receipt.session_id,receipt.request_key].every(id=>uuid.test(id))) return false;
  return (await send({type:"FOCURVE_WEB_FOCUS_RECEIPT",payload:receipt},45000))?.data?.received===true;
}

export async function browserSitesRuntime(owner:string,changed:boolean):Promise<boolean> {
  const account=await browserAccountStatus(owner);
  if(!account?.linked)return false;
  const reply=await send({type:changed?"FOCURVE_WEB_SITES_CHANGED":"FOCURVE_WEB_SITES_STATUS",
    payload:{owner_user_id:owner,executor_id:account.executor_id}},15000);
  return reply?.data?.executor_id===account.executor_id && reply.data.site_runtime_supported===true;
}
