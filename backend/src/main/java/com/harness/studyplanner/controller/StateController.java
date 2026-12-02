package com.harness.studyplanner.controller;

import com.harness.studyplanner.domain.AppState;
import com.harness.studyplanner.dto.ResetRequest;
import com.harness.studyplanner.service.AppStateService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api")
@RequiredArgsConstructor
public class StateController {
    private final AppStateService stateService;

    @GetMapping("/state")
    public AppState state() {
        return stateService.get();
    }

    @GetMapping("/state/export")
    public ResponseEntity<AppState> export() {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentDisposition(ContentDisposition.attachment().filename("harness-study-planner.json").build());
        return ResponseEntity.ok().headers(headers).contentType(MediaType.APPLICATION_JSON).body(stateService.get());
    }

    @PostMapping("/state/reset")
    public AppState reset(@Valid @RequestBody ResetRequest request) {
        return stateService.reset();
    }
}
