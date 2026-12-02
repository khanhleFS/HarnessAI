import { ArrowRight, Award, BookOpen, CalendarCheck2, Clock3, Target, TrendingUp } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useApp } from '../lib/AppContext';
import { ProgressRing } from '../components/ProgressRing';
import { addDays, formatDate, getOverallMastery, getStreak, getSubjectMastery, getTaskMinutes, minutesToHours, toISODate } from '../lib/utils';
import type { PageKey } from '../types';

export function AnalyticsPage({ onNavigate }: { onNavigate: (page: PageKey) => void }) {
  const { state } = useApp();
  if (!state) return null;
  const today = new Date();
  const days = Array.from({ length: 14 }, (_, index) => addDays(today, index - 13));
  const chartData = days.map((date) => {
    const iso = toISODate(date);
    const tasks = state.tasks.filter((task) => task.date === iso);
    return { date: formatDate(date, { day: '2-digit', month: '2-digit' }), planned: Math.round(getTaskMinutes(tasks) / 6) / 10, done: Math.round(getTaskMinutes(tasks.filter((task) => task.status === 'DONE')) / 6) / 10 };
  });
  const periodTasks = state.tasks.filter((task) => task.date >= toISODate(days[0]) && task.date <= toISODate(today));
  const doneTasks = periodTasks.filter((task) => task.status === 'DONE');
  const completionRate = periodTasks.length ? Math.round(doneTasks.length / periodTasks.length * 100) : 0;
  const totalDoneMinutes = getTaskMinutes(doneTasks);
  const mastery = getOverallMastery(state);
  const distribution = state.subjects.map((subject) => ({ name: subject.name, value: getTaskMinutes(state.tasks.filter((task) => task.subjectId === subject.id)), color: subject.color })).filter((item) => item.value > 0);
  const totalPlanned = distribution.reduce((total, item) => total + item.value, 0);
  const weakest = [...state.subjects].sort((a, b) => getSubjectMastery(a) - getSubjectMastery(b))[0];
  const bestDay = [...chartData].sort((a, b) => b.done - a.done)[0];

  return (
    <div className="analytics-page">
      <section className="analytics-stats">
        <div className="analytics-stat panel"><span className="stat-icon stat-violet"><CalendarCheck2 size={21} /></span><div><span>Tỷ lệ hoàn thành</span><strong>{completionRate}%</strong><small>{doneTasks.length}/{periodTasks.length} phiên trong 14 ngày</small></div></div>
        <div className="analytics-stat panel"><span className="stat-icon stat-blue"><Clock3 size={21} /></span><div><span>Thời gian đã học</span><strong>{minutesToHours(totalDoneMinutes)}</strong><small>Tổng phiên được đánh dấu DONE</small></div></div>
        <div className="analytics-stat panel"><span className="stat-icon stat-orange"><Award size={21} /></span><div><span>Chuỗi học tập</span><strong>{getStreak(state)} ngày</strong><small>Duy trì lịch học đều đặn</small></div></div>
        <div className="analytics-stat panel"><span className="stat-icon stat-green"><Target size={21} /></span><div><span>Thành thạo tổng</span><strong>{mastery}%</strong><small>Trung bình {state.subjects.flatMap((subject) => subject.topics).length} chủ đề</small></div></div>
      </section>

      <div className="analytics-grid">
        <section className="panel analytics-chart-panel"><div className="panel-header"><div><span className="panel-kicker">XU HƯỚNG 14 NGÀY</span><h3>Kế hoạch và thực tế</h3></div><div className="chart-legend"><span><i className="legend-planned" /> Kế hoạch</span><span><i className="legend-done" /> Hoàn thành</span></div></div><div className="area-chart"><ResponsiveContainer width="100%" height="100%"><AreaChart data={chartData} margin={{ left: -18, right: 8, top: 10 }}><defs><linearGradient id="doneGradient" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#7567f8" stopOpacity={0.28} /><stop offset="95%" stopColor="#7567f8" stopOpacity={0} /></linearGradient></defs><CartesianGrid vertical={false} stroke="#eef0f6" /><XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fill: '#9298aa', fontSize: 11 }} interval={2} /><YAxis axisLine={false} tickLine={false} tick={{ fill: '#a0a5b5', fontSize: 11 }} /><Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #ececf4' }} formatter={(value) => [`${value} giờ`]} /><Area type="monotone" dataKey="planned" stroke="#c9c2ff" strokeWidth={2} fill="#f0eeff" /><Area type="monotone" dataKey="done" stroke="#7567f8" strokeWidth={2.5} fill="url(#doneGradient)" /></AreaChart></ResponsiveContainer></div></section>

        <section className="panel distribution-panel"><div className="panel-header"><div><span className="panel-kicker">PHÂN BỔ</span><h3>Thời lượng theo môn</h3></div></div>{distribution.length ? <><div className="pie-wrap"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={distribution} dataKey="value" nameKey="name" innerRadius={62} outerRadius={88} paddingAngle={4}>{distribution.map((entry) => <Cell key={entry.name} fill={entry.color} />)}</Pie><Tooltip formatter={(value) => minutesToHours(Number(value))} contentStyle={{ borderRadius: 12, border: '1px solid #ececf4' }} /></PieChart></ResponsiveContainer><div className="pie-center"><strong>{Math.round(totalPlanned / 60)}h</strong><span>Kế hoạch</span></div></div><div className="distribution-legend">{distribution.map((item) => <div key={item.name}><span className="subject-dot" style={{ background: item.color }} /><span>{item.name}</span><strong>{Math.round(item.value / totalPlanned * 100)}%</strong></div>)}</div></> : <p className="muted-copy">Chưa có dữ liệu phân bổ.</p>}</section>

        <section className="panel mastery-panel"><div className="panel-header"><div><span className="panel-kicker">NĂNG LỰC</span><h3>Mức thành thạo theo môn</h3></div><button className="text-button" onClick={() => onNavigate('subjects')}>Quản lý <ArrowRight size={14} /></button></div><div className="mastery-list">{state.subjects.map((subject) => { const value = getSubjectMastery(subject); return <div className="mastery-row" key={subject.id}><div><span className="subject-dot" style={{ background: subject.color }} /><strong>{subject.name}</strong><span>{value}%</span></div><div className="mastery-bar"><i style={{ width: `${value}%`, background: subject.color }} /></div></div>; })}</div></section>

        <section className="analytics-insights"><div className="insight-highlight"><span className="insight-highlight-icon"><TrendingUp size={23} /></span><div><span>NHỊP HỌC TỐT NHẤT</span><h3>{bestDay?.done ? `${bestDay.date} · ${bestDay.done} giờ` : 'Bắt đầu ghi nhận tiến độ'}</h3><p>{bestDay?.done ? 'Đây là ngày bạn hoàn thành nhiều thời gian học nhất trong giai đoạn.' : 'Đánh dấu phiên học hoàn thành để phân tích chính xác hơn.'}</p></div></div><div className="insight-highlight warning"><span className="insight-highlight-icon"><BookOpen size={23} /></span><div><span>MÔN CẦN CHÚ Ý</span><h3>{weakest?.name || 'Chưa có môn học'}</h3><p>{weakest ? `Mức thành thạo ${getSubjectMastery(weakest)}%. Hãy dành thêm phiên thực hành và ôn tập.` : 'Thêm môn học để nhận khuyến nghị.'}</p></div><button className="icon-button" onClick={() => onNavigate('subjects')}><ArrowRight size={17} /></button></div></section>
      </div>
    </div>
  );
}
