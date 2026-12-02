package com.harness.studyplanner.dto;

import jakarta.validation.constraints.*;
import java.time.LocalDate;

public record TopicProgressRequest(
        boolean completed,
        @Min(value = 0, message = "Mức độ thành thạo từ 0 đến 100")
        @Max(value = 100, message = "Mức độ thành thạo từ 0 đến 100")
        int mastery,
        LocalDate lastReviewed
) {
}
