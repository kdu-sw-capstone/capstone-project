package kr.ac.kdu.focurve;
import jakarta.servlet.http.HttpServletRequest;
import java.util.Map;
import java.util.function.BooleanSupplier;
import org.springframework.http.ResponseEntity;
import org.springframework.dao.DataAccessException;
import static kr.ac.kdu.focurve.MemberAuth.*;
/** Proposed wire adapter only. No controller/route/Bean; no operating activation.
 * Source authentication remains AmvpCadenceIssuedBridge E identity, not this agreement gate.
 */
final class AmvpCadenceIssuedReadDispatch {
 static final String PROPOSED_METHOD="GET";
 static final String PROPOSED_PATH="/api/v1/amvp/focus/{sessionId}/issued/{action}";
 interface Reader { AmvpCadenceControl.IssuedSource read(HttpServletRequest request,String session,String action); }
 private final Reader reader;private final BooleanSupplier agreed;
 AmvpCadenceIssuedReadDispatch(Reader reader,BooleanSupplier agreed){this.reader=reader;this.agreed=agreed;}
 static AmvpCadenceIssuedReadDispatch pending(AmvpCadenceIssuedBridge bridge){return new AmvpCadenceIssuedReadDispatch(bridge==null?null:bridge::readCurrent,()->false);}
 ResponseEntity<?> readCandidate(HttpServletRequest request,String session,String action){
  try{
   check(agreed!=null&&agreed.getAsBoolean()&&reader!=null,503,"CAPABILITY_NOT_VERIFIED");
   var source=reader.read(request,session,action);check(source!=null,503,"STORE_UNCONFIRMED");
   // Private seam names are preserved. No snake_case rename, new command, ACK or authority.
   var body=new com.fasterxml.jackson.databind.ObjectMapper().createObjectNode();body.set("issued",source.issued().deepCopy());body.set("frozen",source.frozen().deepCopy());body.put("generation",source.generation());body.put("currentVersion",source.currentVersion());
   return ResponseEntity.ok().header("Cache-Control","no-store").body(body);
  }catch(Failure known){return error(known.status,known.code);}
  catch(DataAccessException unavailable){return error(503,"STORE_UNCONFIRMED");}
  catch(RuntimeException unknown){return error(503,"STORE_UNCONFIRMED");}
 }
 private ResponseEntity<?> error(int status,String code){return ResponseEntity.status(status).header("Cache-Control","no-store").body(Map.of("error",Map.of("code",code,"retryable",false),"request_id",id()));}
}
