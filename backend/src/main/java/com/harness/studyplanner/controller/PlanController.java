package com.harness.studyplanner.controller;

import com.harness.studyplanner.domain.AppState;
import com.harness.studyplanner.dto.PlanRequest;
import com.harness.studyplanner.dto.PlanResponse;
import com.harness.studyplanner.service.AppStateService;
import com.harness.studyplanner.tool.PlannerEngine;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api")
@RequiredArgsConstructor
public class PlanController {
    private final AppStateService stateService;
    private final PlannerEngine plannerEngine;

    @PostMapping("/plan/generate")
    public PlanResponse generatePlan(@Valid @RequestBody PlanRequest request) {
        PlanResponse planned = plannerEngine.generate(stateService.get(), request);
        AppState saved = stateService.replace(planned.state());
        return new PlanResponse(saved, planned.trace(), planned.insights(), planned.metrics());
    }
}
