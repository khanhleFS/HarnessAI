package com.harness.studyplanner.domain;

import jakarta.validation.constraints.*;
import java.time.LocalDate;
import java.util.List;

public record Subject(
        String id,
        @NotBlank(message = "Tên môn học không được để trống")
        @Size(max = 80, message = "Tên môn học tối đa 80 ký tự")
        String name,
        @Pattern(regexp = "^#[0-9A-Fa-f]{6}$", message = "Màu phải có định dạng #RRGGBB")
        String color,
        @Min(value = 1, message = "Độ khó tối thiểu 1") @Max(value = 5, message = "Độ khó tối đa 5")
        int difficulty,
        @Min(value = 1, message = "Ưu tiên tối thiểu 1") @Max(value = 5, message = "Ưu tiên tối đa 5")
        int priority,
        @DecimalMin(value = "0.5", message = "Mục tiêu tối thiểu 0,5 giờ") @DecimalMax(value = "300.0", message = "Mục tiêu tối đa 300 giờ")
        double targetHours,
        LocalDate deadline,
        LocalDate examDate,
        @NotNull List<Topic> topics
) {
    public Subject {
        topics = topics == null ? List.of() : List.copyOf(topics);
    }
}
