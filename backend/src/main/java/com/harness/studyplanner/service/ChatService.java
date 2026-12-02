package com.harness.studyplanner.service;

import com.harness.studyplanner.dto.ChatRequest;
import com.harness.studyplanner.dto.ChatResponse;

public interface ChatService {
    ChatResponse chat(ChatRequest request);
}
