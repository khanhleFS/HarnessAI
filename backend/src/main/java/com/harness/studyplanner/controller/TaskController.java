package com.harness.studyplanner.controller;

import com.harness.studyplanner.domain.AppState;
import com.harness.studyplanner.domain.StudyTask;
import com.harness.studyplanner.domain.Subject;
import com.harness.studyplanner.domain.Topic;
import com.harness.studyplanner.dto.TaskStatusRequest;
import com.harness.studyplanner.service.AppStateService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.util.List;

@RestController
@RequestMapping("/api")
@RequiredArgsConstructor
public class TaskController {
    private final AppStateService stateService;

    @PatchMapping("/tasks/{id}/status")
    public AppState updateTaskStatus(@PathVariable String id, @Valid @RequestBody TaskStatusRequest request) {
        return stateService.mutate(state -> {
            StudyTask target = state.tasks().stream().filter(task -> task.id().equals(id)).findFirst()
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Không tìm thấy phiên học"));
            List<StudyTask> tasks = state.tasks().stream().map(task -> task.id().equals(id)
                    ? new StudyTask(task.id(), task.subjectId(), task.topicId(), task.title(), task.date(), task.startTime(),
                            task.endTime(), task.durationMinutes(), task.type(), request.status(), task.priority(), task.generatedAt())
                    : task).toList();
            List<Subject> subjects = updateSubjectProgress(state.subjects(), target, request.status());
            return new AppState(state.schemaVersion(), state.profile(), subjects, tasks, state.chatMessages(), state.revision());
        });
    }

    private List<Subject> updateSubjectProgress(List<Subject> subjects, StudyTask task, StudyTask.TaskStatus status) {
        if (status != StudyTask.TaskStatus.DONE) return subjects;
        return subjects.stream().map(subject -> {
            if (!subject.id().equals(task.subjectId())) return subject;
            List<Topic> topics = subject.topics().stream().map(topic -> {
                if (!topic.id().equals(task.topicId())) return topic;
                int gain = task.type() == StudyTask.TaskType.REVIEW ? 5 : 10;
                int mastery = Math.min(100, topic.mastery() + gain);
                boolean completed = topic.completed() || mastery >= 85;
                return new Topic(topic.id(), topic.name(), topic.estimatedMinutes(), completed, mastery,
                        LocalDate.now(), completed ? LocalDate.now().plusDays(7) : LocalDate.now().plusDays(2));
            }).toList();
            return new Subject(subject.id(), subject.name(), subject.color(), subject.difficulty(), subject.priority(),
                    subject.targetHours(), subject.deadline(), subject.examDate(), topics);
        }).toList();
    }
}
