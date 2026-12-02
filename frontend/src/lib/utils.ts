import type { AppState, Subject, StudyTask } from '../types';

export function toISODate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function parseISODate(value: string): Date {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day, 12, 0, 0);
}

export function addDays(value: string | Date, amount: number): Date {
  const date = typeof value === 'string' ? parseISODate(value) : new Date(value);
  date.setDate(date.getDate() + amount);
  return date;
}

export function startOfWeek(value: string | Date): Date {
  const date = typeof value === 'string' ? parseISODate(value) : new Date(value);
  const day = date.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  date.setDate(date.getDate() + diff);
  date.setHours(12, 0, 0, 0);
  return date;
}

export function formatDate(value: string | Date, options: Intl.DateTimeFormatOptions = { day: '2-digit', month: '2-digit', year: 'numeric' }): string {
  const date = typeof value === 'string' ? parseISODate(value) : value;
  return new Intl.DateTimeFormat('vi-VN', options).format(date);
}

export function formatWeekday(value: string | Date): string {
  const date = typeof value === 'string' ? parseISODate(value) : value;
  return new Intl.DateTimeFormat('vi-VN', { weekday: 'long' }).format(date);
}

export function minutesToHours(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} phút`;
  if (rest === 0) return `${hours} giờ`;
  return `${hours}g ${rest}p`;
}

export function getSubject(state: AppState, subjectId: string): Subject | undefined {
  return state.subjects.find((subject) => subject.id === subjectId);
}

export function getSubjectMastery(subject: Subject): number {
  if (!subject.topics.length) return 0;
  return Math.round(subject.topics.reduce((total, topic) => total + topic.mastery, 0) / subject.topics.length);
}

export function getOverallMastery(state: AppState): number {
  const topics = state.subjects.flatMap((subject) => subject.topics);
  if (!topics.length) return 0;
  return Math.round(topics.reduce((total, topic) => total + topic.mastery, 0) / topics.length);
}

export function getTaskMinutes(tasks: StudyTask[]): number {
  return tasks.reduce((total, task) => total + task.durationMinutes, 0);
}

export function getStreak(state: AppState): number {
  const completed = new Set(state.tasks.filter((task) => task.status === 'DONE').map((task) => task.date));
  let cursor = new Date();
  cursor.setHours(12, 0, 0, 0);
  if (!completed.has(toISODate(cursor))) cursor = addDays(cursor, -1);
  let streak = 0;
  while (completed.has(toISODate(cursor))) {
    streak += 1;
    cursor = addDays(cursor, -1);
  }
  return streak;
}

export function getTaskTypeLabel(type: StudyTask['type']): string {
  return { LEARN: 'Học mới', PRACTICE: 'Thực hành', REVIEW: 'Ôn tập', EXAM: 'Luyện đề' }[type];
}

export function getFocusModeLabel(mode: ProfileFocusMode): string {
  return { BALANCED: 'Cân bằng', EXAM: 'Tập trung thi cử', STEADY: 'Ổn định nhịp học' }[mode];
}

type ProfileFocusMode = AppState['profile']['focusMode'];

export function classNames(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ');
}

export function relativeDeadline(value: string | null): string {
  if (!value) return 'Chưa đặt hạn';
  const days = Math.ceil((parseISODate(value).getTime() - parseISODate(toISODate(new Date())).getTime()) / 86_400_000);
  if (days < 0) return `Quá hạn ${Math.abs(days)} ngày`;
  if (days === 0) return 'Hạn hôm nay';
  if (days === 1) return 'Còn 1 ngày';
  return `Còn ${days} ngày`;
}
