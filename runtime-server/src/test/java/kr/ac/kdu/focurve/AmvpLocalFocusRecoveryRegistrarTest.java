package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.HexFormat;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import static org.assertj.core.api.Assertions.*;

class AmvpLocalFocusRecoveryRegistrarTest {
    private static final String GRANT="control/focus-release/recovery-release.json";
    @TempDir Path root;
    final ArrayNode inventory=new ObjectMapper().createArrayNode();

    String stageGrant() throws Exception {
        Path file=root.resolve(GRANT);
        Files.createDirectories(file.getParent());
        Files.writeString(file,"reviewed package fixture");
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(Files.readAllBytes(file)));
    }

    void addPin(String sha) {
        inventory.addObject().put("path",GRANT).put("sha256",sha);
    }

    void rejected() {
        assertThatThrownBy(()->AmvpLocalFocusRecoveryRegistrar.recoveryArtifactArguments(root,inventory))
            .isInstanceOf(IllegalStateException.class).hasMessage("FOCUS_RECOVERY_PAYLOAD_UNVERIFIED");
    }

    @Test void originalInstallationUsesOriginalEnrollment() throws Exception {
        assertThat(AmvpLocalFocusRecoveryRegistrar.recoveryArtifactArguments(root,inventory)).isEmpty();
    }

    @Test void updatedInstallationForwardsExactPublishedGrantAndPin() throws Exception {
        String sha=stageGrant();
        addPin(sha);
        assertThat(AmvpLocalFocusRecoveryRegistrar.recoveryArtifactArguments(root,inventory)).containsExactly(
            "-RecoveryArtifactFile",root.resolve(GRANT).toString(),"-RecoveryArtifactSHA256",sha);
    }

    @Test void unlistedGrantCannotSelectTheUpdatedBuild() throws Exception {
        stageGrant();
        rejected();
    }

    @Test void missingOrAlteredGrantCannotFallBackToTheOriginalBuild() throws Exception {
        addPin("0".repeat(64));
        rejected();
        stageGrant();
        rejected();
    }

    @Test void ambiguousInventoryCannotSelectARecoveryRelease() throws Exception {
        String sha=stageGrant();
        addPin(sha);
        addPin(sha);
        rejected();
    }
}
