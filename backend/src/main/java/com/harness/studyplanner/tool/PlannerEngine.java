package com.harness.studyplanner.tool;

import com.harness.studyplanner.domain.*;
import com.harness.studyplanner.dto.*;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;

@Component
public class PlannerEngine {
    private final ReviewerTool reviewerTool;

    public PlannerEngine(ReviewerTool reviewerTool) {
        this.reviewerTool = reviewerTool;
    }

    public PlanResponse generate(AppState source, PlanRequest request) {
        long totalStart = System.nanoTime();
        List<TraceStep> trace = new ArrayList<>();

        long contextStart = System.nanoTime();
        LocalDate today = LocalDate.now();
        LocalDate start = request.startDate() == null || request.startDate().isBefore(today) ? today : request.startDate();
        int horizonDays = Math.max(1, Math.min(60, request.days()));
        LocalDate end = start.plusDays(horizonDays - 1L);
        Profile originalProfile = source.profile();
        Profile profile = request.focusMode() == null ? originalProfile : new Profile(
                originalProfile.name(), originalProfile.educationLevel(), originalProfile.weeklyGoalHours(),
                originalProfile.dailyMaxHours(), originalProfile.sessionMinutes(), originalProfile.breakMinutes(),
                originalProfile.studyDays(), originalProfile.preferredStart(), originalProfile.preferredEnd(),
                request.focusMode(), originalProfile.aiEnabled(), originalProfile.examDate());
        trace.add(new TraceStep("Context Agent", "Nạp hồ sơ, môn học và lịch đã hoàn thành", "DONE", elapsed(contextStart)));

        long plannerStart = System.nanoTime();
        List<StudyTask> retained = source.tasks().stream()
                .filter(task -> task.status() != StudyTask.TaskStatus.PLANNED || task.date().isBefore(start))
                .toList();
        List<StudyTask> generated = new ArrayList<>();
        List<Slot> slots = buildSlots(profile, start, end, retained);
        Map<String, Deque<WorkItem>> queues = buildWorkQueues(source.subjects(), profile, start, end);
        Map<String, Subject> subjectsById = source.subjects().stream().collect(Collectors.toMap(Subject::id, subject -> subject));
        Map<LocalDate, Integer> scheduledByDay = new LinkedHashMap<>();
        int[] rotation = {0};

        for (Slot slot : slots) {
            String selectedId = queues.entrySet().stream()
                    .filter(entry -> !entry.getValue().isEmpty())
                    .filter(entry -> entry.getValue().peekFirst().earliestDate() == null || !entry.getValue().peekFirst().earliestDate().isAfter(slot.date()))
                    .max(Comparator.comparingDouble(entry -> score(
                            subjectsById.get(entry.getKey()), slot.date(), start,
                            scheduledByDay.getOrDefault(slot.date(), 0), rotation[0], profile.focusMode())))
                    .map(Map.Entry::getKey)
                    .orElse(null);

            if (selectedId == null) {
                continue;
            }

            Deque<WorkItem> queue = queues.get(selectedId);
            Subject subject = subjectsById.get(selectedId);
            WorkItem item = queue.removeFirst();
            int duration = Math.min(item.remainingMinutes(), (int) Duration.between(slot.start(), slot.end()).toMinutes());
            LocalTime taskEnd = slot.start().plusMinutes(duration);
            StudyTask.TaskType type = item.type();
            String prefix = switch (type) {
                case LEARN -> "Học: ";
                case PRACTICE -> "Thực hành: ";
                case REVIEW -> "Ôn tập: ";
                case EXAM -> "Luyện đề: ";
            };
            StudyTask task = new StudyTask(
                    UUID.randomUUID().toString(), selectedId, item.topicId(), prefix + item.topicName(),
                    slot.date(), slot.start(), taskEnd, duration, type, StudyTask.TaskStatus.PLANNED,
                    subject.priority(), LocalDateTime.now());
            generated.add(task);
            scheduledByDay.merge(slot.date(), 1, Integer::sum);
            rotation[0]++;

            int remaining = item.remainingMinutes() - duration;
            if (type == StudyTask.TaskType.LEARN && remaining > 0) {
                queue.addFirst(new WorkItem(selectedId, item.topicId(), item.topicName(), type, remaining, item.earliestDate()));
            } else if (type == StudyTask.TaskType.LEARN) {
                queue.addFirst(new WorkItem(selectedId, item.topicId(), item.topicName(), StudyTask.TaskType.PRACTICE,
                        Math.min(profile.sessionMinutes(), 60), slot.date()));
                addReviews(queue, selectedId, item, slot.date(), end);
            } else if (type == StudyTask.TaskType.REVIEW && item.remainingMinutes() <= duration) {
                queue.addLast(new WorkItem(selectedId, item.topicId(), item.topicName(), StudyTask.TaskType.REVIEW,
                        Math.min(profile.sessionMinutes(), 40), slot.date().plusDays(7)));
            }
        }
        trace.add(new TraceStep("Planner Agent", "Phân bổ phiên học theo ưu tiên, deadline và năng lượng", "DONE", elapsed(plannerStart)));

        long reviewStart = System.nanoTime();
        List<StudyTask> allTasks = new ArrayList<>(retained);
        allTasks.addAll(generated);
        allTasks.sort(Comparator.comparing(StudyTask::date).thenComparing(StudyTask::startTime));
        AppState nextState = new AppState(source.schemaVersion(), profile, source.subjects(), allTasks,
                source.chatMessages(), source.revision());
        List<String> issues = reviewerTool.validate(nextState, start, end);
        if (!issues.isEmpty()) {
            throw new IllegalStateException("Kế hoạch không đạt kiểm tra: " + String.join("; ", issues));
        }
        trace.add(new TraceStep("Reviewer Agent", "Kiểm tra trùng lịch, giới hạn giờ học và tính hợp lệ", "DONE", elapsed(reviewStart)));

        long insightStart = System.nanoTime();
        PlanMetrics metrics = buildMetrics(generated);
        List<PlanningInsight> insights = buildInsights(nextState, generated, start, end, metrics);
        trace.add(new TraceStep("Insight Agent", "Tổng hợp chỉ số và khuyến nghị học tập", "DONE", elapsed(insightStart)));
        trace.add(new TraceStep("Orchestrator", "Hoàn tất và sẵn sàng bàn giao kế hoạch", "DONE", elapsed(totalStart)));

        return new PlanResponse(nextState, trace, insights, metrics);
    }

