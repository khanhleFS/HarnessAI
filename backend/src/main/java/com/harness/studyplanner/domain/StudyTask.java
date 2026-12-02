package com.harness.studyplanner.domain;

import com.fasterxml.jackson.annotation.JsonFormat;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;

public record StudyTask(
        String id,
        String subjectId,
        String topicId,
        String title,
        LocalDate date,
        @JsonFormat(pattern = "HH:mm") LocalTime startTime,
        @JsonFormat(pattern = "HH:mm") LocalTime endTime,
        int durationMinutes,
        TaskType type,
        TaskStatus status,
        int priority,
        LocalDateTime generatedAt
) {
    public enum TaskType { LEARN, PRACTICE, REVIEW, EXAM }
    public enum TaskStatus { PLANNED, DONE, SKIPPED }
}
