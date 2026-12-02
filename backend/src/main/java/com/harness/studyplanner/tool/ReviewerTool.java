package com.harness.studyplanner.tool;

import com.harness.studyplanner.domain.AppState;
import com.harness.studyplanner.domain.Profile;
import com.harness.studyplanner.domain.StudyTask;
import com.harness.studyplanner.domain.Subject;
import org.springframework.stereotype.Component;

import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

@Component
public class ReviewerTool {
    public List<String> validate(AppState state, LocalDate start, LocalDate end) {
        List<String> issues = new ArrayList<>();
        Profile profile = state.profile();
        LocalTime preferredStart = LocalTime.parse(profile.preferredStart());
        LocalTime preferredEnd = LocalTime.parse(profile.preferredEnd());

        List<StudyTask> generated = state.tasks().stream()
                .filter(task -> task.status() == StudyTask.TaskStatus.PLANNED)
                .filter(task -> !task.date().isBefore(start) && !task.date().isAfter(end))
                .sorted(Comparator.comparing(StudyTask::date).thenComparing(StudyTask::startTime))
                .toList();

        Map<String, Subject> subjects = state.subjects().stream().collect(Collectors.toMap(Subject::id, subject -> subject));
        StudyTask previous = null;
        for (StudyTask task : generated) {
            if (!subjects.containsKey(task.subjectId())) {
                issues.add("Phiên học thuộc môn không tồn tại: " + task.title());
            }
            if (subjects.containsKey(task.subjectId()) && subjects.get(task.subjectId()).topics().stream().noneMatch(topic -> topic.id().equals(task.topicId()))) {
                issues.add("Chủ đề không tồn tại: " + task.title());
            }
            if (task.startTime().isBefore(preferredStart) || task.endTime().isAfter(preferredEnd)) {
                issues.add("Phiên học ngoài khung giờ: " + task.title());
            }
            if (!profile.studyDays().contains(task.date().getDayOfWeek().getValue())) {
                issues.add("Phiên học vào ngày không được chọn: " + task.title());
            }
            if (!task.endTime().isAfter(task.startTime())) {
                issues.add("Thời lượng phiên học không hợp lệ: " + task.title());
            }
            if (previous != null && previous.date().equals(task.date()) && task.startTime().isBefore(previous.endTime())) {
                issues.add("Lịch bị trùng: " + previous.title() + " và " + task.title());
            }
            previous = task;
        }

        Map<LocalDate, Long> dailyMinutes = generated.stream().collect(Collectors.groupingBy(
                StudyTask::date, Collectors.summingLong(StudyTask::durationMinutes)));
        dailyMinutes.forEach((date, minutes) -> {
            if (minutes > Math.round(profile.dailyMaxHours() * 60)) {
                issues.add("Vượt giới hạn giờ học ngày " + date + ": " + minutes + " phút");
            }
        });

        return issues;
    }
}
