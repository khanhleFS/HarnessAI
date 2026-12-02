package com.harness.studyplanner.domain;

import jakarta.validation.constraints.*;
import java.time.LocalDate;

public record Topic(
        String id,
        @NotBlank(message = "Tên chủ đề không được để trống")
        @Size(max = 100, message = "Tên chủ đề tối đa 100 ký tự")
        String name,
        @Min(value = 15, message = "Thời lượng tối thiểu 15 phút")
        @Max(value = 600, message = "Thời lượng tối đa 600 phút")
        int estimatedMinutes,
        boolean completed,
        @Min(value = 0, message = "Mức độ thành thạo tối thiểu 0") @Max(value = 100, message = "Mức độ thành thạo tối đa 100")
        int mastery,
        LocalDate lastReviewed,
        LocalDate nextReview
) {
}
