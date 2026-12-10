package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import static kr.ac.kdu.focurve.AmvpCadenceIssuedConnectionTest.*;
import static kr.ac.kdu.focurve.AdditionalConfigContract.canonical;
import static kr.ac.kdu.focurve.MemberAuth.hash;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

class AmvpChromeFocusCompletionApiTest {
    @Test void expiredReleaseAuthorizationSignsFrozenServerRules() throws Exception {
        var f=new Fixture();
        completion(f);
        var pair=java.security.KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
        var release=f.auth.obj("frozen_sha256",f.data.run.get("frozen_sha256"),"session_id",S,
            "executor_id",EX,"recovery_operation_id",OP);
        var authorization=new AmvpExpiredReleaseAuthorization(f.auth,pair.getPrivate(),ORIGIN);
        var envelope=authorization.authorize(new MemberAuth.Identity(1,EX),S,release).path("observation_authority");
        String raw=envelope.path("original").asText();
        var verifier=java.security.Signature.getInstance("Ed25519");
        verifier.initVerify(pair.getPublic());
        verifier.update(raw.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        assertTrue(verifier.verify(java.util.Base64.getDecoder().decode(envelope.path("signature").asText())));
        var signed=f.auth.json.readTree(raw);
        assertEquals(release,signed.path("release"));
        assertEquals("1",signed.path("owner_user_id").asText());
        assertEquals(TWO_RULES,hash(canonical(signed.path("expected_rules"))));
    }
    @Test void onlyAnExpiredPreparationReservesOneReleaseForItsExistingGeneration() throws Exception {
        var data=new Data(){
            @Override public java.util.List<java.util.Map<String,Object>> queryForList(String sql,Object... args){
                if(sql.contains("FROM amvp_focus_preparations"))return java.util.List.of(java.util.Map.of(
                    "capability_receipt_id",CAP,"writer_fence_id",SN,
                    "expires_at",java.time.LocalDateTime.ofInstant(now,java.time.ZoneOffset.UTC),
                    "frozen_sha256",run.get("frozen_sha256")));
                if(sql.contains("FROM amvp_focus_controls")&&run.get("current_operation_id").equals(args[0]))
                    return java.util.List.of(row);
                return super.queryForList(sql,args);
            }
            @Override public int update(String sql,Object... args){
                writes++;
                if(sql.startsWith("INSERT INTO amvp_focus_controls")){
                    row.put("command_json",args[6]);row.put("response_json",args[9]);
                }
                if(sql.startsWith("UPDATE amvp_focus_runs")){
                    run.put("version",args[0]);run.put("state_json",args[1]);run.put("current_operation_id",args[2]);
                }
                return 1;
            }
        };
        var auth=new MemberAuth(data,data.json,"http://fixture.invalid",
            java.util.Base64.getEncoder().encodeToString(new byte[32]),"");
        var binding=new AmvpBridgeSupport.Binding(B,EX,1,7);
        var early=new AmvpExpiredFocusRelease(auth,java.time.Clock.fixed(data.now,java.time.ZoneOffset.UTC));
        assertThrows(MemberAuth.Failure.class,()->early.reserve(binding,S));
        assertEquals(0,data.writes);
        var expired=new AmvpExpiredFocusRelease(auth,java.time.Clock.fixed(data.now.plusSeconds(1),java.time.ZoneOffset.UTC));
        var reservation=expired.reserve(binding,S);
        assertEquals("END",reservation.path("issued").path("command").path("action").asText());
        assertEquals(9,reservation.path("focus_generation").asInt());
        assertEquals(AmvpBridgeSupport.utc(data.now),reservation.path("issued").path("execute_before").asText());
        assertEquals(reservation.path("recovery_operation_id"),expired.reserve(binding,S).path("recovery_operation_id"));
        assertEquals(3,data.writes);
    }
    @Test void mixedRuleDigestMatchesWorkerPartitioning() throws Exception {
        var f=new Fixture();
        completion(f);
        var snapshot=(ObjectNode)f.auth.json.readTree(f.data.frozen.path("snapshot_raw").asText());
        snapshot.put("format_version","1.3");
        ((ObjectNode)snapshot.path("sites").get(0)).put("block_timing","FOCUS");
        ((ObjectNode)snapshot.path("sites").get(1)).put("access_policy","BLOCK").put("block_timing","ALWAYS");
        f.data.ref.put("snapshot_format","1.3");
        assertEquals("92461d2e1030b33c60fca520c15ba2b7ff7c47c5644c8be54e14b20f2e0cd0d5",
            AmvpChromeFocusRules.digest(snapshot,f.data.frozen,new MemberAuth.Identity(1,EX),ORIGIN));
    }
    @Test void signedRecoverySpoolRejectsTamperingAndCrossInstallationReplay(
        @org.junit.jupiter.api.io.TempDir java.nio.file.Path spool) throws Exception {
        var data=new Fixture();
        var pair=java.security.KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
        var source=new AmvpSignedRecoveryOriginals(data.auth,spool,pair.getPublic());
        var owner=new MemberAuth.Identity(1,EX);
        var binding=new AmvpBridgeSupport.Binding(B,EX,1,1);
        assertNull(source.current(owner,binding,S,OP));
        var original=data.auth.obj("kind","FOCURVE_EXPIRED_FOCUS_ORIGINAL_1","user_id",1,"executor_id",EX,
            "owner_binding_id",B,"owner_epoch",1,"session_id",S,"operation_id",OP,
            "observation","{}","result","{}","state",data.auth.obj("state","ENDED"),"generation",9,
            "observed_at","2026-11-23T00:00:00Z");
        original.putArray("focus_rule_ids").add(42);
        String raw=canonical(original);
        var signer=java.security.Signature.getInstance("Ed25519");
        signer.initSign(pair.getPrivate());
        signer.update(raw.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        var envelope=data.auth.obj("original",raw,"signature",java.util.Base64.getEncoder().encodeToString(signer.sign()));
        var file=spool.resolve(OP+".json");
        java.nio.file.Files.writeString(file,envelope.toString());
        assertEquals(java.util.Set.of(42),source.current(owner,binding,S,OP).focusRuleIds());
        assertThrows(MemberAuth.Failure.class,()->source.current(owner,new AmvpBridgeSupport.Binding(B,EX,1,2),S,OP));
        java.nio.file.Files.writeString(file,envelope.put("original",raw+" ").toString());
        assertThrows(MemberAuth.Failure.class,()->source.current(owner,binding,S,OP));
    }
    @Test void protectedRecoveryVerifierRejectsRewrittenResultsAndRemainingFocusRules(
        @org.junit.jupiter.api.io.TempDir java.nio.file.Path spool) throws Exception {
        var f=new Fixture();
        var actor=new MemberAuth.Identity(1,EX);
        var binding=new AmvpBridgeSupport.Binding(B,EX,1,1);
        var at=java.time.Instant.parse("2026-11-23T00:00:00Z");
        var report=f.auth.obj("version","1","kind","FOCUS_SESSION_RELEASE_CONFIRMED","session_id",S,
            "executor_id",EX,"owner_binding_id",B,"owner_epoch",1,"focus_generation",9,
            "obligation_id",SN,"recovery_operation_id",OP,"observed_at",at.toString());
        var observed=report.deepCopy();
        observed.putArray("observed_session_rule_ids").add(12);
        String bytes=canonical(observed),result=canonical(report);
        var proof=new AmvpExpiredFocusRecovery.Released(binding,OP,CAP,9,hash("issued"),hash("frozen"),
            SN,at,hash(bytes),report,true,true);
        AmvpProtectedRecoveryObservationVerifier.Originals producer=(p,b,s,o)->
            new AmvpProtectedRecoveryObservationVerifier.Original(bytes,result,java.util.Set.of(42),proof);
        var accepted=new AmvpProtectedRecoveryObservationVerifier(f.auth,producer);
        assertEquals(proof,accepted.verify(actor,binding,S,OP,bytes,result));
        assertThrows(MemberAuth.Failure.class,()->accepted.verify(actor,binding,S,OP,bytes+" ",result));
        var stillBlocked=new AmvpProtectedRecoveryObservationVerifier(f.auth,(p,b,s,o)->
            new AmvpProtectedRecoveryObservationVerifier.Original(bytes,result,java.util.Set.of(12),proof));
        assertThrows(MemberAuth.Failure.class,()->stillBlocked.verify(actor,binding,S,OP,bytes,result));
        var pair=java.security.KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
        var publisher=new AmvpRecoverySpoolPublisher(f.auth,spool,pair.getPrivate(),producer);
        publisher.publish(actor,binding,S,OP);
        publisher.publish(actor,binding,S,OP);
        var signedSource=new AmvpSignedRecoveryOriginals(f.auth,spool,pair.getPublic());
        assertEquals(proof,new AmvpProtectedRecoveryObservationVerifier(f.auth,signedSource)
            .verify(actor,binding,S,OP,bytes,result));
    }
    @Test void expiredRecoveryHttpCannotUseBodyAssertionsOrAnAbsentObservationSource() throws Exception {
        var f = new Fixture();
        var beans = new StaticListableBeanFactory();
        var mvc = MockMvcBuilders.standaloneSetup(new AmvpExpiredFocusRecoveryApi(f.auth, f.manager,
            beans.getBeanProvider(AmvpBridgeSupport.CapabilitySource.class),
            beans.getBeanProvider(AmvpExpiredFocusRecoveryIngress.ProtectedSource.class))).build();
        String path = "/api/v1/amvp/focus/" + S + "/operations/" + OP + "/expired-recovery";
        String reserve = "/api/v1/amvp/focus/" + S + "/expired-release";
        assertEquals(401,mvc.perform(post(reserve)).andReturn().getResponse().getStatus());
        assertEquals(400,mvc.perform(post(reserve).header("Authorization","Bearer credential")
            .content("{\"operation_id\":\"client-controlled\"}")).andReturn().getResponse().getStatus());
        assertEquals(503,mvc.perform(post(reserve).header("Authorization","Bearer credential"))
            .andReturn().getResponse().getStatus());
        assertEquals(401, mvc.perform(post(path)).andReturn().getResponse().getStatus());
        assertEquals(400, mvc.perform(post(path).header("Authorization","Bearer credential")
            .content("{\"projected\":true}")).andReturn().getResponse().getStatus());
        assertEquals(503, mvc.perform(post(path).header("Authorization","Bearer credential"))
            .andReturn().getResponse().getStatus());
        var observed=f.auth.obj("observation_id",SN);
        String original=canonical(observed);
        var report=f.auth.obj("kind","FOCUS_SESSION_RELEASE_CONFIRMED","session_id",S,
            "recovery_operation_id",OP,"release_observation_ref",f.auth.obj("observation_id",SN,
              "canonical_sha256",hash(original)));
        String upload=path.replace("/expired-recovery","/expired-observation");
        var valid=f.auth.obj("observation",original,"result",canonical(report));
        assertEquals(503,mvc.perform(post(upload).header("Authorization","Bearer credential")
            .contentType("application/json").content(valid.toString())).andReturn().getResponse().getStatus());
        valid.put("observation",canonical(observed.put("changed",true)));
        assertEquals(422,mvc.perform(post(upload).header("Authorization","Bearer credential")
            .contentType("application/json").content(valid.toString())).andReturn().getResponse().getStatus());
    }
    static final String ORIGIN = "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    // Generated with the installed Worker host-policy.rules and canonical digest.
    static final String TWO_RULES = "c34d6a035e20aeb09d322f3707441dffa30834aa756fe8f363aac68f4732b151";

    static ObjectNode completion(Fixture f) {
        var d = f.data;
        var snapshot = d.json.createObjectNode().put("policy_snapshot_id",SN).put("format_version","1.2")
                .put("executor_id",EX).put("owner_user_id","1").put("site_match_strategy","MOST_SPECIFIC_HOST");
        var sites = snapshot.putArray("sites");
        sites.addObject().put("canonical_host","example.test").put("access_policy","BLOCK").put("include_subdomains",true).putArray("feature_policies");
        sites.addObject().put("canonical_host","mail.example.test").put("access_policy","ALLOW").put("include_subdomains",false).putArray("feature_policies");
        sites.addObject().put("canonical_host","unused.test").put("access_policy","RECORD").put("include_subdomains",false).putArray("feature_policies");
        var policy = snapshot.putObject("content_policy");
        for (var key : new String[]{"keywords","adult_domains","image_blur","usage_tracking"}) policy.putObject(key).put("enabled",false);
        d.ref.put("snapshot_sha256",hash(snapshot.toString())).put("snapshot_format","1.2");
        d.frozen.put("snapshot_raw",snapshot.toString());
        d.run.put("frozen_json",canonical(d.frozen));
        d.run.put("frozen_sha256",hash(canonical(d.frozen)));
        d.run.put("state_json",d.state.toString());
        d.row.put("command_json",d.issued.toString());
        d.row.put("response_json",d.state.toString());
        d.outbox.put("payload_json",canonical(d.issued));
        d.outbox.put("payload_sha256",hash(canonical(d.issued)));
        var operation = d.json.createObjectNode().put("status","COMPLETED");
        operation.set("envelope",d.issued.deepCopy());
        var state = d.state.deepCopy().put("state","PAUSED");
        operation.set("result",state);
        var done = operation.putObject("completion").put("generation",9).put("frozen_sha256",hash(canonical(d.frozen)));
        done.set("state",state.deepCopy());
        done.putObject("clock").put("mono_ms",255).put("observed_at",AmvpBridgeSupport.utc(d.now)).put("boot_id",CAP);
        var observation = done.putObject("evidence").put("action","PAUSE").put("focus_sha256",TWO_RULES)
                .put("session_rules_sha256",hash("[]")).put("unrelated_rules_sha256",hash("unchanged in Chrome"));
        done.put("evidence_sha256",hash(canonical(observation)));
        return operation;
    }

    private MockHttpServletResponse send(Fixture f, String raw, boolean authenticated) throws Exception {
        var beans = new StaticListableBeanFactory();
        beans.addBean("control",f.control);
        var api = new AmvpChromeFocusCompletionApi(f.auth,f.manager,beans.getBeanProvider(AmvpCadenceControl.class),ORIGIN);
        var req = post("/api/v1/amvp/focus/"+S+"/operations/"+OP+"/completion").contentType("application/json").content(raw);
        if(authenticated) req.header("Authorization","Bearer fixture-only-not-a-token");
        return MockMvcBuilders.standaloneSetup(api).build().perform(req).andReturn().getResponse();
    }

    @Test void storedResultAndExactRetryUseOneSequenceAndProjection() throws Exception {
        var f = new Fixture();
        f.data.acceptReceipt=true;
        var op=completion(f);
        var first=send(f,op.toString(),true);
        assertEquals(200,first.getStatus(),first.getContentAsString());
        var ack=f.data.json.readTree(first.getContentAsString());
        assertEquals(S,ack.path("session_id").textValue());
        assertEquals(OP,ack.path("operation_id").textValue());
        assertTrue(ack.path("projected").asBoolean());
        assertFalse(ack.path("duplicate").asBoolean());
        assertEquals("PAUSED",f.data.projectedState.path("state").textValue());
        int writes=f.data.writes;
        var retry=send(f,op.toString(),true);
        assertEquals(200,retry.getStatus());
        assertTrue(f.data.json.readTree(retry.getContentAsString()).path("duplicate").asBoolean());
        ((ObjectNode)op.path("completion").path("clock")).put("mono_ms",256);
        assertEquals(409,send(f,op.toString(),true).getStatus());
        assertEquals(writes,f.data.writes);
    }

    @Test void inconsistentOrWrongScopeObservationsNeverReachProjection() throws Exception {
        for(var difference : new String[]{"origin","rules","issued","clock","owner","generation","outbox","token"}){
            var f=new Fixture();
            var op=completion(f);
            var done=(ObjectNode)op.path("completion");
            var evidence=(ObjectNode)done.path("evidence");
            switch(difference){
                case "origin" -> evidence.put("focus_sha256",hash("rules for a different installation"));
                case "rules" -> evidence.put("session_rules_sha256",TWO_RULES);
                case "issued" -> ((ObjectNode)op.path("envelope")).put("request_id",OP);
                case "clock" -> ((ObjectNode)done.path("clock")).put("observed_at",AmvpBridgeSupport.utc(f.data.now.plusSeconds(6)));
                case "owner" -> f.data.owner=false;
                case "generation" -> done.put("generation",10);
                case "outbox" -> f.data.outbox.put("payload_sha256",hash("changed"));
                case "token" -> f.data.revokeAfterRead=true;
            }
            done.put("evidence_sha256",hash(canonical(evidence)));
            assertTrue(send(f,op.toString(),true).getStatus()>=400,difference);
            assertEquals(0,f.data.writes,difference);
            assertEquals(0,f.data.effectVerifications,difference);
        }
    }

    @Test void rejectsMissingExecutorAndMalformedOrOversizedRequest() throws Exception {
        var f=new Fixture();
        var body=completion(f).toString();
        assertEquals(401,send(f,body,false).getStatus());
        assertEquals(413,send(f," ".repeat(32769),true).getStatus());
        assertEquals(400,send(f,body+"{}",true).getStatus());
        assertEquals(400,send(f,"{\"status\":\"COMPLETED\",\"status\":\"PENDING\"}",true).getStatus());
        assertEquals(0,f.data.writes);
    }
}
