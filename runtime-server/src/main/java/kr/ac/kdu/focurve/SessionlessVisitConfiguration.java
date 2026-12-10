package kr.ac.kdu.focurve;

import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.sql.init.dependency.DependsOnDatabaseInitialization;
import org.springframework.context.annotation.*;

@Configuration(proxyBeanMethods=false)
@Profile("member-runtime | local-integration")
@ConditionalOnProperty(prefix="focurve.sessionless-visits",name="enabled",havingValue="true")
class SessionlessVisitConfiguration {
    @Bean @DependsOnDatabaseInitialization
    SessionlessVisits sessionlessVisits(MemberAuth auth,MemberExecution execution,MemberSites sites,DataSource source,
            @Value("${focurve.sessionless-visits.extension-origin}") String extensionOrigin,
            @Value("${focurve.sessionless-visits.migrate:false}") boolean migrate) {
        var store=new SessionlessVisits(auth,execution,sites,extensionOrigin);
        if(migrate)Flyway.configure().dataSource(source).locations("classpath:db/sessionless-visits").table("flyway_sessionless_history")
            .baselineOnMigrate(true).baselineVersion("0").cleanDisabled(true).load().migrate();
        auth.db.queryForList("SELECT fence,owner_id,family_id,sites_sha256 FROM sessionless_observation_scopes WHERE 1=0");
        auth.db.queryForList("SELECT event_id,owner_id,auth_version,navigation_id,document_id,foreground_document_id,policy_view FROM sessionless_visits WHERE 1=0");
        return store;
    }
}