    private List<Slot> buildSlots(Profile profile, LocalDate start, LocalDate end, List<StudyTask> retained) {
        List<Slot> slots = new ArrayList<>();
        LocalTime preferredStart = LocalTime.parse(profile.preferredStart());
        LocalTime preferredEnd = LocalTime.parse(profile.preferredEnd());
        int weeklyMinutes = (int) Math.round(profile.weeklyGoalHours() * 60);
        int dailyAllowance = Math.max(15, weeklyMinutes / Math.max(1, profile.studyDays().size()));
        int dailyLimit = (int) Math.round(profile.dailyMaxHours() * 60);

        for (LocalDate date = start; !date.isAfter(end); date = date.plusDays(1)) {
            if (!profile.studyDays().contains(date.getDayOfWeek().getValue())) {
                continue;
            }
            int capacity = Math.min(dailyAllowance, dailyLimit);
            LocalTime cursor = preferredStart;
            int used = 0;
            while (cursor.isBefore(preferredEnd) && used < capacity) {
                int available = (int) Duration.between(cursor, preferredEnd).toMinutes();
                int length = Math.min(profile.sessionMinutes(), Math.min(capacity - used, available));
                if (length <= 0) break;
                LocalTime slotEnd = cursor.plusMinutes(length);
                LocalTime slotStart = cursor;
                LocalDate currentDate = date;
                boolean occupied = retained.stream()
                        .filter(task -> task.date().equals(currentDate) && task.status() == StudyTask.TaskStatus.DONE)
                        .anyMatch(task -> slotStart.isBefore(task.endTime()) && slotEnd.isAfter(task.startTime()));
                if (!occupied) {
                    slots.add(new Slot(date, cursor, slotEnd));
                    used += length;
                }
                cursor = slotEnd.plusMinutes(profile.breakMinutes());
            }
        }
        return slots;
    }

