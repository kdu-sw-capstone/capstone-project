const siteAccess = location.pathname === '/_operator/site-access-release/index.html';
const base = siteAccess ? '/_operator/site-access-release/' : '/_operator/focus-replay-release/';
const page = base + 'index.html';
const action = siteAccess ? 'PUBLISH_SITE_ACCESS_RELEASE' : 'PUBLISH_FOCUS_REPLAY_RELEASE';
const options = { credentials: 'same-origin', mode: 'same-origin', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer' };
const hex = value => Array.from(value, n => n.toString(16).padStart(2, '0')).join('');
const digest = async value => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))));
const fingerprint = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
const protectedResponse = response => response.headers.get('cache-control')?.toLowerCase().split(',').some(s => s.trim() === 'no-store');
const element = id => document.getElementById(id);
const status = message => { element('status').textContent = message; };
const requireValue = (ok, message) => { if (!ok) throw new Error(message); };
const securePage = () => location.origin === 'https://localhost:18449' && location.pathname === page &&
  !location.search && !location.hash && window.top === window && isSecureContext && !navigator.serviceWorker?.controller;
const publish = element('publish'), recheck = element('recheck');
const created = Date.now(), lifetime = 30 * 60 * 1000;
let scope, request, proof, csrf, poll, readyUntil, delivered = false, posting = false, sent = false, disposed = false;

function clearProof() {
  proof?.fill(0);
  proof = undefined;
  csrf = undefined;
  readyUntil = undefined;
  publish.disabled = true;
}
function stop() {
  disposed = true;
  clearTimeout(poll);
  clearProof();
}
window.addEventListener('pagehide', stop);
function active() {
  requireValue(!disposed && securePage(), '운영자 화면을 다시 열어 주세요.');
  requireValue(Date.now() < created + lifetime, '배포 요청 시간이 끝났습니다. 이 화면을 다시 열어 주세요.');
}
const releases = siteAccess ? '/api/v1/amvp/site-access-releases/' : '/api/v1/amvp/focus-replay-releases/';
const endpoint = () => releases + scope.operation_id;
async function member() {
  const response = await fetch('/api/v1/auth/me', options);
  requireValue(response.ok, '로그인 상태를 확인해 주세요.');
  const id = (await response.json()).user_id;
  requireValue(id === scope.user_id || id === String(scope.user_id), '이 배포를 요청한 계정으로 로그인해 주세요.');
}
async function token() {
  const response = await fetch('/api/v1/auth/csrf', options);
  requireValue(response.ok, '로그인 인증을 확인할 수 없습니다.');
  const value = (await response.json()).csrf_token;
  requireValue(typeof value === 'string' && value.length > 0, '로그인 인증을 확인할 수 없습니다.');
  return value;
}

function validPublished(value) {
  return value && Object.keys(value).length === 3 && value.published === true &&
    value.operation_id === scope.operation_id && fingerprint(value.sha256);
}
function finish(result) {
  stop();
  recheck.hidden = true;
  status('확장 배포 승인을 기록했습니다. 발행 기록 SHA-256 ' + result.sha256);
}
async function published() {
  const response = await fetch(endpoint(), options);
  if (response.status >= 500) throw new TypeError('Publication status unavailable');
  requireValue(protectedResponse(response), '발행 상태를 확인하지 못했습니다.');
  const result = await response.json();
  if (response.status === 404 && result.published === false && Object.keys(result).length === 1) return false;
  requireValue(response.ok && validPublished(result), '검토한 배포의 발행 기록을 확인하지 못했습니다.');
  finish(result);
  return true;
}
function wait(work, message, ms = 4000) {
  clearTimeout(poll);
  status(message);
  poll = setTimeout(() => work().catch(fail), Math.min(ms, Math.max(0, created + lifetime - Date.now())));
}
function fail(error) {
  if (disposed) return;
  if (error instanceof TypeError && Date.now() < created + lifetime && !sent) {
    publish.disabled = true;
    wait(request ? prepare : start, '서버 연결을 기다리고 있습니다.');
    return;
  }
  stop();
  status(/^[가-힣]/.test(error.message) ? error.message : '배포 대상을 확인하지 못했습니다.');
}
function publicPost(path) {
  return fetch(base + path, { ...options, method: 'POST', headers: {'Content-Type': 'application/json', 'X-CSRF-Token': csrf},
    body: JSON.stringify(request) });
}
async function prepare() {
  active();
  if (sent || posting) return;
  if (!delivered) {
    await member();
    csrf = await token();
    active();
    const response = await publicPost('requests');
    if (response.status >= 500) { wait(prepare, '서버 연결을 기다리고 있습니다.'); return; }
    if (response.status === 409 && protectedResponse(response) &&
        response.headers.get('X-Focurve-Handoff-Status') === 'PUBLIC_HANDOFF_PENDING') {
      if (await published()) return;
      wait(prepare, '먼저 열린 배포 요청을 확인하고 있습니다. 이 탭을 열어 두세요.', 10000);
      return;
    }
    requireValue(protectedResponse(response) && (response.status === 200 || response.status === 201), '공개 배포 요청을 전달하지 못했습니다.');
    delivered = true;
  }
  active();
  const response = await publicPost('designation');
  active();
  if (response.status === 404 && protectedResponse(response)) {
    wait(prepare, '배포 대상을 확인했습니다. 이 요청에 대한 운영자 지정을 기다리고 있습니다.');
    return;
  }
  if (response.status >= 500) { wait(prepare, '서버가 배포 지정을 다시 확인할 때까지 기다리고 있습니다.'); return; }
  requireValue(response.ok && protectedResponse(response), '배포 지정을 확인할 수 없습니다.');
  const grant = await response.json();
  const from = Date.parse(grant.not_before), until = Date.parse(grant.expires_at);
  requireValue(Object.keys(grant).length === 6 && grant.operation_id === request.operation_id && grant.action === action &&
    grant.credential_sha256 === request.credential_sha256 && grant.request_sha256 === request.request_sha256 &&
    Number.isFinite(from) && Number.isFinite(until) && from <= Date.now() && from < until && Date.now() < until,
    '현재 배포 요청의 지정 시간이 유효하지 않습니다.');
  readyUntil = Math.min(until, created + lifetime);
  publish.disabled = false;
  status('배포할 확장과 ZIP 지문을 확인한 뒤 승인해 주세요.');
  clearTimeout(poll);
  poll = setTimeout(() => {
    if (!sent && !posting) { stop(); status('배포 승인 시간이 끝났습니다. 이 화면을 다시 열어 주세요.'); }
  }, Math.max(0, readyUntil - Date.now()));
}
async function recheckStatus() {
  recheck.disabled = true;
  try {
    if (!disposed && securePage() && !(await published())) status('아직 서버에 확인된 발행 기록이 없습니다. 상태를 다시 확인할 수 있습니다.');
  } catch {
    if (!disposed) status('발행 결과를 확인할 수 없습니다. 서버 연결 후 상태를 다시 확인해 주세요.');
  } finally { recheck.disabled = false; }
}

