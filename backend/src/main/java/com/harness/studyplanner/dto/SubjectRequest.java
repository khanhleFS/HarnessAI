package com.harness.studyplanner.dto;

import jakarta.validation.constraints.*;
import java.time.LocalDate;

public record SubjectRequest(
        @NotBlank(message = "Tên môn học không được để trống")
        @Size(max = 80, message = "Tên môn học tối đa 80 ký tự")
        String name,
        @Pattern(regexp = "^#[0-9A-Fa-f]{6}$", message = "Màu không hợp lệ")
        String color,
        @Min(value = 1, message = "Độ khó từ 1 đến 5") @Max(value = 5, message = "Độ khó từ 1 đến 5")
        int difficulty,
        @Min(value = 1, message = "Mức ưu tiên từ 1 đến 5") @Max(value = 5, message = "Mức ưu tiên từ 1 đến 5")
        int priority,
        @DecimalMin(value = "0.5", message = "Mục tiêu tối thiểu 0,5 giờ") @DecimalMax(value = "300.0", message = "Mục tiêu tối đa 300 giờ")
        double targetHours,
        LocalDate deadline,
        LocalDate examDate
) {
}
