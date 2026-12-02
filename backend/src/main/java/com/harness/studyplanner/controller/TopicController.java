package com.harness.studyplanner.controller;

import com.harness.studyplanner.domain.AppState;
import com.harness.studyplanner.domain.Subject;
import com.harness.studyplanner.domain.Topic;
import com.harness.studyplanner.dto.TopicProgressRequest;
import com.harness.studyplanner.dto.TopicRequest;
import com.harness.studyplanner.service.AppStateService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api")
@RequiredArgsConstructor
public class TopicController {
    private final AppStateService stateService;

    @PostMapping("/subjects/{subjectId}/topics")
    public AppState addTopic(@PathVariable String subjectId, @Valid @RequestBody TopicRequest request) {
        return stateService.mutate(state -> {
            Topic topic = new Topic(UUID.randomUUID().toString(), request.name(), request.estimatedMinutes(), false, 0, null, null);
            List<Subject> subjects = state.subjects().stream().map(subject -> {
                if (!subject.id().equals(subjectId)) return subject;
                List<Topic> topics = new ArrayList<>(subject.topics());
                topics.add(topic);
                return new Subject(subject.id(), subject.name(), subject.color(), subject.difficulty(), subject.priority(),
                        subject.targetHours(), subject.deadline(), subject.examDate(), topics);
            }).toList();
            if (subjects.stream().noneMatch(subject -> subject.id().equals(subjectId))) {
                throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Không tìm thấy môn học");
            }
            return new AppState(state.schemaVersion(), state.profile(), subjects, state.tasks(), state.chatMessages(), state.revision());
        });
    }

    @PatchMapping("/topics/{topicId}/progress")
    public AppState updateTopicProgress(@PathVariable String topicId, @Valid @RequestBody TopicProgressRequest request) {
        return stateService.mutate(state -> {
            List<Subject> subjects = state.subjects().stream().map(subject -> {
                List<Topic> topics = subject.topics().stream().map(topic -> {
                    if (!topic.id().equals(topicId)) return topic;
                    LocalDate reviewed = request.lastReviewed() == null ? LocalDate.now() : request.lastReviewed();
                    LocalDate nextReview = request.completed() ? reviewed.plusDays(7) : null;
                    return new Topic(topic.id(), topic.name(), topic.estimatedMinutes(), request.completed(), request.mastery(),
                            request.completed() ? reviewed : topic.lastReviewed(), nextReview);
                }).toList();
                return new Subject(subject.id(), subject.name(), subject.color(), subject.difficulty(), subject.priority(),
                        subject.targetHours(), subject.deadline(), subject.examDate(), topics);
            }).toList();
            boolean found = subjects.stream().flatMap(subject -> subject.topics().stream()).anyMatch(topic -> topic.id().equals(topicId));
            if (!found) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Không tìm thấy chủ đề");
            return new AppState(state.schemaVersion(), state.profile(), subjects, state.tasks(), state.chatMessages(), state.revision());
        });
    }
}
