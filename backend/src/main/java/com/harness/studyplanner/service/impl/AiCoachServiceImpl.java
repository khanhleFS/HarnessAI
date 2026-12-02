package com.harness.studyplanner.service.impl;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.harness.studyplanner.config.AiProperties;
import com.harness.studyplanner.domain.*;
import com.harness.studyplanner.service.AiCoachService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.text.Normalizer;
import java.time.Duration;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Map;

@Service
public class AiCoachServiceImpl implements AiCoachService {
    private static final Logger log = LoggerFactory.getLogger(AiCoachServiceImpl.class);
    private static final DateTimeFormatter DATE_FORMAT = DateTimeFormatter.ofPattern("dd/MM/yyyy");
    private final AiProperties properties;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;

    public AiCoachServiceImpl(AiProperties properties, ObjectMapper objectMapper) {
        this.properties = properties;
        this.objectMapper = objectMapper;
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(Math.max(3, properties.getTimeoutSeconds())))
                .build();
    }

    @Override
    public AiCoachService.AiReply reply(String userMessage, AppState state) {
        if (!state.profile().aiEnabled() || !properties.isConfigured()) {
            return new AiCoachService.AiReply(localReply(userMessage, state), ChatMessage.Source.LOCAL, "LOCAL");
        }
        try {
            String systemPrompt = """
                    Bạn là Harness Coach, trợ lý học tập tiếng Việt trong ứng dụng Study Planner.
                    Nguyên tắc:
                    - Trả lời bằng tiếng Việt, rõ ràng, thân thiện và thực tế.
                    - Chỉ dùng dữ liệu trong context; không bịa tiến độ, môn học hay lịch học.
                    - Ưu tiên một hành động cụ thể người dùng có thể làm ngay.
                    - Không yêu cầu thay đổi cài đặt hệ thống hoặc thực thi lệnh.
                    - Nếu dữ liệu chưa đủ, nói rõ cần bổ sung thông tin gì.
                    - Giới hạn câu trả lời khoảng 150-250 từ, có thể dùng gạch đầu dòng.
                    """;
            List<Map<String, String>> messages = new ArrayList<>();
            messages.add(Map.of("role", "system", "content", systemPrompt));
            state.chatMessages().stream()
                    .filter(message -> message.role() != ChatMessage.Role.ASSISTANT || message.content().length() < 3000)
                    .skip(Math.max(0, state.chatMessages().size() - properties.getMaxContextMessages()))
                    .forEach(message -> messages.add(Map.of("role",
                            message.role() == ChatMessage.Role.USER ? "user" : "assistant", "content", message.content())));
            messages.add(Map.of("role", "user", "content", userMessage + "\n\nDỮ LIỆU HIỆN TẠI:\n" + buildContext(state)));

            JsonNode response = callProvider(messages);
            String content = extractContent(response).strip();
            if (content.isEmpty()) throw new IllegalStateException("AI provider trả về nội dung rỗng");
            ChatMessage.Source source = properties.isOllamaConfigured() ? ChatMessage.Source.OLLAMA : ChatMessage.Source.OPENAI;
            return new AiCoachService.AiReply(content, source, properties.getProvider().toUpperCase(Locale.ROOT));
        } catch (Exception exception) {
            log.warn("AI provider unavailable, using local coach: {}", exception.getClass().getSimpleName());
            return new AiCoachService.AiReply(localReply(userMessage, state), ChatMessage.Source.LOCAL, "LOCAL_FALLBACK");
        }
    }

    private JsonNode callProvider(List<Map<String, String>> messages) throws Exception {
        boolean ollama = properties.isOllamaConfigured();
        String configuredBaseUrl = properties.getBaseUrl() == null ? "" : properties.getBaseUrl().trim();
        String defaultBaseUrl = ollama ? "http://localhost:11434" : "https://api.openai.com/v1";
        String baseUrl = (configuredBaseUrl.isEmpty() ? defaultBaseUrl : configuredBaseUrl).replaceAll("/+$", "");
        String path = ollama ? "/api/chat" : "/chat/completions";
        Map<String, Object> payload = ollama
                ? Map.of("model", properties.getModel(), "stream", false, "messages", messages,
                        "options", Map.of("temperature", 0.4))
                : Map.of("model", properties.getModel(), "messages", messages, "temperature", 0.4, "max_tokens", 800);

        HttpRequest.Builder requestBuilder = HttpRequest.newBuilder()
                .uri(URI.create(baseUrl + path))
                .timeout(Duration.ofSeconds(properties.getTimeoutSeconds()))
                .header("Content-Type", "application/json")
                .header("Accept", "application/json");
        if (properties.isOpenAiConfigured() && !ollama) {
            requestBuilder.header("Authorization", "Bearer " + properties.getApiKey());
        }
        HttpRequest request = requestBuilder
                .POST(HttpRequest.BodyPublishers.ofString(objectMapper.writeValueAsString(payload)))
                .build();
        HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
        if (response.statusCode() >= 400) {
            throw new IllegalStateException("AI provider HTTP " + response.statusCode());
        }
        JsonNode json = objectMapper.readTree(response.body());
        if (json == null || json.isMissingNode()) throw new IllegalStateException("AI provider response invalid");
        return json;
    }

    private String extractContent(JsonNode response) {
        if (properties.isOllamaConfigured()) {
            return response.path("message").path("content").asText("");
        }
        return response.path("choices").path(0).path("message").path("content").asText("");
    }

    private String buildContext(AppState state) {
        LocalDate today = LocalDate.now();
        List<StudyTask> upcoming = state.tasks().stream()
                .filter(task -> task.status() == StudyTask.TaskStatus.PLANNED)
                .filter(task -> !task.date().isBefore(today) && !task.date().isAfter(today.plusDays(7)))
                .sorted(Comparator.comparing(StudyTask::date).thenComparing(StudyTask::startTime))
                .limit(12).toList();
        long overdue = state.tasks().stream()
                .filter(task -> task.status() == StudyTask.TaskStatus.PLANNED && task.date().isBefore(today)).count();
        long done = state.tasks().stream().filter(task -> task.status() == StudyTask.TaskStatus.DONE).count();
        StringBuilder context = new StringBuilder();
        context.append("Hồ sơ: ").append(state.profile().name())
                .append("; mục tiêu ").append(state.profile().weeklyGoalHours()).append(" giờ/tuần; chế độ ")
                .append(state.profile().focusMode()).append(".\n");
        context.append("Tổng quan: ").append(state.subjects().size()).append(" môn, ").append(done)
                .append(" phiên đã hoàn thành, ").append(overdue).append(" phiên quá hạn.\n");
        context.append("Môn học:\n");
        state.subjects().forEach(subject -> {
            double mastery = subject.topics().stream().mapToInt(Topic::mastery).average().orElse(0);
            context.append("- ").append(subject.name()).append(": thành thạo ").append(Math.round(mastery))
                    .append("%, ưu tiên ").append(subject.priority()).append("/5");
            if (subject.deadline() != null) context.append(", hạn ").append(subject.deadline().format(DATE_FORMAT));
            context.append(".\n");
        });
        context.append("Lịch sắp tới:\n");
        upcoming.forEach(task -> context.append("- ").append(task.date().format(DATE_FORMAT)).append(" ")
                .append(task.startTime()).append("–").append(task.endTime()).append(": ").append(task.title()).append("\n"));
        return context.toString();
    }

    private String localReply(String message, AppState state) {
        String normalized = normalize(message);
        LocalDate today = LocalDate.now();
        List<StudyTask> overdue = state.tasks().stream()
                .filter(task -> task.status() == StudyTask.TaskStatus.PLANNED && task.date().isBefore(today))
                .sorted(Comparator.comparing(StudyTask::date)).toList();
        List<StudyTask> upcoming = state.tasks().stream()
                .filter(task -> task.status() == StudyTask.TaskStatus.PLANNED && !task.date().isBefore(today))
                .sorted(Comparator.comparing(StudyTask::date).thenComparing(StudyTask::startTime)).toList();

        if (containsAny(normalized, "met", "kiem suc", "kiệt", "kiệt sức", "qua tai", "overload", "nghi ngoi")) {
            return "Bạn đang có dấu hiệu quá tải. Hãy giảm phiên học còn 25–35 phút, nghỉ 10 phút giữa các phiên và chỉ ưu tiên món gần deadline nhất. "
                    + "Hiện có " + overdue.size() + " phiên quá hạn; đừng cố gánh hết trong một ngày. Bắt đầu bằng phiên dễ nhất để lấy lại nhịp, rồi chuyển sang môn ưu tiên cao.";
        }
        if (containsAny(normalized, "tre", "chậm", "deadline", "han", "trễ")) {
            Subject nearest = state.subjects().stream()
                    .filter(subject -> subject.deadline() != null && !subject.deadline().isBefore(today))
                    .min(Comparator.comparing(Subject::deadline)).orElse(null);
            String deadlineText = nearest == null ? "Bạn chưa có deadline sắp tới." :
                    "Deadline gần nhất là " + nearest.name() + " vào " + nearest.deadline().format(DATE_FORMAT) + ".";
            return "Có " + overdue.size() + " phiên quá hạn. " + deadlineText
                    + " Hãy đánh dấu các phiên không còn cần thiết là SKIPPED, sau đó tạo lại kế hoạch cho những ngày còn lại. Ưu tiên chủ đề có mức thành thạo thấp và giá trị cao.";
        }
        if (containsAny(normalized, "on tap", "review", "nho", "nhớ", "trí nhớ", "flashcard")) {
            long weakTopics = state.subjects().stream().flatMap(subject -> subject.topics().stream())
                    .filter(topic -> !topic.completed() || topic.mastery() < 70).count();
            return "Bạn có " + weakTopics + " chủ đề cần củng cố. Dùng chu kỳ ôn tập sau 1 ngày, 3 ngày và 7 ngày: xem lại ghi chú, tự giải thích lại, rồi làm bài tập không nhắc. "
                    + "Mỗi phiên REVIEW nên kéo dài 30–40 phút và ưu tiên chủ đề sắp quên.";
        }
        if (containsAny(normalized, "kho", "khó", "mon", "môn", "u tien", "ưu tiên")) {
            Subject weakest = state.subjects().stream()
                    .min(Comparator.comparingDouble(subject -> subject.topics().stream().mapToInt(Topic::mastery).average().orElse(100)))
                    .orElse(null);
            return weakest == null ? "Bạn chưa thêm môn học. Hãy bổ sung môn và các chủ đề để tôi có thể xếp ưu tiên chính xác." :
                    "Môn cần ưu tiên nhất hiện tại là " + weakest.name() + ". Hãy dành phiên đầu tiên trong ngày cho chủ đề khó nhất, sau đó chuyển sang bài tập nhẹ. "
                            + "Tăng mức ưu tiên của môn này nếu deadline đang đến gần.";
        }
        if (containsAny(normalized, "ke hoach", "kế hoạch", "lich", "lịch", "hom nay", "hôm nay", "bat dau", "bắt đầu")) {
            String next = upcoming.isEmpty() ? "Bạn chưa có phiên học sắp tới." :
                    "Phiên tiếp theo là “" + upcoming.get(0).title() + "” lúc " + upcoming.get(0).startTime()
                            + " ngày " + upcoming.get(0).date().format(DATE_FORMAT) + ".";
            return "Bạn có " + upcoming.size() + " phiên học sắp tới và mục tiêu " + state.profile().weeklyGoalHours()
                    + " giờ mỗi tuần. " + next + " Hãy chuẩn bị tài liệu trước 5 phút và bắt đầu bằng mục tiêu nhỏ, ví dụ hoàn thành 2 bài tập.";
        }
        long completed = state.tasks().stream().filter(task -> task.status() == StudyTask.TaskStatus.DONE).count();
        return "Bạn đang có " + state.subjects().size() + " môn học và đã hoàn thành " + completed + " phiên. "
                + "Tôi có thể giúp bạn xếp lịch, xử lý quá tải, chọn môn ưu tiên hoặc thiết kế ôn tập cách quãng. "
                + "Hãy cho tôi biết môn bạn đang gặp khó khăn và thời gian rảnh trong hôm nay.";
    }

    private boolean containsAny(String text, String... keywords) {
        for (String keyword : keywords) if (text.contains(normalize(keyword))) return true;
        return false;
    }

    private String normalize(String value) {
        return Normalizer.normalize(value, Normalizer.Form.NFD)
                .replaceAll("\\p{M}", "")
                .toLowerCase(Locale.ROOT);
    }
}
