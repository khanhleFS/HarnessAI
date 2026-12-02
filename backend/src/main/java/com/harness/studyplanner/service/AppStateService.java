package com.harness.studyplanner.service;

import com.harness.studyplanner.domain.AppState;

import java.util.function.UnaryOperator;

public interface AppStateService {
    AppState get();

    AppState mutate(UnaryOperator<AppState> mutation);

    AppState replace(AppState replacement);

    AppState reset();
}
