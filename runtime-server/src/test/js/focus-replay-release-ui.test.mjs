import assert from 'node:assert/strict';
import {createHash, webcrypto} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {setImmediate} from 'node:timers/promises';
import test from 'node:test';
import vm from 'node:vm';

const source = await readFile(new URL('../../main/resources/operator/focus-replay-release/client.mjs', import.meta.url), 'utf8');
const hash = value => createHash('sha256').update(value).digest('hex');
const scope = {user_id: 8, operation_id: webcrypto.randomUUID(), executor_id: webcrypto.randomUUID(), extension_id: 'a'.repeat(32),
  version: '1.0.1', archive_sha256: 'b'.repeat(64), manifest_sha256: 'c'.repeat(64)};
const previous = {predecessor_operation_id:webcrypto.randomUUID(), predecessor_archive_sha256:'e'.repeat(64),
  predecessor_publication_sha256:'f'.repeat(64)};
const event = {published:true, operation_id:scope.operation_id, sha256:'d'.repeat(64)};
const reply = (value, status=200, extra={}) => new Response(JSON.stringify(value), {status,
  headers:{'Cache-Control':'no-store','Content-Security-Policy':"frame-ancestors 'none'",'X-Frame-Options':'DENY',...extra}});

function open({granted=true, grantChange, member=8, stored=false, loseReply=false, noRecord=false, occupied=false,
               siteAccess=false, predecessor=previous, pathname}={}) {
  const base = siteAccess ? '/_operator/site-access-release/' : '/_operator/focus-replay-release/';
  const action = siteAccess ? 'PUBLISH_SITE_ACCESS_RELEASE' : 'PUBLISH_FOCUS_REPLAY_RELEASE';
  const api = siteAccess ? '/api/v1/amvp/site-access-releases/' : '/api/v1/amvp/focus-replay-releases/';
  const state = {envelope:undefined, sent:0, received:0, checked:0, member, stored, granted, timers:new Map()};
  const nodes = new Map(), handlers = new Map();
  let seq=0;
  const el = id => {
    if (!nodes.has(id)) nodes.set(id, {textContent:'', disabled:id==='publish', hidden:id==='review'||id==='recheck',
      addEventListener(type,fn){handlers.set(id+':'+type,fn);}});
    return nodes.get(id);
  };
  const window = {addEventListener(type,fn){handlers.set(type,fn);}}; window.top=window;
  vm.runInNewContext(source,{
    window, document:{getElementById:el},location:{origin:'https://localhost:18449',pathname:pathname??base+'index.html'},navigator:{},
    isSecureContext:true, TextEncoder, crypto:webcrypto, TypeError,
    clearTimeout:id=>state.timers.delete(id),setTimeout:(fn,ms)=>{state.timers.set(++seq,{fn,ms});return seq;},
    fetch:async(path,options)=>{
      assert.equal(options.redirect,'error');assert.equal(options.credentials,'same-origin');assert.equal(options.mode,'same-origin');
      const proof=options.headers?.['X-Focurve-C2-Writer'];
      if(options.method!=='POST'||path.startsWith(base))assert.equal(proof,undefined);
      if(path===base+'index.html')return reply({});
      if(path===base+'scope')return reply(siteAccess?{...scope,...predecessor}:scope);
      if(path==='/api/v1/auth/me')return reply({user_id:String(state.member)});
      if(path==='/api/v1/auth/csrf')return reply({csrf_token:'test-csrf'});
      if(path===base+'requests'){
        assert.equal(options.headers['X-CSRF-Token'],'test-csrf');
        state.envelope=JSON.parse(options.body);
        assert.deepEqual(Object.keys(state.envelope).sort(),['action','operation_id','manifest_sha256','credential_sha256','request_sha256'].sort());
        assert.equal(state.envelope.action,action);
        assert.equal(state.envelope.request_sha256,hash(JSON.stringify({action,
          manifest_sha256:scope.manifest_sha256,operation_id:scope.operation_id})));
        if (occupied) return reply({},409,{'X-Focurve-Handoff-Status':'PUBLIC_HANDOFF_PENDING'});
        return reply({},201);
      }
      if(path===base+'designation'){
        assert.equal(options.body,JSON.stringify(state.envelope));
        return state.granted?reply({operation_id:scope.operation_id,action:state.envelope.action,
          request_sha256:state.envelope.request_sha256,credential_sha256:state.envelope.credential_sha256,
          not_before:new Date(Date.now()-1000).toISOString(),expires_at:new Date(Date.now()+60000).toISOString(),...grantChange}):reply({},404);
      }
      assert.equal(path,api+scope.operation_id);
      if(options.method==='POST'){
        state.sent++;
        assert.deepEqual(JSON.parse(options.body),{manifest_sha256:scope.manifest_sha256});
        assert.equal(options.headers['X-CSRF-Token'],'test-csrf');
        assert.match(proof,/^[a-f0-9]{64}$/);assert.equal(hash(proof),state.envelope.credential_sha256);
        assert.ok(!JSON.stringify(state.envelope).includes(proof));
        state.stored=!noRecord;
        if(loseReply)throw new TypeError('disconnected');
      }else state.checked++;
      return state.stored?reply(event):reply({published:false},404);
    }
  });
  return {state,el,click:(id,isTrusted=true)=>handlers.get(id+':click')({isTrusted}),close:()=>handlers.get('pagehide')()};
}
async function until(condition) {
  const deadline=Date.now()+2500;
  while(!condition() && Date.now()<deadline)await setImmediate();
  assert.ok(condition());
}

