import { useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Clock3, Filter, Plus, Sparkles } from 'lucide-react';
import { useApp } from '../lib/AppContext';
import { EmptyState } from '../components/EmptyState';
import { TaskItem } from '../components/TaskItem';
import { addDays, formatDate, formatWeekday, getSubject, getTaskMinutes, minutesToHours, startOfWeek, toISODate } from '../lib/utils';
import type { PageKey, StudyTask } from '../types';

export function CalendarPage({ onTaskStatus, onNavigate }: { onTaskStatus: (id: string, status: StudyTask['status']) => Promise<boolean>; onNavigate: (page: PageKey) => void }) {
  const { state } = useApp();
  const [weekOffset, setWeekOffset] = useState(0);
  const [subjectFilter, setSubjectFilter] = useState('ALL');
  if (!state) return null;
  const today = toISODate(new Date());
  const weekStart = addDays(startOfWeek(today), weekOffset * 7);
  const days = Array.from({ length: 7 }, (_, index) => addDays(weekStart, index));
  const weekEnd = days[6];
  const tasks = state.tasks.filter((task) => task.date >= toISODate(weekStart) && task.date <= toISODate(weekEnd))
    .filter((task) => subjectFilter === 'ALL' || task.subjectId === subjectFilter)
    .sort((a, b) => `${a.date}${a.startTime}`.localeCompare(`${b.date}${b.startTime}`));

  return (
    <div className="calendar-page">
      <section className="calendar-toolbar panel">
        <div className="week-navigation"><button className="icon-button" onClick={() => setWeekOffset((value) => value - 1)} aria-label="Tuần trước"><ChevronLeft size={19} /></button><div><strong>{formatDate(weekStart, { day: '2-digit', month: 'short' })} – {formatDate(weekEnd, { day: '2-digit', month: 'short', year: 'numeric' })}</strong><span>{weekOffset === 0 ? 'Tuần này' : weekOffset === 1 ? 'Tuần sau' : weekOffset === -1 ? 'Tuần trước' : `Chếch ${Math.abs(weekOffset)} tuần`}</span></div><button className="icon-button" onClick={() => setWeekOffset((value) => value + 1)} aria-label="Tuần sau"><ChevronRight size={19} /></button><button className="button button-secondary button-small" onClick={() => setWeekOffset(0)}>Hôm nay</button></div>
        <div className="calendar-actions"><label className="filter-select"><Filter size={15} /><select value={subjectFilter} onChange={(event) => setSubjectFilter(event.target.value)}><option value="ALL">Tất cả môn học</option>{state.subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.name}</option>)}</select></label><button className="button button-primary button-small" onClick={() => onNavigate('planner')}><Sparkles size={15} /> Lập lịch mới</button></div>
      </section>

      <section className="calendar-summary">
        <div><span className="summary-icon violet"><CalendarDays size={18} /></span><p><strong>{tasks.length}</strong> phiên học trong tuần</p></div>
        <div><span className="summary-icon blue"><Clock3 size={18} /></span><p><strong>{minutesToHours(getTaskMinutes(tasks))}</strong> tổng thời lượng</p></div>
        <div><span className="summary-icon green"><Plus size={18} /></span><p><strong>{tasks.filter((task) => task.type === 'REVIEW').length}</strong> phiên ôn tập</p></div>
      </section>

      <section className="week-calendar">
        {days.map((date) => {
          const iso = toISODate(date);
          const dayTasks = tasks.filter((task) => task.date === iso);
          const isToday = iso === today;
          return (
            <div className={`calendar-day ${isToday ? 'is-today' : ''}`} key={iso}>
              <div className="calendar-day-header"><span>{formatWeekday(date)}</span><strong>{date.getDate()}</strong>{isToday && <small>HÔM NAY</small>}</div>
              <div className="calendar-day-body">
                {dayTasks.length ? dayTasks.map((task) => <TaskItem key={task.id} task={task} subject={getSubject(state, task.subjectId)} onStatus={(id, status) => void onTaskStatus(id, status)} compact />) : <div className="calendar-empty"><span /> <small>{state.profile.studyDays.includes(date.getDay() === 0 ? 7 : date.getDay()) ? 'Còn trống' : 'Ngày nghỉ'}</small></div>}
              </div>
              <div className="calendar-day-total">{dayTasks.length ? minutesToHours(getTaskMinutes(dayTasks)) : '—'}</div>
            </div>
          );
        })}
      </section>
      {!tasks.length && <section className="panel"><EmptyState icon={CalendarDays} title="Không có lịch trong tuần này" description="Bạn có thể quay lại tuần hiện tại hoặc tạo kế hoạch mới." action={<button className="button button-primary" onClick={() => onNavigate('planner')}>Tạo kế hoạch</button>} /></section>}
    </div>
  );
}
