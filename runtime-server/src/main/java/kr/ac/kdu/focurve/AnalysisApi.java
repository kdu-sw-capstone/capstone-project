package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Clock;
import java.util.function.Supplier;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.*;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Existing analysis wire only. Read/withdraw remains available with generation OFF.
 * No notice, provider, queue, key, or admission authority is synthesized here. */
@RestController @Profile("member-runtime | local-integration")
final class AnalysisApi {
 final MemberAuth auth;final TransactionTemplate tx;final Option12Api strict;
 final ObjectProvider<AnalysisJobDispatch> analysis;final AnalysisJobDispatch readOnly;
 @Value("${focurve.option12.analysis.enabled:false}") boolean analysisEnabled;
 AnalysisApi(MemberAuth auth,PlatformTransactionManager manager){this(auth,manager,null);}
 @Autowired AnalysisApi(MemberAuth auth,PlatformTransactionManager manager,ObjectProvider<AnalysisJobDispatch> analysis){
  this.auth=auth;this.tx=new TransactionTemplate(manager);this.strict=new Option12Api(auth,manager);this.analysis=analysis;
  // The false factory returns an unavailable provider before any environment/key lookup.
  this.readOnly=new AnalysisJobDispatch(AnalysisComposition.disabled(auth,tx,Clock.systemUTC()),null);
 }
 @RequestMapping(value={"/api/v1/analysis-consent","/api/v1/analysis-jobs","/api/v1/analysis-jobs/{jobId}"})
 ResponseEntity<?> handle(HttpServletRequest request,@RequestBody(required=false)String raw){
  try{
   // Jobs retain the existing W/E identity contract; consent and goals stay Web-only.
   // Capture the caller transaction before authentication, whose local transaction must not hide it.
   boolean callerTransaction=org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive();
   tx.execute(ignored->{AdditionalConfigApi.normalChannel(auth);var identity=auth.identity(request,!request.getMethod().equals("GET"));if(request.getRequestURI().equals("/api/v1/analysis-consent"))check(identity.executor()==null,403,"FORBIDDEN_EXECUTOR");return null;});
   if(request.getMethod().equals("POST")&&request.getRequestURI().equals("/api/v1/analysis-jobs"))check(!callerTransaction,503,"TEMPORARILY_UNAVAILABLE");
   boolean get=request.getMethod().equals("GET");check(!get||raw==null||raw.isBlank(),422,"VALIDATION_FAILED");
   JsonNode parsed=raw==null||raw.isBlank()?null:strict.body(raw);Supplier<JsonNode> body=parsed==null?null:()->parsed;
   var dispatch=analysisEnabled&&analysis!=null?analysis.getIfAvailable():null;
   if(dispatch==null)dispatch=readOnly;
   check(dispatch.prepared.bridge().auth==auth,503,"PROVIDER_UNAVAILABLE");
   return dispatch.handle(request,body);
  }catch(Failure failure){return strict.error(failure.status,failure.code);}
  catch(java.time.DateTimeException|IllegalArgumentException failure){return strict.error(422,"VALIDATION_FAILED");}
  catch(org.springframework.dao.DataAccessException failure){return strict.error(503,"TEMPORARILY_UNAVAILABLE");}
 }
}
