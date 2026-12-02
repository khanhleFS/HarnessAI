package com.harness.studyplanner.controller;

import com.harness.studyplanner.dto.SystemStatus;
import com.harness.studyplanner.service.SystemService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api")
@RequiredArgsConstructor
public class SystemController {
    private final SystemService systemService;

    @GetMapping("/system")
    public SystemStatus system() {
        return systemService.status();
    }
}
