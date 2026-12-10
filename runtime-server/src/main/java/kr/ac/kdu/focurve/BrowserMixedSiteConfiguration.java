package kr.ac.kdu.focurve;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.*;

/** Only the ordinary authenticated browser route supports the mixed v1.3 snapshot. */
@Configuration(proxyBeanMethods=false)
@Profile("member-runtime | local-integration")
@ConditionalOnProperty(prefix="focurve.browser-mixed-sites",name="enabled",havingValue="true")
class BrowserMixedSiteConfiguration {
    record Mode(String focusInstance,String observationInstance) {}

    @Bean Mode browserMixedSites(BrowserFocusTicketIssuer tickets,BrowserSiteCatalogue catalogue,SessionlessVisits visits){
        var mode=new Mode(tickets.instance(),MemberAuth.id());
        visits.mixed=mode;
        tickets.mixedSites=true;
        return mode;
    }
}
