package com.harness.studyplanner.dto;

import jakarta.validation.constraints.*;

public record ChatRequest(
        @NotBlank(message = "Tin nhắn không được để trống")
        @Size(max = 2000, message = "Tin nhắn tối đa 2000 ký tự")
        String message
) {
    public ChatRequest {
        message = message == null ? null : message.strip();
    }
}
