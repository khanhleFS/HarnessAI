package com.harness.studyplanner.service;

import com.harness.studyplanner.domain.*;
import com.harness.studyplanner.dto.PlanRequest;
import com.harness.studyplanner.tool.PlannerEngine;
import org.springframework.stereotype.Component;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

@Component
public class DefaultStateFactory {
    private final PlannerEngine plannerEngine;

    public DefaultStateFactory(PlannerEngine plannerEngine) {
        this.plannerEngine = plannerEngine;
    }

    public AppState create() {
        LocalDate today = LocalDate.now();
        Profile profile = new Profile(
                "Bạn", "Sinh viên", 12, 3, 50, 10,
                List.of(1, 2, 3, 4, 5, 6), "18:00", "21:30",
                "BALANCED", true, today.plusDays(45)
        );

        Subject harness = subject("Harness Engineering", "#7567F8", 4, 5, 18, today.plusDays(35), today.plusDays(42),
                topic("Agent Lifecycle & Observability", 90, 35),
                topic("Context Engineering", 120, 20),
                topic("Plugin Safety & Extensibility", 100, 10),
                topic("Multi-Agent Orchestration", 120, 0));
        Subject web = subject("Lập trình Web", "#3B82F6", 3, 4, 16, today.plusDays(21), today.plusDays(28),
                topic("React Components & State", 120, 55),
                topic("REST API với Spring Boot", 150, 30),
                topic("Authentication & Security", 120, 0));
        Subject math = subject("Toán ứng dụng", "#F59E0B", 4, 3, 12, today.plusDays(18), today.plusDays(25),
                topic("Ma trận và hệ phương trình", 100, 60),
                topic("Xác suất thống kê", 120, 25),
                topic("Bài tập tổng hợp", 90, 0));
        Subject english = subject("Tiếng Anh học thuật", "#22C55E", 2, 2, 8, today.plusDays(60), null,
                topic("Reading & Note-taking", 60, 70),
                topic("Academic Writing", 90, 40),
                topic("Listening Practice", 60, 20));

        AppState base = AppState.empty(profile);
        AppState seeded = new AppState(1, profile, List.of(harness, web, math, english), List.of(),
                List.of(new ChatMessage(UUID.randomUUID().toString(), ChatMessage.Role.ASSISTANT,
                        "Xin chào! Tôi đã chuẩn bị một kế hoạch học mẫu 7 ngày. Bạn có thể hỏi tôi về cách cân bằng môn học, ôn tập hoặc xử lý khi học quá tải.",
                        ChatMessage.Source.LOCAL, java.time.LocalDateTime.now().minusMinutes(2))), 0);

        return plannerEngine.generate(seeded, new PlanRequest(today, 7, "BALANCED")).state();
    }

    private Subject subject(String name, String color, int difficulty, int priority, double targetHours,
                            LocalDate deadline, LocalDate examDate, Topic... topics) {
        return new Subject(UUID.randomUUID().toString(), name, color, difficulty, priority, targetHours,
                deadline, examDate, List.of(topics));
    }

    private Topic topic(String name, int minutes, int mastery) {
        LocalDate today = LocalDate.now();
        boolean completed = mastery >= 70;
        return new Topic(UUID.randomUUID().toString(), name, minutes, completed, mastery,
                completed ? today.minusDays(3) : null,
                completed ? today.plusDays(4) : null);
    }
}
