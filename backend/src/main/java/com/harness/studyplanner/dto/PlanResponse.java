package com.harness.studyplanner.dto;

import com.harness.studyplanner.domain.AppState;

import java.util.List;

public record PlanResponse(AppState state, List<TraceStep> trace, List<PlanningInsight> insights, PlanMetrics metrics) {
}
