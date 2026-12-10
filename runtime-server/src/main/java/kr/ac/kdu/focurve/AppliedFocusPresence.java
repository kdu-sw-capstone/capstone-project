package kr.ac.kdu.focurve;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/** Server-clock presence of a normally authenticated Chrome, observed only while its account has a focus lock. */
@Configuration(proxyBeanMethods=false)
@Profile("member-runtime | local-integration")
class AppliedFocusPresence implements HandlerInterceptor, WebMvcConfigurer {
    private final MemberAuth auth;
    private final TransactionTemplate tx;
    AppliedFocusPresence(MemberAuth auth, PlatformTransactionManager manager) {
        this.auth=auth;
        this.tx=new TransactionTemplate(manager);
    }

    @Override public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(this).addPathPatterns("/api/v1/auth/me");
    }

    @Override public void afterCompletion(HttpServletRequest request, HttpServletResponse response, Object handler, Exception exception) {
        if (exception!=null || response.getStatus()!=200 || !"GET".equals(request.getMethod())
                || request.getHeader("Authorization")==null) return;
        try {
            tx.executeWithoutResult(status -> {
                var actor=auth.identity(request,false);
                auth.db.update("""
                    INSERT INTO focus_executor_presence(executor_id,user_id,observed_at)
                    SELECT ?,user_id,CURRENT_TIMESTAMP(3) FROM active_execution_locks WHERE user_id=?
                    ON DUPLICATE KEY UPDATE observed_at=CURRENT_TIMESTAMP(3)
                    """,actor.executor(),actor.user());
            });
        } catch (MemberAuth.Failure rejected) {
            // A returning retired executor receives only its original cleanup scope.
        } catch (org.springframework.dao.DataAccessException unavailable) {
            System.err.println("FOCUS_PRESENCE_UNAVAILABLE");
        }
    }
}
