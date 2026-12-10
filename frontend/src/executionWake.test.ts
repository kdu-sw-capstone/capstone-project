import { afterEach, expect, it, vi } from 'vitest';
import { browserSiteTimeReadback, connectExecution, wakeExecution } from './executionWake';
import {quotaReadbackStatus} from "./quotaLock";
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();vi.useRealTimers();});
it('sends only a bounded wake hint and does not treat receipt as execution success',async()=>{
  vi.stubEnv('VITE_EXTENSION_ID','a'.repeat(32));
  const sendMessage=vi.fn((_id,message,callback)=>callback({request_id:message.request_id,status:'OK',data:{received:true}}));
  vi.stubGlobal('chrome',{runtime:{sendMessage}});
  expect(await wakeExecution('executor')).toBe(true);
  const [,body]=sendMessage.mock.calls[0];expect(body.type).toBe('FOCURVE_EXECUTION_WAKE');
  expect(body.owner_context).toBeNull();expect(body.payload).toEqual({executor_id:'executor'});
});
it('missing bridge or configured extension leaves Server polling as fallback',async()=>{
  vi.stubEnv('VITE_EXTENSION_ID','');expect(await wakeExecution('executor')).toBe(false);
  vi.stubEnv('VITE_EXTENSION_ID','a'.repeat(32));vi.stubGlobal('chrome',undefined);expect(await wakeExecution('executor')).toBe(false);
});
it('lost reply has a bounded wait and Chrome lastError or mismatched replies are never success',async()=>{
  vi.stubEnv('VITE_EXTENSION_ID','a'.repeat(32));vi.useFakeTimers();
  vi.stubGlobal('chrome',{runtime:{sendMessage:vi.fn()}});const pending=wakeExecution('executor');
  await vi.advanceTimersByTimeAsync(2000);expect(await pending).toBe(false);
  const runtime={lastError:{message:'not installed'},sendMessage:vi.fn((_id,message,callback)=>callback({request_id:message.request_id,status:'OK',data:{received:true}}))};
  vi.stubGlobal('chrome',{runtime});expect(await wakeExecution('executor')).toBe(false);
});

it('CONNECT accepts a matched installation reply, rejects stale/invalid replies and times out',async()=>{
  vi.stubEnv('VITE_EXTENSION_ID','a'.repeat(32));
  const executor='11111111-1111-4111-8111-111111111111';
  const sendMessage=vi.fn((_id,message,callback)=>callback({request_id:message.request_id,status:'OK',data:{executor_id:executor}}));
  vi.stubGlobal('chrome',{runtime:{sendMessage}});
  expect(await connectExecution()).toBe(executor);
  expect(sendMessage.mock.calls[0][1].payload).toEqual({});
  sendMessage.mockImplementation((_id,_message,callback)=>callback({request_id:'stale',status:'OK',data:{executor_id:executor}}));
  expect(await connectExecution()).toBeNull();
  sendMessage.mockImplementation((_id,message,callback)=>callback({request_id:message.request_id,status:'OK',data:{executor_id:'invalid'}}));
  expect(await connectExecution()).toBeNull();
  vi.useFakeTimers();sendMessage.mockImplementation(()=>{});
  const pending=connectExecution();await vi.advanceTimersByTimeAsync(12000);expect(await pending).toBeNull();
});
it('reads older reservation states and accepts only consistent quota values from a matched reply',async()=>{
  vi.stubEnv('VITE_EXTENSION_ID','a'.repeat(32));
  const executor='11111111-1111-4111-8111-111111111111';
  const policy='22222222-2222-4222-8222-222222222222';
  const window='33333333-3333-4333-8333-333333333333';
  const reservations=[{policy_id:policy,version:1,window_id:window,phase:'WAITING'}];
  const quota={policy_id:policy,version:1,date:'2026-12-03',timezone:'Asia/Seoul',used_ms:35000,daily_limit_ms:60000,remaining_ms:25000,blocked:false};
  const data={reservations,daily_quotas:[quota]};
  const sendMessage=vi.fn((_id,message,callback)=>callback({request_id:message.request_id,status:'OK',data}));
  vi.stubGlobal('chrome',{runtime:{sendMessage}});
  expect(await browserSiteTimeReadback(executor)).toEqual(data);
  expect(sendMessage.mock.calls[0][1]).toMatchObject({type:'FOCURVE_RESERVATION_STATES',payload:{executor_id:executor}});
  data.daily_quotas=[{...quota,blocked:true}];
  expect(await browserSiteTimeReadback(executor)).toEqual({reservations,daily_quotas:[]});
  sendMessage.mockImplementation((_id,message,callback)=>callback({request_id:message.request_id,status:'OK',data:{reservations,daily_quotas:[{...quota,in_schedule:false}]}}));
  expect(await browserSiteTimeReadback(executor)).toEqual({reservations,daily_quotas:[{...quota,in_schedule:false}]});
  sendMessage.mockImplementation((_id,message,callback)=>callback({request_id:message.request_id,status:'OK',data:{reservations,daily_quotas:[{...quota,used_ms:60000,remaining_ms:0,blocked:true,in_schedule:false}]}}));
  expect(await browserSiteTimeReadback(executor)).toEqual({reservations,daily_quotas:[]});
  sendMessage.mockImplementation((_id,message,callback)=>callback({request_id:message.request_id,status:'OK',data:{reservations}}));
  expect(await browserSiteTimeReadback(executor)).toEqual({reservations,daily_quotas:[]});
});

it("shows confirmed timed lock and one-shot release, rejecting inconsistent runtime fields",async()=>{
 vi.stubEnv("VITE_EXTENSION_ID","a".repeat(32));
 const executor="11111111-1111-4111-8111-111111111111";
 const quota={policy_id:"22222222-2222-4222-8222-222222222222",version:2,date:"2026-12-03",timezone:"Asia/Seoul",used_ms:60000,daily_limit_ms:60000,remaining_ms:0,in_schedule:true,lock_mode:"TIMED",repeat:false};
 const locked={...quota,blocked:true,lock_state:"LOCKED",locked_until_ms:Date.parse("2026-12-03T01:20:30Z")};
 const released={...quota,blocked:false,lock_state:"RELEASED",locked_until_ms:null};
 const read=async(row:unknown)=>{
  const sendMessage=vi.fn((_id,message,callback)=>callback({request_id:message.request_id,status:"OK",data:{reservations:[],daily_quotas:[row]}}));
  vi.stubGlobal("chrome",{runtime:{sendMessage}});
  return (await browserSiteTimeReadback(executor))!.daily_quotas;
 };
 const expected={scheduled:true,timed:true};
 const [active]=await read(locked);
 expect(quotaReadbackStatus(active,expected)).toContain("10:20:30");
 const [unconfirmed]=await read({...locked,blocked:false});
 expect(quotaReadbackStatus(unconfirmed,expected)).toBe("차단 확인 중");
 const [finished]=await read(released);
 expect(quotaReadbackStatus(finished,expected)).toBe("잠금 해제");
 const [outside]=await read({...released,in_schedule:false});
 expect(quotaReadbackStatus(outside,expected)).toBe("현재 적용 시간 외");
 expect(await read({...locked,locked_until_ms:null})).toEqual([]);
 expect(await read({...locked,in_schedule:false})).toEqual([]);
 expect(await read({...locked,blocked:false,in_schedule:false})).toEqual([]);
 expect(await read({...released,in_schedule:false,locked_until_ms:locked.locked_until_ms})).toEqual([]);
 expect(await read({...released,blocked:true})).toEqual([]);
});
