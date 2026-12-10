package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import jakarta.servlet.http.HttpServletRequest;
import java.net.URI;
import java.sql.Statement;
import java.time.Instant;
import java.util.*;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import static kr.ac.kdu.focurve.MemberAuth.*;
import static kr.ac.kdu.focurve.MemberIntervals.*;

final class SessionlessVisits {
    private static final long SCOPE_MS=300_000, SCOPE_RENEW_BEFORE_MS=90_000;
    private static final Set<String> ENTRY=Set.of("link","typed","auto_bookmark","reload","form_submit","generated","keyword","keyword_generated");
    private static final Set<String> BASE=Set.of("scope","fence","owner_key","executor_id","web_origin","site_id","policy_version",
        "policy_host","target_host","navigation_id","tab_id","started_at","outcome","document_id","committed_at");
    private final MemberAuth auth;
    private final MemberExecution execution;
    private final BrowserSiteBinding binding;
    private final String extensionOrigin;
    private final String instance=id();
    BrowserMixedSiteConfiguration.Mode mixed;
    @org.springframework.beans.factory.annotation.Autowired(required=false)
    private org.springframework.beans.factory.ObjectProvider<AmvpCadenceControl> coordinated;
    private record Running(String session, String operation) {}
    static boolean externalPolicy(JsonNode row) {
        return Set.of("SESSIONLESS","RUNNING_ALWAYS").contains(row.path("scope").asText(""));
    }

    SessionlessVisits(MemberAuth auth,MemberExecution execution,MemberSites sites,String extensionOrigin) {
        this.auth=auth;this.execution=execution;this.extensionOrigin=extensionOrigin;
        this.binding=new BrowserSiteBinding(auth,execution,sites,extensionOrigin);
    }
    private Running runningSession(Identity i,BrowserSiteBinding.Credentials credential){
        var lock=auth.one("SELECT session_id FROM active_execution_locks WHERE user_id=? OR executor_id=? FOR UPDATE",i.user(),i.executor());
        if(lock==null)return null;
        check(mixed!=null,409,"VISIT_SESSION_ACTIVE");
        if (coordinated!=null) {
            var session=auth.one("SELECT body FROM focus_sessions WHERE id=? AND user_id=? AND executor_id=?",
                lock.get("session_id"),i.user(),i.executor());
            if(session!=null && MemberExecution.coordinated(execution.parse(session.get("body"))))
                return coordinatedRunning(i,lock.get("session_id"));
        }
        var running=auth.one("""
            SELECT s.source_session_id FROM focus_sessions s
            JOIN active_execution_locks l ON l.session_id=s.id AND l.user_id=s.user_id AND l.executor_id=s.executor_id AND l.revision=s.desired_revision
            JOIN execution_commands c ON c.session_id=s.id AND c.executor_id=s.executor_id AND c.desired_revision=s.desired_revision
            JOIN browser_focus_apply_tickets t ON t.command_id=c.id AND t.user_id=s.user_id
            WHERE s.id=? AND s.user_id=? AND s.executor_id=? AND s.execution_status='RUNNING' AND c.kind='APPLY_POLICY' AND c.status='ACKNOWLEDGED'
              AND t.server_instance=? AND t.family_id=? AND t.auth_version=? AND t.mode IN ('WEB_ONCE','POPUP_ONCE')
              AND t.used_at IS NOT NULL AND t.consumed_original_sha256 IS NOT NULL FOR UPDATE
            """,lock.get("session_id"),i.user(),i.executor(),mixed.focusInstance(),credential.family(),credential.generation());
        check(running!=null,409,"VISIT_SESSION_ACTIVE");
        return new Running(running.get("source_session_id").toString(),null);
    }

