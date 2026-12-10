import {digest} from '../member-a1/contract.mjs';
import {uuid} from '../member-a1/protocol.mjs';

const fields = [
  'purpose','request_id','server_url','extension_id','owner_user_id','executor_id','schedule_id','occurrence_id',
  'schedule_version','session_id','command_id','desired_revision','policy_snapshot_id','command_sha256',
  'snapshot_sha256','scheduled_start_at','scheduled_end_at','observed_at','expires_at'
].sort().join(',');
const invalid = () => { throw Error('SCHEDULE_AUTHORIZATION_UNCONFIRMED'); };
const utc = value => {
  const time=Date.parse(value);
  if(!Number.isFinite(time)||typeof value!=='string'||new Date(time).toISOString()!==value)invalid();
  return time;
};

// Used by the authenticated Worker only. The authorization lives in this
// worker and expires on an owner change, a worker restart, or the server limit.
export async function captureBrowserScheduleAuthorization({
  identity, occurrence, session, command, extensionId, requestId, read, isCurrent,
  mono = () => performance.now(), resume = false
}) {
  if(!identity||!/^MEMBER:[1-9][0-9]*$/.test(identity.owner_key)||!uuid(identity.executor_id)||
    !/^[a-p]{32}$/.test(extensionId)||!uuid(requestId)||
    ![occurrence?.schedule_id,occurrence?.occurrence_id,session?.session_id,command?.command_id,
      command?.snapshot?.policy_snapshot_id].every(uuid)||!Number.isSafeInteger(occurrence.schedule_version)||
    occurrence.schedule_version<1||occurrence.session_id!==session.session_id||
    session.origin!=='MEMBER'||session.source!=='SCHEDULE'||session.execution_status!=='STARTING'||
    session.owner_user_id!==identity.owner_key.slice(7)||session.executor_id!==identity.executor_id||
    session.planned_end_at!==occurrence.scheduled_end_at||command.session_id!==session.session_id||
    command.executor_id!==identity.executor_id||command.type!=='APPLY_POLICY'||
    !Number.isSafeInteger(command.desired_revision)||command.desired_revision<1||
    command.desired_revision!==session.desired_revision||
    command.snapshot.policy_snapshot_id!==session.policy_snapshot_id||isCurrent()!==true)invalid();
  const start=utc(occurrence.scheduled_start_at),end=utc(occurrence.scheduled_end_at);
  if(end-start<60_000||end-start>10_800_000||(end-start)%60_000!==0)invalid();
  const input={request_id:requestId,session_id:session.session_id,command_id:command.command_id};
  const commandDigest=await digest(command),snapshotDigest=await digest(command.snapshot);
  const before=mono();
  if(!Number.isFinite(before)||before<0||isCurrent()!==true)invalid();
  const grant=await read(occurrence.schedule_id,occurrence.occurrence_id,input);
  const after=mono(),roundTrip=after-before;
  if(!Number.isFinite(after)||roundTrip<0||roundTrip>5000||isCurrent()!==true||!grant||
    Object.keys(grant).sort().join(',')!==fields)invalid();
  if(grant.purpose!==(resume?'BROWSER_SCHEDULE_RESUME_1':'BROWSER_SCHEDULE_START_1')||grant.request_id!==requestId||
    grant.server_url!==identity.authority||grant.extension_id!==extensionId||
    grant.owner_user_id!==session.owner_user_id||grant.executor_id!==identity.executor_id||
    grant.schedule_id!==occurrence.schedule_id||grant.occurrence_id!==occurrence.occurrence_id||
    grant.schedule_version!==occurrence.schedule_version||grant.session_id!==session.session_id||
    grant.command_id!==command.command_id||grant.desired_revision!==command.desired_revision||
    grant.policy_snapshot_id!==session.policy_snapshot_id||grant.command_sha256!==commandDigest||
    grant.snapshot_sha256!==snapshotDigest||grant.scheduled_start_at!==occurrence.scheduled_start_at||
    grant.scheduled_end_at!==occurrence.scheduled_end_at)invalid();
  const observed=utc(grant.observed_at),expires=utc(grant.expires_at),executeBefore=Date.parse(command.execute_before);
  if(!Number.isFinite(executeBefore)||observed<start||expires<=observed||
    expires>(resume?observed+10_000:Math.min(end,executeBefore,observed+10_000)))invalid();
  // The server sampled inside the request. Charging the complete round trip
  // yields a conservative elapsed time bound independent of the OS wall clock.
  const anchorUtc=observed+Math.ceil(roundTrip);
  const serverAt=now=>{
    if(!Number.isFinite(now)||now<after||isCurrent()!==true)invalid();
    return anchorUtc+Math.ceil(now-after);
  };
  const serverNow=()=>serverAt(mono());
  const check=()=>serverNow()<expires;
  if(!check())invalid();
  return Object.freeze({
    plan:Object.freeze({command_id:command.command_id,occurrence_id:occurrence.occurrence_id,
      schedule_id:occurrence.schedule_id,schedule_version:occurrence.schedule_version,
      scheduled_end_at:occurrence.scheduled_end_at,scheduled_start_at:occurrence.scheduled_start_at,
      session_id:session.session_id}),
    isCurrent:check, serverAt, serverNow,
    remainingMs:()=>Math.max(0,end-serverNow())
  });
}
