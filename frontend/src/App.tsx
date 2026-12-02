import { useState } from 'react';
import {
  BarChart3, Bot, BrainCircuit, CalendarDays, ChevronRight, CircleHelp, LayoutDashboard, Menu,
  Settings, Sparkles, Target, X, BookOpenCheck,
} from 'lucide-react';
import { AppProvider, useApp } from './lib/AppContext';
import { Toast } from './components/Toast';
import { DashboardPage } from './pages/DashboardPage';
import { PlannerPage } from './pages/PlannerPage';
import { CalendarPage } from './pages/CalendarPage';
import { SubjectsPage } from './pages/SubjectsPage';
import { CoachPage } from './pages/CoachPage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { SettingsPage } from './pages/SettingsPage';
import { formatDate, getTaskMinutes, startOfWeek, addDays, toISODate } from './lib/utils';
import type { PageKey } from './types';

const navigation: Array<{ key: PageKey; label: string; icon: typeof LayoutDashboard; section: string }> = [
  { key: 'dashboard', label: 'Tổng quan', icon: LayoutDashboard, section: 'Học tập' },
  { key: 'planner', label: 'AI Planner', icon: Sparkles, section: 'Học tập' },
  { key: 'calendar', label: 'Lịch học', icon: CalendarDays, section: 'Học tập' },
  { key: 'subjects', label: 'Môn học', icon: BookOpenCheck, section: 'Học tập' },
  { key: 'coach', label: 'AI Coach', icon: Bot, section: 'Học tập' },
  { key: 'analytics', label: 'Phân tích', icon: BarChart3, section: 'Học tập' },
  { key: 'settings', label: 'Cài đặt', icon: Settings, section: 'Hệ thống' },
];

const pageMeta: Record<PageKey, { title: string; subtitle: string }> = {
  dashboard: { title: 'Tổng quan', subtitle: 'Một góc nhìn rõ ràng về hành trình học tập của bạn' },
  planner: { title: 'AI Planner', subtitle: 'Từ mục tiêu đến kế hoạch học tập đã được kiểm chứng' },
  calendar: { title: 'Lịch học', subtitle: 'Sắp xếp thời gian và theo dõi từng phiên học' },
  subjects: { title: 'Môn học', subtitle: 'Quản lý chủ đề, mức độ ưu tiên và tiến độ thành thạo' },
  coach: { title: 'AI Coach', subtitle: 'Đối thoại với trợ lý hiểu ngữ cảnh học tập của bạn' },
  analytics: { title: 'Phân tích', subtitle: 'Dữ liệu giúp bạn học đúng nhịp và đúng mục tiêu' },
  settings: { title: 'Cài đặt', subtitle: 'Cấu hình hồ sơ, AI và dữ liệu cá nhân' },
};

