const origin = 'https://localhost:18449', page = '/_operator/focus-enrollment/index.html';
const options={credentials:'same-origin',mode:'same-origin',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer'};
const status=text=>{document.querySelector('#status').textContent=text;};
const retry=document.querySelector('#retry'), cancel=document.querySelector('#cancel');
const json='application/json', action='EXPORT_FOCUS_ENROLLMENT', lifetime=30*60*1000;
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
const hash=async text=>hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))));
const validPage=()=>location.origin===origin&&location.pathname===page&&!location.search&&!location.hash&&
  window.top===window&&isSecureContext&&!navigator.serviceWorker?.controller;
const available=r=>r.headers.get('cache-control')?.toLowerCase().split(',').some(v=>v.trim()==='no-store');
const nsPerMs=1000000n;
const wallTime=()=>BigInt(Date.now())*nsPerMs;
function instant(value){
  // Instant.toString() uses zero, three, six or nine fractional digits. Keep all digits at the grant boundaries.
  const match=typeof value==='string'&&/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{3}(?:\d{3}){0,2}))?Z$/.exec(value);
  if(!match||match[2]?.endsWith('000'))return null;
  const whole=match[1]+'.000Z',ms=Date.parse(whole);
  if(!Number.isFinite(ms)||new Date(ms).toISOString()!==whole)return null;
  return BigInt(ms)*nsPerMs+BigInt((match[2]??'').padEnd(9,'0'));
}
const check=(v,message)=>{if(!v)throw Error(message);};
class ServerUnavailable extends Error {}
async function contact(path,init){
  let response;
  try{response=await fetch(path,init);}
  catch(error){if(error instanceof TypeError)throw new ServerUnavailable();throw error;}
  if(response.status>=500&&response.status<600)throw new ServerUnavailable();
  return response;
}
let original,retired,retiredUntil,request,proof,csrf,created,designation,timer,posting=false,delivered=false,disposed=false,submitted=false;
const retire=()=>{disposed=true;clearTimeout(timer);proof?.fill(0);proof=csrf=designation=undefined;retry.hidden=cancel.hidden=true;};
window.addEventListener('pagehide',retire);
function active(){check(!disposed&&validPage()&&Date.now()<created+lifetime,'공개 검토 시간이 끝났습니다. 이 탭을 새로 열어 주세요.');}
function stop(message){retire();status(message);throw Error(message);}
function checkSession(response){
  if(response.status===401||response.status===403||response.status===410)
    stop('회원 또는 운영자 인증이 유효하지 않아 대기를 중단했습니다.');
}
async function member(){
  check(validPage(),'승인된 운영자 화면에서 열어 주세요.');
  const r=await contact('/api/v1/auth/me',options);
  checkSession(r);
  check(r.ok,'현재 로그인한 회원을 확인할 수 없습니다.');
  const id=(await r.json()).user_id;
  if(id!==original.user_id&&id!==String(original.user_id))stop('지정된 회원으로 로그인해 주세요.');
}
async function token(){
  const r=await contact('/api/v1/auth/csrf',options);
  checkSession(r);
  check(r.ok,'요청 인증을 준비하지 못했습니다.');
  const value=(await r.json()).csrf_token;
  check(typeof value==='string'&&value.length,'요청 인증을 준비하지 못했습니다.');return value;
}
async function post(path,body,withProof=false){
  active();
  const headers={'Content-Type':json,'X-CSRF-Token':csrf};
  if(withProof){check(proof,'이 탭의 증명이 만료됐습니다.');headers['X-Focurve-C2-Writer']=hex(proof);}
  return contact(path,{...options,method:'POST',headers,body:JSON.stringify(body)});
}
const endpoint=()=>'/api/v1/amvp/focus-approvals/'+request.operation_id+'/export';
function later(work,message,ms=5000){
  if(disposed||submitted)return;clearTimeout(timer);
  const remaining=created+lifetime-Date.now();
  if(remaining<=0){retire();status('공개 검토 시간이 끝났습니다. 이 탭을 새로 열어 주세요.');return;}
  status(message);timer=setTimeout(()=>work().catch(fail),Math.min(ms,remaining));
}
function fail(error){
  if(disposed)return;
  if(error instanceof ServerUnavailable && request && !submitted){
    // Before acknowledgement, the inbox accepts the exact same public request idempotently.
    later(delivered?observe:relay,'서버 연결을 기다리는 중입니다. 공개 요청은 유지됩니다.');return;
  }
  if(Date.now()>=created+lifetime)retire();
  retry.hidden=disposed||!request;
  status(/^[가-힣]/.test(error.message)?error.message:'서버와 연결하지 못했습니다. 잠시 후 다시 확인하세요.');
}
async function observe(){
  clearTimeout(timer);
  active();
  const body={original,request_sha256:request.request_sha256,credential_sha256:request.credential_sha256};
  const r=await post(endpoint()+'/designation',body);
  active();
  checkSession(r);
  if(r.status===404){
    later(observe,'공개 요청을 운영자에게 전달했습니다. 독립 승인을 기다리고 있습니다.');
    return;
  }
  check(r.ok&&available(r),'운영자 지정을 확인할 수 없습니다.');
  const d=await r.json();
  const from=instant(d?.not_before),until=instant(d?.expires_at);
  const keys=['operation_id','action','request_sha256','credential_sha256','not_before','expires_at'];
  const matches=d&&Object.keys(d).length===keys.length&&keys.every(k=>Object.hasOwn(d,k))&&
    keys.slice(0,4).every(k=>d[k]===request[k])&&from!==null&&until!==null&&
    from>=BigInt(Math.floor(created/1000)*1000)*nsPerMs&&from>retiredUntil&&from<until&&wallTime()<until;
  if(!matches)stop('현재 요청에 유효한 운영자 지정이 없어 대기를 중단했습니다.');
  designation={from,until};
  if(wallTime()<from){
    later(observe,'운영자가 지정한 시작 시각까지 기다리고 있습니다.',Math.min(30000,Math.max(100,Number((from-wallTime())/nsPerMs))));
    return;
  }
  await submit();
}
async function relay(){
  active();
  await member();
  csrf=await token();
  if(!delivered){
    const r=await post('/_operator/focus-enrollment/requests',request);
    checkSession(r);
    if(r.status===409&&available(r)&&r.headers.get('X-Focurve-Handoff-Status')==='PUBLIC_HANDOFF_PENDING'){
      later(relay,'이전 공개 요청의 보관 시간이 끝나길 기다리고 있습니다. 이 탭을 열어 두면 자동으로 다시 전달합니다.',10000);
      return;
    }
    check(r.status!==409,'보관함에 다른 검토 요청이 있습니다. 원래 요청 탭을 확인하세요.');
    check(r.status===201||r.status===200,'운영자 보관함에 공개 요청을 전달하지 못했습니다.');
    delivered=true;
  }
  await observe();
}
async function submit(){
  if(submitted||disposed)return;
  if(!designation||wallTime()<designation.from||wallTime()>=designation.until)
    stop('운영자 지정 시간이 끝나 대기를 중단했습니다.');
  await member();csrf=await token();
  active();
  if(submitted)return;
  if(wallTime()<designation.from||wallTime()>=designation.until)
    stop('운영자 지정 시간이 끝나 대기를 중단했습니다.');
  submitted=true;cancel.disabled=true;retry.hidden=true;status('승인된 기존 집중 등록을 서버에 보관하고 있습니다.');
  try{
    const r=await post(endpoint()+'/retain',original,true);
    check(r.ok&&available(r),'서버에서 기존 집중 등록을 보관하지 못했습니다.');
    const summary=await r.json();
    check(summary&&Object.keys(summary).length===3&&summary.retained===true&&/^[0-9a-f]{64}$/.test(summary.sha256)&&
      Number.isSafeInteger(summary.bytes)&&summary.bytes>0&&summary.bytes<=65536,'서버 보관 결과를 확인하지 못했습니다.');
    status('기존 집중 등록을 안전하게 보관했습니다. 파일 SHA-256 '+summary.sha256);
  }catch{status('보관 결과를 확인하지 못했습니다. 운영자가 기존 요청의 결과를 확인해야 합니다.');}
  finally{retire();}
}
function click(button,work){
  button.addEventListener('click',async e=>{
    if(!e.isTrusted||posting||disposed)return;posting=true;button.disabled=true;retry.hidden=true;clearTimeout(timer);
    try{await work();}catch(error){fail(error);}finally{button.disabled=false;posting=false;}
  });
}
async function start(){
  check(validPage(),'운영자 화면을 열 수 없습니다.');
  const head=await fetch(page,{...options,method:'HEAD'});
  check(head.ok&&available(head)&&head.headers.get('x-frame-options')?.toUpperCase()==='DENY'&&
    /(?:^|;)\s*frame-ancestors\s+'none'\s*(?:;|$)/i.test(head.headers.get('content-security-policy')??''),'운영자 화면의 보호 설정을 확인할 수 없습니다.');
  const metadata=document.querySelector('meta[name="focurve-public-scope"]').content;
  const config=JSON.parse(atob(metadata.replaceAll('-','+').replaceAll('_','/')));
  original=Object.freeze(Object.fromEntries(Object.keys(config.original).sort().map(k=>[k,config.original[k]])));
  retired=config.retired_operation;retiredUntil=instant(config.retired_expires_at);
  await member();
  created=Date.now();check(retiredUntil!==null&&BigInt(created)*nsPerMs>retiredUntil,'이전 지정이 끝난 후 다시 열어 주세요.');
  const id=crypto.randomUUID();
  check(id!==retired&&!disposed,'새 작업을 준비하지 못했습니다.');
  proof=crypto.getRandomValues(new Uint8Array(32));
  request={operation_id:id,action,request_sha256:await hash(JSON.stringify({action,operation:id,original})),
    credential_sha256:await hash(hex(proof)),original};
  document.querySelector('main').hidden=false;
  click(retry,relay);
  cancel.addEventListener('click',event=>{if(event.isTrusted&&!submitted){retire();status('운영자 승인 대기를 중단했습니다.');}});
  status('운영자 보관함에 공개 요청을 전달하고 있습니다.');
  await relay();
}
start().catch(fail);
