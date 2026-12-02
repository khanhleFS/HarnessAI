import {
  ArrowRight, BookOpen, BrainCircuit, CalendarCheck2, CalendarDays, CheckCircle2, Clock3, Flame,
  Sparkles, Target, TrendingUp, Zap,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useApp } from '../lib/AppContext';
import { TaskItem } from '../components/TaskItem';
import { ProgressRing } from '../components/ProgressRing';
import { EmptyState } from '../components/EmptyState';
import {
  addDays, formatDate, formatWeekday, getOverallMastery, getStreak, getSubject, getSubjectMastery,
  getTaskMinutes, minutesToHours, parseISODate, relativeDeadline, startOfWeek, toISODate,
} from '../lib/utils';
import type { PageKey } from '../types';

export function DashboardPage({ onNavigate }: { onNavigate: (page: PageKey) => void }) {
  const { state, updateTaskStatus } = useApp();
  if (!state) return null;
  const today = toISODate(new Date());
  const todayTasks = state.tasks.filter((task) => task.date === today).sort((a, b) => a.startTime.localeCompare(b.startTime));
  const doneToday = todayTasks.filter((task) => task.status === 'DONE').length;
  const upcoming = state.tasks.filter((task) => task.status === 'PLANNED' && task.date >= today)
    .sort((a, b) => `${a.date}${a.startTime}`.localeCompare(`${b.date}${b.startTime}`));
  const nextTask = upcoming[0];
  const weekStart = startOfWeek(today);
  const weekDays = Array.from({ length: 7 }, (_, index) => addDays(weekStart, index));
  const chartData = weekDays.map((date) => {
    const iso = toISODate(date);
    const tasks = state.tasks.filter((task) => task.date === iso);
    return {
      day: formatWeekday(date).replace('thứ ', 'T').replace('chủ nhật', 'CN').replace('thứ bảy', 'T7'),
      planned: Math.round(getTaskMinutes(tasks) / 6) / 10,
      done: Math.round(getTaskMinutes(tasks.filter((task) => task.status === 'DONE')) / 6) / 10,
    };
  });
  const weekTasks = state.tasks.filter((task) => task.date >= toISODate(weekStart) && task.date <= toISODate(addDays(weekStart, 6)));
  const weekMinutes = getTaskMinutes(weekTasks);
  const weekProgress = Math.min(100, Math.round(weekMinutes / (state.profile.weeklyGoalHours * 60) * 100));
  const mastery = getOverallMastery(state);
  const deadlines = state.subjects.filter((subject) => subject.deadline).sort((a, b) => (a.deadline || '').localeCompare(b.deadline || '')).slice(0, 3);
  const focusScore = Math.round(mastery * 0.45 + weekProgress * 0.35 + Math.min(doneToday * 10, 20));

  return (
    <div className="dashboard-page">
      <section className="hero-card">
        <div className="hero-orb orb-one" /><div className="hero-orb orb-two" />
        <div className="hero-content">
          <span className="hero-kicker"><Sparkles size={15} /> KHÔNG GIAN HỌC TẬP THÔNG MINH</span>
          <h3>Chào {state.profile.name},<br />tiến thêm một bước hôm nay.</h3>
          <p>{nextTask ? `Phiên tiếp theo: ${nextTask.title} lúc ${nextTask.startTime}.` : 'Bạn chưa có phiên học sắp tới. Hãy để AI Planner sắp xếp nhịp học phù hợp.'}</p>
          <div className="hero-actions"><button className="button hero-button" onClick={() => onNavigate('planner')}><Sparkles size={17} /> Tạo kế hoạch mới</button><button className="hero-link" onClick={() => onNavigate('calendar')}>Xem lịch học <ArrowRight size={16} /></button></div>
        </div>
        <div className="hero-visual">
          <div className="hero-float-card float-top"><span className="float-icon"><BrainCircuit size={18} /></span><div><small>AI STATUS</small><strong>Đang đồng hành</strong></div><i /></div>
          <div className="hero-progress"><ProgressRing value={weekProgress} size={142} stroke={11} color="#c8ff83" label={`${weekProgress}% mục tiêu tuần`} /><span>MỤC TIÊU TUẦN</span></div>
          <div className="hero-float-card float-bottom"><span className="float-icon orange"><Flame size={18} /></span><div><small>CHUỖI HỌC</small><strong>{getStreak(state)} ngày liên tiếp</strong></div></div>
        </div>
      </section>

      <section className="stats-grid">
        <StatCard icon={CalendarCheck2} tone="violet" label="Phiên hôm nay" value={`${doneToday}/${todayTasks.length}`} hint={todayTasks.length ? `${todayTasks.length - doneToday} phiên cần hoàn thành` : 'Chưa có lịch hôm nay'} />
        <StatCard icon={Clock3} tone="blue" label="Thời gian tuần này" value={minutesToHours(weekMinutes)} hint={`Mục tiêu ${state.profile.weeklyGoalHours} giờ`} progress={weekProgress} />
        <StatCard icon={Flame} tone="orange" label="Chuỗi học tập" value={`${getStreak(state)} ngày`} hint="Duy trì nhịp học mỗi ngày" />
        <StatCard icon={Target} tone="green" label="Mức thành thạo" value={`${mastery}%`} hint={`${state.subjects.length} môn đang theo dõi`} progress={mastery} />
      </section>

      <div className="dashboard-grid">
        <section className="panel today-panel">
          <div className="panel-header"><div><span className="panel-kicker">LỊCH TRONG NGÀY</span><h3>Phiên học hôm nay</h3></div><button className="text-button" onClick={() => onNavigate('calendar')}>Xem tất cả <ArrowRight size={15} /></button></div>
          <div className="task-list">
            {todayTasks.length ? todayTasks.slice(0, 4).map((task) => <TaskItem key={task.id} task={task} subject={getSubject(state, task.subjectId)} onStatus={(id, status) => void updateTaskStatus(id, status)} />) :
              <EmptyState icon={CalendarDays} title="Hôm nay chưa có phiên học" description="Tạo kế hoạch để bắt đầu với một phiên học phù hợp." action={<button className="button button-primary button-small" onClick={() => onNavigate('planner')}>Lập kế hoạch</button>} />}
          </div>
          {todayTasks.length > 0 && <div className="today-summary"><CheckCircle2 size={17} /><span>Bạn đã hoàn thành <strong>{doneToday}</strong> phiên. Mỗi phiên nhỏ đều là tiến bộ.</span></div>}
        </section>

        <section className="panel weekly-panel">
          <div className="panel-header"><div><span className="panel-kicker">NHỊP HỌC TẬP</span><h3>Thời lượng 7 ngày</h3></div><div className="chart-legend"><span><i className="legend-planned" /> Kế hoạch</span><span><i className="legend-done" /> Hoàn thành</span></div></div>
          <div className="chart-wrap"><ResponsiveContainer width="100%" height="100%"><BarChart data={chartData} barGap={4}><CartesianGrid vertical={false} stroke="#eef0f6" /><XAxis dataKey="day" axisLine={false} tickLine={false} tick={{ fill: '#8a90a5', fontSize: 12 }} /><YAxis axisLine={false} tickLine={false} tick={{ fill: '#a0a5b5', fontSize: 11 }} width={28} /><Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #ececf4', boxShadow: '0 8px 30px rgba(20,20,50,.08)' }} formatter={(value) => [`${value} giờ`]} /><Bar dataKey="planned" fill="#ddd8ff" radius={[6, 6, 2, 2]} maxBarSize={22} /><Bar dataKey="done" fill="#7567f8" radius={[6, 6, 2, 2]} maxBarSize={22} /></BarChart></ResponsiveContainer></div>
          <div className="weekly-footer"><TrendingUp size={17} /><span>{weekProgress >= 100 ? 'Bạn đã đạt mục tiêu tuần. Hãy giữ nhịp và dành thời gian nghỉ.' : `Còn ${minutesToHours(Math.max(0, state.profile.weeklyGoalHours * 60 - weekMinutes))} để hoàn thành mục tiêu tuần.`}</span></div>
        </section>

        <section className="panel focus-panel">
          <div className="panel-header"><div><span className="panel-kicker">CHỈ SỐ HÔM NAY</span><h3>Focus Score</h3></div><Zap size={19} className="text-violet" /></div>
          <div className="focus-content"><ProgressRing value={focusScore} size={118} stroke={10} /><div><strong>{focusScore >= 75 ? 'Đang rất tập trung' : focusScore >= 45 ? 'Nhịp học ổn định' : 'Cần khởi động nhẹ'}</strong><p>{focusScore >= 75 ? 'Tiếp tục giữ mục tiêu rõ ràng cho từng phiên.' : 'Bắt đầu với 25 phút và một nhiệm vụ dễ hoàn thành.'}</p></div></div>
          <div className="focus-tip"><BrainCircuit size={17} /><span>Mẹo: ghi lại một câu hỏi trước khi học để tăng mức độ ghi nhớ.</span></div>
        </section>

        <section className="panel deadline-panel">
          <div className="panel-header"><div><span className="panel-kicker">ƯU TIÊN SẮP TỚI</span><h3>Deadline gần nhất</h3></div><button className="icon-button" onClick={() => onNavigate('subjects')}><ArrowRight size={17} /></button></div>
          <div className="deadline-list">
            {deadlines.length ? deadlines.map((subject) => <button className="deadline-item" key={subject.id} onClick={() => onNavigate('subjects')}><span className="subject-icon" style={{ background: `${subject.color}18`, color: subject.color }}><BookOpen size={18} /></span><div><strong>{subject.name}</strong><span>{relativeDeadline(subject.deadline)}</span></div><div className="mini-progress"><i style={{ width: `${getSubjectMastery(subject)}%`, background: subject.color }} /></div></button>) : <p className="muted-copy">Chưa có deadline. Hãy thêm mốc thời gian cho môn học.</p>}
          </div>
        </section>

        <section className="coach-banner">
          <div className="coach-banner-icon"><BrainCircuit size={26} /></div>
          <div><span>AI COACH · HIỂU NGỮ CẢNH</span><h3>Cần một lời khuyên cho hôm nay?</h3><p>Hỏi về cách chia thời gian, ôn tập hoặc xử lý khi học quá tải.</p></div>
          <button className="button coach-button" onClick={() => onNavigate('coach')}>Trò chuyện ngay <ArrowRight size={16} /></button>
        </section>
      </div>
    </div>
  );
}

function StatCard({ icon: Icon, tone, label, value, hint, progress }: {
  icon: typeof Clock3; tone: string; label: string; value: string; hint: string; progress?: number;
}) {
  return (
    <div className="stat-card"><div className={`stat-icon stat-${tone}`}><Icon size={21} /></div><div className="stat-copy"><span>{label}</span><strong>{value}</strong><small>{hint}</small></div>{progress !== undefined && <div className="stat-progress"><i style={{ width: `${progress}%` }} /></div>}</div>
  );
}
