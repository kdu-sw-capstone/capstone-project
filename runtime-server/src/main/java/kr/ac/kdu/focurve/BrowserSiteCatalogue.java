package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.servlet.http.HttpServletRequest;
import java.net.URI;
import java.util.Map;
import static kr.ac.kdu.focurve.MemberAuth.*;

final class BrowserSiteCatalogue {
    private final BrowserSiteBinding binding;
    private final String instance=id();
    BrowserSiteCatalogue(BrowserSiteBinding binding){this.binding=binding;}

    ObjectNode current(HttpServletRequest request,Identity i,String ex,JsonNode body){
        check(body.isObject() && body.isEmpty(),422,"INVALID_SITE_CATALOGUE_REQUEST");
        var credentials=binding.authenticate(request,i,ex);
        var auth=binding.auth;
        var activeFamilies=auth.db.queryForList("""
            SELECT family_id FROM extension_tokens WHERE user_id=? AND executor_id=? AND auth_version=?
            AND revoked_at IS NULL AND expires_at>CURRENT_TIMESTAMP(3) FOR UPDATE
            """,String.class,i.user(),ex,credentials.generation());
        check(!activeFamilies.isEmpty() && activeFamilies.stream().allMatch(credentials.family()::equals),409,"SITE_CATALOGUE_AMBIGUOUS_INSTALLATION");
        var source=binding.policies(i);
        var row=auth.one("SELECT * FROM browser_site_catalogues WHERE owner_id=? AND executor_id=? FOR UPDATE",i.user(),ex);
        long now=System.currentTimeMillis(),issued=now,expires=Math.min(now+60_000,credentials.expiresMs());
        check(expires>issued,401,"UNAUTHENTICATED");
        String configuration;long revision;
        if(row==null) {
            configuration=id();revision=1;
            auth.db.update("""
                INSERT INTO browser_site_catalogues(owner_id,executor_id,auth_version,family_id,configuration_id,revision,source_sha256,server_instance,issued_ms,expires_ms)
                VALUES(?,?,?,?,?,?,?,?,?,?)
                """,i.user(),ex,credentials.generation(),credentials.family(),configuration,revision,source.hash(),instance,issued,expires);
        }else{
            boolean sameBinding=credentials.generation()==number(row,"auth_version") && credentials.family().equals(row.get("family_id"));
            configuration=sameBinding?row.get("configuration_id").toString():id();
            boolean unchanged=sameBinding && source.hash().equals(row.get("source_sha256"));
            revision=sameBinding?(unchanged?number(row,"revision"):Math.addExact(number(row,"revision"),1L)):1;
            check(revision>0 && revision<=9007199254740991L,409,"SITE_CATALOGUE_REVISION_EXHAUSTED");
            if(unchanged && instance.equals(row.get("server_instance")) && number(row,"issued_ms")<=now &&
                    number(row,"expires_ms")>now+35_000 && number(row,"expires_ms")<=credentials.expiresMs()){
                issued=number(row,"issued_ms");expires=number(row,"expires_ms");
            }else{
                auth.db.update("""
                    UPDATE browser_site_catalogues SET auth_version=?,family_id=?,configuration_id=?,revision=?,source_sha256=?,
                    server_instance=?,issued_ms=?,expires_ms=? WHERE owner_id=? AND executor_id=?
                    """,credentials.generation(),credentials.family(),configuration,revision,source.hash(),instance,issued,expires,i.user(),ex);
            }
        }
        String owner="MEMBER:"+i.user();
        var policy=auth.obj("owner",owner,"executor",ex,"id",configuration,"revision",revision,"sites",source.registered());
        return auth.obj("purpose","SITE_ALWAYS","owner_key",owner,"executor_id",ex,"installation_id",ex,"extension_id",URI.create(binding.extensionOrigin).getHost(),
            "web_origin",auth.origin,"server_url",auth.origin+"/api/v1","configuration_id",configuration,"revision",revision,
            "catalog_complete",true,"sites",source.registered(),"policy_sha256",BrowserFocusCanonical.digest(policy),
            "server_instance",instance,"issued_at_ms",issued,"expires_at_ms",expires);
    }
    private static long number(Map<String,Object> row,String key){return ((Number)row.get(key)).longValue();}
}
