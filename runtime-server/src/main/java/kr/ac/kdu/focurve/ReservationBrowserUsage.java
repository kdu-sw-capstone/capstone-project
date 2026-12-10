package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import static kr.ac.kdu.focurve.AmvpBridgeSupport.*;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Server-validated usage from a linked browser, scoped to an issued reservation policy. */
final class ReservationBrowserUsage {
    private static final long PROOF_TTL_MS = 45000;
    private static final long MAX_AGE_MS = 120000;
    private static final long MAX_INTERVAL_MS = 40000;
    private final MemberAuth auth;
    private final Clock clock;
    private final AdditionalConfigContract contract;

    ReservationBrowserUsage(MemberAuth auth, Clock clock) {
        this.auth = auth;
        this.clock = clock;
        contract = new AdditionalConfigContract(auth.json);
    }

    ObjectNode record(Identity principal, String executor, String policyId, ObjectNode sample, long receivedAt) {
        check(executor.equals(principal.executor()), 403, "FORBIDDEN_EXECUTOR");
        if (sample.has("observed_ms")) return recordEnforcement(principal,executor,policyId,sample,receivedAt);
        check(sample.size() == 5, 422, "VALIDATION_FAILED");
        for (String field : List.of("sample_id","package_id")) contract.validate("Uuid",sample.path(field));
        contract.validate("Uuid",auth.json.valueToTree(policyId));
        String sampleId = sample.path("sample_id").asText();
        String host = sample.path("host").asText();
        long start = sample.path("start_ms").asLong(-1);
        long end = sample.path("end_ms").asLong(-1);
        check(sample.path("host").isTextual() && host.length() <= 253 && MemberSites.host(host).equals(host) &&
            sample.path("start_ms").isIntegralNumber() && sample.path("end_ms").isIntegralNumber() &&
            start >= 0 && end > start && end - start <= MAX_INTERVAL_MS, 422, "VALIDATION_FAILED");

        var binding = auth.one("SELECT binding_id FROM amvp_owner_bindings WHERE executor_id=? AND user_id=? " +
            "AND state='ACTIVE' AND closed_at IS NULL FOR UPDATE",executor,principal.user());
        check(binding != null, 409, "STALE_OWNER");
        String owner = binding.get("binding_id").toString();
        String fingerprint = hash(AdditionalConfigContract.canonical(sample));
        var existing = auth.one("SELECT owner_binding_id,fingerprint FROM reservation_browser_usage WHERE policy_id=? AND sample_id=?",
            policyId,sampleId);
        if (existing != null) {
            check(owner.equals(existing.get("owner_binding_id")) && fingerprint.equals(existing.get("fingerprint")),
                409,"SOURCE_CONFLICT");
            return auth.obj("sample_id",sampleId,"stored",true);
        }

        check(start >= receivedAt - MAX_AGE_MS && end <= receivedAt + 1000, 422, "USAGE_CLOCK_OUT_OF_RANGE");
        var current = auth.one("SELECT version,value_json FROM amvp_configs WHERE config_id=? AND owner_binding_id=? " +
            "AND kind='SITE_TIME' AND deleted_at IS NULL FOR UPDATE",policyId,owner);
        var storedPackage = auth.one("SELECT payload_json,payload_sha256 FROM amvp_packages WHERE package_id=? AND owner_binding_id=?",
            sample.path("package_id").asText(),owner);
        check(current != null && storedPackage != null, 404, "RESOURCE_NOT_FOUND");

        var pack = parse(storedPackage.get("payload_json"));
        contract.validate("RuntimePackage",pack);
        hashMatches(pack);
        check(pack.path("payload_sha256").asText().equals(storedPackage.get("payload_sha256")) &&
            executor.equals(pack.path("executor_id").asText()) && owner.equals(pack.path("owner_binding_id").asText()) &&
            start >= Instant.parse(pack.path("issued_at").asText()).toEpochMilli(),422,"POLICY_ATTRIBUTION_MISMATCH");
        var currentPolicy = parse(current.get("value_json"));
        var policy = pack.path("runtime_policies").valueStream()
            .filter(item -> item.path("policy_id").asText().equals(policyId)).findFirst().orElse(null);
        check(policy != null && policy.path("version").asLong() == ((Number)current.get("version")).longValue() &&
            eligible(currentPolicy) && eligible(policy) &&
            matches(host,policy.path("scope")) && matches(host,currentPolicy.path("scope")),
            422,"POLICY_ATTRIBUTION_MISMATCH");

        check(auth.one("SELECT sample_id FROM reservation_browser_usage WHERE owner_binding_id=? AND policy_id=? " +
            "AND start_ms<? AND end_ms>? LIMIT 1",owner,policyId,end,start) == null,409,"USAGE_OVERLAP");
        auth.db.update("INSERT INTO reservation_browser_usage " +
            "(policy_id,owner_binding_id,sample_id,fingerprint,start_ms,end_ms,timezone,timezone_version) VALUES (?,?,?,?,?,?,?,?)",
            policyId,owner,sampleId,fingerprint,start,end,pack.path("timezone").asText(),pack.path("timezone_version").asLong());
        return auth.obj("sample_id",sampleId,"stored",true);
    }

