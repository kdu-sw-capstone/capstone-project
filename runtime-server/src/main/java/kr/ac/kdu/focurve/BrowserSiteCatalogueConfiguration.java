package kr.ac.kdu.focurve;

import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.sql.init.dependency.DependsOnDatabaseInitialization;
import org.springframework.context.annotation.*;

@Configuration(proxyBeanMethods=false)
@Profile("member-runtime | local-integration")
@ConditionalOnProperty(prefix="focurve.site-catalogue",name="enabled",havingValue="true")
class BrowserSiteCatalogueConfiguration {
    @Bean @DependsOnDatabaseInitialization
    BrowserSiteCatalogue browserSiteCatalogue(MemberAuth auth,MemberExecution execution,MemberSites sites,DataSource source,
            @Value("${focurve.site-catalogue.extension-origin}") String extensionOrigin,
            @Value("${focurve.site-catalogue.migrate:false}") boolean migrate) {
        var catalogue=new BrowserSiteCatalogue(new BrowserSiteBinding(auth,execution,sites,extensionOrigin));
        if(migrate)Flyway.configure().dataSource(source).locations("classpath:db/site-catalogue").table("flyway_site_catalogue_history")
            .baselineOnMigrate(true).baselineVersion("0").cleanDisabled(true).load().migrate();
        auth.db.queryForList("SELECT configuration_id,revision,source_sha256,expires_ms FROM browser_site_catalogues WHERE 1=0");
        return catalogue;
    }
}
