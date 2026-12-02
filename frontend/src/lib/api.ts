import type {
  AppState, ChatResponse, ChatMessage, PlanResponse, Profile, SubjectInput, SystemStatus, TaskStatus, TopicInput,
} from '../types';

export class ApiError extends Error {
  status: number;
  fields: Array<{ field: string; message: string }>;

  constructor(message: string, status = 500, fields: Array<{ field: string; message: string }> = []) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.fields = fields;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...options,
    cache: 'no-store',
    headers: {
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  });

  if (!response.ok) {
    let message = `Yêu cầu thất bại (${response.status})`;
    let fields: Array<{ field: string; message: string }> = [];
    try {
      const error = await response.json();
      message = error.message || message;
      fields = error.fields || [];
    } catch {
      // The API may return an empty response for proxy-level failures.
    }
    throw new ApiError(message, response.status, fields);
  }

  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export const api = {
  system: () => request<SystemStatus>('/system'),
  state: () => request<AppState>('/state'),
  updateProfile: (profile: Profile) => request<AppState>('/profile', { method: 'PUT', body: JSON.stringify(profile) }),
  addSubject: (input: SubjectInput) => request<AppState>('/subjects', { method: 'POST', body: JSON.stringify(input) }),
  updateSubject: (id: string, input: SubjectInput) => request<AppState>(`/subjects/${id}`, { method: 'PUT', body: JSON.stringify(input) }),
  deleteSubject: (id: string) => request<AppState>(`/subjects/${id}`, { method: 'DELETE' }),
  addTopic: (subjectId: string, input: TopicInput) => request<AppState>(`/subjects/${subjectId}/topics`, { method: 'POST', body: JSON.stringify(input) }),
  updateProgress: (topicId: string, completed: boolean, mastery: number) => request<AppState>(`/topics/${topicId}/progress`, {
    method: 'PATCH', body: JSON.stringify({ completed, mastery }),
  }),
  updateTaskStatus: (id: string, status: TaskStatus) => request<AppState>(`/tasks/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  generatePlan: (startDate: string, days: number, focusMode: Profile['focusMode']) => request<PlanResponse>('/plan/generate', {
    method: 'POST', body: JSON.stringify({ startDate, days, focusMode }),
  }),
  chat: (message: string) => request<ChatResponse>('/chat', { method: 'POST', body: JSON.stringify({ message }) }),
  reset: () => request<AppState>('/state/reset', { method: 'POST', body: JSON.stringify({ confirmed: true }) }),
  export: async () => {
    const response = await fetch('/api/state/export');
    if (!response.ok) throw new ApiError('Không thể xuất dữ liệu', response.status);
    return response.blob();
  },
};

export type { ChatMessage };