    private ObjectNode recordEnforcement(Identity principal, String executor, String policyId,
            ObjectNode sample, long receivedAt) {
        check(sample.size() == 4 && sample.has("locked_until_ms"),422,"VALIDATION_FAILED");
        for (String field : List.of("sample_id","package_id")) contract.validate("Uuid",sample.path(field));
        contract.validate("Uuid",auth.json.valueToTree(policyId));
        long observed = sample.path("observed_ms").asLong(-1);
        JsonNode unlock = sample.path("locked_until_ms");
        check(sample.path("observed_ms").isIntegralNumber() && observed >= receivedAt - PROOF_TTL_MS &&
            observed <= receivedAt + 1000 && (unlock.isNull() ||
            unlock.isIntegralNumber() && unlock.asLong() > observed),422,"VALIDATION_FAILED");
        var binding = auth.one("SELECT binding_id FROM amvp_owner_bindings WHERE executor_id=? AND user_id=? " +
            "AND state='ACTIVE' AND closed_at IS NULL FOR UPDATE",executor,principal.user());
        check(binding != null,409,"STALE_OWNER");
        String owner = binding.get("binding_id").toString();
        var current = auth.one("SELECT version,value_json FROM amvp_configs WHERE config_id=? AND owner_binding_id=? " +
            "AND kind='SITE_TIME' AND deleted_at IS NULL FOR UPDATE",policyId,owner);
        var storedPackage = auth.one("SELECT payload_json,payload_sha256 FROM amvp_packages WHERE package_id=? AND owner_binding_id=?",
            sample.path("package_id").asText(),owner);
        check(current != null && storedPackage != null,404,"RESOURCE_NOT_FOUND");
        var pack = parse(storedPackage.get("payload_json"));
        contract.validate("RuntimePackage",pack);
        hashMatches(pack);
        var policy = pack.path("runtime_policies").valueStream()
            .filter(item -> item.path("policy_id").asText().equals(policyId)).findFirst().orElse(null);
        long version = ((Number)current.get("version")).longValue();
        var config = parse(current.get("value_json"));
        long issued = Instant.parse(pack.path("issued_at").asText()).toEpochMilli();
        check(pack.path("payload_sha256").asText().equals(storedPackage.get("payload_sha256")) &&
            executor.equals(pack.path("executor_id").asText()) && owner.equals(pack.path("owner_binding_id").asText()) &&
            issued <= observed && policy != null && policy.path("version").asLong() == version &&
            policy.path("enabled").asBoolean() && config.path("enabled").asBoolean() &&
            policy.path("daily_limit_ms").asLong() > 0 && config.path("daily_limit_ms").asLong() > 0 &&
            policy.path("quota_lock").isObject() && policy.path("quota_lock").equals(config.path("quota_lock")),
            422,"POLICY_ATTRIBUTION_MISMATCH");
        Long lockedUntil = unlock.isNull() ? null : unlock.asLong();
        if (lockedUntil != null) {
            long duration = policy.path("quota_lock").path("duration_ms").asLong(-1);
            check(duration > 0 && lockedUntil - observed <= duration,422,"POLICY_ATTRIBUTION_MISMATCH");
        }
        long validUntil = observed + PROOF_TTL_MS;
        if (lockedUntil != null) validUntil = Math.min(validUntil,lockedUntil);
        var prior = auth.one("SELECT observed_ms FROM reservation_browser_enforcement WHERE owner_binding_id=? AND policy_id=?",
            owner,policyId);
        if (prior == null || ((Number)prior.get("observed_ms")).longValue() < observed) {
            auth.db.update("REPLACE INTO reservation_browser_enforcement " +
                "(owner_binding_id,policy_id,sample_id,policy_version,timezone,timezone_version,observed_ms,valid_until_ms,locked_until_ms) " +
                "VALUES (?,?,?,?,?,?,?,?,?)",owner,policyId,sample.path("sample_id").asText(),version,
                pack.path("timezone").asText(),pack.path("timezone_version").asLong(),observed,validUntil,lockedUntil);
        }
        return auth.obj("sample_id",sample.path("sample_id").asText(),"stored",true);
    }

