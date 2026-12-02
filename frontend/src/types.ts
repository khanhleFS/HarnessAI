export type TaskType = 'LEARN' | 'PRACTICE' | 'REVIEW' | 'EXAM';
export type TaskStatus = 'PLANNED' | 'DONE' | 'SKIPPED';
export type FocusMode = 'BALANCED' | 'EXAM' | 'STEADY';

export interface Profile {
  name: string;
  educationLevel: string;
  weeklyGoalHours: number;
  dailyMaxHours: number;
  sessionMinutes: number;
  breakMinutes: number;
  studyDays: number[];
  preferredStart: string;
  preferredEnd: string;
  focusMode: FocusMode;
  aiEnabled: boolean;
  examDate: string | null;
}

export interface Topic {
  id: string;
  name: string;
  estimatedMinutes: number;
  completed: boolean;
  mastery: number;
  lastReviewed: string | null;
  nextReview: string | null;
}

export interface Subject {
  id: string;
  name: string;
  color: string;
  difficulty: number;
  priority: number;
  targetHours: number;
  deadline: string | null;
  examDate: string | null;
  topics: Topic[];
}

export interface StudyTask {
  id: string;
  subjectId: string;
  topicId: string;
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  type: TaskType;
  status: TaskStatus;
  priority: number;
  generatedAt: string;
}

export interface ChatMessage {
  id: string;
  role: 'USER' | 'ASSISTANT';
  content: string;
  source: 'LOCAL' | 'OPENAI' | 'OLLAMA';
  createdAt: string;
}

export interface AppState {
  schemaVersion: number;
  profile: Profile;
  subjects: Subject[];
  tasks: StudyTask[];
  chatMessages: ChatMessage[];
  revision: number;
}

export interface TraceStep {
  agent: string;
  action: string;
  status: string;
  durationMs: number;
}

export interface PlanningInsight {
  type: string;
  title: string;
  description: string;
}

export interface DayLoad {
  date: string | null;
  label: string;
  taskCount: number;
  hours: number;
}

export interface PlanMetrics {
  taskCount: number;
  totalHours: number;
  subjectCount: number;
  reviewCount: number;
  busiestDay: DayLoad;
}

export interface PlanResponse {
  state: AppState;
  trace: TraceStep[];
  insights: PlanningInsight[];
  metrics: PlanMetrics;
}

export interface ChatResponse {
  message: ChatMessage;
  state: AppState;
  mode: string;
}

export interface SystemStatus {
  application: string;
  version: string;
  aiProvider: string;
  aiModel: string;
  aiConfigured: boolean;
  database: string;
  planningHorizon: string;
}

export interface SubjectInput {
  name: string;
  color: string;
  difficulty: number;
  priority: number;
  targetHours: number;
  deadline: string | null;
  examDate: string | null;
}

export interface TopicInput {
  name: string;
  estimatedMinutes: number;
}

export type PageKey = 'dashboard' | 'planner' | 'calendar' | 'subjects' | 'coach' | 'analytics' | 'settings';
