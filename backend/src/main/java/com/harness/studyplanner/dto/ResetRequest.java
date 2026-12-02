package com.harness.studyplanner.dto;

import jakarta.validation.constraints.AssertTrue;

public record ResetRequest(@AssertTrue(message = "Cần xác nhận đặt lại dữ liệu") boolean confirmed) {
}