    private Running coordinatedRunning(Identity owner,Object lockedSession) {
        var control = coordinated == null ? null : coordinated.getIfAvailable();
        check(control!=null,409,"VISIT_SESSION_ACTIVE");
        var proof=auth.one("""
            SELECT s.source_session_id,r.current_operation_id
            FROM focus_sessions s JOIN active_execution_locks l
              ON l.session_id=s.id AND l.user_id=s.user_id AND l.executor_id=s.executor_id AND l.revision=s.desired_revision
            JOIN amvp_focus_runs r ON r.session_uuid=s.source_session_id AND r.executor_id=s.executor_id
            JOIN amvp_focus_receipts p ON p.session_uuid=r.session_uuid AND p.operation_id=r.current_operation_id
              AND p.actor_generation=r.actor_generation AND p.receipt_seq=r.last_receipt_seq AND p.projected=TRUE
            JOIN amvp_focus_controls c ON c.operation_id=p.operation_id AND c.session_uuid=r.session_uuid
              AND c.owner_binding_id=r.owner_binding_id
            WHERE s.id=? AND s.user_id=? AND s.executor_id=? AND s.execution_status='RUNNING'
              AND s.planned_end_at>CURRENT_TIMESTAMP(3) AND r.first_failure_json IS NULL
              AND p.state_json=r.state_json AND p.state_json->>'$.state'='RUNNING'
              AND s.body->>'$.operation_id'=r.current_operation_id AND c.command_json->>'$.command.action' IN ('START','RESUME')
            FOR UPDATE
            """,lockedSession,owner.user(),owner.executor());
        check(proof!=null,409,"VISIT_SESSION_ACTIVE");
        String session=proof.get("source_session_id").toString(), operation=proof.get("current_operation_id").toString();
        // Reuse the focus receiver's verified owner binding, capability, generation and frozen snapshot.
        var state=control.readCurrent(owner,session).state();
        check("RUNNING".equals(state.path("state").asText()) && operation.equals(state.path("operation_id").asText()),
            409,"VISIT_SESSION_ACTIVE");
        return new Running(session,operation);
    }
    private long sessionWatermark(Identity i) {
        return auth.db.queryForObject("SELECT COALESCE(MAX(id),0) FROM focus_sessions WHERE user_id=? OR executor_id=?",Long.class,i.user(),i.executor());
    }
    private ArrayNode delegatedSites(Identity i,String session) {
        var row=auth.one("""
            SELECT p.payload FROM focus_sessions s JOIN policy_snapshots p
              ON p.id=s.policy_snapshot_id AND p.user_id=s.user_id AND p.executor_id=s.executor_id
            WHERE s.source_session_id=? AND s.user_id=? AND s.executor_id=?
            """,session,i.user(),i.executor());
        check(row!=null,409,"VISIT_HISTORY_UNAVAILABLE");
        var snapshot=execution.parse(row.get("payload"));
        var projection=auth.json.createArrayNode();
        if(!"1.3".equals(text(snapshot,"format_version")) || !snapshot.path("sites").isArray())return null;
        for(var site:snapshot.path("sites")){
            var item=auth.obj("delegated","BLOCK".equals(text(site,"access_policy")) && "ALWAYS".equals(text(site,"block_timing")));
            for(String key:List.of("site_id","version","canonical_host","include_subdomains"))item.set(key,site.path(key));
            projection.add(item);
        }
        return projection;
    }
    ObjectNode scope(HttpServletRequest req,Identity i,String ex,JsonNode body) {
        check(body.isObject()&&body.isEmpty(),422,"INVALID_VISIT_SCOPE");
        var credential=binding.authenticate(req,i,ex);
        var running=runningSession(i,credential);
        String session=running==null?null:running.session();
        String operation=running==null?null:running.operation();
        String scopeInstance=session==null?instance:mixed.observationInstance();
        long last=sessionWatermark(i),now=System.currentTimeMillis();
        var view=binding.policies(i);
        var previous=auth.one("""
            SELECT fence,issued_ms,expires_ms,sites_view FROM sessionless_observation_scopes WHERE owner_id=? AND executor_id=? AND
            family_id=? AND auth_version=? AND server_instance=? AND sites_sha256=? AND last_session=? AND expires_ms>?
            ORDER BY fence DESC LIMIT 1
            """,i.user(),ex,credential.family(),credential.generation(),scopeInstance,view.hash(),last,now+SCOPE_RENEW_BEFORE_MS);
        boolean sameOperation=previous!=null && (session==null || Objects.equals(operation,
            execution.parse(previous.get("sites_view")).path("focus_operation_id").textValue()));
        long fence,issued,expires;
        if(sameOperation){fence=number(previous,"fence");issued=number(previous,"issued_ms");expires=number(previous,"expires_ms");}
        else {
            issued=now;expires=now+SCOPE_MS;
            var key=new GeneratedKeyHolder();
            auth.db.update(connection->{
                var q=connection.prepareStatement("""
                    INSERT INTO sessionless_observation_scopes(owner_id,executor_id,auth_version,family_id,server_instance,last_session,sites_sha256,sites_view,issued_ms,expires_ms)
                    VALUES(?,?,?,?,?,?,?,?,?,?)
                    """,Statement.RETURN_GENERATED_KEYS);
                JsonNode basis=session==null?view.registered():auth.obj("session_id",session,"sites",view.registered());
                if(operation!=null)((ObjectNode)basis).put("focus_operation_id",operation);
                int j=0;for(Object arg:List.of(i.user(),ex,credential.generation(),credential.family(),scopeInstance,last,view.hash(),basis.toString(),issued,expires))q.setObject(++j,arg);
                return q;
            },key);
            fence=Objects.requireNonNull(key.getKey()).longValue();
            check(fence<=9007199254740991L,409,"VISIT_SCOPE_EXHAUSTED");
        }
        var result=auth.obj("session_state",session==null?"IDLE":"RUNNING_ALWAYS","owner_key","MEMBER:"+i.user(),"executor_id",ex,"web_origin",auth.origin,"sites",view.registered(),
            "fence",fence,"issued_at_ms",issued,"server_now_ms",now,"expires_at_ms",expires,"expires_at",Instant.ofEpochMilli(expires).toString());
        if(session!=null){
            result.put("session_id",session);
            var delegated=delegatedSites(i,session);
            if(delegated!=null)result.set("delegated_sites",delegated);
        }
        return result;
    }
    private static long number(Map<String,Object> row,String key){return ((Number)row.get(key)).longValue();}
    private static void shape(JsonNode node,Set<String> expected) {
        check(node.isObject() && node.size()==expected.size(),422,"INVALID_VISIT_ORIGINAL");
        for(String key:expected)check(node.hasNonNull(key),422,"INVALID_VISIT_ORIGINAL");
    }
    private static long integer(JsonNode n,String k,long min,long max){
        JsonNode value=n.path(k);check(value.isIntegralNumber()&&value.canConvertToLong()&&value.asLong()>=min&&value.asLong()<=max,422,"INVALID_VISIT_ORIGINAL");
        return value.asLong();
    }
    private static double millis(JsonNode n,String k) {
        var v=n.path(k);double value=v.asDouble();check(v.isNumber()&&Double.isFinite(value)&&value>=0&&value<=9007199254740991D,422,"INVALID_VISIT_ORIGINAL");return value;
    }
    private static boolean equal(JsonNode a,String ka,JsonNode b,String kb) {return a.path(ka).equals(b.path(kb));}
    private static JsonNode select(JsonNode all,String host) {
        JsonNode result=null;
        for(JsonNode policy:all) {
            String match=text(policy,"canonical_host");
            if((host.equals(match) || policy.path("include_subdomains").asBoolean()&&host.endsWith("."+match)) &&
                 (result==null || match.length()>text(result,"canonical_host").length()))result=policy;
        }
        return result;
    }
    private static boolean isForegroundActivation(JsonNode commit) {
        return "FOREGROUND_TAB_ACTIVATION".equals(text(commit,"observation"));
    }
    private void validateCommit(JsonNode o,JsonNode commit,JsonNode effect,boolean nativeBlocked) {
        boolean confirmed=commit.has("observation");
        boolean activation=isForegroundActivation(commit);
        var keys=new HashSet<>(Set.of("frame_id","document_id","tab_id","document_lifecycle","location"));
        keys.addAll(activation?Set.of("observation","confirmed_at"):confirmed?Set.of("observation","redirected_at","confirmed_at"):Set.of("transition_type","transition_qualifiers","committed_at"));
        if(o.has("session_id")){keys.add("session_id");check(equal(o,"session_id",commit,"session_id"),422,"VISIT_SCOPE_MISMATCH");}
        shape(commit,keys);
        check(integer(commit,"frame_id",0,0)==0 && equal(o,"document_id",commit,"document_id") && equal(o,"tab_id",commit,"tab_id")
            && millis(commit,confirmed?"confirmed_at":"committed_at")==millis(o,"committed_at") && "active".equals(text(commit,"document_lifecycle")),422,"VISIT_COMMIT_MISMATCH");
        if(activation){
            check(!nativeBlocked && "ALLOWED".equals(text(o,"outcome"))
                && millis(commit,"confirmed_at")>=millis(o,"started_at"),422,"VISIT_COMMIT_MISMATCH");
        }else if(confirmed){
            double redirected=millis(commit,"redirected_at");
            check(nativeBlocked && "OWN_REDIRECT_DOCUMENT".equals(text(commit,"observation")) &&
                redirected>=millis(o,"started_at") && redirected<=millis(commit,"confirmed_at"),422,"VISIT_COMMIT_MISMATCH");
        }else{
            check(ENTRY.contains(text(commit,"transition_type")) && commit.path("transition_qualifiers").isArray(),422,"VISIT_COMMIT_MISMATCH");
            for(var q:commit.path("transition_qualifiers"))check(q.isTextual()&&!"client_redirect".equals(q.asText()),422,"VISIT_COMMIT_MISMATCH");
        }
        String location=text(commit,"location");
        if(!nativeBlocked){
            var uri=URI.create(location);
            check(Set.of("https","http").contains(uri.getScheme()) && uri.getHost()!=null && uri.getRawUserInfo()==null &&
                uri.getRawQuery()==null && uri.getRawPath().isEmpty() && uri.getFragment()==null && text(o,"target_host").equals(uri.getHost()),422,"VISIT_COMMIT_MISMATCH");
            return;
        }
        shape(effect,Set.of("kind","fence","owner_key","executor_id","site_id","policy_version","navigation_id","tab_id","document_id","target_host","rule_id","redirect_url"));
        for(String k:List.of("fence","owner_key","executor_id","site_id","policy_version","navigation_id","tab_id","document_id","target_host"))
            check(equal(o,k,effect,k),422,"VISIT_EFFECT_MISMATCH");
        check("MATCHED_OWN_RULE".equals(text(effect,"kind")) && integer(o,"matched_rule_id",1,Integer.MAX_VALUE)==integer(effect,"rule_id",1,Integer.MAX_VALUE)
            && (extensionOrigin+"/blocked/blocked.html").equals(location) && location.equals(text(effect,"redirect_url")),422,"VISIT_EFFECT_MISMATCH");
    }
    private void validateContentCover(Identity principal,String executor,JsonNode original,JsonNode effect) {
        shape(effect,Set.of("kind","package_id","reason"));
        String packageId=text(effect,"package_id"),reason=text(effect,"reason"),host=text(original,"target_host");
        uuid(packageId);
        check(Set.of("keyword","adult").contains(reason),422,"VISIT_EFFECT_MISMATCH");
        var row=auth.one("""
            SELECT p.package_id,p.payload_json FROM amvp_packages p
            JOIN amvp_owner_bindings b ON b.binding_id=p.owner_binding_id
            WHERE b.user_id=? AND b.executor_id=? AND b.state='ACTIVE' AND p.issued_at<=?
            ORDER BY p.runtime_revision DESC LIMIT 1
            """,principal.user(),executor,java.sql.Timestamp.from(Instant.ofEpochMilli((long)millis(original,"committed_at"))));
        check(row!=null&&packageId.equals(row.get("package_id")),409,"VISIT_CONTENT_POLICY_MISMATCH");
        JsonNode content;
        try{content=auth.json.readTree(row.get("payload_json").toString()).path("focus_defaults").path(reason);}
        catch(java.io.IOException invalid){throw new Failure(409,"VISIT_CONTENT_POLICY_MISMATCH");}
        check(content.path("enabled").asBoolean()&&content.path("exceptions").isArray(),409,"VISIT_CONTENT_POLICY_MISMATCH");
        if("keyword".equals(reason))check(content.path("terms").isArray()&&!content.path("terms").isEmpty(),409,"VISIT_CONTENT_POLICY_MISMATCH");
        for(JsonNode exception:content.path("exceptions")){
            String exempt=text(exception,"host");
            check(!host.equals(exempt)&&!(exception.path("include_subdomains").asBoolean()&&host.endsWith("."+exempt)),409,"VISIT_CONTENT_POLICY_MISMATCH");
        }
    }

