package com.harness.studyplanner.dto;

public record PlanMetrics(
        int taskCount,
        double totalHours,
        int subjectCount,
        int reviewCount,
        LocalDay busiestDay
) {
    public record LocalDay(String date, String label, int taskCount, double hours) {
    }
}
