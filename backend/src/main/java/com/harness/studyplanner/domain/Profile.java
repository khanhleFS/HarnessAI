package com.harness.studyplanner.domain;

import jakarta.validation.constraints.*;
import java.time.LocalDate;
import java.util.List;

public record Profile(
        @NotBlank(message = "Tên không được để trống")
        @Size(max = 60, message = "Tên tối đa 60 ký tự")
        String name,
        @Size(max = 80, message = "Trình độ tối đa 80 ký tự")
        String educationLevel,
        @DecimalMin(value = "1.0", message = "Mục tiêu tuần tối thiểu 1 giờ")
        @DecimalMax(value = "60.0", message = "Mục tiêu tuần tối đa 60 giờ")
        double weeklyGoalHours,
        @DecimalMin(value = "0.5", message = "Giới hạn mỗi ngày tối thiểu 0,5 giờ")
        @DecimalMax(value = "8.0", message = "Giới hạn mỗi ngày tối đa 8 giờ")
        double dailyMaxHours,
        @Min(value = 15, message = "Phiên học tối thiểu 15 phút")
        @Max(value = 120, message = "Phiên học tối đa 120 phút")
        int sessionMinutes,
        @Min(value = 5, message = "Nghỉ giữa phiên tối thiểu 5 phút")
        @Max(value = 30, message = "Nghỉ giữa phiên tối đa 30 phút")
        int breakMinutes,
        @NotNull(message = "Cần chọn ít nhất một ngày học")
        @Size(min = 1, max = 7, message = "Chọn từ 1 đến 7 ngày học")
        List<@Min(value = 1, message = "Ngày học phải từ 1 đến 7") @Max(value = 7, message = "Ngày học phải từ 1 đến 7") Integer> studyDays,
        @Pattern(regexp = "^([01]\\d|2[0-3]):[0-5]\\d$", message = "Giờ bắt đầu không hợp lệ")
        String preferredStart,
        @Pattern(regexp = "^([01]\\d|2[0-3]):[0-5]\\d$", message = "Giờ kết thúc không hợp lệ")
        String preferredEnd,
        @Pattern(regexp = "^(BALANCED|EXAM|STEADY)$", message = "Chế độ học không hợp lệ")
        String focusMode,
        boolean aiEnabled,
        LocalDate examDate
) {
    public Profile {
        studyDays = studyDays == null ? List.of() : List.copyOf(studyDays.stream().distinct().sorted().toList());
    }
}
