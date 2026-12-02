package com.harness.studyplanner.dto;

public record TraceStep(String agent, String action, String status, long durationMs) {
}
