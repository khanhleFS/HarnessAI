import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, ApiError } from './api';
import type {
  AppState, ChatResponse, PlanResponse, Profile, SubjectInput, SystemStatus, TaskStatus, TopicInput,
} from '../types';

type ToastTone = 'success' | 'error' | 'info';
interface ToastState { id: number; message: string; tone: ToastTone }

interface AppContextValue {
  state: AppState | null;
  system: SystemStatus | null;
  loading: boolean;
  busy: boolean;
  chatBusy: boolean;
  error: string | null;
  toast: ToastState | null;
  lastPlan: PlanResponse | null;
  refresh: () => Promise<void>;
  notify: (message: string, tone?: ToastTone) => void;
  dismissToast: () => void;
  updateProfile: (profile: Profile) => Promise<boolean>;
  addSubject: (input: SubjectInput) => Promise<boolean>;
  updateSubject: (id: string, input: SubjectInput) => Promise<boolean>;
  deleteSubject: (id: string) => Promise<boolean>;
  addTopic: (subjectId: string, input: TopicInput) => Promise<boolean>;
  updateProgress: (topicId: string, completed: boolean, mastery: number) => Promise<boolean>;
  updateTaskStatus: (id: string, status: TaskStatus) => Promise<boolean>;
  generatePlan: (startDate: string, days: number, focusMode: Profile['focusMode']) => Promise<PlanResponse | null>;
  sendMessage: (message: string) => Promise<ChatResponse | null>;
  reset: () => Promise<boolean>;
  exportData: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AppState | null>(null);
  const [system, setSystem] = useState<SystemStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [chatBusy, setChatBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [lastPlan, setLastPlan] = useState<PlanResponse | null>(null);
  const toastId = useRef(0);

  const notify = useCallback((message: string, tone: ToastTone = 'info') => {
    toastId.current += 1;
    setToast({ id: toastId.current, message, tone });
  }, []);

  const dismissToast = useCallback(() => setToast(null), []);

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const [nextState, nextSystem] = await Promise.all([api.state(), api.system()]);
      setState(nextState);
      setSystem(nextSystem);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : 'Không thể kết nối API';
      setError(message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const execute = useCallback(async (action: () => Promise<AppState>, success?: string): Promise<boolean> => {
    setBusy(true);
    try {
      const next = await action();
      setState(next);
      if (success) notify(success, 'success');
      return true;
    } catch (caught) {
      const message = caught instanceof ApiError || caught instanceof Error ? caught.message : 'Thao tác thất bại';
      notify(message, 'error');
      return false;
    } finally {
      setBusy(false);
    }
  }, [notify]);

  const updateProfile = useCallback((profile: Profile) => execute(() => api.updateProfile(profile), 'Đã lưu hồ sơ học tập'), [execute]);
  const addSubject = useCallback((input: SubjectInput) => execute(() => api.addSubject(input), 'Đã thêm môn học'), [execute]);
  const updateSubject = useCallback((id: string, input: SubjectInput) => execute(() => api.updateSubject(id, input), 'Đã cập nhật môn học'), [execute]);
  const deleteSubject = useCallback((id: string) => execute(() => api.deleteSubject(id), 'Đã xóa môn học'), [execute]);
  const addTopic = useCallback((subjectId: string, input: TopicInput) => execute(() => api.addTopic(subjectId, input), 'Đã thêm chủ đề'), [execute]);
  const updateProgress = useCallback((topicId: string, completed: boolean, mastery: number) => execute(
    () => api.updateProgress(topicId, completed, mastery), 'Đã cập nhật tiến độ',
  ), [execute]);
  const updateTaskStatus = useCallback((id: string, status: TaskStatus) => execute(
    () => api.updateTaskStatus(id, status), status === 'DONE' ? 'Hoàn thành phiên học' : 'Đã cập nhật phiên học',
  ), [execute]);

  const generatePlan = useCallback(async (startDate: string, days: number, focusMode: Profile['focusMode']) => {
    setBusy(true);
    try {
      const response = await api.generatePlan(startDate, days, focusMode);
      setState(response.state);
      setLastPlan(response);
      notify('AI Planner đã tạo và kiểm tra kế hoạch mới', 'success');
      return response;
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Không thể tạo kế hoạch', 'error');
      return null;
    } finally {
      setBusy(false);
    }
  }, [notify]);

  const sendMessage = useCallback(async (message: string) => {
    setChatBusy(true);
    try {
      const response = await api.chat(message);
      setState(response.state);
      return response;
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Không thể gửi tin nhắn', 'error');
      return null;
    } finally {
      setChatBusy(false);
    }
  }, [notify]);

  const reset = useCallback(async () => {
    const success = await execute(() => api.reset(), 'Đã khôi phục dữ liệu mẫu');
    if (success) setLastPlan(null);
    return success;
  }, [execute]);

  const exportData = useCallback(async () => {
    try {
      const blob = await api.export();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `harness-study-planner-${new Date().toISOString().slice(0, 10)}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      notify('Đã xuất bản sao dữ liệu', 'success');
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Không thể xuất dữ liệu', 'error');
    }
  }, [notify]);

  const value = useMemo<AppContextValue>(() => ({
    state, system, loading, busy, chatBusy, error, toast, lastPlan, refresh, notify, dismissToast,
    updateProfile, addSubject, updateSubject, deleteSubject, addTopic, updateProgress, updateTaskStatus,
    generatePlan, sendMessage, reset, exportData,
  }), [state, system, loading, busy, chatBusy, error, toast, lastPlan, refresh, notify, dismissToast,
    updateProfile, addSubject, updateSubject, deleteSubject, addTopic, updateProgress, updateTaskStatus,
    generatePlan, sendMessage, reset, exportData]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp must be used inside AppProvider');
  return context;
}
