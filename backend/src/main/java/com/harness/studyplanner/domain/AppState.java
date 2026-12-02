package com.harness.studyplanner.domain;

import java.util.ArrayList;
import java.util.List;

public record AppState(
        int schemaVersion,
        Profile profile,
        List<Subject> subjects,
        List<StudyTask> tasks,
        List<ChatMessage> chatMessages,
        long revision
) {
    public AppState {
        subjects = subjects == null ? new ArrayList<>() : new ArrayList<>(subjects);
        tasks = tasks == null ? new ArrayList<>() : new ArrayList<>(tasks);
        chatMessages = chatMessages == null ? new ArrayList<>() : new ArrayList<>(chatMessages);
    }

    public AppState withRevision(long newRevision) {
        return new AppState(schemaVersion, profile, subjects, tasks, chatMessages, newRevision);
    }

    public static AppState empty(Profile profile) {
        return new AppState(1, profile, List.of(), List.of(), List.of(), 0);
    }
}
