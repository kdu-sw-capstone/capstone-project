package kr.ac.kdu.focurve;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.*;
import java.nio.file.*;
import java.security.*;
import java.util.*;
import java.util.zip.*;
import static java.nio.file.LinkOption.NOFOLLOW_LINKS;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Local, predesignated inputs only. The web request cannot choose an installation, file, or archive. */
final class FocusReplayReleaseCandidate {
    private static final Set<String> CHANGES=Set.of("background/additional-dnr-writer.bundle.js",
        "background/member-a1-core.bundle.js","background/member-auth.js","integration/member-a1-bootstrap.js",
        "integration/focus-release-native-client.js","integration/member-auth-bridge.js","popup/browser-focus-ui.js");
    private static final Set<String> PINS=Set.of("enrollment_sha256","original_inventory_sha256",
        "current_inventory_sha256","target_inventory_sha256","archive_sha256");
    private static final Set<String> IDS=Set.of("operation_id","binding_id","executor_id","capability_receipt_id");
    private static final int LIMIT=64*1024*1024;
    private final MemberAuth auth;
    private final Path description,original,directory,zip;
    private final Path predecessor;
    private final String predecessorPin;
    final LocalReleasePurpose purpose;
    final String pin;
    FocusReplayReleaseCandidate(MemberAuth auth,Path description,String pin,Path original,Path directory,Path zip) {
        this(auth,description,pin,original,directory,zip,null,null);
    }
    FocusReplayReleaseCandidate(MemberAuth auth,Path description,String pin,Path original,Path directory,Path zip,
                                Path predecessor,String predecessorPin) {
        this.auth=auth; this.description=description; this.pin=pin; this.original=original;
        this.directory=directory; this.zip=zip;
        this.predecessor=predecessor;this.predecessorPin=predecessorPin;
        this.purpose=predecessor==null?LocalReleasePurpose.FOCUS_REPLAY:LocalReleasePurpose.SITE_ACCESS;
    }