    private void applyEnforcement(ObjectNode result, String binding, String policyId, long version,
            long dayStart, long dayEnd, String zone, long zoneVersion) {
        long now = clock.millis();
        if (now < dayStart || now >= dayEnd) return;
        var row = auth.one("SELECT locked_until_ms,observed_ms FROM reservation_browser_enforcement " +
            "WHERE owner_binding_id=? AND policy_id=? AND policy_version=? AND timezone=? AND timezone_version=? " +
            "AND observed_ms>=? AND observed_ms<? AND valid_until_ms>?",binding,policyId,version,zone,zoneVersion,dayStart,dayEnd,now);
        if (row == null) return;
        result.put("enforcement_state","APPLIED");
        result.put("as_of",utc(Instant.ofEpochMilli(((Number)row.get("observed_ms")).longValue())));
        if (row.get("locked_until_ms") instanceof Number lockedUntil) {
            result.putArray("active_reasons").add("QUOTA");
            result.put("next_usable_at",utc(Instant.ofEpochMilli(lockedUntil.longValue())));
            result.put("next_usable_status","KNOWN");
        }
    }

    static boolean eligible(com.fasterxml.jackson.databind.JsonNode policy) {
        return policy.path("enabled").asBoolean() && policy.path("daily_limit_ms").isIntegralNumber() &&
            policy.path("daily_limit_ms").asLong() > 0 && policy.path("quota_schedule").isMissingNode();
    }

    ObjectNode read(String binding, String policyId, ObjectNode policy, long version, AmvpDailyUsage.Query query) {
        if (!eligible(policy)) return null;
        // Select the recorded timezone, rather than interpreting historical usage in the current machine timezone.
        long approximate = query.date().atStartOfDay(java.time.ZoneOffset.UTC).toInstant().toEpochMilli();
        long margin = 3 * 86_400_000L;
        var zones = auth.db.queryForList("SELECT DISTINCT timezone,timezone_version FROM reservation_browser_usage " +
            "WHERE policy_id=? AND owner_binding_id=? AND start_ms>=? AND start_ms<? LIMIT 2",
            policyId,binding,approximate-margin,approximate+margin);
        if (zones.isEmpty()) return null;
        check(zones.size() == 1,503,"STORE_UNCONFIRMED");
        Map<String,Object> zone = zones.getFirst();
        var timezone = ZoneId.of(zone.get("timezone").toString());
        var start = query.date().atStartOfDay(timezone).toInstant();
        var end = query.date().plusDays(1).atStartOfDay(timezone).toInstant();
        var lower = start.toEpochMilli();
        var upper = end.toEpochMilli();
        Long measured = auth.db.queryForObject("SELECT SUM(LEAST(end_ms,?) - GREATEST(start_ms,?)) " +
            "FROM reservation_browser_usage WHERE policy_id=? AND owner_binding_id=? AND start_ms>=? AND start_ms<? AND end_ms>?",
            Long.class,upper,lower,policyId,binding,lower-MAX_INTERVAL_MS,upper,lower);
        if (measured == null) return null;
        var value = auth.obj("policy_id",policyId,"executor_id",query.executor(),
            "day_start_at",utc(start),"day_end_at",utc(end),"timezone",timezone.getId(),"timezone_version",
            ((Number)zone.get("timezone_version")).longValue(),"day_kind","NORMAL","confirmed_ms",measured,
            "budget_carry_debit_ms",0L,"remaining_ms",null,"daily_limit_ms",policy.path("daily_limit_ms").asLong(),
            "active_reasons",List.of(),"enforcement_state","UNKNOWN","next_usable_at",null,
            "next_usable_status","UNKNOWN","quality","PARTIAL","as_of",utc(clock.instant()));
        applyEnforcement(value,binding,policyId,version,lower,upper,timezone.getId(),
            ((Number)zone.get("timezone_version")).longValue());
        contract.validate("DailyUsage",value);
        return value;
    }

    private ObjectNode parse(Object value) {
        try {
            return (ObjectNode)auth.json.readTree(value.toString());
        } catch (java.io.IOException | ClassCastException invalid) {
            throw new Failure(503,"STORE_UNCONFIRMED");
        }
    }
}
