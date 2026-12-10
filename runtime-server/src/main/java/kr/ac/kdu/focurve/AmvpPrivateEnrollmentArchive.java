package kr.ac.kdu.focurve;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.file.*;
import java.nio.file.attribute.*;
import java.security.MessageDigest;
import java.util.Set;

final class AmvpPrivateEnrollmentArchive {
    private AmvpPrivateEnrollmentArchive() {}

    static void retain(Path target, byte[] bytes) throws IOException {
        if (!target.isAbsolute() || !target.normalize().equals(target) || target.getParent()==null
                || bytes.length==0 || bytes.length>65536) throw new IOException("Invalid private archive");
        Path parent=target.getParent();
        if (!parent.toRealPath().equals(parent.toAbsolutePath())) throw new IOException("Indirect private archive");
        for(Path p=parent;p!=null;p=p.getParent()) {
            var attrs=Files.readAttributes(p,BasicFileAttributes.class,LinkOption.NOFOLLOW_LINKS);
            if(!attrs.isDirectory()||attrs.isSymbolicLink()||attrs.isOther()) throw new IOException("Indirect private archive");
        }
        UserPrincipal owner=parent.getFileSystem().getUserPrincipalLookupService()
            .lookupPrincipalByName(System.getProperty("user.name"));
        privateOwner(parent,owner);
        if (Files.exists(target,LinkOption.NOFOLLOW_LINKS)) {
            confirmExisting(target,owner,bytes); return;
        }
        // The protected directory is created out-of-band. Verify the empty temporary
        // file's permissions before placing any original bytes in it.
        Path temp=Files.createTempFile(parent,".focus-original-",".part");
        try {
            privateOwner(temp,owner);
            try(var out=FileChannel.open(temp,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS)){
                var data=ByteBuffer.wrap(bytes); while(data.hasRemaining()) out.write(data);
                out.force(true);
            }
            try { Files.createLink(target,temp); }
            catch(FileAlreadyExistsException raced){ confirmExisting(target,owner,bytes); }
        } finally { Files.deleteIfExists(temp); }
    }

    private static void privateOwner(Path path,UserPrincipal owner) throws IOException {
        if(!Files.getOwner(path,LinkOption.NOFOLLOW_LINKS).equals(owner)) throw new IOException("Private archive owner mismatch");
        var posix=Files.getFileAttributeView(path,PosixFileAttributeView.class,LinkOption.NOFOLLOW_LINKS);
        if(posix!=null){
            Set<PosixFilePermission> permissions=posix.readAttributes().permissions();
            for(var mode:permissions) if(!mode.name().startsWith("OWNER_")) throw new IOException("Archive permissions too broad");
            return;
        }
        var acl=Files.getFileAttributeView(path,AclFileAttributeView.class,LinkOption.NOFOLLOW_LINKS);
        if(acl==null) throw new IOException("Private archive permissions cannot be verified");
        boolean ownerAllowed=false;
        for(var ace:acl.getAcl()){
            if(ace.type()!=AclEntryType.ALLOW||ace.permissions().isEmpty()) continue;
            if(!ace.principal().equals(owner)) throw new IOException("Archive permissions too broad");
            ownerAllowed=true;
        }
        if(!ownerAllowed) throw new IOException("Private archive ACL missing");
    }

    private static void confirmExisting(Path file,UserPrincipal owner,byte[] expected) throws IOException {
        if(!Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS)) throw new IOException("Existing archive is not a regular file");
        privateOwner(file,owner);
        try(var in=FileChannel.open(file,StandardOpenOption.READ,LinkOption.NOFOLLOW_LINKS)){
            if(in.size()!=expected.length) throw new FileAlreadyExistsException("Different original already archived");
            var buf=ByteBuffer.allocate(expected.length);
            while(buf.hasRemaining()&&in.read(buf)!=-1) { }
            if(buf.hasRemaining()||!MessageDigest.isEqual(buf.array(),expected)) {
                throw new FileAlreadyExistsException("Different original already archived");
            }
        }
    }
}