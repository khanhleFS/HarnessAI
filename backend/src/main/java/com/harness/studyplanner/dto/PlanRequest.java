package com.harness.studyplanner.dto;

import jakarta.validation.constraints.*;
import java.time.LocalDate;

public record PlanRequest(
        LocalDate startDate,
        @Min(value = 1, message = "Kế hoạch tối thiểu 1 ngày")
        @Max(value = 60, message = "Kế hoạch tối đa 60 ngày")
        Integer days,
        @Pattern(regexp = "^(BALANCED|EXAM|STEADY)$", message = "Chế độ học không hợp lệ")
        String focusMode
) {
    public PlanRequest {
        if (days == null) days = 14;
    }
}
