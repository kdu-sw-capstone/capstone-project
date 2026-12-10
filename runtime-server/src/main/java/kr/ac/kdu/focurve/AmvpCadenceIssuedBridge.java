package kr.ac.kdu.focurve;

import jakarta.servlet.http.HttpServletRequest;
import java.util.Objects;
import java.util.function.Supplier;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Private composition only. No controller, route, Bean or issued-operation producer.
 * The HTTP request supplies an existing E credential, not an action/operation authority.
 * Existing public state/commands responses are NOT changed to this private return type.
 */
final class AmvpCadenceIssuedBridge {
 interface Source { AmvpCadenceControl.IssuedSource read(Supplier<Identity> authenticated,String session,String action); }
 final MemberAuth auth;final Source source;final TransactionTemplate tx;
 AmvpCadenceIssuedBridge(MemberAuth auth,TransactionTemplate tx,Source source){this.auth=Objects.requireNonNull(auth);this.tx=Objects.requireNonNull(tx);this.source=source;}
 static AmvpCadenceIssuedBridge prepare(MemberAuth auth,PlatformTransactionManager manager,AmvpCadenceControl control){return new AmvpCadenceIssuedBridge(auth,new TransactionTemplate(manager),control==null?null:control::readCurrentIssued);}
 AmvpCadenceControl.IssuedSource readCurrent(HttpServletRequest request,String session,String action){
  check("GET".equals(request.getMethod())&&request.getParameterMap().isEmpty()&&(request.getQueryString()==null||request.getQueryString().isEmpty())&&request.getContentLengthLong()<=0,400,"VALIDATION_FAILED");
  MemberIntervals.uuid(session);
  return tx.execute(status->{var original=identity(request);check(source!=null,503,"CAPABILITY_NOT_VERIFIED");
  var result=source.read(()->{var current=identity(request);check(original.equals(current),401,"UNAUTHENTICATED");return current;},session,action);
  check(original.equals(identity(request)),401,"UNAUTHENTICATED");
  check(result!=null,503,"STORE_UNCONFIRMED");
  check(java.time.Instant.parse(result.issued().path("execute_before").asText()).isAfter(java.time.Instant.now()),409,"RELEASE_UNCONFIRMED");
  return result;});
 }
 private Identity identity(HttpServletRequest request){
  AmvpBridgeSupport.transaction();AdditionalConfigApi.normalChannel(auth);
  String bearer=request.getHeader("Authorization");
  check(bearer!=null&&bearer.startsWith("Bearer ")&&!bearer.substring(7).isBlank(),401,"UNAUTHENTICATED");
  var principal=auth.identity(request,false);check(principal.executor()!=null,403,"FORBIDDEN_EXECUTOR");return principal;
 }
}