    static String digest(byte[] bytes) {
        try {return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));}
        catch(NoSuchAlgorithmException impossible){throw new IllegalStateException(impossible);}
    }
    private static void valid(boolean condition){check(condition,422,"REPLAY_RELEASE_INPUT_MISMATCH");}
    static byte[] read(Path path,int limit)throws IOException{
        if(!path.isAbsolute()||!path.normalize().equals(path)||!Files.isRegularFile(path,NOFOLLOW_LINKS)||
            !path.toRealPath().equals(path)||Files.size(path)>limit)throw new IOException("Invalid release input");
        try(var in=Files.newInputStream(path,NOFOLLOW_LINKS)){
            byte[] data=in.readNBytes(limit+1);
            if(data.length>limit)throw new IOException("Oversized release input");
            return data;
        }
    }
    JsonNode json(byte[] bytes)throws IOException{
        try(var parser=auth.json.getFactory().createParser(bytes)){
            parser.enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
            JsonNode obj=auth.json.readTree(parser);
            if(obj==null||!obj.isObject()||parser.nextToken()!=null)throw new IOException("Invalid release document");
            return obj;
        }
    }
    JsonNode manifest()throws IOException{
        byte[] data=read(description,4096);
        valid(pin.matches("[a-f0-9]{64}")&&pin.equals(digest(data)));
        JsonNode m=json(data);
        valid(m.size()==(purpose==LocalReleasePurpose.SITE_ACCESS?17:14)&&purpose.candidateContract.equals(m.path("contract").textValue())&&
            m.path("extension_id").asText("").matches("[a-p]{32}")&&m.path("version").asText("").matches("[0-9]{1,5}(?:[.][0-9]{1,5}){0,3}"));
        for(String n:PINS)valid(m.path(n).isTextual()&&m.path(n).asText().matches("[0-9a-f]{64}"));
        for(String n:IDS){
            String id=m.path(n).asText("");
            valid(id.matches("[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}")&&UUID.fromString(id).toString().equals(id));
        }
        for(String n:List.of("user_id","owner_epoch")){
            var num=m.path(n); valid(num.isIntegralNumber()&&num.canConvertToLong()&&num.longValue()>0&&num.longValue()<=9_007_199_254_740_991L);
        }
        if(purpose==LocalReleasePurpose.SITE_ACCESS){
            for(String key:List.of("predecessor_archive_sha256","predecessor_publication_sha256"))
                valid(m.path(key).isTextual()&&m.path(key).asText().matches("[0-9a-f]{64}"));
            String operation=m.path("predecessor_operation_id").asText("");
            valid(operation.matches("[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")&&
                !operation.equals(m.path("operation_id").asText())&&m.path("predecessor_publication_sha256").asText().equals(predecessorPin));
        }
        return m;
    }
    private void verifyPredecessor(JsonNode manifest)throws IOException{
        String operation=manifest.path("predecessor_operation_id").asText();
        valid(predecessor.getFileName().toString().equals(operation+".json"));
        LocalFocusExportInbox.privateOwner(predecessor,false);
        byte[] bytes=read(predecessor,8192);
        valid(digest(bytes).equals(predecessorPin));
        ObjectNode event=(ObjectNode)json(bytes);
        valid(event.size()==19&&LocalReleasePurpose.FOCUS_REPLAY.eventContract.equals(event.path("contract").textValue()));
        var signature=event.remove("server_seal");
        valid(signature!=null&&signature.isTextual()&&signature.asText().equals(
            LocalReviewedReleaseApi.seal(auth,LocalReleasePurpose.FOCUS_REPLAY,event)));
        for(String key:List.of("user_id","binding_id","executor_id","owner_epoch","capability_receipt_id","extension_id",
                "version","original_inventory_sha256","enrollment_sha256"))exact(manifest,key,event,key);
        exact(manifest,"predecessor_operation_id",event,"operation_id");
        exact(manifest,"predecessor_archive_sha256",event,"archive_sha256");
        exact(manifest,"current_inventory_sha256",event,"target_inventory_sha256");
    }
    private static String name(String n){
        valid(n.matches("[a-zA-Z0-9_.-]+(?:/[a-zA-Z0-9_.-]+)*"));
        for(String part:n.split("/"))valid(!part.equals(".")&&!part.equals("..")&&!part.endsWith("."));
        return n;
    }
    private static String slash(Path p){return p.toString().replace(java.io.File.separatorChar,'/');}
    private static void exact(JsonNode m,String field,JsonNode source,String key){
        valid(m.path(field).equals(source.path(key)));
    }
    void verify(JsonNode m)throws IOException{
        if(purpose==LocalReleasePurpose.SITE_ACCESS)verifyPredecessor(m);
        byte[] enrollment=read(original,65536);
        valid(digest(enrollment).equals(m.path("enrollment_sha256").asText()));
        var orig=json(enrollment);
        for(String k:List.of("user_id","owner_epoch","binding_id","executor_id"))exact(m,k,orig,k);
        var sel=orig.path("selection"); var artifact=orig.path("evidence").path("artifact");
        exact(m,"capability_receipt_id",sel,"capability_receipt_id");
        exact(m,"binding_id",sel,"owner_binding_id");exact(m,"executor_id",sel,"executor_id");
        exact(m,"owner_epoch",sel,"owner_epoch");exact(m,"original_inventory_sha256",sel,"verified_artifact_sha256");
        valid(sel.path("selected").size()==1&&"AMVP_FOCUS_CONTROL_1".equals(sel.path("selected").path("FOCUS_CONTROL").textValue()));
        exact(m,"extension_id",artifact,"extension_id");exact(m,"version",artifact,"version");
        var origMap=new TreeMap<String,String>();
        var originalFiles=artifact.path("files");
        valid(originalFiles.isArray()&&originalFiles.size()>0&&originalFiles.size()<=1024);
        for(var row:originalFiles){
            String n=name(row.path("path").asText()), sha=row.path("sha256").asText();
            valid(row.size()==2&&sha.matches("[a-f0-9]{64}")&&origMap.put(n,sha)==null);
        }
        String originalHash=inventory(m,origMap);
        valid(originalHash.equals(artifact.path("sha256").asText())&&originalHash.equals(m.path("original_inventory_sha256").asText()));

        valid(directory.isAbsolute()&&directory.normalize().equals(directory)&&directory.toRealPath().equals(directory));
        var current=new TreeMap<String,String>();int diskBytes=0;
        try(var paths=Files.walk(directory)){
            for(var it=paths.iterator();it.hasNext();){
                Path file=it.next();if(Files.isDirectory(file,NOFOLLOW_LINKS))continue;
                valid(current.size()<1024);
                String n=name(slash(directory.relativize(file)));
                byte[] bytes=read(file,LIMIT-diskBytes);diskBytes+=bytes.length;
                if(n.equals("manifest.json"))exact(m,"version",json(bytes),"version");
                current.put(n,digest(bytes));
            }
        }
        valid(inventory(m,current).equals(m.path("current_inventory_sha256").asText()));
        byte[] archive=read(zip,LIMIT);
        valid(digest(archive).equals(m.path("archive_sha256").asText()));
        var target=new TreeMap<String,String>();int inflated=0;
        try(var stream=new ZipInputStream(new ByteArrayInputStream(archive))){
            ZipEntry entry;
            while((entry=stream.getNextEntry())!=null){
                String n=name(entry.getName());
                valid(!entry.isDirectory()&&current.containsKey(n)&&!target.containsKey(n));
                byte[] bytes=stream.readNBytes(LIMIT-inflated+1);inflated+=bytes.length;valid(inflated<=LIMIT);
                target.put(n,digest(bytes));
            }
        }
        valid(current.containsKey("manifest.json")&&current.keySet().equals(target.keySet())&&
            inventory(m,target).equals(m.path("target_inventory_sha256").asText()));
        var changed=new HashSet<String>();
        for(String n:current.keySet())if(!current.get(n).equals(target.get(n)))changed.add(n);
        valid(changed.equals(purpose==LocalReleasePurpose.FOCUS_REPLAY?CHANGES:
            Set.of("background/member-execution.js","member-ui/access-runtime.js")));
    }
    private String inventory(JsonNode m,Map<String,String> entries){
        var rows=auth.json.createArrayNode();
        entries.forEach((path,sha)->rows.add(auth.obj("path",path,"sha256",sha)));
        return hash(AdditionalConfigContract.canonical(auth.obj("extension_id",m.path("extension_id"),
            "files",rows,"version",m.path("version"))));
    }
}
