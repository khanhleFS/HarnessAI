package com.harness.studyplanner.dto;

import com.harness.studyplanner.domain.StudyTask;
import jakarta.validation.constraints.NotNull;

public record TaskStatusRequest(@NotNull StudyTask.TaskStatus status) {
}