    private Map<String, Deque<WorkItem>> buildWorkQueues(List<Subject> subjects, Profile profile, LocalDate start, LocalDate end) {
        Map<String, Deque<WorkItem>> queues = new LinkedHashMap<>();
        for (Subject subject : subjects) {
            Deque<WorkItem> queue = new ArrayDeque<>();
            List<Topic> topics = subject.topics().stream()
                    .sorted(Comparator.comparing(Topic::completed)
                            .thenComparingInt(Topic::mastery)
                            .thenComparing(Topic::name))
                    .toList();
            for (Topic topic : topics) {
                if (!topic.completed()) {
                    queue.addLast(new WorkItem(subject.id(), topic.id(), topic.name(), StudyTask.TaskType.LEARN,
                            topic.estimatedMinutes(), start));
                } else if (topic.mastery() < 70 || isReviewDue(topic, start, end)) {
                    LocalDate earliest = topic.nextReview() == null || topic.nextReview().isBefore(start) ? start : topic.nextReview();
                    if (!earliest.isAfter(end)) {
                        queue.addLast(new WorkItem(subject.id(), topic.id(), topic.name(), StudyTask.TaskType.REVIEW,
                                Math.min(profile.sessionMinutes(), 40), earliest));
                    }
                }
            }
            queues.put(subject.id(), queue);
        }
        return queues;
    }

    private boolean isReviewDue(Topic topic, LocalDate start, LocalDate end) {
        return topic.nextReview() != null && !topic.nextReview().isAfter(end);
    }

    private void addReviews(Deque<WorkItem> queue, String subjectId, WorkItem item, LocalDate learnedDate, LocalDate end) {
        for (int offset : List.of(2, 7)) {
            LocalDate reviewDate = learnedDate.plusDays(offset);
            if (!reviewDate.isAfter(end)) {
                queue.addLast(new WorkItem(subjectId, item.topicId(), item.topicName(), StudyTask.TaskType.REVIEW, 30, reviewDate));
            }
        }
    }

    private double score(Subject subject, LocalDate date, LocalDate start, int scheduledToday, int rotation, String focusMode) {
        double urgency = urgency(subject, date);
        double focusWeight = "EXAM".equals(focusMode) ? 1.6 : 1.0;
        double steadyWeight = "STEADY".equals(focusMode) ? scheduledToday * 11.0 : scheduledToday * 7.0;
        return subject.priority() * 14.0 + subject.difficulty() * 4.0 + urgency * focusWeight - steadyWeight + (rotation % 5) * 0.15;
    }

    private double urgency(Subject subject, LocalDate date) {
        LocalDate nearest = subject.examDate() != null ? subject.examDate() : subject.deadline();
        if (nearest == null) return 5;
        long days = ChronoUnit.DAYS.between(date, nearest);
        if (days < 0) return 35;
        return Math.max(0, 45 - days) * 1.2;
    }