test('fresh designation and personal click required; double-click can publish only once',async()=>{
  const t=open();await until(()=>!t.el('publish').disabled);
  assert.equal(t.el('archive').textContent,scope.archive_sha256);assert.equal(t.state.sent,0);
  assert.equal(t.el('request-pin').textContent,t.state.envelope.credential_sha256);
  await t.click('publish',false);assert.equal(t.state.sent,0);
  await Promise.all([t.click('publish'),t.click('publish')]);
  assert.equal(t.state.sent,1);assert.match(t.el('status').textContent,/승인을 기록했습니다/);
  await t.click('publish');assert.equal(t.state.sent,1);
});
test('public waiting, mismatched designation, switched member and a closed tab cannot publish',async()=>{
  const wait=open({granted:false});await until(()=>wait.el('status').textContent.includes('지정을 기다리고'));
  await wait.click('publish');assert.equal(wait.state.sent,0);
  const changed=open({grantChange:{request_sha256:'1'.repeat(64)}});
  await until(()=>changed.el('status').textContent.includes('유효하지'));await changed.click('publish');assert.equal(changed.state.sent,0);
  const switched=open();await until(()=>!switched.el('publish').disabled);switched.state.member=9;await switched.click('publish');
  assert.equal(switched.state.sent,0);assert.match(switched.el('status').textContent,/요청한 계정/);
  const closed=open();await until(()=>!closed.el('publish').disabled);closed.close();await closed.click('publish');assert.equal(closed.state.sent,0);
});
test('committed publication is read back after lost response or page reload',async()=>{
  const t=open({loseReply:true});await until(()=>!t.el('publish').disabled);await t.click('publish');
  assert.equal(t.state.sent,1);assert.equal(t.state.checked,2);assert.match(t.el('status').textContent,/승인을 기록했습니다/);
  const reload=open({stored:true});await until(()=>reload.el('status').textContent.includes('승인을 기록했습니다'));
  assert.equal(reload.state.envelope,undefined);assert.equal(reload.state.sent,0);
});
test('unconfirmed publication only allows read-only recheck; no second protected POST',async()=>{
  const t=open({loseReply:true,noRecord:true});await until(()=>!t.el('publish').disabled);await t.click('publish');
  assert.equal(t.state.sent,1);assert.equal(t.el('recheck').hidden,false);await t.click('publish');
  assert.equal(t.state.sent,1);const reads=t.state.checked;t.state.stored=true;await t.click('recheck');
  await until(()=>t.el('status').textContent.includes('승인을 기록했습니다'));
  assert.equal(t.state.checked,reads+1);assert.equal(t.state.sent,1);
});
test('a different account cannot even send a public release request',async()=>{
  const t=open({member:9});await until(()=>t.el('status').textContent.includes('요청한 계정'));
  assert.equal(t.state.envelope,undefined);assert.equal(t.state.sent,0);assert.equal(t.el('review').hidden,true);
});
test('secondary tab notices completion by the original tab while the public slot is occupied',async()=>{
  const t=open({occupied:true});await until(()=>t.el('status').textContent.includes('먼저 열린'));
  assert.equal(t.el('publish').disabled,true);assert.equal(t.state.sent,0);
  t.state.stored=true;
  const timer=t.state.timers.values().next().value;timer.fn();
  await until(()=>t.el('status').textContent.includes('승인을 기록했습니다'));
  assert.equal(t.state.sent,0);assert.equal(t.el('publish').disabled,true);
});

test('site access review shows the predecessor, and a lost response reads back the same publication once',async()=>{
  const t=open({siteAccess:true,loseReply:true});
  await until(()=>!t.el('publish').disabled);
  assert.equal(t.el('previous-archive').textContent,previous.predecessor_archive_sha256);
  assert.equal(t.el('previous-publication').textContent,previous.predecessor_publication_sha256);
  assert.equal(t.el('previous-operation').textContent,previous.predecessor_operation_id);
  assert.equal(t.el('archive').textContent,scope.archive_sha256);
  await t.click('publish',false);assert.equal(t.state.sent,0);
  await t.click('publish');await t.click('publish');
  assert.equal(t.state.sent,1);assert.equal(t.state.checked,2);
  assert.match(t.el('status').textContent,/승인을 기록했습니다/);
});

test('site access review rejects incomplete or circular history before requesting approval',async()=>{
  for(const predecessor of [{},{...previous,predecessor_operation_id:scope.operation_id},
    {...previous,predecessor_archive_sha256:scope.archive_sha256},{...previous,predecessor_publication_sha256:'invalid'}]){
    const t=open({siteAccess:true,predecessor});
    await until(()=>t.el('status').textContent.includes('이전 배포'));
    assert.equal(t.state.envelope,undefined);assert.equal(t.state.sent,0);assert.equal(t.el('review').hidden,true);
  }
});

test('old release approval, switched account and an unofficial page cannot publish the access collector',async()=>{
  const wrongGrant=open({siteAccess:true,grantChange:{action:'PUBLISH_FOCUS_REPLAY_RELEASE'}});
  await until(()=>wrongGrant.el('status').textContent.includes('유효하지'));
  await wrongGrant.click('publish');assert.equal(wrongGrant.state.sent,0);
  const switched=open({siteAccess:true});await until(()=>!switched.el('publish').disabled);
  switched.state.member=9;await switched.click('publish');assert.equal(switched.state.sent,0);
  const other=open({siteAccess:true,pathname:'/_operator/site-access-release/copy.html'});
  await until(()=>other.el('status').textContent.includes('운영자 화면'));
  assert.equal(other.state.envelope,undefined);assert.equal(other.state.sent,0);
});
