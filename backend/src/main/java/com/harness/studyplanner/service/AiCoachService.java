package com.harness.studyplanner.service;

import com.harness.studyplanner.domain.AppState;
import com.harness.studyplanner.domain.ChatMessage;

public interface AiCoachService {
    AiReply reply(String userMessage, AppState state);

    record AiReply(String content, ChatMessage.Source source, String mode) {
    }
}
