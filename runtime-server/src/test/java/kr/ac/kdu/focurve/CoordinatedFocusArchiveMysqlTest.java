package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.function.Supplier;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.transaction.support.TransactionTemplate;
import static kr.ac.kdu.focurve.MemberAuth.*;
import static org.assertj.core.api.Assertions.*;

/** Disposable MySQL only. Admission records are fixtures and carry no Chrome release evidence. */
@EnabledIfEnvironmentVariable(named="FOCURVE_AMVP_TEST_URL",matches="jdbc:mysql://127\\.0\\.0\\.1:[0-9]+/amvp_test_[a-f0-9]+.*")
@EnabledIfEnvironmentVariable(named="FOCURVE_COORDINATED_FOCUS_ARCHIVE_TESTS",matches="1")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CoordinatedFocusArchiveMysqlTest {
    private final AdditionalConfigMysqlTest base = new AdditionalConfigMysqlTest();
    private MemberAuth auth;
    private MemberExecution execution;
    private TransactionTemplate transactions;

    private record Orphan(long user, String oldExecutor, String successor, String binding, String successorBinding,
        String session, long internalId, String snapshot, long revision, long epoch, long generation, String frozenHash,
        String start, String end, Instant now, ObjectNode endState) {
        CoordinatedFocusArchive.Grant grant() {
            return grant(user, successor, revision, frozenHash, end, now.minusSeconds(30), now.plusSeconds(60));
        }

        CoordinatedFocusArchive.Grant grant(long grantUser, String grantSuccessor, long grantRevision,
            String grantFrozenHash, String grantEnd, Instant from, Instant until) {
            return new CoordinatedFocusArchive.Grant(id(), grantUser, session, oldExecutor, grantSuccessor, snapshot,
                grantRevision, binding, epoch, generation, grantFrozenHash, grantEnd, from, until);
        }
    }

    @BeforeAll
    void schema() {
        base.schema();
        new ResourceDatabasePopulator(new ClassPathResource("amvp/cadence-bridge.sql"),
            new ClassPathResource("amvp/focus-preparations.sql"), new ClassPathResource("amvp/focus-recovery-observations.sql"))
            .execute(base.db.getDataSource());
        auth = base.auth;
        execution = new MemberExecution(auth, base.json);
        transactions = new TransactionTemplate(base.manager);
    }

    @Test
    void archivesExactRunAndFencesOnlyOriginalInstallation() {
        var orphan = orphan(false);
        var unrelated = orphan(false);
        var grant = orphan.grant();
        var result = archive(orphan, grant);

        assertThat(result.path("status").asText()).isEqualTo("RELEASE_UNVERIFIED");
        assertThat(result.path("policy_released").isBoolean()).isTrue();
        assertThat(result.path("policy_released").asBoolean()).isFalse();
        assertThat(row("SELECT execution_status,record_status,started_at,ended_at,policy_released_at,active_duration_ms,last_error_code"
            + " FROM focus_sessions WHERE id=?", orphan.internalId))
            .containsEntry("execution_status", "RELEASE_UNVERIFIED")
            .containsEntry("record_status", "PARTIAL")
            .containsEntry("started_at", null).containsEntry("ended_at", null).containsEntry("policy_released_at", null)
            .containsEntry("active_duration_ms", 0L).containsEntry("last_error_code", "ORIGINAL_RELEASE_NOT_VERIFIED");
        assertThat(count("SELECT COUNT(*) FROM active_execution_locks WHERE session_id=?", orphan.internalId)).isZero();
        assertThat(count("SELECT COUNT(*) FROM amvp_focus_receipts WHERE session_uuid=?", orphan.session)).isZero();
        assertThat(count("SELECT COUNT(*) FROM execution_reports WHERE session_id=?", orphan.internalId)).isZero();
        assertThat(count("SELECT COUNT(*) FROM amvp_focus_controls WHERE session_uuid=?", orphan.session)).isEqualTo(2);
        assertThat(count("SELECT COUNT(*) FROM amvp_focus_preparations WHERE session_uuid=?", orphan.session)).isOne();
        assertThat(count("SELECT COUNT(*) FROM amvp_focus_runs WHERE session_uuid=?", orphan.session)).isOne();
        assertThat(count("SELECT COUNT(*) FROM policy_snapshots WHERE id=?", orphan.snapshot)).isOne();
        assertThat(row("SELECT status,error_code FROM operations WHERE id=?", grant.operationId()))
            .containsEntry("status", "FAILED").containsEntry("error_code", "ORIGINAL_RELEASE_NOT_VERIFIED");
        assertThat(row("SELECT state,closed_at FROM amvp_owner_bindings WHERE binding_id=?", orphan.binding))
            .containsEntry("state", "CLOSED").hasEntrySatisfying("closed_at", value -> assertThat(value).isNotNull());
        assertThat(row("SELECT current_user_id FROM extension_installations WHERE id=?", orphan.oldExecutor))
            .containsEntry("current_user_id", null);
        assertThat(count("SELECT COUNT(*) FROM extension_tokens WHERE executor_id=? AND revoked_at IS NOT NULL", orphan.oldExecutor))
            .isOne();
        assertThat(row("SELECT state,closed_at FROM amvp_owner_bindings WHERE binding_id=?", orphan.successorBinding))
            .containsEntry("state", "ACTIVE").containsEntry("closed_at", null);
        assertThat(count("SELECT COUNT(*) FROM extension_tokens WHERE executor_id=? AND revoked_at IS NULL", orphan.successor))
            .isOne();
        assertThat(row("SELECT current_user_id FROM extension_installations WHERE id=?", orphan.successor))
            .containsEntry("current_user_id", orphan.user);
        unchanged(unrelated);
        assertThatThrownBy(() -> archive(orphan, grant)).isInstanceOf(Failure.class);
        assertThat(count("SELECT COUNT(*) FROM operations WHERE id=?", grant.operationId())).isOne();
        var next = tx(() -> execution.start(new Identity(orphan.user, orphan.successor),
            auth.obj("executor_id", orphan.successor, "duration_minutes", 1), id()));
        assertThat(count("SELECT COUNT(*) FROM active_execution_locks WHERE user_id=? AND executor_id=?",
            orphan.user, orphan.successor)).isOne();
        assertThat(next.path("session_id").asText()).isNotBlank().isNotEqualTo(orphan.session);
        unchanged(unrelated);

    }

    @Test
    void rejectsWrongOwnerSuccessorRevisionDigestOrEndAndExpiredGrantWithoutWriting() {
        var orphan = orphan(false);
        var anotherAccount = base.fixture();
        var since = orphan.now.minusSeconds(30);
        var until = orphan.now.plusSeconds(60);
        var wrong = java.util.List.of(
            orphan.grant(anotherAccount.identity().user(), orphan.successor, orphan.revision, orphan.frozenHash, orphan.end, since, until),
            orphan.grant(orphan.user, anotherAccount.executor(), orphan.revision, orphan.frozenHash, orphan.end, since, until),
            orphan.grant(orphan.user, orphan.successor, orphan.revision + 1, orphan.frozenHash, orphan.end, since, until),
            orphan.grant(orphan.user, orphan.successor, orphan.revision, hash("different-frozen"), orphan.end, since, until),
            orphan.grant(orphan.user, orphan.successor, orphan.revision, orphan.frozenHash, orphan.start, since, until),
            orphan.grant(orphan.user, orphan.successor, orphan.revision, orphan.frozenHash, orphan.end, since, orphan.now.minusSeconds(1)));
        for (var grant : wrong) {
            assertThatThrownBy(() -> archive(orphan, grant)).isInstanceOf(Failure.class);
            assertThat(count("SELECT COUNT(*) FROM operations WHERE id=?", grant.operationId())).isZero();
            unchanged(orphan);
        }
    }

    @Test
    void retainsLockWhenStartMayHaveProducedEffectsOrHasReceipt() {
        var effectful = orphan(true);
        assertThatThrownBy(() -> archive(effectful, effectful.grant())).isInstanceOf(Failure.class);
        unchanged(effectful);

        var observed = orphan(false);
        base.db.update("""
            INSERT INTO amvp_focus_receipts
            (receipt_id,operation_id,session_uuid,actor_generation,receipt_seq,state_json,evidence_sha256,observed_at,projected)
            VALUES(?,?,?,?,1,?,?,?,false)
            """, id(), observed.start, observed.session, observed.generation,
            observed.endState.deepCopy().put("operation_id", observed.start).put("state", "RUNNING").toString(),
            hash("isolated synthetic prior receipt"), time(observed.now.minusSeconds(3600)));
        assertThatThrownBy(() -> archive(observed, observed.grant())).isInstanceOf(Failure.class);
        unchanged(observed);
        assertThat(count("SELECT COUNT(*) FROM amvp_focus_receipts WHERE session_uuid=?", observed.session)).isOne();
    }

    @Test
    void archivesUnconfirmedStartWithSitesAndKeepsReleaseObligation() {
        var orphan = orphan(true);
        var unrelated = orphan(true);
        prepareUnconfirmedStart(orphan);
        var grant = orphan.grant();

        assertThatThrownBy(() -> archive(orphan, grant)).isInstanceOf(Failure.class);
        unchanged(orphan);
        var result = tx(() -> CoordinatedFocusArchive.archiveUnconfirmedStart(auth, execution, grant, orphan.now));

        assertThat(result.path("status").asText()).isEqualTo("RELEASE_UNVERIFIED");
        assertThat(result.path("policy_released").booleanValue()).isFalse();
        assertThat(row("SELECT execution_status,record_status,started_at,policy_released_at FROM focus_sessions WHERE id=?",
            orphan.internalId)).containsEntry("execution_status", "RELEASE_UNVERIFIED").containsEntry("record_status", "PARTIAL")
            .containsEntry("started_at", null).containsEntry("policy_released_at", null);
        assertThat(count("SELECT COUNT(*) FROM active_execution_locks WHERE session_id=?", orphan.internalId)).isZero();
        assertThat(count("SELECT COUNT(*) FROM amvp_focus_receipts WHERE session_uuid=?", orphan.session)).isZero();
        assertThat(row("SELECT coordinated_end_id,release_confirmed_at FROM focus_executor_retirements WHERE executor_id=?",
            orphan.oldExecutor)).containsEntry("coordinated_end_id", orphan.end).containsEntry("release_confirmed_at", null);
        assertThat(count("SELECT COUNT(*) FROM extension_tokens WHERE executor_id=? AND revoked_at IS NULL", orphan.oldExecutor)).isZero();
        assertThat(row("SELECT state FROM amvp_owner_bindings WHERE binding_id=?", orphan.binding)).containsEntry("state", "CLOSED");
        assertThat(row("SELECT state FROM amvp_owner_bindings WHERE binding_id=?", orphan.successorBinding)).containsEntry("state", "ACTIVE");
        var old = new Identity(orphan.user, orphan.oldExecutor);
        var successor = new Identity(orphan.user, orphan.successor);
        assertThatThrownBy(() -> transactions.executeWithoutResult(status -> execution.executor(old, orphan.oldExecutor)))
            .isInstanceOf(Failure.class);
        assertThat(tx(() -> AppliedFocusRetirement.cleanup(auth, execution, old, orphan.oldExecutor)).path("end_operation_id").asText())
            .isEqualTo(orphan.end);
        assertThatThrownBy(() -> tx(() -> AppliedFocusRetirement.cleanup(auth, execution, successor, orphan.oldExecutor)))
            .isInstanceOf(Failure.class);
        assertThatThrownBy(() -> tx(() -> CoordinatedFocusArchive.archiveUnconfirmedStart(auth, execution, grant, orphan.now)))
            .isInstanceOf(Failure.class);
        var next = tx(() -> execution.start(successor, auth.obj("executor_id", orphan.successor, "duration_minutes", 1), id()));
        assertThat(next.path("session_id").asText()).isNotBlank().isNotEqualTo(orphan.session);
        unchanged(unrelated);
    }

    @Test
    void unconfirmedStartRecoveryRejectsRecentOriginalAndMissingSuccessor() {
        var orphan = orphan(true);
        var grant = orphan.grant();
        assertThatThrownBy(() -> tx(() -> CoordinatedFocusArchive.archiveUnconfirmedStart(auth, execution, grant, orphan.now)))
            .isInstanceOf(Failure.class);
        prepareUnconfirmedStart(orphan);
        base.db.update("UPDATE extension_tokens SET access_expires_at=? WHERE executor_id=?",
            time(orphan.now.plusSeconds(30)), orphan.oldExecutor);
        assertThatThrownBy(() -> tx(() -> CoordinatedFocusArchive.archiveUnconfirmedStart(auth, execution, grant, orphan.now)))
            .isInstanceOfSatisfying(Failure.class, failure -> assertThat(failure.code).isEqualTo("ORIGINAL_AUTHENTICATION_RECENT"));
        unchanged(orphan);
        assertThat(count("SELECT COUNT(*) FROM focus_executor_retirements WHERE executor_id=?", orphan.oldExecutor)).isZero();
    }

    private void prepareUnconfirmedStart(Orphan orphan) {
        base.db.update("UPDATE extension_tokens SET access_expires_at=? WHERE executor_id=?",
            time(orphan.now.minusSeconds(3600)), orphan.oldExecutor);
        base.db.update("INSERT INTO focus_executor_presence(executor_id,user_id,observed_at) VALUES(?,?,?)",
            orphan.successor, orphan.user, time(orphan.now.minusSeconds(1)));
    }

    @Test
    void retainsLockWhenOriginalInstallationHasRecentlyRespondedOrEndHasNotExpired() {
        var recent = orphan(false);
        base.db.update("UPDATE extension_installations SET last_seen_at=? WHERE id=?", time(recent.now), recent.oldExecutor);
        assertThatThrownBy(() -> archive(recent, recent.grant())).isInstanceOf(Failure.class);
        unchanged(recent);

        var pending = orphan(false);
        var future = AmvpBridgeSupport.utc(pending.now.plusSeconds(10));
        ObjectNode command = execution.parse(row("SELECT command_json FROM amvp_focus_controls WHERE operation_id=?", pending.end)
            .get("command_json")).put("execute_before", future);
        String raw = canonical(command);
        base.db.update("UPDATE amvp_focus_controls SET execute_before=?,command_json=? WHERE operation_id=?",
            time(pending.now.plusSeconds(10)), raw, pending.end);
        base.db.update("UPDATE amvp_outbox SET payload_json=?,payload_sha256=? WHERE item_id=?", raw, hash(raw), pending.end);
        assertThatThrownBy(() -> archive(pending, pending.grant())).isInstanceOf(Failure.class);
        unchanged(pending);
    }

    private Orphan orphan(boolean affectedSite) {
        var original = base.fixture();
        long user = original.identity().user();
        String executor = original.executor(), binding = original.binding();
        String successor = id(), successorBinding = id(), session = id(), start = id(), end = id(), capability = id();
        long revision = 1, epoch = 1;
        Instant now = Instant.now().truncatedTo(ChronoUnit.MILLIS);
        Instant issued = now.minusSeconds(10_800), startExpiry = issued.plusSeconds(5);
        Instant endIssued = now.minusSeconds(7200), endExpiry = endIssued.plusSeconds(5);
        base.db.update("UPDATE extension_installations SET last_seen_at=?,client_version='0.1.34' WHERE id=?",
            time(issued), executor);
        base.db.update("""
            INSERT INTO extension_installations(id,current_user_id,proof_hash,client_version,last_seen_at)
            VALUES(?,?,?,'0.1.35',?)
            """, successor, user, hash(id()), time(now));
        base.db.update("INSERT INTO amvp_owner_bindings VALUES(?,?,?,1,'ACTIVE',?,NULL)",
            successorBinding, successor, user, time(now));
        var accounts = new MemberAccounts(auth);
        accounts.defaults(user);
        if (affectedSite) {
            base.db.update("""
                INSERT INTO sites(user_id,canonical_host,display_name,include_subdomains,purpose,access_policy,version,created_at,updated_at)
                VALUES(?,'archive-fixture.example.test','Fixture block',false,'DISTRACTION','BLOCK',1,?,?)
                """, user, time(issued), time(issued));
        }
        var snapshot = execution.snapshot(new Identity(user, executor), executor, true)
            .put("created_at", AmvpBridgeSupport.utc(issued));
        String snapshotId = snapshot.path("policy_snapshot_id").asText(), snapshotFormat = snapshot.path("format_version").asText();
        String snapshotRaw = canonical(snapshot), snapshotHash = hash(snapshotRaw);
        base.db.update("""
            INSERT INTO policy_snapshots(id,user_id,executor_id,format_version,payload,payload_hash,created_at)
            VALUES(?,?,?,?,?,?,?)
            """, snapshotId, user, executor, snapshotFormat, snapshotRaw, snapshotHash, time(issued));
        var focus = auth.obj("session_id", session, "executor_id", executor, "owner_user_id", Long.toString(user),
            "policy_snapshot_id", snapshotId, "execution_mode", "COORDINATED", "origin", "MEMBER", "source", "MANUAL",
            "execution_status", "STARTING", "record_status", "PENDING", "duration_minutes", 30, "desired_revision", revision,
            "active_duration_ms", 0, "overrun_ms", 0, "version", 1, "operation_id", start, "automatic_recovery_supported", false,
            "time_accounting_mode", "MEMBER_A1_CONFIRMED_1");
        base.db.update("""
            INSERT INTO focus_sessions
            (source_session_id,user_id,executor_id,policy_snapshot_id,execution_status,duration_minutes,desired_revision,
             body,source,origin,record_status,active_duration_ms,overrun_ms,version)
            VALUES(?,?,?,?,'STARTING',30,?,?,'MANUAL','MEMBER','PENDING',0,0,1)
            """, session, user, executor, snapshotId, revision, focus.toString());
        long internal = execution.internal(session);
        base.db.update("INSERT INTO active_execution_locks VALUES(?,?,?,?)", user, executor, internal, revision);
        base.db.update("INSERT INTO operations(id,user_id,resource_id,status,created_at) VALUES(?,?,?,'PENDING',?)",
            start, user, session, time(issued));

        var focusRef = auth.obj("session_id", session, "snapshot_id", snapshotId, "snapshot_format", snapshotFormat,
            "snapshot_sha256", snapshotHash, "desired_revision", revision);
        var cadence = auth.obj("kind", "CADENCE", "enabled", true, "focus_minutes", 30, "rest_minutes", 5, "cycles", 1,
            "auto_start_next", false, "rest_clock", "ELAPSED_WALL_CLOCK", "missed_focus", "WAIT_USER", "deadline_at", null);
        var frozen = auth.obj("focus_ref", focusRef, "snapshot_raw", snapshotRaw, "attachment", null, "cadence", cadence,
            "config_id", binding, "config_version", 1, "config_revision", 1);
        String frozenRaw = canonical(frozen), frozenHash = hash(frozenRaw);
        base.db.update("""
            INSERT INTO amvp_focus_preparations
            (session_uuid,owner_binding_id,executor_id,owner_epoch,capability_receipt_id,frozen_sha256,frozen_json,
             expires_at,ready_operation_id,writer_fence_id)
            VALUES(?,?,?,?,?,?,?,?,?,?)
            """, session, binding, executor, epoch, capability, frozenHash, frozenRaw, time(issued.plusSeconds(1800)), start, id());
        long generation = base.db.queryForObject("SELECT generation FROM amvp_focus_preparations WHERE session_uuid=?", Long.class, session);
        var startState = state(start, focusRef, "STARTING");
        var endState = state(end, focusRef, "ENDING");
        base.db.update("""
            INSERT INTO amvp_focus_runs
            (session_uuid,owner_binding_id,executor_id,owner_epoch,actor_generation,version,frozen_json,frozen_sha256,state_json,
             first_failure_json,current_operation_id,last_receipt_seq)
            VALUES(?,?,?,?,?,3,?,?,?,NULL,?,0)
            """, session, binding, executor, epoch, generation, frozenRaw, frozenHash, endState.toString(), end);
        addControl(session, binding, executor, epoch, capability, start, "START", focusRef, 1, issued, startExpiry, startState, "DELIVERED", 1);
        addControl(session, binding, executor, epoch, capability, end, "END", focusRef, 2, endIssued, endExpiry,
            endState.deepCopy().put("end_reason", "USER_END"), "PENDING", 0);
        tx(() -> auth.mint(executor, user, id(), 1));
        tx(() -> auth.mint(successor, user, id(), 1));
        return new Orphan(user, executor, successor, binding, successorBinding, session, internal, snapshotId,
            revision, epoch, generation, frozenHash, start, end, now, endState);
    }

    private ObjectNode state(String operation, ObjectNode ref, String status) {
        return auth.obj("operation_id", operation, "focus_ref", ref, "state", status, "confirmed_ms", 0,
            "remaining_ms", 1_800_000, "runtime_policy_unchanged", true, "last_error_code", null);
    }

    private void addControl(String session, String binding, String executor, long epoch, String capability, String operation,
        String action, ObjectNode ref, int expectedVersion, Instant issued, Instant expires, ObjectNode response,
        String outboxState, int attempts) {
        var command = auth.obj("operation_id", operation, "focus_ref", ref, "action", action, "expected_version", expectedVersion,
            "attachment_id", null, "duration_minutes", "START".equals(action) ? 30 : null);
        var envelope = auth.obj("stream", "FOCUS_CONTROL", "schema_version", "AMVP_FOCUS_CONTROL_1", "request_id", id(),
            "owner_binding_id", binding, "executor_id", executor, "owner_epoch", epoch, "capability_receipt_id", capability,
            "execute_before", AmvpBridgeSupport.utc(expires), "command", command);
        String raw = canonical(envelope);
        base.db.update("""
            INSERT INTO amvp_focus_controls
            (operation_id,owner_binding_id,session_uuid,request_key,request_sha256,expected_version,
             command_json,issued_at,execute_before,response_json)
            VALUES(?,?,?,?,?,?,?,?,?,?)
            """, operation, binding, session, id(), hash(raw), expectedVersion, raw, time(issued), time(expires), response.toString());
        base.db.update("""
            INSERT INTO amvp_outbox(item_id,owner_binding_id,stream,payload_json,payload_sha256,state,attempts,next_attempt_at)
            VALUES(?,?,'FOCUS_CONTROL',?,?,?,?,?)
            """, operation, binding, raw, hash(raw), outboxState, attempts, time(issued));
    }

    private void unchanged(Orphan orphan) {
        assertThat(row("SELECT execution_status,ended_at,policy_released_at FROM focus_sessions WHERE id=?", orphan.internalId))
            .containsEntry("execution_status", "STARTING").containsEntry("ended_at", null).containsEntry("policy_released_at", null);
        assertThat(count("SELECT COUNT(*) FROM active_execution_locks WHERE session_id=?", orphan.internalId)).isOne();
        assertThat(row("SELECT state,closed_at FROM amvp_owner_bindings WHERE binding_id=?", orphan.binding))
            .containsEntry("state", "ACTIVE").containsEntry("closed_at", null);
        assertThat(count("SELECT COUNT(*) FROM extension_tokens WHERE executor_id=? AND revoked_at IS NULL", orphan.oldExecutor))
            .isOne();
    }

private static final String EXT_ORIGIN="chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    private record ApprovalFixture(Orphan orphan, RetiredFocusCleanupApprovalApi api, String proof, String cookie,
        String csrf, String verifier, ObjectNode input, ObjectNode intent) {}

    private ApprovalFixture approvalFixture() {
        var o=appliedOrphan();
        var grant=o.grant();
        tx(()->AppliedFocusRetirement.retire(auth,execution,grant,o.now));
        var intent=tx(()->AppliedFocusRetirement.cleanup(auth,execution,new Identity(o.user,o.oldExecutor),o.oldExecutor));
        var proof=secret();var cookie=secret();var csrf=secret();var verifier=secret();
        base.db.update("UPDATE extension_installations SET proof_hash=? WHERE id=?",hash(proof),o.oldExecutor);
        base.db.update("INSERT INTO web_sessions(id_hash,user_id,csrf_hash,expires_at,auth_version) VALUES(?,?,?,DATE_ADD(UTC_TIMESTAMP(3),INTERVAL 1 HOUR),?)",
            hash(cookie),o.user,hash(csrf),auth.authVersion(o.user));
        var input=auth.obj("session_id",o.session,"writer_fence_id",intent.path("writer_fence_id").asText(),
            "code_challenge",RetiredFocusCleanupApprovalApi.challenge(verifier));
        return new ApprovalFixture(o,new RetiredFocusCleanupApprovalApi(auth,execution,base.manager,EXT_ORIGIN),
            proof,cookie,csrf,verifier,input,intent);
    }

    private org.springframework.mock.web.MockHttpServletRequest approveRequest(ApprovalFixture f) {
        var req=new org.springframework.mock.web.MockHttpServletRequest("POST","/");
        req.setCookies(new jakarta.servlet.http.Cookie("FOCURVE_WEB",f.cookie));
        req.addHeader("Origin",auth.origin);req.addHeader("X-CSRF-Token",f.csrf);return req;
    }
    private org.springframework.mock.web.MockHttpServletRequest redeemRequest(String origin,String proof) {
        var req=new org.springframework.mock.web.MockHttpServletRequest("POST","/");
        req.addHeader("Origin",origin);req.addHeader("X-Installation-Proof",proof);return req;
    }
    private String approved(ApprovalFixture f) {
        var response=f.api.approve(approveRequest(f),f.orphan.oldExecutor,f.input);
        assertThat(response.getStatusCode().value()).isEqualTo(200);
        var body=(ObjectNode)response.getBody();
        assertThat(body.size()).isEqualTo(2);
        assertThat(Instant.parse(body.path("expires_at").asText())).isAfter(Instant.now());
        return body.path("approval_id").asText();
    }
    private org.springframework.http.ResponseEntity<?> redeem(ApprovalFixture f,String grant,String verifier) {
        return f.api.redeem(redeemRequest(EXT_ORIGIN,f.proof),f.orphan.oldExecutor,
            auth.obj("approval_id",grant,"code_verifier",verifier));
    }

    @Test void originalCleanupNeedsBothWebOwnerAndOriginalProofAndDoesNotMint() {
        var f=approvalFixture();var other=approvalFixture();var ex=f.orphan.oldExecutor;
        var input=f.input;
        assertThat(f.api.approve(approveRequest(other),ex,input).getStatusCode().value()).isEqualTo(403);
        var wrongCsrf=approveRequest(f);wrongCsrf.removeHeader("X-CSRF-Token");
        assertThat(f.api.approve(wrongCsrf,ex,input).getStatusCode().value()).isEqualTo(403);
        for(String field:java.util.List.of("session_id","writer_fence_id")){
            assertThat(f.api.approve(approveRequest(f),ex,input.deepCopy().put(field,id())).getStatusCode().value()).isEqualTo(403);
        }
        var grant=approved(f);assertThat(approved(f)).isEqualTo(grant);
        var inputRedeem=auth.obj("approval_id",grant,"code_verifier",f.verifier);
        assertThat(f.api.redeem(redeemRequest("https://example.test",f.proof),ex,inputRedeem).getStatusCode().value()).isEqualTo(403);
        assertThat(f.api.redeem(redeemRequest(EXT_ORIGIN,other.proof),ex,inputRedeem).getStatusCode().value()).isEqualTo(403);
        assertThat(f.api.redeem(redeemRequest(EXT_ORIGIN,f.proof),other.orphan.oldExecutor,inputRedeem).getStatusCode().value()).isEqualTo(403);
        assertThat(redeem(f,grant,secret()).getStatusCode().value()).isEqualTo(403);
        var mixed=redeemRequest(EXT_ORIGIN,f.proof);mixed.addHeader("Authorization","Bearer dummy");
        assertThat(f.api.redeem(mixed,ex,inputRedeem).getStatusCode().value()).isEqualTo(403);
        var issued=count("SELECT COUNT(*) FROM extension_tokens WHERE executor_id=?",ex);
        var result=redeem(f,grant,f.verifier);
        assertThat(result.getStatusCode().value()).isEqualTo(200);
        assertThat(result.getBody()).isEqualTo(f.intent);
        assertThat(redeem(f,grant,f.verifier).getStatusCode().value()).isEqualTo(403);
        assertThat(count("SELECT COUNT(*) FROM extension_tokens WHERE executor_id=?",ex)).isEqualTo(issued);
        assertThat(row("SELECT policy_released_at,ended_at FROM focus_sessions WHERE id=?",f.orphan.internalId))
            .containsEntry("policy_released_at",null).containsEntry("ended_at",null);
    }

    @Test void rejectsExpiredGrantLogoutOrChangedPreparationAtRedemption() {
        var expired=approvalFixture();var id1=approved(expired);
        base.db.update("UPDATE retired_focus_cleanup_approvals SET expires_at=TIMESTAMPADD(SECOND,-1,UTC_TIMESTAMP(3)) WHERE approval_id=?",id1);
        assertThat(redeem(expired,id1,expired.verifier).getStatusCode().value()).isEqualTo(403);
        var loggedOut=approvalFixture();var id2=approved(loggedOut);
        base.db.update("DELETE FROM web_sessions WHERE id_hash=?",hash(loggedOut.cookie));
        assertThat(redeem(loggedOut,id2,loggedOut.verifier).getStatusCode().value()).isEqualTo(403);
        var changed=approvalFixture();var id3=approved(changed);
        base.db.update("UPDATE amvp_focus_preparations SET writer_fence_id=? WHERE session_uuid=?",id(),changed.orphan.session);
        assertThat(redeem(changed,id3,changed.verifier).getStatusCode().value()).isEqualTo(403);
        var generation=approvalFixture();var id4=approved(generation);
        base.db.update("UPDATE users SET auth_version=auth_version+1 WHERE id=?",generation.orphan.user);
        assertThat(redeem(generation,id4,generation.verifier).getStatusCode().value()).isEqualTo(403);
    }

    @Test void concurrentRedemptionsConsumeOnceAndUnsupportedHttpVerbsCannotClaim() throws Exception {
        var f=approvalFixture();var grant=approved(f);var ready=new java.util.concurrent.CyclicBarrier(2);
        java.util.concurrent.Callable<Integer> claim=()->{ready.await(5,java.util.concurrent.TimeUnit.SECONDS);
            return redeem(f,grant,f.verifier).getStatusCode().value();};
        try(var pool=java.util.concurrent.Executors.newFixedThreadPool(2)){
            var futures=pool.invokeAll(java.util.List.of(claim,claim));
            assertThat(java.util.List.of(futures.get(0).get(),futures.get(1).get())).containsExactlyInAnyOrder(200,403);
        }
        var mvc=org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup(f.api).build();
        for(var verb:java.util.List.of(org.springframework.http.HttpMethod.HEAD,org.springframework.http.HttpMethod.GET)){
            for(String suffix:java.util.List.of("approval","redeem")){
                mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request(verb,
                    "/api/v1/extension-installations/"+f.orphan.oldExecutor+"/focus-cleanup/"+suffix))
                    .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isMethodNotAllowed());
            }
        }
    }

    private Orphan appliedOrphan() {
        var orphan=orphan(true);
        var startRow=row("SELECT issued_at,command_json FROM amvp_focus_controls WHERE operation_id=?",orphan.start);
        var observed=Instant.parse(instant(startRow.get("issued_at"))).plusMillis(1);
        var command=execution.parse(startRow.get("command_json"));
        var state=state(orphan.start,(ObjectNode)command.path("command").path("focus_ref"),"RUNNING");
        var current=row("SELECT s.* FROM focus_sessions s WHERE s.id=?",orphan.internalId);
        tx(() -> {
            MemberExecution.acceptCoordinatedProjection(auth,new Identity(orphan.user,orphan.oldExecutor),current,
                command,state,observed,null,true);
            base.db.update("""
                INSERT INTO amvp_focus_receipts VALUES(?,?,?,?,1,?,?,?,true)
                """,id(),orphan.start,orphan.session,orphan.generation,state.toString(),hash("synthetic isolated START"),time(observed));
            base.db.update("UPDATE amvp_focus_runs SET last_receipt_seq=1 WHERE session_uuid=?",orphan.session);
            return null;
        });
        // Model a returning successor and an old access token that expired while its refresh family survived.
        base.db.update("UPDATE extension_tokens SET access_expires_at=? WHERE executor_id=?",time(orphan.now.minusSeconds(900)),orphan.oldExecutor);
        base.db.update("INSERT INTO focus_executor_presence VALUES(?,?,?)",orphan.successor,orphan.user,time(orphan.now));
        return orphan;
    }

    @Test
    void retiresAppliedExpiredSessionButPreservesOriginalCleanupAndRecordedStart() {
        var o=appliedOrphan();
        var unrelated=orphan(false);
        var grant=o.grant();
        var before=row("SELECT started_at,planned_end_at,active_duration_ms,overrun_ms FROM focus_sessions WHERE id=?",o.internalId);
        var result=tx(() -> AppliedFocusRetirement.retire(auth,execution,grant,o.now));
        assertThat(result.path("policy_released").asBoolean(true)).isFalse();
        assertThat(row("SELECT started_at,planned_end_at,active_duration_ms,overrun_ms,ended_at,policy_released_at,"
            +"execution_status,record_status FROM focus_sessions WHERE id=?",o.internalId))
            .containsAllEntriesOf(before).containsEntry("ended_at",null).containsEntry("policy_released_at",null)
            .containsEntry("execution_status","RELEASE_UNVERIFIED").containsEntry("record_status","PARTIAL");
        assertThat(count("SELECT COUNT(*) FROM amvp_focus_receipts WHERE session_uuid=? AND projected",o.session)).isOne();
        assertThat(count("SELECT COUNT(*) FROM active_execution_locks WHERE session_id=?",o.internalId)).isZero();
        assertThat(count("SELECT COUNT(*) FROM extension_tokens WHERE executor_id=? AND revoked_at IS NULL",o.oldExecutor)).isOne();
        assertThat(row("SELECT current_user_id FROM extension_installations WHERE id=?",o.oldExecutor)).containsEntry("current_user_id",o.user);
        assertThat(row("SELECT state FROM amvp_owner_bindings WHERE binding_id=?",o.binding)).containsEntry("state","CLOSED");
        var old=new Identity(o.user,o.oldExecutor);
        var successor=new Identity(o.user,o.successor);
        var intent=tx(() -> AppliedFocusRetirement.cleanup(auth,execution,old,o.oldExecutor));
        assertThat(intent.path("start_operation_id").asText()).isEqualTo(o.start);
        assertThat(intent.path("end_operation_id").asText()).isEqualTo(o.end);
        assertThat(intent.path("focus_ref").path("session_id").asText()).isEqualTo(o.session);
        assertThat(intent.path("writer_fence_id").asText()).isNotEmpty();
        assertThatThrownBy(() -> tx(() -> AppliedFocusRetirement.cleanup(auth,execution,successor,o.oldExecutor))).isInstanceOf(Failure.class);
        assertThat(tx(() -> AppliedFocusRetirement.cleanup(auth,execution,successor,o.successor))).isNull();
        assertThatThrownBy(() -> tx(() -> LostFocusRetirement.scope(auth,old,o.oldExecutor))).isInstanceOf(Failure.class);
        assertThatThrownBy(() -> tx(() -> {execution.executor(old,o.oldExecutor);return null;})).isInstanceOf(Failure.class);
        assertThatThrownBy(() -> tx(() -> AppliedFocusRetirement.retire(auth,execution,grant,o.now))).isInstanceOf(Failure.class);
        var next=tx(() -> execution.start(successor,auth.obj("executor_id",o.successor,"duration_minutes",1),id()));
        assertThat(next.path("session_id").asText()).isNotEmpty().isNotEqualTo(o.session);
        unchanged(unrelated);
    }

    @Test
    void refusesFreshOwnerStaleSuccessorUnconfirmedStartAndChangedLatestEnd() {
        var notApplied=orphan(true);
        assertThatThrownBy(() -> tx(() -> AppliedFocusRetirement.retire(auth,execution,notApplied.grant(),notApplied.now)))
            .isInstanceOf(Failure.class);
        unchanged(notApplied);
        var o=appliedOrphan();
        var grant=o.grant();
        var other=orphan(false);
        var wrong=o.grant(o.user,other.successor,o.revision,o.frozenHash,o.end,grant.notBefore(),grant.notAfter());
        assertThatThrownBy(() -> tx(() -> AppliedFocusRetirement.retire(auth,execution,wrong,o.now))).isInstanceOf(Failure.class);
        assertThatThrownBy(() -> tx(() -> AppliedFocusRetirement.retire(auth,execution,
            o.grant(o.user,o.successor,o.revision,o.frozenHash,id(),grant.notBefore(),grant.notAfter()),o.now))).isInstanceOf(Failure.class);
        base.db.update("UPDATE focus_executor_presence SET observed_at=? WHERE executor_id=?",time(o.now.minusSeconds(600)),o.successor);
        assertThatThrownBy(() -> tx(() -> AppliedFocusRetirement.retire(auth,execution,grant,o.now))).isInstanceOf(Failure.class);
        base.db.update("UPDATE focus_executor_presence SET observed_at=? WHERE executor_id=?",time(o.now),o.successor);
        base.db.update("UPDATE extension_installations SET last_seen_at=? WHERE id IN (?,?)",time(o.now),o.oldExecutor,o.successor);
        assertThatThrownBy(() -> tx(() -> AppliedFocusRetirement.retire(auth,execution,grant,o.now))).isInstanceOf(Failure.class);
        assertThat(count("SELECT COUNT(*) FROM focus_executor_retirements WHERE executor_id=?",o.oldExecutor)).isZero();
        assertThat(count("SELECT COUNT(*) FROM active_execution_locks WHERE session_id=?",o.internalId)).isOne();
        assertThat(row("SELECT state FROM amvp_owner_bindings WHERE binding_id=?",o.binding)).containsEntry("state","ACTIVE");
        unchanged(other);
    }

    @Test
    void successorHeartbeatAfterCapturedCheckTimeRequiresFreshRetirementAttempt() {
        var o=appliedOrphan();
        var token=tx(()->auth.mint(o.successor,o.user,id(),1)).path("access_token").asText();
        var req=new org.springframework.mock.web.MockHttpServletRequest("GET","/api/v1/auth/me");
        req.addHeader("Authorization","Bearer "+token);
        var res=new org.springframework.mock.web.MockHttpServletResponse();
        res.setStatus(200);
        new AppliedFocusPresence(auth,base.manager).afterCompletion(req,res,this,null);
        Instant observed=Instant.parse(instant(row("SELECT observed_at FROM focus_executor_presence WHERE executor_id=?",o.successor).get("observed_at")));
        var grant=o.grant();
        assertThatThrownBy(()->tx(()->AppliedFocusRetirement.retire(auth,execution,grant,observed.minusMillis(1))))
            .isInstanceOf(Failure.class).hasMessage("SUCCESSOR_NOT_CURRENT");
        assertThat(count("SELECT COUNT(*) FROM active_execution_locks WHERE session_id=?",o.internalId)).isOne();
        assertThat(count("SELECT COUNT(*) FROM focus_executor_retirements WHERE executor_id=?",o.oldExecutor)).isZero();
        var result=tx(()->AppliedFocusRetirement.retire(auth,execution,grant,observed));
        assertThat(result.path("status").asText()).isEqualTo("RELEASE_UNVERIFIED");
    }

    @Test
    void acceptsOnlyCurrentBearerObservationAndScopesReturningCleanupToOriginal() {
        var o=appliedOrphan();
        base.db.update("DELETE FROM focus_executor_presence WHERE executor_id=?",o.successor);
        var presence=new AppliedFocusPresence(auth,base.manager);
        var api=new LostFocusRetirementApi(auth,execution,base.manager,"");
        var request=new org.springframework.mock.web.MockHttpServletRequest("GET","/api/v1/auth/me");
        var response=new org.springframework.mock.web.MockHttpServletResponse();
        presence.afterCompletion(request,response,this,null);
        assertThat(count("SELECT COUNT(*) FROM focus_executor_presence WHERE executor_id=?",o.successor)).isZero();
        var token=tx(() -> auth.mint(o.successor,o.user,id(),1)).path("access_token").asText();
        request.addHeader("Authorization","Bearer "+token);
        response.setStatus(401);
        presence.afterCompletion(request,response,this,null);
        assertThat(count("SELECT COUNT(*) FROM focus_executor_presence WHERE executor_id=?",o.successor)).isZero();
        response.setStatus(200);
        presence.afterCompletion(request,response,this,null);
        presence.afterCompletion(request,response,this,null);
        assertThat(count("SELECT COUNT(*) FROM focus_executor_presence WHERE executor_id=? AND user_id=?",o.successor,o.user)).isOne();
        var now=Instant.now().plusSeconds(1);
        assertThat(api.cleanup(request,o.successor).getStatusCode().value()).isEqualTo(204);
        var originalFamily=tx(() -> auth.mint(o.oldExecutor,o.user,id(),1));
        assertThatThrownBy(() -> tx(() -> AppliedFocusRetirement.retire(auth,execution,o.grant(),now))).isInstanceOf(Failure.class);
        base.db.update("UPDATE extension_tokens SET access_expires_at=? WHERE executor_id=?",time(now.minusSeconds(1)),o.oldExecutor);
        tx(() -> AppliedFocusRetirement.retire(auth,execution,o.grant(),now));
        assertThat(api.cleanup(request,o.oldExecutor).getStatusCode().value()).isEqualTo(403);
        var originalToken=tx(() -> auth.refresh(auth.obj("refresh_token",originalFamily.path("refresh_token").asText())))
            .path("access_token").asText();
        var returned=new org.springframework.mock.web.MockHttpServletRequest("GET","/api/v1/auth/me");
        returned.addHeader("Authorization","Bearer "+originalToken);
        assertThatThrownBy(() -> tx(() -> auth.identity(returned,false))).isInstanceOf(Failure.class);
        assertThat(api.cleanup(returned,o.oldExecutor).getStatusCode().value()).isEqualTo(200);
        assertThat(api.cleanup(returned,o.successor).getStatusCode().value()).isEqualTo(403);
        presence.afterCompletion(returned,response,this,null);
        assertThat(count("SELECT COUNT(*) FROM focus_executor_presence WHERE executor_id=?",o.oldExecutor)).isZero();
    }

    private ObjectNode archive(Orphan orphan, CoordinatedFocusArchive.Grant grant) {
        return tx(() -> CoordinatedFocusArchive.archive(auth, execution, grant, orphan.now));
    }

    private <T> T tx(Supplier<T> work) {
        return transactions.execute(ignored -> work.get());
    }

    private java.util.Map<String, Object> row(String sql, Object... args) {
        return auth.one(sql, args);
    }

    private int count(String sql, Object... args) {
        return base.db.queryForObject(sql, Integer.class, args);
    }

    private static String canonical(ObjectNode object) {
        return AdditionalConfigContract.canonical(object);
    }

    private static LocalDateTime time(Instant instant) {
        return LocalDateTime.ofInstant(instant, ZoneOffset.UTC);
    }
}

