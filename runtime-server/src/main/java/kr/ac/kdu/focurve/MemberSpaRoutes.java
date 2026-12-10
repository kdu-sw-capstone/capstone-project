package kr.ac.kdu.focurve;

import jakarta.servlet.http.HttpServletResponse;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpHeaders;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

@Profile("member-runtime | local-integration")
@Controller
class MemberSpaRoutes {
 @GetMapping({"/dashboard","/settings","/extension"})
 String page(HttpServletResponse response) {
  response.setHeader(HttpHeaders.CACHE_CONTROL,"no-store");
  return "forward:/index.html";
 }
}