    ObjectNode ingest(HttpServletRequest req,Identity i,String ex,JsonNode bundle) {
        var credential=binding.authenticate(req,i,ex);var o=bundle.path("original");boolean blocked="BLOCKED".equals(text(o,"outcome"));
        check(blocked||"ALLOWED".equals(text(o,"outcome")),422,"INVALID_VISIT_OUTCOME");
        shape(bundle,blocked?Set.of("original","commit","effect"):Set.of("original","commit"));
        var effect=bundle.path("effect");
        boolean contentBlocked=blocked&&"OWN_CONTENT_COVER".equals(effect.path("kind").asText());
        boolean nativeBlocked=blocked&&!contentBlocked;
        var fields=new HashSet<>(BASE);if(nativeBlocked)fields.add("matched_rule_id");
        String expectedSession=null;
        if(o.has("session_id")){check(mixed!=null,422,"INVALID_VISIT_ORIGINAL");expectedSession=text(o,"session_id");uuid(expectedSession);fields.add("session_id");}
        shape(o,fields);
        String nav=text(o,"navigation_id"),doc=text(o,"document_id"),host=text(o,"target_host");
        uuid(nav);
        // Chrome uses an opaque, compact 128-bit token. Keep its raw spelling for
        // commit/effect comparison and idempotency, including older UUID-format captures.
        if (!doc.matches("[0-9a-fA-F]{32}")) uuid(doc);
        integer(o,"tab_id",0,Integer.MAX_VALUE);
        check(host.equals(MemberSites.host(host)) && ex.equals(text(o,"executor_id")) && ("MEMBER:"+i.user()).equals(text(o,"owner_key"))
            && auth.origin.equals(text(o,"web_origin")) && auth.json.valueToTree(List.of(auth.origin,"MEMBER:"+i.user(),ex)).toString().equals(text(o,"scope")),422,"VISIT_SCOPE_MISMATCH");
        long fence=integer(o,"fence",1,9007199254740991L),version=integer(o,"policy_version",1,9007199254740991L);
        double start=millis(o,"started_at"),end=millis(o,"committed_at");
        check(start<=end && end<=System.currentTimeMillis()+1,422,"VISIT_TIME_MISMATCH");
        validateCommit(o,bundle.path("commit"),effect,nativeBlocked);
        // Payload order is immaterial on retries. Numeric epoch milliseconds retain Chrome's fractional precision.
        String digest=hash(AdditionalConfigContract.canonical(bundle));
        boolean activation=isForegroundActivation(bundle.path("commit"));
        // Navigation remains unique per browser document. Each re-entry has its own event UUID.
        String occurrenceDocumentKey=activation?nav:doc;
        var existing=auth.db.queryForList("SELECT event_id,payload_sha256,family_id,auth_version FROM sessionless_visits WHERE owner_id=? AND executor_id=? AND (navigation_id=? OR document_id=?)",i.user(),ex,nav,occurrenceDocumentKey);
        if(!existing.isEmpty()){
            var old=existing.getFirst();check(existing.size()==1 && digest.equals(old.get("payload_sha256")) && credential.family().equals(old.get("family_id"))
                && number(old,"auth_version")==credential.generation(),409,"VISIT_IDENTITY_CONFLICT");
            return auth.obj("status","DUPLICATE","event_id",old.get("event_id"));
        }
        var window=auth.one("""
            SELECT * FROM sessionless_observation_scopes WHERE fence=? AND owner_id=? AND executor_id=? AND auth_version=? AND family_id=? AND server_instance=? FOR UPDATE
            """,fence,i.user(),ex,credential.generation(),credential.family(),expectedSession==null?instance:mixed.observationInstance());
        check(window!=null && start>=number(window,"issued_ms") && end<number(window,"expires_ms"),409,"VISIT_SCOPE_NOT_CURRENT");
        var running=runningSession(i,credential);
        String actualSession=running==null?null:running.session();
        check(Objects.equals(actualSession,expectedSession),409,"VISIT_SCOPE_NOT_CURRENT");
        check(sessionWatermark(i)==number(window,"last_session") && binding.policies(i).hash().equals(window.get("sites_sha256")),409,"VISIT_SCOPE_NOT_CURRENT");
        JsonNode historical;
        try{historical=auth.json.readTree(window.get("sites_view").toString());}catch(Exception invalid){throw new Failure(409,"VISIT_HISTORY_UNAVAILABLE");}
        if(expectedSession!=null){
            check(expectedSession.equals(text(historical,"session_id")) &&
                Objects.equals(running.operation(),historical.path("focus_operation_id").textValue()),409,"VISIT_SCOPE_NOT_CURRENT");
            historical=historical.path("sites");
        }
        var chosen=select(historical,host);
        check(chosen!=null && text(chosen,"canonical_host").equals(text(o,"policy_host")) && text(chosen,"site_id").equals(text(o,"site_id"))
            && version==chosen.path("version").asLong(),409,"VISIT_POLICY_MISMATCH");
        String policy=text(chosen,"access_policy"),timing=text(chosen,"block_timing");
        check(nativeBlocked?("BLOCK".equals(policy)&&"ALWAYS".equals(timing)):(Set.of("ALLOW","RECORD").contains(policy)||"BLOCK".equals(policy)&&"FOCUS".equals(timing)),409,"VISIT_POLICY_MISMATCH");
        if(actualSession!=null && !nativeBlocked){
            var frozenSites=delegatedSites(i,actualSession);
            check(frozenSites!=null && Set.of("ALLOW","RECORD").contains(policy),409,"VISIT_POLICY_MISMATCH");
            var frozen=select(frozenSites,host);
            // An unmatched host has no frozen collector; keep its live policy and session attribution.
            check(frozen==null || (frozen.path("delegated").asBoolean() && equal(frozen,"site_id",chosen,"site_id")
                && equal(frozen,"canonical_host",chosen,"canonical_host") && version>frozen.path("version").asLong()),
                409,"VISIT_POLICY_MISMATCH");
        }
        if(contentBlocked)validateContentCover(i,ex,o,effect);
        String eventId=id();
        // Preserve the chosen live policy and the server-observed session witness independently of a frozen focus snapshot.
        JsonNode stored=actualSession==null?chosen:auth.obj("scope","RUNNING_ALWAYS","session_id",actualSession,"site",chosen);
        auth.db.update("""
            INSERT INTO sessionless_visits(event_id,owner_id,executor_id,family_id,auth_version,navigation_id,document_id,fence,site_id,target_host,
                policy_version,effect,committed_ms,payload_sha256,policy_view,foreground_document_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            """,eventId,i.user(),ex,credential.family(),credential.generation(),nav,occurrenceDocumentKey,fence,Long.parseLong(text(chosen,"site_id")),host,version,text(o,"outcome"),end,digest,stored.toString(),activation?doc:null);
        return auth.obj("status","ACCEPTED","event_id",eventId);
    }

