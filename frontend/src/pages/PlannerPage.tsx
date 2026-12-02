import { useState } from 'react';
import {
  ArrowRight, BrainCircuit, CalendarDays, Check, CheckCircle2, Clock3, FileInput, ListChecks,
  LoaderCircle, ShieldCheck, Sparkles, Target, WandSparkles,
} from 'lucide-react';
import { useApp } from '../lib/AppContext';
import { PlanModal } from '../components/PlanModal';
import { EmptyState } from '../components/EmptyState';
import { TaskItem } from '../components/TaskItem';
import { formatDate, getFocusModeLabel, getSubject, minutesToHours, toISODate } from '../lib/utils';
import type { PageKey } from '../types';

const agents = [
  { name: 'Context Agent', icon: FileInput, description: 'Hiểu hồ sơ, môn học và lịch hiện tại', color: 'violet' },
  { name: 'Planner Agent', icon: ListChecks, description: 'Xếp phiên học theo ưu tiên và năng lượng', color: 'blue' },
  { name: 'Reviewer Agent', icon: ShieldCheck, description: 'Kiểm tra trùng lịch và giới hạn thời gian', color: 'green' },
  { name: 'Insight Agent', icon: BrainCircuit, description: 'Phân tích capacity và đưa ra khuyến nghị', color: 'orange' },
];

export function PlannerPage({ onNavigate }: { onNavigate: (page: PageKey) => void }) {
  const { state, lastPlan, busy, updateTaskStatus } = useApp();
  const [modalOpen, setModalOpen] = useState(false);
  if (!state) return null;
  const upcoming = state.tasks.filter((task) => task.status === 'PLANNED' && task.date >= toISODate(new Date()))
    .sort((a, b) => `${a.date}${a.startTime}`.localeCompare(`${b.date}${b.startTime}`)).slice(0, 6);

  return (
    <div className="planner-page">
      <section className="planner-intro panel">
        <div className="planner-intro-icon"><WandSparkles size={30} /></div>
        <div className="planner-intro-copy"><span className="panel-kicker">AGENTIC PLANNING</span><h3>Kế hoạch không chỉ được tạo, mà còn được kiểm chứng.</h3><p>Bốn Agent phối hợp để chuyển mục tiêu học tập của bạn thành lịch học khả thi, có kiểm soát và dễ theo dõi.</p><div className="profile-chips"><span><Target size={14} /> {state.profile.weeklyGoalHours} giờ/tuần</span><span><Clock3 size={14} /> {state.profile.sessionMinutes} phút/phiên</span><span><CalendarDays size={14} /> {state.profile.studyDays.length} ngày/tuần</span><span><Sparkles size={14} /> {getFocusModeLabel(state.profile.focusMode)}</span></div></div>
        <button className="button button-primary" onClick={() => setModalOpen(true)} disabled={busy}>{busy ? <LoaderCircle className="spin" size={17} /> : <Sparkles size={17} />} Tạo kế hoạch mới</button>
      </section>

      <section className="agent-flow">
        {agents.map((agent, index) => <div className="agent-step-wrap" key={agent.name}><div className={`agent-step agent-${agent.color}`}><span className="agent-number">0{index + 1}</span><div className="agent-step-icon"><agent.icon size={22} /></div><h4>{agent.name}</h4><p>{agent.description}</p><span className="agent-status"><Check size={12} /> Sẵn sàng</span></div>{index < agents.length - 1 && <ArrowRight className="agent-arrow" size={18} />}</div>)}
      </section>

      {lastPlan ? (
        <div className="planner-results">
          <section className="panel trace-panel">
            <div className="panel-header"><div><span className="panel-kicker">OBSERVABILITY</span><h3>Trace thực thi gần nhất</h3></div><span className="success-badge"><CheckCircle2 size={14} /> Đã kiểm tra</span></div>
            <div className="trace-list">{lastPlan.trace.map((step, index) => <div className="trace-item" key={`${step.agent}-${index}`}><span className="trace-dot"><Check size={12} /></span><div><strong>{step.agent}</strong><p>{step.action}</p></div><span className="trace-time">{step.durationMs} ms</span></div>)}</div>
          </section>
          <section className="panel insights-panel">
            <div className="panel-header"><div><span className="panel-kicker">KẾT QUẢ</span><h3>Phân tích kế hoạch</h3></div></div>
            <div className="plan-metrics"><div><strong>{lastPlan.metrics.taskCount}</strong><span>Phiên học</span></div><div><strong>{lastPlan.metrics.totalHours}h</strong><span>Tổng thời lượng</span></div><div><strong>{lastPlan.metrics.reviewCount}</strong><span>Phiên ôn tập</span></div></div>
            <div className="insight-list">{lastPlan.insights.map((insight) => <div className={`insight-item insight-${insight.type.toLowerCase()}`} key={insight.type}><span /><div><strong>{insight.title}</strong><p>{insight.description}</p></div></div>)}</div>
          </section>
        </div>
      ) : (
        <section className="panel planner-empty-trace">
          <EmptyState icon={BrainCircuit} title="Trace sẽ xuất hiện sau khi tạo kế hoạch" description="Bạn sẽ thấy từng bước Context, Planning, Review và Insight cùng thời gian thực thi." action={<button className="button button-primary" onClick={() => setModalOpen(true)}>Bắt đầu lập kế hoạch</button>} />
        </section>
      )}

      <section className="panel upcoming-plan-panel">
        <div className="panel-header"><div><span className="panel-kicker">LỊCH SẮP TỚI</span><h3>Những phiên học tiếp theo</h3></div><button className="text-button" onClick={() => onNavigate('calendar')}>Mở lịch học <ArrowRight size={15} /></button></div>
        {upcoming.length ? <div className="upcoming-plan-grid">{upcoming.map((task) => <div className="upcoming-plan-item" key={task.id}><div className="upcoming-date"><strong>{new Date(`${task.date}T12:00:00`).getDate()}</strong><span>Th {new Date(`${task.date}T12:00:00`).getMonth() + 1}</span></div><TaskItem task={task} subject={getSubject(state, task.subjectId)} onStatus={(id, status) => void updateTaskStatus(id, status)} compact /></div>)}</div> : <EmptyState icon={CalendarDays} title="Chưa có phiên học sắp tới" description="Tạo kế hoạch mới để bắt đầu." />}
      </section>
      <PlanModal open={modalOpen} onClose={() => setModalOpen(false)} />
    </div>
  );
}
