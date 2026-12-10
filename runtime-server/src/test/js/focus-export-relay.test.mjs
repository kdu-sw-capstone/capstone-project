import {strict as assert} from 'node:assert';
import {webcrypto} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {setImmediate} from 'node:timers/promises';
import vm from 'node:vm';

const source=await readFile(new URL('../../main/resources/operator/focus-export/client.mjs',import.meta.url),'utf8');
const start=Date.parse('2026-11-29T01:02:03Z');
const iso=ms=>new Date(ms).toISOString().replace('.000Z','Z');
const original={user_id:17,owner_epoch:1,binding_id:webcrypto.randomUUID(),
  executor_id:webcrypto.randomUUID(),capability_receipt_id:webcrypto.randomUUID()};
const page='/_operator/focus-enrollment/index.html';
const headers={'Cache-Control':'no-store','X-Frame-Options':'DENY','Content-Security-Policy':"frame-ancestors 'none'"};
const response=(body,status=200)=>new Response(JSON.stringify(body),{status,headers});

function open({interrupt,grantWindow,memberSwitch,ambiguous,pendingUntil,unqualifiedConflict}={}){
  const config={original,retired_operation:webcrypto.randomUUID(),retired_expires_at:iso(start-60000)};
  const elements=new Map();
  const dom={querySelector(key){
    if(!elements.has(key))elements.set(key,{content:btoa(JSON.stringify(config)),addEventListener(){},textContent:''});
    return elements.get(key);
  }};
  const state={now:start,timers:new Map(),public:[],lookups:0,retains:0,members:0,tokens:0,interrupts:0};
  let serial=0;
  function transient(kind){
    if(interrupt?.kind!==kind||state.interrupts>0)return;
    state.interrupts++;
    if(interrupt.status)return response({},interrupt.status);
    throw new TypeError('Network error');
  }
  const window={addEventListener(){}};window.top=window;
  vm.runInNewContext(source,{location:{origin:'https://localhost:18449',pathname:page},window,document:dom,
    navigator:{},isSecureContext:true,Date:class extends Date{static now(){return state.now;}},
    crypto:webcrypto,TextEncoder,atob,TypeError,
    setTimeout:(fn,ms)=>{state.timers.set(++serial,{fn,ms});return serial;},clearTimeout:id=>state.timers.delete(id),
    fetch:async(path,options)=>{
      const privateProof=options.headers?.['X-Focurve-C2-Writer'];
      if(!path.endsWith('/retain'))assert.equal(privateProof,undefined);
      if(path===page)return response({});
      if(path==='/api/v1/auth/me'){
        state.members++;
        if(state.members>=3){
          const fault=transient('member');if(fault)return fault;
          if(memberSwitch&&state.interrupts)return response({user_id:99});
        }
        return response({user_id:original.user_id});
      }
      if(path==='/api/v1/auth/csrf'){
        if(++state.tokens>=2){const fault=transient('csrf');if(fault)return fault;}
        return response({csrf_token:'fixture'});
      }
      if(path.endsWith('/requests')){
        state.public.push(options.body);
        const fault=transient('public');if(fault)return fault;
        if(unqualifiedConflict)return response({},409);
        if(state.now<pendingUntil)return new Response(null,{status:409,headers:{...headers,'X-Focurve-Handoff-Status':'PUBLIC_HANDOFF_PENDING'}});
        return response({},state.public.length===1?201:200);
      }
      const request=JSON.parse(state.public[0]);
      assert.ok(path.startsWith('/api/v1/amvp/focus-approvals/'+request.operation_id+'/export/'));
      if(path.endsWith('/designation')){
        state.lookups++;
        const fault=transient('designation');if(fault)return fault;
        const {original:ignored,...publicScope}=request;
        return response({...publicScope,not_before:iso(start),expires_at:iso(start+120000),...grantWindow});
      }
      assert.ok(path.endsWith('/retain'));assert.ok(privateProof);state.retains++;
      assert.deepEqual(JSON.parse(options.body),original);
      if(ambiguous)throw new TypeError('Lost protected response');
      return response({retained:true,sha256:'a'.repeat(64),bytes:100});
    }});
  return {state,status:()=>dom.querySelector('#status').textContent,advance(ms){
    const entry=state.timers.entries().next().value;
    if(!entry)return;
    state.timers.delete(entry[0]);state.now+=ms??entry[1].ms;entry[1].fn();
  }};
}

