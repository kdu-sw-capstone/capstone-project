package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Instant;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.Set;
import java.util.UUID;
import java.nio.ByteBuffer;
import static kr.ac.kdu.focurve.AdditionalConfigContract.canonical;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Decode a protected Worker completion against the server's issued original.
 * The authenticated sender and the supplied readback alone cannot grant authority.
 * The normal receiver still verifies the current producer and actual effect. */
record AmvpChromeFocusCompletion(String receiptId, ObjectNode state, long generation, Instant observedAt,
                                 String evidenceHash, ObjectNode original) {
    static AmvpChromeFocusCompletion decode(AdditionalConfigContract contract, ObjectNode operation,
                                             ObjectNode issued, ObjectNode frozen) {
        fields(operation, "envelope", "status", "result", "completion");
        check("COMPLETED".equals(operation.path("status").textValue()) && issued.equals(operation.path("envelope")),
                409, "SOURCE_CONFLICT");
        JsonNode done = operation.path("completion");
        fields(done, "state", "clock", "generation", "frozen_sha256", "evidence", "evidence_sha256");
        JsonNode state = done.path("state");
        contract.validate("FocusState", state);
        JsonNode command = issued.path("command");
        String action = command.path("action").asText();
        String expected = switch (action) {
            case "START", "RESUME" -> "RUNNING";
            case "PAUSE" -> "PAUSED";
            case "END" -> "ENDED";
            default -> throw new Failure(409, "SOURCE_CONFLICT");
        };
        check(state.equals(operation.path("result")) && state.path("state").asText().equals(expected)
                && state.path("operation_id").equals(command.path("operation_id"))
                && state.path("focus_ref").equals(frozen.path("focus_ref"))
                && hash(canonical(frozen)).equals(done.path("frozen_sha256").textValue()), 409, "SOURCE_CONFLICT");
        long generation = integer(done.path("generation"), 1);
        JsonNode clock = done.path("clock");
        fields(clock, "boot_id", "mono_ms", "observed_at");
        contract.validate("Uuid", clock.path("boot_id"));
        integer(clock.path("mono_ms"), 0);
        String time = clock.path("observed_at").textValue();
        check(time != null && time.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\\.[0-9]{3}Z"),
                422, "VALIDATION_FAILED");
        Instant observed = Instant.parse(time);
        check(AmvpBridgeSupport.utc(observed).equals(time) && observed.isBefore(Instant.parse(issued.path("execute_before").asText())),
                409, "RELEASE_UNCONFIRMED");
        JsonNode evidence = done.path("evidence");
        fields(evidence, "action", "focus_sha256", "session_rules_sha256", "unrelated_rules_sha256");
        for (String field : Set.of("focus_sha256", "session_rules_sha256", "unrelated_rules_sha256")) {
            check(evidence.path(field).asText().matches("[0-9a-f]{64}"), 422, "VALIDATION_FAILED");
        }
        String expectedRules = action.equals("START") || action.equals("RESUME")
                ? evidence.path("focus_sha256").asText() : hash("[]");
        String evidenceHash = hash(canonical(evidence));
        check(action.equals(evidence.path("action").textValue())
                && expectedRules.equals(evidence.path("session_rules_sha256").asText())
                && evidenceHash.equals(done.path("evidence_sha256").textValue()), 409, "SOURCE_CONFLICT");

        // Content-addressed receipt ID distinguishes a retry from a changed clock,
        // observation or result without taking a sequence number from the caller.
        ByteBuffer identity = ByteBuffer.wrap(HexFormat.of().parseHex(hash(canonical(operation))));
        String receiptId = new UUID(identity.getLong(), identity.getLong()).toString();
        return new AmvpChromeFocusCompletion(receiptId, (ObjectNode)state.deepCopy(), generation,
                observed, evidenceHash, operation.deepCopy());
    }

    private static void fields(JsonNode value, String... names) {
        check(value.isObject() && value.size() == names.length && Arrays.stream(names).allMatch(value::has),
                422, "VALIDATION_FAILED");
    }

    private static long integer(JsonNode value, long minimum) {
        check(value.isIntegralNumber() && value.canConvertToLong() && value.longValue() >= minimum
                        && value.longValue() <= AdditionalConfigContract.MAX_VERSION, 422, "VALIDATION_FAILED");
        return value.longValue();
    }
}
