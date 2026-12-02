package com.harness.studyplanner.repository;

import com.harness.studyplanner.entity.AppStateEntity;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

@Repository
public interface AppStateRepository extends JpaRepository<AppStateEntity, Long> {
}