async function settle(probe){
  for(let i=0;i<12;i++){
    const deadline=Date.now()+1000;
    while(!probe.state.timers.size && !/보관했습니다|확인하지 못했습니다. 운영자가|대기를 중단|공개 검토 시간이 끝|지정된 회원|원래 요청 탭/.test(probe.status()) && Date.now()<deadline)await setImmediate();
    if(!probe.state.timers.size)break;
    probe.advance();
  }
}
async function waitForPolling(probe){
  const deadline=Date.now()+1000;
  while(!probe.state.timers.size&&Date.now()<deadline)await setImmediate();
  assert.ok(probe.state.timers.size>0,probe.status());
}
for(const kind of ['member','csrf','public','designation'])for(const status of [0,503]){
  test(kind+' resumes after '+(status||'a lost response')+' with the same tab and proof',async()=>{
    const p=open({interrupt:{kind,status}});await settle(p);
    assert.equal(p.state.interrupts,1);assert.equal(p.state.retains,1,p.status());
    assert.equal(new Set(p.state.public).size,1);
    assert.equal(p.state.public.length,kind==='public'?2:1);
  });
}
test('canonical fractional Java Instants retain the exclusive end and wait for the actual start',async()=>{
  const p=open({grantWindow:{not_before:'2026-11-29T01:02:03.000001Z',expires_at:'2026-11-29T01:02:04.987654321Z'}});
  await waitForPolling(p);
  assert.equal(p.state.retains,0);
  assert.ok(p.state.timers.size>0,p.status());
  p.advance(1);await settle(p);assert.equal(p.state.retains,1,p.status());
});
test('a restarted connection never exports for a switched account',async()=>{
  const p=open({interrupt:{kind:'member',status:503},memberSwitch:true});await settle(p);
  assert.equal(p.state.retains,0);assert.match(p.status(),/지정된 회원/);
});
test('an ambiguous protected POST is never repeated',async()=>{
  const p=open({ambiguous:true});await settle(p);
  assert.equal(p.state.retains,1);assert.equal(p.state.timers.size,0);assert.match(p.status(),/운영자가/);
});
test('an already expired grant never dispatches and the original handoff has a fixed lifetime',async()=>{
  const expired=open({grantWindow:{expires_at:iso(start)}});await settle(expired);
  assert.equal(expired.state.retains,0);
  const p=open({interrupt:{kind:'designation',status:503}});
  await waitForPolling(p);
  p.advance(30*60*1000);await settle(p);assert.equal(p.state.retains,0);assert.match(p.status(),/검토 시간/);
});
test('a replacement tab waits for the older public slot, then submits exactly its own request',async()=>{
  const p=open({pendingUntil:start+20000});await waitForPolling(p);
  assert.match(p.status(),/이전 공개 요청/);assert.equal(p.state.lookups,0);assert.equal(p.state.retains,0);
  p.advance(20000);await settle(p);
  assert.equal(p.state.public.length,2);assert.equal(new Set(p.state.public).size,1);
  assert.equal(p.state.retains,1);
});
test('a busy slot does not extend the replacement tab lifetime or poll an unrelated conflict',async()=>{
  const p=open({pendingUntil:start+3600000});await waitForPolling(p);
  p.advance(30*60*1000);await settle(p);
  assert.equal(p.state.retains,0);assert.equal(p.state.public.length,1);
  const other=open({unqualifiedConflict:true});await settle(other);
  assert.equal(other.state.timers.size,0);assert.equal(other.state.retains,0);assert.equal(other.state.public.length,1);
});
