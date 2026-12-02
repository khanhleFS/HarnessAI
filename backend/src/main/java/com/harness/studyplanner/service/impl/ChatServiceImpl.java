package com.harness.studyplanner.service.impl;

import com.harness.studyplanner.domain.AppState;
import com.harness.studyplanner.domain.ChatMessage;
import com.harness.studyplanner.dto.ChatRequest;
import com.harness.studyplanner.dto.ChatResponse;
import com.harness.studyplanner.service.AiCoachService;
import com.harness.studyplanner.service.AppStateService;
import com.harness.studyplanner.service.ChatService;
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

@Service
public class ChatServiceImpl implements ChatService {
    private final AppStateService stateService;
    private final AiCoachService aiCoachService;

    public ChatServiceImpl(AppStateService stateService, AiCoachService aiCoachService) {
        this.stateService = stateService;
        this.aiCoachService = aiCoachService;
    }

    @Override
    public ChatResponse chat(ChatRequest request) {
        AppState[] result = new AppState[1];
        AiCoachService.AiReply[] reply = new AiCoachService.AiReply[1];
        stateService.mutate(state -> {
            List<ChatMessage> messages = new ArrayList<>(state.chatMessages());
            ChatMessage userMessage = new ChatMessage(UUID.randomUUID().toString(), ChatMessage.Role.USER,
                    request.message(), ChatMessage.Source.LOCAL, LocalDateTime.now());
            messages.add(userMessage);
            AppState withUser = new AppState(state.schemaVersion(), state.profile(), state.subjects(), state.tasks(), messages, state.revision());
            reply[0] = aiCoachService.reply(request.message(), withUser);
            messages.add(new ChatMessage(UUID.randomUUID().toString(), ChatMessage.Role.ASSISTANT,
                    reply[0].content(), reply[0].source(), LocalDateTime.now()));
            if (messages.size() > 100) messages = new ArrayList<>(messages.subList(messages.size() - 100, messages.size()));
            AppState next = new AppState(state.schemaVersion(), state.profile(), state.subjects(), state.tasks(), messages, state.revision());
            result[0] = next;
            return next;
        });
        ChatMessage assistant = result[0].chatMessages().get(result[0].chatMessages().size() - 1);
        return new ChatResponse(assistant, result[0], reply[0].mode());
    }
}
