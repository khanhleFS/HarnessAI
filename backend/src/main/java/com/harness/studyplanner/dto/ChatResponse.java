package com.harness.studyplanner.dto;

import com.harness.studyplanner.domain.AppState;
import com.harness.studyplanner.domain.ChatMessage;

public record ChatResponse(ChatMessage message, AppState state, String mode) {
}
