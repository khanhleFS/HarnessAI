package com.harness.studyplanner.service.impl;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.harness.studyplanner.domain.AppState;
import com.harness.studyplanner.entity.AppStateEntity;
import com.harness.studyplanner.repository.AppStateRepository;
import com.harness.studyplanner.service.AppStateService;
import com.harness.studyplanner.service.DefaultStateFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.function.UnaryOperator;

@Service
public class AppStateServiceImpl implements AppStateService {
    private final AppStateRepository repository;
    private final ObjectMapper objectMapper;
    private final DefaultStateFactory defaultStateFactory;

    public AppStateServiceImpl(AppStateRepository repository, ObjectMapper objectMapper, DefaultStateFactory defaultStateFactory) {
        this.repository = repository;
        this.objectMapper = objectMapper;
        this.defaultStateFactory = defaultStateFactory;
    }

    @Override
    @Transactional
    public synchronized AppState get() {
        return repository.findById(1L).map(this::read).orElseGet(this::createInitialState);
    }

    @Override
    @Transactional
    public synchronized AppState mutate(UnaryOperator<AppState> mutation) {
        AppState current = get();
        AppState next = mutation.apply(current).withRevision(current.revision() + 1);
        write(next);
        return next;
    }

    @Override
    @Transactional
    public synchronized AppState replace(AppState replacement) {
        AppState current = get();
        AppState next = replacement.withRevision(current.revision() + 1);
        write(next);
        return next;
    }

    @Override
    @Transactional
    public synchronized AppState reset() {
        AppState current = get();
        AppState reset = defaultStateFactory.create().withRevision(current.revision() + 1);
        write(reset);
        return reset;
    }

    private AppState createInitialState() {
        AppState initial = defaultStateFactory.create();
        writeWithinTransaction(initial);
        return initial;
    }

    private AppState read(AppStateEntity entity) {
        try {
            return objectMapper.readValue(entity.getPayload(), AppState.class);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Không thể đọc dữ liệu Study Planner", exception);
        }
    }

    private void write(AppState state) {
        writeWithinTransaction(state);
    }

    private void writeWithinTransaction(AppState state) {
        AppStateEntity entity = repository.findById(1L).orElseGet(AppStateEntity::new);
        entity.setId(1L);
        try {
            entity.setPayload(objectMapper.writeValueAsString(state));
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Không thể lưu dữ liệu Study Planner", exception);
        }
        entity.setUpdatedAt(java.time.Instant.now());
        repository.saveAndFlush(entity);
    }
}
