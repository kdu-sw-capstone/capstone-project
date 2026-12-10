package kr.ac.kdu.focurve;

import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;

class MemberSiteHostTest {
 @Test void normalizesCaseInsensitiveWebSchemes() {
  assertThat(MemberSites.host("HTTPS://Example.NET/path?q=1")).isEqualTo("example.net");
  assertThat(MemberSites.host("HtTp://Sub.Example.NET")).isEqualTo("sub.example.net");
 }

 @Test void stillRejectsNonWebSchemesAndUnsafeAuthorities() {
  for (String address : new String[]{"FTP://example.net", "HTTPS://user@example.net", "HTTPS://example.net:443"}) {
   assertThatThrownBy(() -> MemberSites.host(address)).isInstanceOf(MemberAuth.Failure.class);
  }
 }
}
