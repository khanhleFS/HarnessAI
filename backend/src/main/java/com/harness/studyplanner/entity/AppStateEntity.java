package com.harness.studyplanner.entity;

import jakarta.persistence.*;
import java.time.Instant;

@Entity
@Table(name = "app_state")
public class AppStateEntity {
    @Id
    private Long id = 1L;

    @Lob
    @Column(nullable = false, columnDefinition = "CLOB")
    private String payload;

    @Version
    private long version;

    @Column(nullable = false)
    private Instant updatedAt = Instant.now();

    public Long getId() {
        return id;
    }

    public void setId(Long id) {
        this.id = id;
    }

    public String getPayload() {
        return payload;
    }

    public void setPayload(String payload) {
        this.payload = payload;
    }

    public long getVersion() {
        return version;
    }

    public void setVersion(long version) {
        this.version = version;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }

    public void setUpdatedAt(Instant updatedAt) {
        this.updatedAt = updatedAt;
    }
}
