package kr.ac.kdu.focurve;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.JsonNode;
import static kr.ac.kdu.focurve.MemberAuth.check;
import static java.nio.file.LinkOption.NOFOLLOW_LINKS;
import static java.nio.file.StandardOpenOption.*;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.*;
import java.time.Duration;
import java.time.Instant;
import java.util.HashSet;
import java.util.Set;

/** Single slot for the public handoff. No C2 authority or credentials enter the inbox. */
final class LocalFocusExportInbox {
    static final String PENDING="pending.json";
    static final Duration MAX_AGE=Duration.ofMinutes(30);
    private static final String ACTION="EXPORT_FOCUS_ENROLLMENT";
    private static final Set<String> FIELDS=Set.of("operation_id","action","request_sha256","credential_sha256","original");
    private static final int MAX_BYTES=2048;
    private LocalFocusExportInbox() {}

    static String validate(byte[] raw, MemberAuth auth, JsonNode config) throws IOException {
        check(raw.length>0 && raw.length<=MAX_BYTES,raw.length>MAX_BYTES?413:400,"INVALID_PUBLIC_HANDOFF");
        JsonNode doc;
        try (var parser=auth.json.getFactory().createParser(raw)) {
            parser.enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
            doc=auth.json.readTree(parser);
            check(doc!=null && doc.isObject() && parser.nextToken()==null,400,"INVALID_PUBLIC_HANDOFF");
        }
        var fields=new HashSet<String>();
        doc.fieldNames().forEachRemaining(fields::add);
        check(fields.equals(FIELDS) && ACTION.equals(doc.path("action").textValue()) &&
            AdditionalConfigContract.canonical(config.path("original")).equals(AdditionalConfigContract.canonical(doc.path("original"))),400,"INVALID_PUBLIC_HANDOFF");
        String operation=doc.path("operation_id").textValue();
        check(operation!=null && operation.matches("[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}") &&
            !operation.equals(config.path("retired_operation").textValue()) &&
            Instant.now().isAfter(Instant.parse(config.path("retired_expires_at").asText())),400,"INVALID_PUBLIC_HANDOFF");
        String proofPin=doc.path("credential_sha256").textValue();
        String requestPin=MemberAuth.hash(AdditionalConfigContract.canonical(auth.obj("operation",operation,"action",ACTION,"original",config.path("original"))));
        check(proofPin!=null && proofPin.matches("[0-9a-f]{64}") && requestPin.equals(doc.path("request_sha256").textValue()),
            400,"INVALID_PUBLIC_HANDOFF");
        return AdditionalConfigContract.canonical(doc);
    }

    static void privateDirectory(Path root) throws IOException {
        if (!root.isAbsolute() || !root.normalize().equals(root) || root.getParent()==null ||
            root.toString().startsWith("\\\\") || !root.toRealPath().equals(root)) throw new IOException("Private local inbox required");
        if (root.getFileSystem().supportedFileAttributeViews().contains("dos") && System.getProperty("os.name").startsWith("Windows")) {
            String local=System.getenv("LOCALAPPDATA");
            if(local==null || !root.getRoot().equals(Path.of(local).getRoot()) ||
                !"NTFS".equalsIgnoreCase(Files.getFileStore(root).type())) throw new IOException("Private local NTFS inbox required");
        }
        for (Path p=root;p!=null;p=p.getParent()) {
            var attrs=Files.readAttributes(p,BasicFileAttributes.class,NOFOLLOW_LINKS);
            if (!attrs.isDirectory() || attrs.isSymbolicLink() || attrs.isOther()) throw new IOException("Nonlocal inbox");
        }
        privateOwner(root,true);
    }

    static void privateOwner(Path root,boolean directory) throws IOException {
        var owner=Files.getOwner(root,NOFOLLOW_LINKS);
        var provider=root.getFileSystem().getUserPrincipalLookupService();
        if (!owner.equals(provider.lookupPrincipalByName(System.getProperty("user.name")))) throw new IOException("Private local inbox required");
        var posix=Files.getFileAttributeView(root,PosixFileAttributeView.class,NOFOLLOW_LINKS);
        if (posix!=null) {
            if (!posix.readAttributes().permissions().equals(PosixFilePermissions.fromString(directory?"rwx------":"rw-------"))) throw new IOException("Private local inbox required");
            return;
        }
        var acl=Files.getFileAttributeView(root,AclFileAttributeView.class,NOFOLLOW_LINKS);
        if (acl==null || acl.getAcl().stream().noneMatch(e->e.type()==AclEntryType.ALLOW && e.principal().equals(owner) &&
                (!directory || e.flags().contains(AclEntryFlag.FILE_INHERIT))) ||
            acl.getAcl().stream().anyMatch(e->e.type()==AclEntryType.ALLOW && !e.principal().equals(owner))) throw new IOException("Private local inbox required");
    }

    static boolean store(Path root,String request,MemberAuth auth,JsonNode config,Instant now) throws IOException {
        return store(root,PENDING,request,now,bytes -> validate(bytes,auth,config));
    }

    @FunctionalInterface
    interface StoredRequestValidator {
        String validate(byte[] data) throws IOException;
    }

    static synchronized boolean store(Path root,String filename,String request,Instant now,StoredRequestValidator validator) throws IOException {
        privateDirectory(root);
        Path slot=root.resolve(filename);
        try (var control=FileChannel.open(root.resolve(".pending.lock"),CREATE,WRITE,NOFOLLOW_LINKS);
             var ignored=control.lock()) {
            byte[] bytes=request.getBytes(StandardCharsets.UTF_8);
            boolean retire=false;
            if (Files.exists(slot,NOFOLLOW_LINKS)) {
                var attr=Files.readAttributes(slot,BasicFileAttributes.class,NOFOLLOW_LINKS);
                if (!attr.isRegularFile() || attr.isOther() || attr.isSymbolicLink() || attr.size()>MAX_BYTES) throw new IOException("Unrecognized existing inbox slot");
                privateOwner(slot,false);
                byte[] old;
                try(var stream=Files.newInputStream(slot,READ,NOFOLLOW_LINKS)){old=stream.readNBytes(MAX_BYTES+1);}
                String original;
                try{original=validator.validate(old);}catch(IOException|MemberAuth.Failure invalid){throw new IOException("Unrecognized existing inbox slot");}
                boolean expired=!now.isBefore(attr.lastModifiedTime().toInstant().plus(MAX_AGE));
                if (original.equals(request)) {
                    check(!expired,410,"PUBLIC_HANDOFF_EXPIRED");
                    return false;
                }
                check(expired,409,"PUBLIC_HANDOFF_PENDING");
                retire=true;
            }
            Path staging=Files.createTempFile(root,".public-request-",".tmp");
            try {
                privateOwner(staging,false);
                try(var output=FileChannel.open(staging,WRITE,NOFOLLOW_LINKS)){
                    var buffer=ByteBuffer.wrap(bytes);while(buffer.hasRemaining())output.write(buffer);output.force(true);
                }
                if (retire) Files.delete(slot); // previously validated, expired under the same lock
                Files.createLink(slot,staging); // exclusive atomic publication of complete bytes
            } finally { Files.deleteIfExists(staging); }
            return true;
        }
    }
}
