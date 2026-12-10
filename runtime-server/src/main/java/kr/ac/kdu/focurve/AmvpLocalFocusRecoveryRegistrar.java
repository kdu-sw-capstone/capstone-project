package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import org.springframework.core.env.Environment;

/** Local installation handoff. Paths come from the installed launcher, never HTTP. */
final class AmvpLocalFocusRecoveryRegistrar {
 private AmvpLocalFocusRecoveryRegistrar(){}

 static Consumer<AmvpC2Registry.Approval> configured(MemberAuth auth,Environment environment,AmvpC2Registry registry){
  String directory=environment.getProperty("focurve.additional.c2.local-recovery-installation");
  if(directory==null)return null;
  if(!System.getProperty("os.name","").toLowerCase(Locale.ROOT).startsWith("windows"))
   throw new IllegalArgumentException("FOCUS_RECOVERY_WINDOWS_REQUIRED");
  Path root=Path.of(directory).toAbsolutePath().normalize();
  return approval->register(auth,root,registry,approval);
 }

 private static void register(MemberAuth auth,Path root,AmvpC2Registry registry,AmvpC2Registry.Approval approval){
  Path release=root.resolve("control/focus-release");
  Path enrollment=release.resolve("enrollment.json");
  try{
   byte[] pinnedEnrollment=null;
   var inventory=auth.json.readTree(Files.readAllBytes(root.resolve("installation.json"))).path("payload");
   for(String path:java.util.List.of("control/installer/register-focus-release-host.ps1",
     "control/focus-release/enrollment.json","control/focus-release/deployment.json",
     "control/focus-release/native-host-manifest.json","control/focus-release/focus-release-binding.json",
     "control/native/FocusReleaseNativeHost.cs","control/native/ExistingBrowserObservation.cs",
     "control/native/NativeLinkHost.cs","control/native/AccountServiceObservation.cs")){
    var file=root.resolve(path).toRealPath();
    if(!file.startsWith(root.toRealPath()))throw new IllegalStateException("FOCUS_RECOVERY_PAYLOAD_UNVERIFIED");
    byte[] bytes=Files.readAllBytes(file);
    String digest=java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256")
      .digest(bytes));
    boolean pinned=false;
    for(var entry:inventory)if(path.equals(entry.path("path").asText())&&digest.equals(entry.path("sha256").asText()))
     pinned=true;
    if(!pinned)throw new IllegalStateException("FOCUS_RECOVERY_PAYLOAD_UNVERIFIED");
    if(path.equals("control/focus-release/enrollment.json"))pinnedEnrollment=bytes;
   }
   var configured=AmvpC2RuntimeConfiguration.decodeEnrollment(auth,pinnedEnrollment,false);
   var host=auth.json.readTree(Files.readAllBytes(release.resolve("deployment.json"))).path("host").asText();
   if(!host.matches("com[.]focurve[.]focus_expiry_[a-f0-9]{32}")
     ||!registry.matchesPinnedRecoveryEnrollment(configured,approval))
    throw new IllegalStateException("FOCUS_RECOVERY_INSTALLATION_MISMATCH");
   Path powershell=Path.of(System.getenv("SystemRoot"),"System32","WindowsPowerShell","v1.0","powershell.exe");
   var command=new ProcessBuilder(powershell.toString(),"-NoProfile","-NonInteractive","-File",
    root.resolve("control/installer/register-focus-release-host.ps1").toString(),
    "-EnrollmentFile",enrollment.toString(),"-ExtensionDirectory",root.resolve("app/extension").toString(),
    "-HostName",host,"-SeedManifest",release.resolve("native-host-manifest.json").toString(),
    "-RegistrationDirectory",root.resolve("focus-recovery-runtime").toString());
   command.command().addAll(recoveryArtifactArguments(root,inventory));
   command.redirectOutput(ProcessBuilder.Redirect.DISCARD).redirectError(ProcessBuilder.Redirect.DISCARD);
   var process=command.start();
   try{
    if(!process.waitFor(25,TimeUnit.SECONDS)||process.exitValue()!=0)
     throw new IllegalStateException("FOCUS_RECOVERY_REGISTRATION_UNCONFIRMED");
   }finally{if(process.isAlive())process.destroyForcibly();}
  }catch(InterruptedException interrupted){
   Thread.currentThread().interrupt();
   throw new IllegalStateException("FOCUS_RECOVERY_REGISTRATION_INTERRUPTED",interrupted);
  }catch(IOException|java.security.NoSuchAlgorithmException unavailable){
   throw new IllegalStateException("FOCUS_RECOVERY_REGISTRATION_UNAVAILABLE",unavailable);
  }
 }

 /** Forward the installer's published update pin. The native registrar rechecks the complete grant and its scope. */
 static List<String> recoveryArtifactArguments(Path root,JsonNode inventory) throws IOException,
   java.security.NoSuchAlgorithmException{
  String relative="control/focus-release/recovery-release.json";
  Path path=root.resolve(relative);
  String pin=null;
  for(var entry:inventory){
   if(!relative.equals(entry.path("path").asText()))continue;
   String listed=entry.path("sha256").asText();
   if(pin!=null||!listed.matches("[0-9a-f]{64}"))throw new IllegalStateException("FOCUS_RECOVERY_PAYLOAD_UNVERIFIED");
   pin=listed;
  }
  if(pin==null&&Files.notExists(path,LinkOption.NOFOLLOW_LINKS))return List.of();
  if(pin==null||!Files.isRegularFile(path,LinkOption.NOFOLLOW_LINKS)
    ||!path.toRealPath().equals(root.toRealPath().resolve(relative))||Files.size(path)>65536)
   throw new IllegalStateException("FOCUS_RECOVERY_PAYLOAD_UNVERIFIED");
  String actual=java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256")
    .digest(Files.readAllBytes(path)));
  if(!pin.equals(actual))throw new IllegalStateException("FOCUS_RECOVERY_PAYLOAD_UNVERIFIED");
  return List.of("-RecoveryArtifactFile",path.toString(),"-RecoveryArtifactSHA256",pin);
 }
}
