package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Independent server reconstruction of the Chrome session rules.
 * The URL uses the configured installation origin. No rule or origin comes from the receipt. */
final class AmvpChromeFocusRules {
    private AmvpChromeFocusRules() {}
    private record Site(String host, boolean subdomains, boolean block, String timing) {
        int labels() { return host.split("\\.").length; }
        boolean focus() { return block && "FOCUS".equals(timing); }
    }

    static String digest(JsonNode snapshot, JsonNode frozen, MemberAuth.Identity owner, String origin) {
        return hash(AdditionalConfigContract.canonical(rules(snapshot,frozen,owner,origin)));
    }

    static com.fasterxml.jackson.databind.node.ArrayNode rules(JsonNode snapshot,JsonNode frozen,
                                                              MemberAuth.Identity owner,String origin) {
        check(origin != null && origin.matches("chrome-extension://[a-p]{32}"), 503, "CAPABILITY_NOT_VERIFIED");
        JsonNode ref = frozen.path("focus_ref");
        String format = snapshot.path("format_version").asText();
        boolean legacy = "1.1".equals(format);
        boolean mixed = "1.3".equals(format);
        check((legacy || mixed || "1.2".equals(format)) && format.equals(ref.path("snapshot_format").asText())
                && (legacy ? snapshot.path("site_match_strategy").isMissingNode() || snapshot.path("site_match_strategy").isNull()
                           : "MOST_SPECIFIC_HOST".equals(snapshot.path("site_match_strategy").asText()))
                && snapshot.path("policy_snapshot_id").equals(ref.path("snapshot_id"))
                && owner.executor().equals(snapshot.path("executor_id").textValue())
                && Long.toString(owner.user()).equals(snapshot.path("owner_user_id").textValue())
                && frozen.path("attachment").isNull() && snapshot.path("sites").isArray(), 409, "SOURCE_CONFLICT");
        for (String feature : List.of("keywords", "adult_domains", "image_blur", "usage_tracking")) {
            JsonNode enabled = snapshot.path("content_policy").path(feature).path("enabled");
            check(enabled.isBoolean() && !enabled.booleanValue(), 409, "SOURCE_CONFLICT");
        }
        var sites = new ArrayList<Site>();
        var hosts = new HashSet<String>();
        for (JsonNode site : snapshot.path("sites")) {
            String host = site.path("canonical_host").asText();
            String policy = site.path("access_policy").asText();
            String timing = site.path("block_timing").asText("");
            boolean block = "BLOCK".equals(policy);
            check(host.equals(MemberSites.host(host)) && hosts.add(host) && site.path("include_subdomains").isBoolean()
                    && (mixed && block ? Set.of("FOCUS","ALWAYS").contains(timing) : !site.has("block_timing"))
                    && Set.of("BLOCK", "ALLOW", "RECORD").contains(policy)
                    && site.path("feature_policies").isArray(), 409, "SOURCE_CONFLICT");
            for (JsonNode feature : site.path("feature_policies")) {
                check(feature.path("enabled").isBoolean() && !feature.path("enabled").booleanValue(), 409, "SOURCE_CONFLICT");
            }
            sites.add(new Site(host, site.path("include_subdomains").booleanValue(), block, timing));
        }
        if(mixed){
            check(sites.stream().anyMatch(site->"ALWAYS".equals(site.timing)),409,"SOURCE_CONFLICT");
            return partitionedRules(sites,origin,ref.path("session_id").asText());
        }
        if (!legacy) sites.sort(Comparator.comparingInt(Site::labels).reversed().thenComparing(Site::host));
        var rules = JsonNodeFactory.instance.arrayNode();
        for (Site site : sites) {
            boolean belowBlock = sites.stream().anyMatch(parent -> parent.block && parent.subdomains
                    && site.host.endsWith("." + parent.host));
            if (!site.block && (legacy || !belowBlock)) continue;
            int id = 100000 + rules.size();
            var rule = rules.addObject().put("id", id).put("priority", legacy ? 100 : 100 + site.labels());
            var action = rule.putObject("action").put("type", site.block ? "redirect" : "allow");
            if (site.block) action.putObject("redirect").put("url", origin + "/blocked/blocked.html?host="
                    + site.host + "&session=" + ref.path("session_id").asText());
            String regex = "^https?://([^/@]*@)?" + (site.subdomains ? "([a-z0-9-]+\\.)*" : "")
                    + site.host.replace(".", "\\.") + "\\.?(:[0-9]+)?([/?#]|$)";
            rule.putObject("condition").put("regexFilter", regex).put("isUrlFilterCaseSensitive", false)
                    .putArray("resourceTypes").add("main_frame");
        }
        return rules;
    }

    private static com.fasterxml.jackson.databind.node.ArrayNode partitionedRules(List<Site> sites,String origin,String session) {
        var rules=JsonNodeFactory.instance.arrayNode();
        for(var site:sites){
            if(site.focus())partition(rules,sites,site.host,site,site.subdomains,false,origin,session);
            if(!site.subdomains){
                var parent=sites.stream().filter(p->p.subdomains&&site.host.endsWith("."+p.host))
                    .max(Comparator.comparingInt(p->p.host.length()));
                if(parent.isPresent()&&parent.get().focus())
                    partition(rules,sites,site.host,parent.get(),true,true,origin,session);
            }
        }
        return rules;
    }

    private static void partition(com.fasterxml.jackson.databind.node.ArrayNode rules,List<Site> sites,
                                  String region,Site target,boolean subdomains,boolean strict,
                                  String origin,String session) {
        int id=100000+rules.size();
        var rule=rules.addObject().put("id",id).put("priority",100+target.labels());
        rule.putObject("action").put("type","redirect").putObject("redirect").put("url",
            origin+"/blocked/blocked.html?host="+target.host+"&session="+session);
        String prefix=strict?"([a-z0-9-]+\\.)+":subdomains?"([a-z0-9-]+\\.)*":"";
        var condition=rule.putObject("condition").put("regexFilter","^https?://([^/@]*@)?"+prefix+
            region.replace(".","\\.")+"\\.?(:[0-9]+)?([/?#]|$)").put("isUrlFilterCaseSensitive",false);
        condition.putArray("resourceTypes").add("main_frame");
        if(subdomains){
            var excluded=sites.stream().map(Site::host).filter(host->host.endsWith("."+region)).sorted().toList();
            if(!excluded.isEmpty())excluded.forEach(condition.putArray("excludedRequestDomains")::add);
        }
    }
}
