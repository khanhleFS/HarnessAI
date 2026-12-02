package com.harness.studyplanner.service.impl;

import com.harness.studyplanner.config.AiProperties;
import com.harness.studyplanner.dto.SystemStatus;
import com.harness.studyplanner.service.SystemService;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

@Service
public class SystemServiceImpl implements SystemService {
    private final AiProperties aiProperties;

    @Value("${app.planning.max-horizon-days:60}")
    private int maxHorizonDays;

    public SystemServiceImpl(AiProperties aiProperties) {
        this.aiProperties = aiProperties;
    }

    @Override
    public SystemStatus status() {
        return new SystemStatus("Harness Study Planner", "1.0.0", aiProperties.getProvider().toUpperCase(),
                aiProperties.getModel(), aiProperties.isConfigured(), "H2 file database", maxHorizonDays + " ngày");
    }
}
