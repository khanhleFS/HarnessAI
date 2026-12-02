package com.harness.studyplanner.domain;

import java.time.LocalDateTime;

public record ChatMessage(
        String id,
        Role role,
        String content,
        Source source,
        LocalDateTime createdAt
) {
    public enum Role { USER, ASSISTANT }
    public enum Source { LOCAL, OPENAI, OLLAMA }
}
