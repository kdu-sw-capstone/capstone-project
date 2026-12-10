package kr.ac.kdu.focurve;
import com.fasterxml.jackson.databind.JsonNode;import jakarta.servlet.http.HttpServletRequest;
import java.util.*;import static kr.ac.kdu.focurve.AmvpP1Preparation.*;
/** Private dispatch only. No controller/Bean/route. Real E token verification remains inside connection transaction. */
final class AmvpP1SourceDispatch {
 private final MemberAuth auth;private final AmvpP1ServerConnection connection;
 AmvpP1SourceDispatch(MemberAuth auth,AmvpP1ServerConnection connection){this.auth=Objects.requireNonNull(auth);this.connection=Objects.requireNonNull(connection);}
 AmvpP1ServerConnection.SourceRead readAuthenticatedSource(HttpServletRequest request,String originalQuery){
  String bearer=request.getHeader("Authorization");
  MemberAuth.check(bearer!=null&&bearer.startsWith("Bearer ")&&bearer.length()>7,401,"UNAUTHENTICATED");
  AdditionalConfigApi.normalChannel(auth);
  if(originalQuery==null||originalQuery.getBytes(java.nio.charset.StandardCharsets.UTF_8).length>1048576)throw new Rejected("INVALID_REQUEST");
  try(var parser=auth.json.getFactory().createParser(originalQuery)){
   parser.enable(com.fasterxml.jackson.core.JsonParser.Feature.STRICT_DUPLICATE_DETECTION);JsonNode q=auth.json.readTree(parser);
   if(parser.nextToken()!=null||!fields(q,Set.of("executor","readAttempt","reference","expectedSourceVersion"))||!fields(q.path("readAttempt"),Set.of("requestId","original"))
    ||!q.path("executor").isTextual()||!q.path("reference").isTextual()||!q.path("readAttempt").path("requestId").isTextual()||!q.path("readAttempt").path("original").isTextual()
    ||!q.path("expectedSourceVersion").isIntegralNumber()||!q.path("expectedSourceVersion").canConvertToLong())throw new Rejected("INVALID_REQUEST");
   long version=q.path("expectedSourceVersion").asLong();if(version<1||version>MAX_SAFE)throw new Rejected("INVALID_REVISION");
   // Header shape is NOT authentication. MemberAuth.identity verifies actual bearer,
   // installation user and executor inside readAttemptSource -> readOwnedSource.
   return connection.readAttemptSource(request,UUID.fromString(q.path("executor").asText()),new ExactAttempt(UUID.fromString(q.path("readAttempt").path("requestId").asText()),q.path("readAttempt").path("original").asText()),UUID.fromString(q.path("reference").asText()),version);
  }catch(java.io.IOException|IllegalArgumentException error){throw new Rejected("INVALID_REQUEST");}
 }
 private static boolean fields(JsonNode n,Set<String> expected){if(n==null||!n.isObject()||n.size()!=expected.size())return false;for(String key:expected)if(!n.has(key))return false;return true;}
}
