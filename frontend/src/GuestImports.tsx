import { useEffect, useRef, useState } from "react";
import { request, UiError } from "./api";
import { dateTime, useWork } from "./FocusShared";

type Choice = { source_item_id: string; source_hash: string; type: "SITE" | "SESSION"; label: string };
type Manifest = { format_version: "1.0"; owner_user_id: string; executor_id: string; items: Choice[] };
type Batch = { batch_id: string; status: string; created_at: string; items: { source_item_id: string; item_type?: string; status: string; error_code: string | null }[] };
type Runtime = { lastError?: { message?: string }; sendMessage: (id: string, body: unknown, callback: (reply: unknown) => void) => void };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Display only a verified projection of the existing Server history DTO.
// Extra result_id/completed_at fields remain allowed; no new wire fields or source authority.
function historyPage(value:unknown):{items:Batch[];next_cursor:string|null}{
  const invalid=()=>new UiError("가져오기 이력의 형식을 확인하지 못했습니다. 기존 조회 결과와 선택은 보존됩니다.");
  if(!value||typeof value!=="object"||Array.isArray(value))throw invalid();
  const page=value as {items?:unknown;next_cursor?:unknown;has_more?:unknown};
  if(!Array.isArray(page.items)||!(page.next_cursor===null||typeof page.next_cursor==="string"&&page.next_cursor.length>0)||
     page.has_more!==undefined&&(typeof page.has_more!=="boolean"||page.has_more!==(page.next_cursor!==null)))throw invalid();
  const ids=new Set<string>();
  for(const raw of page.items){
    const batch=raw as Batch;
    if(!batch||typeof batch!=="object"||Array.isArray(batch)||typeof batch.batch_id!=="string"||!uuid.test(batch.batch_id)||ids.has(batch.batch_id.toLowerCase())||
       !["SUCCEEDED","COMPLETE","PENDING","PROCESSING","PARTIAL","FAILED"].includes(batch.status)||typeof batch.created_at!=="string"||!Number.isFinite(Date.parse(batch.created_at))||!Array.isArray(batch.items))throw invalid();
    ids.add(batch.batch_id.toLowerCase());const items=new Set<string>();
    for(const item of batch.items){
      if(!item||typeof item!=="object"||Array.isArray(item)||typeof item.source_item_id!=="string"||!uuid.test(item.source_item_id)||items.has(item.source_item_id.toLowerCase())||
         !["SUCCEEDED","SKIPPED_CONFLICT","FAILED","PENDING"].includes(item.status)||!(item.error_code===null||typeof item.error_code==="string")||
         item.item_type!==undefined&&typeof item.item_type!=="string")throw invalid();
      items.add(item.source_item_id.toLowerCase());
    }
  }
  return {items:page.items as Batch[],next_cursor:page.next_cursor as string|null};
}

export function validateSelectedImportResult(value: unknown, batchId: string, selectedIds: string[]): void {
  const batch = value as Batch;
  if (!batch || batch.batch_id !== batchId || !["SUCCEEDED", "COMPLETE", "PENDING", "PROCESSING", "PARTIAL", "FAILED"].includes(batch.status) ||
    !Array.isArray(batch.items) || batch.items.length !== selectedIds.length || new Set(batch.items.map(i => i?.source_item_id)).size !== batch.items.length ||
    batch.items.some(i => !i || !selectedIds.includes(i.source_item_id) || !["SUCCEEDED", "SKIPPED_CONFLICT", "FAILED", "PENDING"].includes(i.status))) {
    throw new UiError("처리 결과와 선택한 자료의 일치를 확인하지 못했습니다. 입력을 유지하고 처리 결과를 다시 확인하세요.");
  }
}

export async function extensionImportMessage(body: unknown): Promise<unknown> {
  const id = import.meta.env.VITE_EXTENSION_ID ?? "";
  const runtime = (window as unknown as { chrome?: { runtime?: Runtime } }).chrome?.runtime;
  if (!/^[a-p]{32}$/.test(id) || !runtime?.sendMessage) throw new UiError("이 Chrome에 연결 가능한 확장 프로그램이 없습니다. 설치·회원 연결과 웹 연결 설정을 확인하세요.");
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new UiError("확장 프로그램 응답이 늦습니다. 팝업에서 처리 결과를 확인한 뒤 다시 조회하세요.")), 15000);
    try { runtime.sendMessage(id, body, reply => {
      clearTimeout(timer);
      if (runtime.lastError) reject(new UiError("확장 프로그램과 연결할 수 없습니다. 팝업을 열고 회원 연결을 확인하세요."));
      else resolve(reply);
    }); } catch { clearTimeout(timer); reject(new UiError("확장 프로그램 연결 설정을 확인하세요.")); }
  });
}
export function validateImportManifest(value: unknown, owner: string): Manifest {
  const v = value as Manifest;
  if (!v || v.format_version !== "1.0" || v.owner_user_id !== owner || !uuid.test(v.executor_id) || !Array.isArray(v.items) || v.items.length > 1000 ||
    v.items.some(i => !i || !uuid.test(i.source_item_id) || !/^[a-f0-9]{64}$/.test(i.source_hash) || !["SITE", "SESSION"].includes(i.type) || typeof i.label !== "string" || i.label.length > 200) ||
    new Set(v.items.map(i => i.source_item_id)).size !== v.items.length) throw new UiError("확장 프로그램의 계정 또는 자료 형식이 일치하지 않습니다. 연결 상태를 다시 확인하세요.");
  return v;
}
const statusName: Record<string,string> = { COMPLETE: "가져오기 완료", PROCESSING: "처리 중", PENDING: "대기", PARTIAL: "일부 처리 · 결과 확인 필요", SUCCEEDED: "저장 완료", SKIPPED_CONFLICT: "기존 회원 설정 보존", FAILED: "실패 · 재시도 가능" };

