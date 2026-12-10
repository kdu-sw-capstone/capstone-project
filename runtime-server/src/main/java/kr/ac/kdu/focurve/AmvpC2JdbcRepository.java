package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.*;
import java.util.*;
import java.util.function.Function;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.*;
import static kr.ac.kdu.focurve.AmvpC2Registry.*;
import static kr.ac.kdu.focurve.MemberAuth.hash;

/** Opt-in proposal repository. No Bean/migration/DDL execution or default credentials.
 * own rejects unknown outer transactions. enlisted explicitly requires this exact
 * DataSource's active transaction. Domain read calls never mutate registry/Receipt.
 */
final class AmvpC2JdbcRepository implements Repository {
 private final JdbcTemplate db;private final PlatformTransactionManager manager;private final ObjectMapper json;
 AmvpC2JdbcRepository(JdbcTemplate db,PlatformTransactionManager manager,ObjectMapper json){
  this.db=Objects.requireNonNull(db);this.manager=Objects.requireNonNull(manager);
  this.json=json.copy().findAndRegisterModules().disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)
   .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES).enable(com.fasterxml.jackson.core.JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
 }
 private void need(boolean ok){if(!ok)throw deny("C2_STORE_UNCONFIRMED");}
 @Override public <T>T own(boolean write,Function<Tx,T> work){
  need(!TransactionSynchronizationManager.isActualTransactionActive());
  // Existing MemberAuth performs locking SQL on authenticated reads as well.
  // Domain write=false still prohibits C2 writes; this is not a read-only DB txn.
  return new TransactionTemplate(manager).execute(status->enlisted(write,work));
 }
 @Override public <T>T enlisted(boolean write,Function<Tx,T> work){
  need(TransactionSynchronizationManager.isActualTransactionActive()&&db.getDataSource()!=null
    &&TransactionSynchronizationManager.hasResource(db.getDataSource()));
  if(write)need(!TransactionSynchronizationManager.isCurrentTransactionReadOnly());
  var tx=new Session(write);try{return work.apply(tx);}finally{tx.open=false;}
 }
 private String encode(Object v){try{return AdditionalConfigContract.canonical(json.valueToTree(v));}catch(RuntimeException e){throw deny("C2_STORE_UNCONFIRMED");}}
 private <T>T decode(Object raw,Class<T> type){try{
  String text=Objects.requireNonNull(raw).toString();try(var p=json.createParser(text)){
   T v=json.readValue(p,type);need(p.nextToken()==null&&encode(v).equals(text));return v;
  }
 }catch(java.io.IOException e){throw deny("C2_STORE_UNCONFIRMED");}}
 private final class Session implements Tx {
  private boolean open=true;private final Thread owner=Thread.currentThread();private final boolean write;
  Session(boolean write){this.write=write;}
  private void valid(){need(open&&owner==Thread.currentThread()&&TransactionSynchronizationManager.isActualTransactionActive());}
  private void writable(){valid();need(write&&!TransactionSynchronizationManager.isCurrentTransactionReadOnly());}
  private Map<String,Object> one(String sql,Object... args){valid();var rows=db.queryForList(sql,args);need(rows.size()<=1);return rows.isEmpty()?null:rows.getFirst();}
  public AmvpBridgeSupport.Binding ownerOf(UUID id){
   var row=one("SELECT approval_json FROM amvp_c2_approvals WHERE approval_id=?",id.toString());
   return row==null?null:decode(row.get("approval_json"),Approval.class).binding();
  }
  private Entry entry(Map<String,Object> row){
   Approval approval=decode(row.get("approval_json"),Approval.class);String raw=row.get("original_json").toString(),sha=row.get("original_sha256").toString();
   need(hash(raw).equals(sha));Event ev=decode(row.get("event_json"),Event.class);
   long revision=((Number)row.get("revision")).longValue();String eh=row.get("event_sha256").toString();State state=State.valueOf(row.get("state").toString());
   need(ev.approval().equals(approval.id())&&ev.revision()==revision&&ev.sha256().equals(eh)&&hash(ev.original()).equals(eh)
     &&((state==State.ACTIVE&&ev.action()==Action.APPROVE)||(state==State.REVOKED&&ev.action()==Action.REVOKE)));
   return new Entry(approval,raw,sha,revision,state,eh);
  }
  private String query(){return "SELECT a.approval_json,a.original_json,a.original_sha256,c.revision,c.state,c.event_sha256,e.event_json FROM amvp_c2_approvals a JOIN amvp_c2_current c ON c.approval_id=a.approval_id JOIN amvp_c2_events e ON e.approval_id=c.approval_id AND e.revision=c.revision AND e.event_sha256=c.event_sha256";}
  public Entry entry(UUID id){var row=one(query()+" WHERE a.approval_id=?"+(write?" FOR UPDATE":""),id.toString());return row==null?null:entry(row);}
  public List<Entry> entries(AmvpBridgeSupport.Binding binding){valid();
   return db.queryForList(query()+" WHERE a.owner_binding_id=? ORDER BY a.approval_id"+(write?" FOR UPDATE":""),binding.id()).stream().map(this::entry).toList();
  }
  public Event approvalEvent(UUID approval,long revision){
   var row=one("SELECT event_json FROM amvp_c2_events WHERE approval_id=? AND revision=?",approval.toString(),revision);
   return row==null?null:decode(row.get("event_json"),Event.class);
  }
  public Event event(UUID operation){var row=one("SELECT event_json FROM amvp_c2_events WHERE operation_id=?"+(write?" FOR UPDATE":""),operation.toString());return row==null?null:decode(row.get("event_json"),Event.class);}
  private void insertEvent(Event e){need(db.update("INSERT INTO amvp_c2_events(operation_id,approval_id,revision,event_sha256,event_json) VALUES(?,?,?,?,?)",e.operation().toString(),e.approval().toString(),e.revision(),e.sha256(),encode(e))==1);}
  public void insert(Entry e,Event event){writable();need(e.revision()==1&&e.state()==State.ACTIVE&&event.revision()==1);
   var s=jsonValue(e.approval().selectionJson());
   need(db.update("INSERT INTO amvp_c2_approvals(approval_id,owner_binding_id,receipt_id,approval_json,original_json,original_sha256) VALUES(?,?,?,?,?,?)",
    e.approval().id().toString(),e.approval().binding().id(),s.path("capability_receipt_id").asText(),encode(e.approval()),e.original(),e.sha256())==1);
   insertEvent(event);need(db.update("INSERT INTO amvp_c2_current(approval_id,revision,state,event_sha256) VALUES(?,1,'ACTIVE',?)",e.approval().id().toString(),e.eventSha256())==1);
  }
  public void advance(Entry before,Entry after,Event event){writable();
   need(before.approval().equals(after.approval())&&before.original().equals(after.original())&&before.sha256().equals(after.sha256())
     &&before.state()==State.ACTIVE&&after.state()==State.REVOKED&&after.revision()==before.revision()+1);
   insertEvent(event);need(db.update("UPDATE amvp_c2_current SET revision=?,state='REVOKED',event_sha256=? WHERE approval_id=? AND revision=? AND state='ACTIVE' AND event_sha256=?",
    after.revision(),after.eventSha256(),before.approval().id().toString(),before.revision(),before.eventSha256())==1);
  }
  public Link link(UUID reference){var row=one("SELECT link_json,link_sha256 FROM amvp_c2_preparation_links WHERE preparation_id=?"+(write?" FOR UPDATE":""),reference.toString());
   if(row==null)return null;need(hash(row.get("link_json").toString()).equals(row.get("link_sha256")));return decode(row.get("link_json"),Link.class);
  }
  public void insertLink(Link link){writable();String raw=encode(link);
   need(db.update("INSERT INTO amvp_c2_preparation_links(preparation_id,approval_id,approval_revision,receipt_id,link_json,link_sha256) VALUES(?,?,?,?,?,?)",
     link.preparation().toString(),link.approval().toString(),link.approvalRevision(),link.receipt(),raw,hash(raw))==1);
  }
 }
 private JsonNode jsonValue(String s){try{return json.readTree(s);}catch(java.io.IOException e){throw deny("C2_STORE_UNCONFIRMED");}}
}
