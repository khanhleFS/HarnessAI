import { describe, expect, it } from 'vitest';
import type { AppState, StudyTask } from '../types';
import {
  addDays, classNames, formatDate, getFocusModeLabel, getOverallMastery, getStreak,
  getSubjectMastery, getTaskMinutes, getTaskTypeLabel, minutesToHours, parseISODate,
  relativeDeadline, startOfWeek, toISODate,
} from './utils';

function task(date: string, status: StudyTask['status'] = 'PLANNED', durationMinutes = 45): StudyTask {
  return {
    id: `${date}-${status}`,
    subjectId: 'subject-1',
    topicId: 'topic-1',
    title: 'Phiên học',
    date,
    startTime: '18:00',
    endTime: '18:45',
    durationMinutes,
    type: 'LEARN',
    status,
    priority: 3,
    generatedAt: `${date}T10:00:00`,
  };
}

function state(tasks: StudyTask[] = []): AppState {
  return {
    schemaVersion: 1,
    profile: {
      name: 'Học viên', educationLevel: 'Đại học', weeklyGoalHours: 10, dailyMaxHours: 4,
      sessionMinutes: 45, breakMinutes: 10, studyDays: [1, 2, 3, 4, 5], preferredStart: '18:00',
      preferredEnd: '21:30', focusMode: 'BALANCED', aiEnabled: true, examDate: null,
    },
    subjects: [
      {
        id: 'subject-1', name: 'Lập trình', color: '#7567F8', difficulty: 3, priority: 5,
        targetHours: 20, deadline: null, examDate: null,
        topics: [
          { id: 'topic-1', name: 'React', estimatedMinutes: 90, completed: false, mastery: 40, lastReviewed: null, nextReview: null },
          { id: 'topic-2', name: 'TypeScript', estimatedMinutes: 60, completed: false, mastery: 80, lastReviewed: null, nextReview: null },
        ],
      },
    ],
    tasks,
    chatMessages: [],
    revision: 1,
  };
}

describe('date helpers', () => {
  it('uses local calendar parts instead of UTC conversion', () => {
    const date = new Date(2026, 10, 30, 23, 30);
    expect(toISODate(date)).toBe('2026-11-30');
    expect(parseISODate('2026-11-30').getDate()).toBe(30);
    expect(parseISODate('2026-11-30').getHours()).toBe(12);
  });

  it('adds days across month boundaries and finds Monday week start', () => {
    expect(toISODate(addDays('2026-11-30', 1))).toBe('2026-12-01');
    expect(toISODate(addDays(new Date(2026, 0, 1), -1))).toBe('2025-12-31');
    expect(toISODate(startOfWeek('2026-11-30'))).toBe('2026-11-30');
    expect(toISODate(startOfWeek('2026-12-06'))).toBe('2026-11-30');
  });

  it('formats Vietnamese dates and relative deadlines', () => {
    expect(formatDate('2026-11-30', { day: '2-digit', month: '2-digit', year: 'numeric' })).toBe('30/11/2026');
    expect(relativeDeadline(null)).toBe('Chưa đặt hạn');
    expect(relativeDeadline(toISODate(new Date()))).toBe('Hạn hôm nay');
    expect(relativeDeadline(toISODate(addDays(new Date(), 1)))).toBe('Còn 1 ngày');
    expect(relativeDeadline(toISODate(addDays(new Date(), -2)))).toBe('Quá hạn 2 ngày');
  });
});

describe('learning metrics', () => {
  it('calculates subject and overall mastery', () => {
    const value = state();
    expect(getSubjectMastery(value.subjects[0])).toBe(60);
    expect(getOverallMastery(value)).toBe(60);
    value.subjects[0].topics = [];
    expect(getSubjectMastery(value.subjects[0])).toBe(0);
    expect(getOverallMastery(value)).toBe(0);
  });

  it('sums task duration and formats minutes', () => {
    expect(getTaskMinutes([task('2026-11-30', 'PLANNED', 45), task('2026-11-30', 'DONE', 30)])).toBe(75);
    expect(minutesToHours(45)).toBe('45 phút');
    expect(minutesToHours(60)).toBe('1 giờ');
    expect(minutesToHours(75)).toBe('1g 15p');
  });

  it('counts consecutive completed days and allows yesterday as the latest day', () => {
    const today = toISODate(new Date());
    expect(getStreak(state([task(today, 'DONE'), task(toISODate(addDays(today, -1)), 'DONE'), task(toISODate(addDays(today, -2)), 'PLANNED')]))).toBe(2);
    expect(getStreak(state([task(toISODate(addDays(today, -1)), 'DONE')]))).toBe(1);
    expect(getStreak(state([task(today, 'PLANNED')]))).toBe(0);
  });
});

describe('labels', () => {
  it('returns Vietnamese task and focus-mode labels', () => {
    expect(getTaskTypeLabel('REVIEW')).toBe('Ôn tập');
    expect(getFocusModeLabel('EXAM')).toBe('Tập trung thi cử');
    expect(classNames('button', false, null, undefined, 'active')).toBe('button active');
  });
});
