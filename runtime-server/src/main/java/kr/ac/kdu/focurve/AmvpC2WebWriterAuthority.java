package kr.ac.kdu.focurve;

import jakarta.servlet.http.HttpServletRequest;
import java.security.MessageDigest;
import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.Objects;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicReference;
import static kr.ac.kdu.focurve.AmvpC2Registry.*;

/** Inactive private authentication candidate. No route, Bean, credential issuance,
 * default operator, profile assertion or effect authority. Rule is protected local
 * configuration, never read from request JSON. Policy adoption is still required.
 */
final class AmvpC2WebWriterAuthority implements WriterAuthority {
 static final String HEADER="X-Focurve-C2-Writer";
 record Rule(long user,String subject,Action action,String requestSha256,
             String credentialSha256,Instant notBefore,Instant expiresAt) {}
 private final MemberAuth auth;
 private final Clock clock;
 private final AtomicReference<Rule> rules;
 AmvpC2WebWriterAuthority(MemberAuth auth,Clock clock,AtomicReference<Rule> rules){
  this.auth=Objects.requireNonNull(auth);this.clock=Objects.requireNonNull(clock);
  this.rules=Objects.requireNonNull(rules);
 }
 /** Internal configuration production, not an HTTP input or proof of source
  * protection/approver eligibility. The owner must supply qualified settings.
  * Captures an immutable snapshot; no reload, remote revocation or provisioning.
  * Missing settings still construct a deny-only Registry. No Bean or route.
  */
 static AmvpC2Registry composeProtectedConfiguration(MemberAuth auth,Repository repository,Clock clock,
    Map<String,String> protectedSettings,MemberReader members,PreparationReader preparations,Profiles profiles){
  return composeProtectedConfiguration(auth,repository,clock,protectedSettings,members,preparations,profiles,Set.of());
 }
 static AmvpC2Registry composeProtectedConfiguration(MemberAuth auth,Repository repository,Clock clock,
    Map<String,String> protectedSettings,MemberReader members,PreparationReader preparations,Profiles profiles,
    Set<String> trustedFocusBuilds){
  Rule rule=configurationRule(protectedSettings);
  var writer=new AmvpC2WebWriterAuthority(auth,clock,new AtomicReference<>(rule));
  return new AmvpC2Registry(auth,repository,clock,writer,members,preparations,profiles,trustedFocusBuilds);
 }
 private static Rule configurationRule(Map<String,String> input){
  if(input==null||input.isEmpty())return null;
  try{
   var fields=Map.copyOf(input);
   if(!fields.keySet().equals(Set.of("user","subject","action","requestSha256","credentialSha256","notBefore","expiresAt")))
    throw new IllegalArgumentException();
   String user=fields.get("user"),subject=fields.get("subject");
   if(!user.matches("[1-9][0-9]{0,18}")||subject.isBlank()||subject.length()>256
     ||!subject.equals(subject.strip())||subject.chars().anyMatch(Character::isISOControl)
     ||!digest(fields.get("requestSha256"))||!digest(fields.get("credentialSha256")))throw new IllegalArgumentException();
   long id=Long.parseLong(user);Action action=Action.valueOf(fields.get("action"));
   Instant from=Instant.parse(fields.get("notBefore")),until=Instant.parse(fields.get("expiresAt"));
   if(!from.isBefore(until)||!from.toString().equals(fields.get("notBefore"))
     ||!until.toString().equals(fields.get("expiresAt")))throw new IllegalArgumentException();
   return new Rule(id,subject,action,fields.get("requestSha256"),fields.get("credentialSha256"),from,until);
  }catch(RuntimeException invalid){throw AmvpC2Registry.deny("C2_WRITER_CONFIGURATION_INVALID");}
 }
 private static void require(boolean value){if(!value)throw AmvpC2Registry.deny("C2_WRITER_UNAUTHENTICATED");}
 private static boolean digest(String value){return value!=null&&value.matches("[0-9a-f]{64}");}
 // Reveals only a window for public fingerprints that the caller already knows.
 Map<String,String> exportWindow(long user,String requestDigest,String credentialDigest){
  return window(Action.EXPORT_FOCUS_ENROLLMENT,user,requestDigest,credentialDigest);
 }
 Map<String,String> window(Action expected,long user,String requestDigest,String credentialDigest){
  Rule rule=rules.get();
  if(rule==null||rule.user()!=user||rule.action()!=expected
     ||!rule.requestSha256().equals(requestDigest)||!rule.credentialSha256().equals(credentialDigest))return Map.of();
  Instant now=clock.instant();
  if(now.isBefore(rule.notBefore())||!now.isBefore(rule.expiresAt())||rules.get()!=rule)return Map.of();
  return Map.of("not_before",rule.notBefore().toString(),"expires_at",rule.expiresAt().toString());
 }
 @Override public Writer authenticate(Object trusted,Action action,String exactRequestSha256){
  require(trusted instanceof HttpServletRequest);
  var request=(HttpServletRequest)trusted;
  // An extension bearer is member/executor authentication, never operator authority.
  require(request.getHeader("Authorization")==null);
  Rule rule=rules.get();
  require(rule!=null&&rule.user()>0&&rule.subject()!=null&&!rule.subject().isBlank()
    &&rule.action()!=null&&rule.action()==action&&digest(rule.requestSha256())
    &&rule.requestSha256().equals(exactRequestSha256)&&digest(rule.credentialSha256())
    &&rule.notBefore()!=null&&rule.expiresAt()!=null&&rule.notBefore().isBefore(rule.expiresAt()));
  String proof=request.getHeader(HEADER);
  require(proof!=null&&!proof.isBlank()&&proof.length()<=4096);
  require(MessageDigest.isEqual(MemberAuth.hash(proof).getBytes(StandardCharsets.US_ASCII),
    rule.credentialSha256().getBytes(StandardCharsets.US_ASCII)));
  // Existing production cookie, Origin, CSRF, auth_version and login checks.
  var identity=auth.identity(request,true);
  require(identity.user()==rule.user()&&identity.executor()==null);
  Instant now=clock.instant();
  require(!now.isBefore(rule.notBefore())&&now.isBefore(rule.expiresAt())&&rules.get()==rule);
  return new Writer(rule.subject(),RESPONSIBLE,action,exactRequestSha256,rule.notBefore(),rule.expiresAt());
 }
}
