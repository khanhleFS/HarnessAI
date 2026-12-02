package com.harness.studyplanner.controller;

import com.harness.studyplanner.domain.AppState;
import com.harness.studyplanner.domain.Profile;
import com.harness.studyplanner.service.AppStateService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalTime;

@RestController
@RequestMapping("/api")
@RequiredArgsConstructor
public class ProfileController {
    private final AppStateService stateService;

    @PutMapping("/profile")
    public AppState updateProfile(@Valid @RequestBody Profile profile) {
        if (!LocalTime.parse(profile.preferredEnd()).isAfter(LocalTime.parse(profile.preferredStart()))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Giờ kết thúc phải sau giờ bắt đầu");
        }
        return stateService.mutate(state -> new AppState(state.schemaVersion(), profile, state.subjects(), state.tasks(),
                state.chatMessages(), state.revision()));
    }
}
