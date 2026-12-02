package com.harness.studyplanner.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.harness.studyplanner.dto.ApiError;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

@Component
public class RateLimitFilter extends OncePerRequestFilter {
    private final SecurityProperties properties;
    private final ObjectMapper objectMapper;
    private final Map<String, Window> windows = new ConcurrentHashMap<>();

    public RateLimitFilter(SecurityProperties properties, ObjectMapper objectMapper) {
        this.properties = properties;
        this.objectMapper = objectMapper;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
            throws ServletException, IOException {
        if (!"/api/chat".equals(request.getRequestURI())) {
            filterChain.doFilter(request, response);
            return;
        }
        long now = System.currentTimeMillis();
        String key = clientKey(request);
        Window window = windows.compute(key, (ignored, current) -> {
            if (current == null || now - current.start() >= 60_000) return new Window(now, 1);
            return new Window(current.start(), current.count() + 1);
        });
        if (window.count() > properties.getRateLimitPerMinute()) {
            long retryAfter = Math.max(1, (60_000 - (now - window.start())) / 1000);
            response.setStatus(429);
            response.setHeader("Retry-After", String.valueOf(retryAfter));
            response.setContentType(MediaType.APPLICATION_JSON_VALUE);
            objectMapper.writeValue(response.getWriter(), new ApiError(Instant.now(), 429, "Too Many Requests",
                    "Bạn đang gửi tin nhắn quá nhanh. Vui lòng thử lại sau " + retryAfter + " giây.",
                    request.getRequestURI(), List.of()));
            return;
        }
        windows.entrySet().removeIf(entry -> now - entry.getValue().start() >= 120_000);
        filterChain.doFilter(request, response);
    }

    private String clientKey(HttpServletRequest request) {
        String forwarded = request.getHeader("X-Forwarded-For");
        return forwarded == null ? request.getRemoteAddr() : forwarded.split(",")[0].trim();
    }

    private record Window(long start, int count) {
    }
}
