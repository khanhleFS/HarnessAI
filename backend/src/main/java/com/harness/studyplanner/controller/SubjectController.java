package com.harness.studyplanner.controller;

import com.harness.studyplanner.domain.AppState;
import com.harness.studyplanner.domain.StudyTask;
import com.harness.studyplanner.domain.Subject;
import com.harness.studyplanner.dto.SubjectRequest;
import com.harness.studyplanner.service.AppStateService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api")
@RequiredArgsConstructor
public class SubjectController {
    private final AppStateService stateService;

    @PostMapping("/subjects")
    public AppState addSubject(@Valid @RequestBody SubjectRequest request) {
        return stateService.mutate(state -> {
            Subject subject = new Subject(UUID.randomUUID().toString(), request.name(), request.color(), request.difficulty(),
                    request.priority(), request.targetHours(), request.deadline(), request.examDate(), List.of());
            List<Subject> subjects = new ArrayList<>(state.subjects());
            subjects.add(subject);
            return new AppState(state.schemaVersion(), state.profile(), subjects, state.tasks(), state.chatMessages(), state.revision());
        });
    }

    @PutMapping("/subjects/{id}")
    public AppState updateSubject(@PathVariable String id, @Valid @RequestBody SubjectRequest request) {
        return stateService.mutate(state -> {
            List<Subject> subjects = state.subjects().stream().map(subject -> {
                if (!subject.id().equals(id)) return subject;
                return new Subject(subject.id(), request.name(), request.color(), request.difficulty(), request.priority(),
                        request.targetHours(), request.deadline(), request.examDate(), subject.topics());
            }).toList();
            if (subjects.stream().noneMatch(subject -> subject.id().equals(id))) {
                throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Không tìm thấy môn học");
            }
            return new AppState(state.schemaVersion(), state.profile(), subjects, state.tasks(), state.chatMessages(), state.revision());
        });
    }

    @DeleteMapping("/subjects/{id}")
    public AppState deleteSubject(@PathVariable String id) {
        return stateService.mutate(state -> {
            List<Subject> subjects = state.subjects().stream().filter(subject -> !subject.id().equals(id)).toList();
            if (subjects.size() == state.subjects().size()) {
                throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Không tìm thấy môn học");
            }
            List<StudyTask> tasks = state.tasks().stream().filter(task -> !task.subjectId().equals(id)).toList();
            return new AppState(state.schemaVersion(), state.profile(), subjects, tasks, state.chatMessages(), state.revision());
        });
    }
}
