package com.harness.studyplanner.dto;

import jakarta.validation.constraints.*;

public record TopicRequest(
        @NotBlank(message = "Tên chủ đề không được để trống")
        @Size(max = 100, message = "Tên chủ đề tối đa 100 ký tự")
        String name,
        @Min(value = 15, message = "Thời lượng tối thiểu 15 phút")
        @Max(value = 600, message = "Thời lượng tối đa 600 phút")
        int estimatedMinutes
) {
}
