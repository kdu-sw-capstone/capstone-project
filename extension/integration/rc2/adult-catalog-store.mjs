import {inspectAdultDomain} from '../../content/adult-domain.mjs';
import {matchesHost} from '../../content/keyword.mjs';
const copy=structuredClone,need=(v,c)=>{if(!v)throw Error(c);},same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const hash=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),x=>x.toString(16).padStart(2,'0')).join('');
const strict=v=>{if(v&&typeof v.then==='function'){Promise.resolve(v).catch(()=>{});return false;}return v===true;};
function name(v){need(typeof v==='string'&&v.length>0&&v.length<=160&&v.trim()===v&&!/[\u0000-\u001f\u007f]/u.test(v),'CATALOG_ID_INVALID');return v;}
function hosts(rows){need(Array.isArray(rows)&&rows.length<=100000,'CATALOG_HOSTS_INVALID');const seen=new Set();for(const r of rows){need(r&&Object.keys(r).sort().join(',')==='host,include_subdomains'&&typeof r.include_subdomains==='boolean'&&typeof r.host==='string'&&r.host.length<=253&&r.host===r.host.toLowerCase()&&r.host.split('.').length>=2&&r.host.split('.').every(x=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x))&&!seen.has(r.host),'CATALOG_HOSTS_INVALID');seen.add(r.host);}return rows;}
/** DRAFT inactive INTERNAL storage, not API-CAT-01/Wire or an approval issuer.
 * Artifact bytes encode {version,generated_at,source_manifest,hosts}; sha256 is
 * external to those bytes (no self-hash), id is supplied, never inferred/version.
 * Source qualification is supplied separately and must remain true at storage
 * and consumption. No default approval, network, DNR, DOM or enabled bootstrap.
 */
export class AdultCatalogStore {
 constructor({draft=false,store,capture,isCurrent,verifyArtifact}={}){need(draft&&store?.atomic&&store?.read&&typeof capture==='function'&&typeof isCurrent==='function'&&typeof verifyArtifact==='function','CATALOG_SOURCE_UNSUPPLIED');Object.assign(this,{store,capture,isCurrent,verifyArtifact});}
 context(t){const c=copy(this.capture(t));need(c&&typeof c.owner_key==='string'&&c.owner_key&&typeof c.owner_fence_epoch==='string'&&c.owner_fence_epoch,'CATALOG_SCOPE_UNCONFIRMED');this.current(t,c);return c;}
 current(t,c){need(same(this.capture(t),c)&&strict(this.isCurrent(t,copy(c))),'CATALOG_SCOPE_UNCONFIRMED');}
 prefix(c){return 'amvp:draft-adult-catalog:'+encodeURIComponent(c.owner_key)+':';}
 key(c,kind,id){return this.prefix(c)+kind+':'+encodeURIComponent(name(id));}
 async artifact(id,version,sha256,bytes){name(id);name(version);need(/^[0-9a-f]{64}$/.test(sha256)&&bytes instanceof Uint8Array&&bytes.length>0&&bytes.length<=1048576,'CATALOG_ARTIFACT_INVALID');bytes=new Uint8Array(bytes);need(await hash(bytes)===sha256,'CATALOG_HASH_MISMATCH');let value;try{value=JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes));}catch{throw Error('CATALOG_ARTIFACT_INVALID');}
  need(value&&Object.keys(value).sort().join(',')==='generated_at,hosts,source_manifest,version'&&value.version===version,'CATALOG_VERSION_MISMATCH');need(typeof value.generated_at==='string'&&Number.isFinite(Date.parse(value.generated_at))&&Array.isArray(value.source_manifest)&&value.source_manifest.length>0,'CATALOG_MANIFEST_INVALID');
  for(const s of value.source_manifest){need(s&&Object.keys(s).sort().join(',')==='license,url,version'&&[s.url,s.license,s.version].every(v=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=2048),'CATALOG_MANIFEST_INVALID');let u;try{u=new URL(s.url);}catch{}need(u&&u.protocol==='https:'&&!u.username&&!u.password,'CATALOG_MANIFEST_INVALID');}hosts(value.hosts);
  return {artifact_id:id,version,sha256,bytes,value};
 }
 qualified(t,c,a){this.current(t,c);need(strict(this.verifyArtifact(copy(a),copy(c))),'CATALOG_SOURCE_UNSUPPLIED');this.current(t,c);}
 transaction(t,c,work){return this.store.atomic((tx,done,reject)=>{const md=tx.objectStore('metadata'),q=md.getAll();q.onsuccess=()=>{try{this.current(t,c);const fence=q.result.find(r=>r.key==='a1:owner-fence');need(fence?.epoch===c.owner_fence_epoch&&fence.owner_context===c.owner_key&&!fence.transitioning,'CATALOG_SCOPE_UNCONFIRMED');const result=work(q.result,md);this.current(t,c);done(copy(result));}catch(e){reject(e);}};});}
 async install(t,{artifact_id,version,sha256,bytes}){const c=this.context(t),a=await this.artifact(artifact_id,version,sha256,bytes);this.qualified(t,c,a);const key=this.key(c,'artifact',artifact_id),vk=this.key(c,'version',version),latest=this.prefix(c)+'latest';
  const result=await this.transaction(t,c,(rows,md)=>{this.qualified(t,c,a);const old=rows.find(r=>r.key===key),v=rows.find(r=>r.key===vk);
   need(!old||old.artifact_id===artifact_id&&old.version===version&&old.sha256===sha256&&same(Array.from(old.bytes),Array.from(a.bytes)),'CATALOG_ARTIFACT_CONFLICT');need(!v||v.artifact_id===artifact_id&&v.sha256===sha256,'CATALOG_VERSION_CONFLICT');
   if(!old)md.add({key,artifact_id,version,sha256,bytes:a.bytes});if(!v)md.add({key:vk,artifact_id,version,sha256});
   md.put({key:latest,artifact_id,version,sha256});this.qualified(t,c,a);return {artifact_id,version,sha256};});this.qualified(t,c,a);return result;
 }
 async read(t,{artifact_id,artifact_sha256}){const c=this.context(t),key=this.key(c,'artifact',artifact_id),row=await this.store.read(key);this.current(t,c);need(row&&row.key===key&&row.artifact_id===artifact_id&&row.sha256===artifact_sha256,'CATALOG_NOT_AVAILABLE');const a=await this.artifact(row.artifact_id,row.version,row.sha256,row.bytes);this.qualified(t,c,a);
  await this.transaction(t,c,rows=>{const fresh=rows.find(r=>r.key===key),v=rows.find(r=>r.key===this.key(c,'version',row.version));need(fresh&&same(fresh,row)&&v?.artifact_id===artifact_id&&v.sha256===artifact_sha256,'CATALOG_STORE_UNCONFIRMED');this.qualified(t,c,a);return null;});this.qualified(t,c,a);return copy(a);
 }
 async inspect(t,host,policy){const frozen=copy(policy);try{need(frozen?.scope==='FOCUS_FROZEN'&&typeof frozen.enabled==='boolean','CATALOG_POLICY_INVALID');hosts(frozen.custom_hosts);hosts(frozen.exceptions);const c=this.context(t);if(!frozen.enabled)return inspectAdultDomain(host,frozen,null);const a=await this.read(t,frozen);this.qualified(t,c,a);return inspectAdultDomain(host,frozen,h=>{this.qualified(t,c,a);return matchesHost(h,a.value.hosts);});}catch{return {blocked:false,status:'FAILED'};}}
}
