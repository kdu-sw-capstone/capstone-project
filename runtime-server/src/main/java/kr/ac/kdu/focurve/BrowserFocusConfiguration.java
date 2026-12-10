package kr.ac.kdu.focurve;

import java.net.URI;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.sql.init.dependency.DependsOnDatabaseInitialization;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Configuration(proxyBeanMethods=false)
@Profile("member-runtime | local-integration")
@ConditionalOnProperty(prefix="focurve.browser-focus",name="enabled",havingValue="true")
class BrowserFocusConfiguration {
    @Bean
    @DependsOnDatabaseInitialization
    BrowserFocusTicketIssuer browserFocusTicketIssuer(MemberExecution execution,PlatformTransactionManager manager,
            DataSource source,@Value("${focurve.browser-focus.extension-origin}") String extensionOrigin,
            @Value("${focurve.browser-focus.migrate:false}") boolean migrate,
            @Value("${focurve.browser-focus.coordinated-start.enabled:false}") boolean coordinatedStart,
            @Value("${focurve.additional.focus-preparations.enabled:false}") boolean stagedStart,
            @Value("${focurve.browser-focus.coordinated-start.required:false}") boolean requireCoordinated,
            org.springframework.beans.factory.ObjectProvider<AmvpCadenceControl> controls) {
        URI origin=URI.create(execution.a.origin);
        if(!"https".equals(origin.getScheme()) || origin.getHost()==null || origin.getRawUserInfo()!=null ||
                !origin.getRawPath().isEmpty() || origin.getQuery()!=null || origin.getFragment()!=null) {
            throw new IllegalArgumentException("FOCUS_HTTPS_ORIGIN_REQUIRED");
        }
        var tx=new TransactionTemplate(manager);
        var issuer=new BrowserFocusTicketIssuer(execution,new BrowserFocusApplyVerifier(execution.a,tx),tx,extensionOrigin);
        if(requireCoordinated&&!coordinatedStart)throw new IllegalArgumentException("FOCUS_COORDINATED_START_NOT_CONFIGURED");
        issuer.requireCoordinatedWebStart=requireCoordinated;
        if(coordinatedStart)issuer.firstFocusCommand=new MemberExecution.FirstFocusCommand(){
            @Override public boolean supportsMixedSnapshot(){return stagedStart;}
            @Override public void issue(MemberAuth.Identity principal,com.fasterxml.jackson.databind.node.ObjectNode session,
                                        String operation){
                var control=controls.getIfAvailable();
                MemberAuth.check(control!=null,503,"CAPABILITY_NOT_VERIFIED");
                if(stagedStart)control.reserveFirstStart(principal,MemberIntervals.text(session,"session_id"));
                else issueFirst(execution.a,control,principal,session,operation,true);
            }
        };
        if(migrate) {
            // Optional schema has a separate history so enabling/disabling it never changes primary Flyway validation.
            Flyway.configure().dataSource(source).locations("classpath:db/browser-focus").table("flyway_browser_focus_history")
                .baselineOnMigrate(true).baselineVersion("0").cleanDisabled(true).load().migrate();
        }
        execution.a.db.queryForList("""
            SELECT nonce_hash,command_id,user_id,auth_version,family_id,server_instance,purpose,expires_at,used_at,
                   start_request_key,mode,nonce_cipher,original_id,consumed_original_sha256
            FROM browser_focus_apply_tickets WHERE 1=0
            """);
        return issuer;
    }

    // The install/owner/snapshot and only permitted initial state are checked by
    // the same control service that commits the immutable START/outbox row.
    static void issueFirst(MemberAuth auth,AmvpCadenceControl control,MemberAuth.Identity owner,
                          com.fasterxml.jackson.databind.node.ObjectNode session,String operation,boolean prepare){
        String sid=MemberIntervals.text(session,"session_id");
        var ready=prepare?control.prepareFirstStart(owner,sid):control.get(owner,sid);
        var context=ready.context();
        MemberAuth.check(ready.version()==1&&context.path("start_allowed").asBoolean()
            &&session.path("executor_id").equals(context.path("executor_id"))
            &&session.path("policy_snapshot_id").equals(ready.state().path("focus_ref").path("snapshot_id")),
            409,"FOCUS_COMMAND_NOT_CURRENT");
        var cmd=auth.obj("action","START","operation_id",operation,"focus_ref",ready.state().path("focus_ref"),
            "expected_version",1,"attachment_id",context.path("attachment_id"),
            "duration_minutes",session.path("duration_minutes"));
        var envelope=auth.obj("stream","FOCUS_CONTROL","schema_version","AMVP_FOCUS_CONTROL_1","request_id",MemberAuth.id(),
            "owner_binding_id",context.path("owner_binding_id"),"executor_id",context.path("executor_id"),
            "owner_epoch",context.path("owner_epoch"),"capability_receipt_id",context.path("capability_receipt_id"),
            "execute_before",context.path("execute_before"),"command",cmd);
        var result=control.command(owner,sid,envelope,"\"1\"",operation);
        MemberAuth.check(result.version()==2&&result.state().path("operation_id").asText().equals(operation)
            &&result.state().path("state").asText().equals("STARTING"),409,"FOCUS_COMMAND_NOT_CURRENT");
    }
}