export default function GuestImports(props: { owner?: string }) {
  return <OwnedGuestImports key={JSON.stringify(props.owner??null)} {...props}/>;
}
function OwnedGuestImports({ owner }: { owner?: string }) {
  const work = useWork();
  const [manifest, setManifest] = useState<Manifest | null>(null), [selected, setSelected] = useState<string[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]), [loaded, setLoaded] = useState(false), [cursor, setCursor] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const generation=useRef(0),reads=useRef(new Set<AbortController>()),historyCursors=useRef(new Set<string>());
  useEffect(()=>()=>{++generation.current;for(const read of reads.current)read.abort();reads.current.clear();},[]);
  async function ownedRead<T>(path:string):Promise<T>{
    const abort=new AbortController();reads.current.add(abort);
    try{return await request<T>(path,"GET",undefined,{signal:abort.signal});}finally{reads.current.delete(abort);}
  }
  const [needsReconcile, setNeedsReconcile] = useState(false);
  // Correlation for a known batch is UI-only; the extension retains durable import obligations.
  const pendingResult=useRef<{batchId:string;selectedIds:string[]}|null>(null);
  function acceptResult(value:unknown,batchId:string,selectedIds:string[]){
    validateSelectedImportResult(value,batchId,selectedIds);
    const result=value as Batch;
    const completed=new Set(result.items.filter(item=>["SUCCEEDED","SKIPPED_CONFLICT"].includes(item.status)).map(item=>item.source_item_id));
    const unfinished=result.items.filter(item=>!completed.has(item.source_item_id));
    const pending=unfinished.some(item=>item.status==="PENDING");
    setManifest(old=>old?{...old,items:old.items.filter(item=>!completed.has(item.source_item_id))}:old);
    setSelected(old=>old.filter(id=>!completed.has(id)));
    pendingResult.current=pending?{batchId,selectedIds:[...selectedIds]}:null;
    setNeedsReconcile(pending);
    setNotice(pending?"처리 중인 자료가 남아 있습니다. 처리 결과를 다시 조회한 뒤 미완료 자료만 선택하세요.":unfinished.length?"일부 자료가 실패했습니다. 완료된 자료는 제외했으며, 남은 선택을 확인한 뒤 다시 요청하세요.":"선택한 자료의 처리 결과를 확인하세요. 원본은 확장 프로그램에 보존됩니다.");
  }
  async function load(more = false,reconcile = true) {
    const current=generation.current;
    try{
      if(!owner)throw new UiError("현재 계정 정보를 다시 확인하세요.");
      const pending=pendingResult.current;
      if(reconcile&&pending){
        const result=await ownedRead(`/guest-imports/${pending.batchId}`);
        if(current!==generation.current)return;
        acceptResult(result,pending.batchId,pending.selectedIds);
      }
      const raw=await ownedRead<unknown>(`/guest-imports${more&&cursor?`?cursor=${encodeURIComponent(cursor)}`:""}`);
      if(current!==generation.current)return;
      const page=historyPage(raw);
      if(more&&(page.items.some(item=>batches.some(previous=>previous.batch_id.toLowerCase()===item.batch_id.toLowerCase()))||page.next_cursor!==null&&historyCursors.current.has(page.next_cursor)))
        throw new UiError("가져오기 이력의 연속 조회를 확인하지 못했습니다. 기존 조회 결과를 보존합니다.");
      const cursors=more?new Set(historyCursors.current):new Set<string>();if(page.next_cursor!==null)cursors.add(page.next_cursor);
      historyCursors.current=cursors;
      setBatches(previous=>more?[...previous,...page.items]:page.items);setCursor(page.next_cursor);setLoaded(true);setNeedsReconcile(pendingResult.current!==null);
    }catch(error){if(current!==generation.current)return;throw error;}
  }
  async function choose() {
    const current=generation.current;
    try{
      setNotice("");setManifest(null);setSelected([]);
      if(!owner)throw new UiError("현재 계정 정보를 다시 확인하세요.");
      const reply=await extensionImportMessage({type:"FOCURVE_GUEST_IMPORT_LIST",version:"1.0",owner_user_id:owner});
      if(current!==generation.current)return;
      setManifest(validateImportManifest(reply,owner));
    }catch(error){if(current!==generation.current)return;throw error;}
  }
  async function submit() {
    if(!manifest||!selected.length||needsReconcile)return;
    const current=generation.current;
    const selectedIds=[...selected];
    try{
      if(!owner||manifest.owner_user_id!==owner)throw new UiError("현재 계정과 선택 자료가 일치하지 않습니다.");
      setNotice("");
      // This is only a UI lifetime fence: the extension/server retain unconfirmed import obligations.
      setNeedsReconcile(true);
      const reply=await extensionImportMessage({type:"FOCURVE_GUEST_IMPORT_SUBMIT",version:"1.0",owner_user_id:owner,
        executor_id:manifest.executor_id,request_id:crypto.randomUUID(),items:manifest.items.filter(i=>selectedIds.includes(i.source_item_id)).map(({label:_label,...item})=>item)}) as {batch_id?:string};
      if(current!==generation.current)return;
      if(!reply?.batch_id||!uuid.test(reply.batch_id))throw new UiError("전송 결과를 확인하지 못했습니다. 처리 결과를 조회한 뒤 미완료 항목만 다시 선택하세요.");
      // A known batch stays fenced even if its first result read fails.
      pendingResult.current={batchId:reply.batch_id,selectedIds};
      const result=await ownedRead(`/guest-imports/${reply.batch_id}`);
      if(current!==generation.current)return;
      acceptResult(result,reply.batch_id,selectedIds);
      await load(false,false);if(current!==generation.current)return;
    }catch(error){if(current!==generation.current)return;throw error;}
  }
  return <section className="settings-card" aria-label="비회원 자료 가져오기">
    <h4>비회원 자료 가져오기</h4><p>이 Chrome의 비회원 설정·종료 기록 중 선택한 항목만 가져옵니다. 로그인만으로 전송하지 않습니다. 이미 가져온 자료는 다른 계정으로 옮길 수 없습니다.</p>
    <p className="muted">확장 프로그램 설치 후 현재 계정으로 연결하세요. 원본 설정과 기록의 보관 기한은 가져오기로 바뀌지 않습니다. 회원 설정과 충돌하면 회원 설정을 유지합니다.</p>
    <div className="settings-actions"><button disabled={work.busy || needsReconcile} onClick={() => { void work.run(choose); }}>가져올 자료 확인</button><button disabled={work.busy} onClick={() => { void work.run(() => load()); }}>처리 결과 새로고침</button></div>
    {needsReconcile && <p role="status">전송 결과 확인이 필요합니다. ‘처리 결과 새로고침’으로 확인한 뒤 미완료 자료만 다시 선택하세요.</p>}
    {manifest && <div className="settings-action-note"><p>선택 {selected.length}개 / {manifest.items.length}개 (한 번에 최대 100개)</p>
      {!manifest.items.length && <p>가져올 수 있는 설정이나 30일 이내 종료 기록이 없습니다.</p>}
      {manifest.items.map(item => <label className="settings-row" key={item.source_item_id}><input type="checkbox" checked={selected.includes(item.source_item_id)} disabled={work.busy || selected.length >= 100 && !selected.includes(item.source_item_id)} onChange={e => setSelected(old => e.target.checked ? [...old, item.source_item_id] : old.filter(id => id !== item.source_item_id))} />{item.type === "SITE" ? "사이트 설정" : "종료 기록"} · {item.label}</label>)}
      <button disabled={!selected.length || work.busy || needsReconcile} onClick={() => { void work.run(submit); }}>선택한 자료 가져오기</button></div>}
    {loaded && !batches.length && <p>아직 가져오기 요청이 없습니다.</p>}
    {batches.map(batch => <details className="settings-details" key={batch.batch_id}><summary>{dateTime(batch.created_at)} · {statusName[batch.status] ?? batch.status}</summary><ul>{batch.items.map(item => <li key={item.source_item_id}>{item.item_type === "SITE" ? "사이트 설정" : item.item_type === "SESSION" ? "종료 기록" : "가져온 자료"} · {statusName[item.status] ?? item.status}{item.error_code && <span> · 오류 {item.error_code}</span>}</li>)}</ul><p>실패한 항목은 확장 프로그램에서 원본을 확인한 뒤 ‘가져올 자료 확인’에서 다시 선택하세요. 같은 원본의 완료 항목은 중복 저장하지 않습니다.</p></details>)}
    {cursor && <button disabled={work.busy} onClick={() => { void work.run(() => load(true)); }}>이전 처리 결과 더 보기</button>}
    {work.busy && <p role="status">자료와 처리 결과를 확인하고 있습니다.</p>}{notice && <p role="status">{notice}</p>}{work.error && <p role="alert">{work.error}</p>}
  </section>;
}
