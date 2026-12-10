package kr.ac.kdu.focurve;

import java.util.Map;
import java.util.List;
import java.util.Base64;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.jdbc.core.JdbcTemplate;
import static org.junit.jupiter.api.Assertions.*;

final class AmvpMemberReleaseStatusTest {
 private static final class MarkerQuery extends JdbcTemplate {
  String marker;
  int reads;
  boolean unavailable;
  @Override public List<Map<String,Object>> queryForList(String sql,Object...args) {
   reads++;
   if(unavailable)throw new DataAccessResourceFailureException("unavailable");
   assertArrayEquals(new Object[]{8L,"test-session","binding","executor",2L,"op"},args);
   return marker==null?List.of():List.of(Map.of("release_status",marker));
  }
 }
 private final MarkerQuery query=new MarkerQuery();
 private final ObjectMapper json=new ObjectMapper();
 private final MemberAuth auth=new MemberAuth(query,json,"http://fixture.invalid",Base64.getEncoder().encodeToString(new byte[32]),"");
 private final String session="test-session";
 private final MemberAuth.Identity member=new MemberAuth.Identity(8,null);

 private AmvpCadenceControl.View view(String status) {
  var state=json.createObjectNode().put("state",status).put("last_error_code","FOCUS_COMMAND_EXPIRED").put("operation_id","op");
  state.putObject("focus_ref").put("session_id",session);
  var ctx=json.createObjectNode().put("owner_binding_id","binding").put("owner_epoch",2).put("executor_id","executor");
  return new AmvpCadenceControl.View(state,5,ctx);
 }
 @Test void optionalStatusNeverChangesTheAuthoritativeFocusState() {
  var view=view("UNKNOWN");
  var original=view.state().deepCopy();
  for(String marker:new String[]{"RECEIVED","AWAITING"}){
   query.marker=marker;
   AmvpMemberReleaseStatus.annotate(auth,member,session,view);
   assertEquals(marker,view.context().path("release_observation").asText());
   assertEquals(original,view.state());
  }
 }
 @Test void noMarkerWhenScopeDoesNotMatchOrStoreIsUnavailable() {
  var view=view("UNKNOWN");
  AmvpMemberReleaseStatus.annotate(auth,member,session,view);
  assertFalse(view.context().has("release_observation"));
  query.unavailable=true;
  AmvpMemberReleaseStatus.annotate(auth,member,session,view);
  assertFalse(view.context().has("release_observation"));
 }
 @Test void skipUnrelatedStatesOtherSessionsAndInstallationRequests() {
  AmvpMemberReleaseStatus.annotate(auth,member,session,view("RUNNING"));
  AmvpMemberReleaseStatus.annotate(auth,new MemberAuth.Identity(8,"executor"),session,view("UNKNOWN"));
  AmvpMemberReleaseStatus.annotate(auth,member,"other-session",view("UNKNOWN"));
  var unknown=view("UNKNOWN");
  unknown.state().put("last_error_code","SOME_OTHER_ERROR");
  AmvpMemberReleaseStatus.annotate(auth,member,session,unknown);
  assertEquals(0,query.reads);
 }
}