publish.addEventListener('click', async event => {
  if (!event.isTrusted || publish.disabled || posting || sent || disposed) return;
  posting = true;
  publish.disabled = true;
  clearTimeout(poll);
  try {
    active();
    await member();
    csrf = await token();
    active();
    requireValue(readyUntil && Date.now() < readyUntil, '배포 승인 시간이 끝났습니다.');
    // A transport failure after this point is ambiguous. Only read back the immutable publication.
    const headers = {'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'X-Focurve-C2-Writer': hex(proof)};
    sent = true;
    clearProof();
    status('서버에서 배포 승인을 확인하고 있습니다.');
    const response = await fetch(endpoint(), { ...options, method: 'POST', headers, body: JSON.stringify({manifest_sha256: scope.manifest_sha256}) });
    if (response.ok && protectedResponse(response)) {
      const result = await response.json();
      if (validPublished(result)) { finish(result); return; }
    }
    throw new Error();
  } catch (error) {
    if (disposed) return;
    if (!sent) { posting = false; fail(error); return; }
    recheck.hidden = false;
    await recheckStatus();
  } finally { posting = false; }
});
recheck.addEventListener('click', event => {
  if (event.isTrusted && sent && !disposed && !recheck.disabled) void recheckStatus();
});

async function start() {
  active();
  const head = await fetch(page, { ...options, method: 'HEAD' });
  requireValue(head.ok && protectedResponse(head) && head.headers.get('x-frame-options')?.toUpperCase() === 'DENY' &&
    /(?:^|;)\s*frame-ancestors\s+'none'\s*(?:;|$)/i.test(head.headers.get('content-security-policy') || ''),
    '운영자 화면의 보호 설정을 확인하지 못했습니다.');
  const response = await fetch(base + 'scope', options);
  requireValue(response.ok && protectedResponse(response), '검토할 배포를 확인할 수 없습니다.');
  scope = await response.json();
  requireValue(Number.isSafeInteger(scope.user_id) && scope.user_id > 0 && uuid(scope.operation_id) &&
    uuid(scope.executor_id) && /^[a-p]{32}$/.test(scope.extension_id) && /^\d+(?:\.\d+){0,3}$/.test(scope.version) &&
    fingerprint(scope.archive_sha256) && fingerprint(scope.manifest_sha256), '배포 정보가 올바르지 않습니다.');
  if (siteAccess) {
    requireValue(uuid(scope.predecessor_operation_id) && scope.predecessor_operation_id !== scope.operation_id &&
      fingerprint(scope.predecessor_publication_sha256) && fingerprint(scope.predecessor_archive_sha256) &&
      scope.predecessor_archive_sha256 !== scope.archive_sha256, '이전 배포와 이번 업데이트의 정보를 확인할 수 없습니다.');
  }
  await member();
  for (const [id, value] of [['member', scope.user_id], ['executor', scope.executor_id], ['extension', scope.extension_id],
      ['version', scope.version], ['archive', scope.archive_sha256]]) element(id).textContent = String(value);
  if (siteAccess) {
    element('previous-archive').textContent = scope.predecessor_archive_sha256;
    element('previous-publication').textContent = scope.predecessor_publication_sha256;
    element('previous-operation').textContent = scope.predecessor_operation_id;
  }
  element('review').hidden = false;
  if (await published()) return;
  active();
  proof = crypto.getRandomValues(new Uint8Array(32));
  const operation = {action, manifest_sha256: scope.manifest_sha256, operation_id: scope.operation_id};
  request = {...operation, request_sha256: await digest(JSON.stringify(operation)), credential_sha256: await digest(hex(proof))};
  element('request-pin').textContent = request.credential_sha256;
  element('request-pin-label').hidden = false;
  element('request-pin-value').hidden = false;
  await prepare();
}
start().catch(fail);