    private PlanMetrics buildMetrics(List<StudyTask> generated) {
        Map<LocalDate, List<StudyTask>> byDay = generated.stream().collect(Collectors.groupingBy(StudyTask::date));
        PlanMetrics.LocalDay busiest = byDay.entrySet().stream()
                .max(Comparator.comparingInt(entry -> entry.getValue().size()))
                .map(entry -> new PlanMetrics.LocalDay(entry.getKey().toString(), dayLabel(entry.getKey()), entry.getValue().size(),
                        round(entry.getValue().stream().mapToInt(StudyTask::durationMinutes).sum() / 60.0)))
                .orElse(new PlanMetrics.LocalDay(null, "Chưa có lịch", 0, 0));
        return new PlanMetrics(generated.size(), round(generated.stream().mapToInt(StudyTask::durationMinutes).sum() / 60.0),
                generated.stream().map(StudyTask::subjectId).distinct().count() > 0
                        ? generated.stream().map(StudyTask::subjectId).distinct().toList().size() : 0,
                (int) generated.stream().filter(task -> task.type() == StudyTask.TaskType.REVIEW).count(), busiest);
    }

    private List<PlanningInsight> buildInsights(AppState state, List<StudyTask> generated, LocalDate start, LocalDate end, PlanMetrics metrics) {
        List<PlanningInsight> insights = new ArrayList<>();
        insights.add(new PlanningInsight("SUCCESS", "Kế hoạch đã được kiểm tra",
                metrics.taskCount() + " phiên học, tổng " + formatHours(metrics.totalHours()) + " giờ và không có lịch trùng."));
        if (metrics.reviewCount() > 0) {
            insights.add(new PlanningInsight("MEMORY", "Ôn tập cách quãng đã được bật",
                    metrics.reviewCount() + " phiên REVIEW giúp củng cố trí nhớ sau 2 và 7 ngày."));
        }
        Subject nearest = state.subjects().stream()
                .filter(subject -> subject.deadline() != null && !subject.deadline().isBefore(start) && !subject.deadline().isAfter(end))
                .min(Comparator.comparing(Subject::deadline))
                .orElse(null);
        if (nearest != null) {
            long days = ChronoUnit.DAYS.between(start, nearest.deadline());
            insights.add(new PlanningInsight("DEADLINE", nearest.name() + " sắp đến hạn",
                    "Còn " + days + " ngày. Hãy ưu tiên các chủ đề có mức thành thạo thấp trước."));
        }
        long unscheduled = state.subjects().stream().flatMap(subject -> subject.topics().stream())
                .filter(topic -> !topic.completed())
                .filter(topic -> generated.stream().noneMatch(task -> task.topicId().equals(topic.id())))
                .count();
        if (unscheduled > 0) {
            insights.add(new PlanningInsight("CAPACITY", "Còn nội dung cần thêm thời gian",
                    unscheduled + " chủ đề chưa đủ lịch trong giai đoạn này. Tăng mục tiêu tuần hoặc kéo dài kế hoạch."));
        } else if (metrics.taskCount() > 0) {
            insights.add(new PlanningInsight("BALANCE", "Nhịp học đang cân bằng",
                    "Các phiên học được phân bổ theo ưu tiên và xen kẽ giữa học mới, thực hành, ôn tập."));
        }
        return insights;
    }

    private String dayLabel(LocalDate date) {
        return switch (date.getDayOfWeek()) {
            case MONDAY -> "Thứ 2";
            case TUESDAY -> "Thứ 3";
            case WEDNESDAY -> "Thứ 4";
            case THURSDAY -> "Thứ 5";
            case FRIDAY -> "Thứ 6";
            case SATURDAY -> "Thứ 7";
            case SUNDAY -> "Chủ nhật";
        };
    }

    private long elapsed(long startNanos) {
        return Math.max(1, (System.nanoTime() - startNanos) / 1_000_000);
    }

    private double round(double value) {
        return Math.round(value * 10.0) / 10.0;
    }

    private String formatHours(double hours) {
        return String.format(Locale.US, "%.1f", hours);
    }

    private record Slot(LocalDate date, LocalTime start, LocalTime end) {
    }

    private record WorkItem(String subjectId, String topicId, String topicName, StudyTask.TaskType type,
                            int remainingMinutes, LocalDate earliestDate) {
    }
}