function AppShell() {
  const { state, system, loading, error, refresh, updateTaskStatus } = useApp();
  const [page, setPage] = useState<PageKey>('dashboard');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  const navigate = (next: PageKey) => {
    setPage(next);
    setMobileOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (loading) {
    return (
      <div className="app-loading">
        <div className="loading-logo"><BrainCircuit size={34} /></div>
        <strong>Harness Study Planner</strong>
        <span>Đang khởi tạo không gian học tập...</span>
        <div className="loading-bar"><i /></div>
      </div>
    );
  }

  if (error || !state) {
    return (
      <div className="app-loading error-screen">
        <CircleHelp size={42} />
        <strong>Không thể kết nối Study Planner</strong>
        <span>{error || 'Dữ liệu chưa sẵn sàng'}</span>
        <button className="button button-primary" onClick={() => void refresh()}>Thử kết nối lại</button>
        <small>Hãy chắc chắn Spring Boot API đang chạy tại cổng 3001.</small>
      </div>
    );
  }

  const today = toISODate(new Date());
  const weekStart = startOfWeek(today);
  const weekMinutes = getTaskMinutes(state.tasks.filter((task) => {
    const date = task.date;
    return date >= toISODate(weekStart) && date <= toISODate(addDays(weekStart, 6));
  }));
  const weeklyProgress = Math.min(100, Math.round(weekMinutes / (state.profile.weeklyGoalHours * 60) * 100));

  return (
    <div className="app-shell">
      {mobileOpen && <button className="sidebar-scrim" onClick={() => setMobileOpen(false)} aria-label="Đóng menu" />}
      <aside className={`sidebar ${mobileOpen ? 'sidebar-open' : ''}`}>
        <div className="brand">
          <div className="brand-mark"><BrainCircuit size={25} /></div>
          <div><strong>Harness</strong><span>Study Planner</span></div>
          <button className="sidebar-close" onClick={() => setMobileOpen(false)} aria-label="Đóng menu"><X size={18} /></button>
        </div>
        <div className="workspace-label"><span className="workspace-dot" /> Không gian cá nhân <ChevronRight size={14} /></div>
        <nav className="sidebar-nav">
          {['Học tập', 'Hệ thống'].map((section) => (
            <div className="nav-section" key={section}>
              <span className="nav-section-title">{section}</span>
              {navigation.filter((item) => item.section === section).map((item) => (
                <button key={item.key} className={`nav-item ${page === item.key ? 'active' : ''}`} onClick={() => navigate(item.key)}>
                  <item.icon size={19} />
                  <span>{item.label}</span>
                  {item.key === 'coach' && <i className="nav-ai-dot" />}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-goal">
          <div className="goal-icon"><Target size={18} /></div>
          <div className="goal-copy"><span>Mục tiêu tuần</span><strong>{weeklyProgress}%</strong></div>
          <div className="goal-progress"><i style={{ width: `${weeklyProgress}%` }} /></div>
          <small>{Math.round(weekMinutes / 60 * 10) / 10} / {state.profile.weeklyGoalHours} giờ</small>
        </div>
        <button className="sidebar-help" onClick={() => setHelpOpen(true)}><CircleHelp size={18} /> Trợ giúp & kiến trúc</button>
      </aside>

      <div className="app-main">
        <header className="topbar">
          <div className="topbar-left">
            <button className="mobile-menu" onClick={() => setMobileOpen(true)} aria-label="Mở menu"><Menu size={22} /></button>
            <div className="breadcrumb"><span>Workspace</span><ChevronRight size={14} /><strong>{pageMeta[page].title}</strong></div>
          </div>
          <div className="topbar-right">
            <div className="date-chip"><CalendarDays size={16} /><span>{formatDate(new Date(), { weekday: 'short', day: '2-digit', month: '2-digit' })}</span></div>
            <div className={`ai-chip ${system?.aiConfigured ? 'connected' : ''}`} title={system?.aiConfigured ? 'AI provider đã cấu hình' : 'Đang dùng Local AI Coach'}>
              <span /> {system?.aiConfigured ? 'AI Connected' : 'Local AI'}
            </div>
            <button className="avatar" onClick={() => navigate('settings')} aria-label="Mở cài đặt cá nhân">{state.profile.name.charAt(0).toUpperCase()}</button>
          </div>
        </header>

        <main className="page-content">
          <div className="page-heading-strip"><div><h2>{pageMeta[page].title}</h2><p>{pageMeta[page].subtitle}</p></div></div>
          {page === 'dashboard' && <DashboardPage onNavigate={navigate} />}
          {page === 'planner' && <PlannerPage onNavigate={navigate} />}
          {page === 'calendar' && <CalendarPage onTaskStatus={updateTaskStatus} onNavigate={navigate} />}
          {page === 'subjects' && <SubjectsPage />}
          {page === 'coach' && <CoachPage />}
          {page === 'analytics' && <AnalyticsPage onNavigate={navigate} />}
          {page === 'settings' && <SettingsPage />}
        </main>
      </div>

      <Toast />
      {helpOpen && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setHelpOpen(false); }}>
          <div className="modal modal-large help-modal" role="dialog" aria-modal="true">
            <div className="modal-header"><div><h2>Harness Engineering trong ứng dụng</h2><p>Ứng dụng được tổ chức thành các tầng kiểm soát riêng biệt.</p></div><button className="icon-button" onClick={() => setHelpOpen(false)}><X size={20} /></button></div>
            <div className="modal-body help-grid">
              {[
                ['Context Agent', 'Nạp hồ sơ, môn học, deadline và lịch đã hoàn thành.'],
                ['Planner Agent', 'Phân bổ phiên học theo ưu tiên, độ khó và thời gian rảnh.'],
                ['Reviewer Agent', 'Chặn lịch trùng, vượt giờ học và dữ liệu không hợp lệ.'],
                ['Insight Agent', 'Tổng hợp chỉ số, cảnh báo capacity và gợi ý học tập.'],
                ['Coach Agent', 'Trả lời theo ngữ cảnh; tự chuyển Local AI khi provider lỗi.'],
                ['Observability', 'Mỗi yêu cầu có Request ID, log thời gian và trace kế hoạch.'],
              ].map(([title, description]) => <div className="help-card" key={title}><Sparkles size={18} /><strong>{title}</strong><p>{description}</p></div>)}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return <AppProvider><AppShell /></AppProvider>;
}
