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

@Component
public class RequestBodyLimitFilter extends OncePerRequestFilter {
    private static final long MAX_BODY_BYTES = 1_048_576;
    private final ObjectMapper objectMapper;

    public RequestBodyLimitFilter(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
            throws ServletException, IOException {
        long contentLength = request.getContentLengthLong();
        if (contentLength > MAX_BODY_BYTES) {
            response.setStatus(413);
            response.setContentType(MediaType.APPLICATION_JSON_VALUE);
            objectMapper.writeValue(response.getWriter(), new ApiError(Instant.now(), 413, "Payload Too Large",
                    "Dung lượng yêu cầu vượt quá 1 MB", request.getRequestURI(), List.of()));
            return;
        }
        filterChain.doFilter(request, response);
    }
}