    List<ObjectNode> accepted(Identity i) {
        var args=new ArrayList<Object>();args.add(i.user());
        String filter="";
        if(i.executor()!=null){filter=" AND v.executor_id=?";args.add(i.executor());}
        var rows=new ArrayList<ObjectNode>();
        for(var raw:auth.db.queryForList("""
            SELECT v.* FROM sessionless_visits v WHERE v.owner_id=?
              AND NOT EXISTS (SELECT 1 FROM access_events x JOIN event_receipts r ON r.event_id=x.event_id
                JOIN focus_sessions s ON s.id=x.session_id WHERE s.user_id=v.owner_id AND s.executor_id=v.executor_id
                  AND x.navigation_id=v.navigation_id AND r.status='ACCEPTED')
            """+filter,args.toArray())){
            var witness=execution.parse(raw.get("policy_view"));
            boolean running="RUNNING_ALWAYS".equals(text(witness,"scope"));
            JsonNode policy=running?witness.path("site"):witness;
            rows.add(auth.obj("event_id",raw.get("event_id"),"scope",running?"RUNNING_ALWAYS":"SESSIONLESS","session_id",running?text(witness,"session_id"):null,"executor_id",raw.get("executor_id"),
                "occurred_at",Instant.ofEpochMilli(((Number)raw.get("committed_ms")).longValue()).toString(),
                "event_type","BLOCKED".equals(raw.get("effect"))?"BLOCKED_SITE_ACCESS":"RECORDED_ACCESS","target_kind","SITE","target_host",raw.get("target_host"),
                "feature_code",null,"target_key",raw.get("target_host"),"access_seq",null,"target_access_index",null,"is_repeat",null,"policy_snapshot_id",null,
                "quality","PARTIAL","matched_policy_host",text(policy,"canonical_host"),"site_id",text(policy,"site_id"),"policy_version",number(raw,"policy_version"),"purpose",text(policy,"purpose")));
        }
        return rows;
    }
    ObjectNode detail(Identity i,ObjectNode row){
        var record=auth.one("SELECT policy_view FROM sessionless_visits WHERE owner_id=? AND executor_id=? AND event_id=?",i.user(),text(row,"executor_id"),text(row,"event_id"));
        check(record!=null,404,"EVENT_NOT_FOUND");
        var witness=execution.parse(record.get("policy_view"));
        JsonNode policy="RUNNING_ALWAYS".equals(text(witness,"scope"))?witness.path("site"):witness;
        ObjectNode detail=row.deepCopy();detail.putNull("snapshot");detail.set("policy",auth.obj("sites",List.of(policy)));return detail;
    }
}
