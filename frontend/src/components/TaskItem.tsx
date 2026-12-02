import { BookOpen, Check, Dumbbell, RotateCcw, SkipForward } from 'lucide-react';
import type { StudyTask, Subject } from '../types';
import { classNames, getTaskTypeLabel } from '../lib/utils';

interface TaskItemProps {
  task: StudyTask;
  subject?: Subject;
  onStatus: (id: string, status: StudyTask['status']) => void;
  compact?: boolean;
}

export function TaskItem({ task, subject, onStatus, compact = false }: TaskItemProps) {
  const Icon = task.type === 'REVIEW' ? RotateCcw : task.type === 'PRACTICE' ? Dumbbell : BookOpen;
  return (
    <div className={classNames('task-item', `task-${task.status.toLowerCase()}`, compact && 'task-compact')}>
      <button
        className={classNames('task-check', task.status === 'DONE' && 'checked')}
        onClick={() => onStatus(task.id, task.status === 'DONE' ? 'PLANNED' : 'DONE')}
        aria-label={task.status === 'DONE' ? 'Đánh dấu chưa hoàn thành' : 'Hoàn thành phiên học'}
      >
        {task.status === 'DONE' ? <Check size={15} /> : <Icon size={15} />}
      </button>
      <div className="task-main">
        <div className="task-title-row">
          <strong>{task.title}</strong>
          {task.status === 'SKIPPED' && <span className="status-pill muted">Đã bỏ qua</span>}
        </div>
        <div className="task-meta">
          <span className="subject-dot" style={{ background: subject?.color || '#7567f8' }} />
          <span>{subject?.name || 'Môn học'}</span>
          <span className="meta-separator">•</span>
          <span>{task.startTime}–{task.endTime}</span>
          {!compact && <><span className="meta-separator">•</span><span>{getTaskTypeLabel(task.type)}</span></>}
        </div>
      </div>
      {task.status !== 'SKIPPED' && (
        <button className="task-skip" onClick={() => onStatus(task.id, 'SKIPPED')} title="Bỏ qua phiên học" aria-label="Bỏ qua phiên học">
          <SkipForward size={15} />
        </button>
      )}
    </div>
  );
}
