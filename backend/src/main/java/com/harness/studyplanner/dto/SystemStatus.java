package com.harness.studyplanner.dto;

public record SystemStatus(
        String application,
        String version,
        String aiProvider,
        String aiModel,
        boolean aiConfigured,
        String database,
        String planningHorizon
) {
}
