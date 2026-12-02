import { useState, type FormEvent } from 'react';
import {
  BookOpen, CalendarClock, Check, ChevronRight, CirclePlus, Edit3, Gauge, Plus, Save, Sparkles, Target, Trash2,
} from 'lucide-react';
import { useApp } from '../lib/AppContext';
import { Modal } from '../components/Modal';
import { ProgressRing } from '../components/ProgressRing';
import { EmptyState } from '../components/EmptyState';
import { formatDate, getSubjectMastery, relativeDeadline } from '../lib/utils';
import type { Subject, SubjectInput, Topic } from '../types';

const colors = ['#7567F8', '#3B82F6', '#22C55E', '#F59E0B', '#EF4444', '#EC4899', '#14B8A6', '#8B5CF6'];
const emptySubject: SubjectInput = { name: '', color: '#7567F8', difficulty: 3, priority: 3, targetHours: 12, deadline: null, examDate: null };

export function SubjectsPage() {
  const { state, busy, addSubject, updateSubject, deleteSubject, addTopic, updateProgress } = useApp();
  const [subjectModal, setSubjectModal] = useState(false);
  const [editingSubject, setEditingSubject] = useState<Subject | null>(null);
  const [subjectForm, setSubjectForm] = useState<SubjectInput>(emptySubject);
  const [topicSubject, setTopicSubject] = useState<Subject | null>(null);
  const [topicForm, setTopicForm] = useState({ name: '', estimatedMinutes: 60 });
  const [progressTopic, setProgressTopic] = useState<{ subject: Subject; topic: Topic } | null>(null);
  const [progressForm, setProgressForm] = useState({ completed: false, mastery: 0 });
  const [deleteTarget, setDeleteTarget] = useState<Subject | null>(null);
  if (!state) return null;

  const openAdd = () => { setEditingSubject(null); setSubjectForm(emptySubject); setSubjectModal(true); };
  const openEdit = (subject: Subject) => {
    setEditingSubject(subject);
    setSubjectForm({ name: subject.name, color: subject.color, difficulty: subject.difficulty, priority: subject.priority, targetHours: subject.targetHours, deadline: subject.deadline, examDate: subject.examDate });
    setSubjectModal(true);
  };
  const submitSubject = async (event: FormEvent) => {
    event.preventDefault();
    const success = editingSubject ? await updateSubject(editingSubject.id, subjectForm) : await addSubject(subjectForm);
    if (success) setSubjectModal(false);
  };
  const submitTopic = async (event: FormEvent) => {
    event.preventDefault();
    if (!topicSubject) return;
    const success = await addTopic(topicSubject.id, topicForm);
    if (success) { setTopicSubject(null); setTopicForm({ name: '', estimatedMinutes: 60 }); }
  };
  const openProgress = (subject: Subject, topic: Topic) => { setProgressTopic({ subject, topic }); setProgressForm({ completed: topic.completed, mastery: topic.mastery }); };
  const submitProgress = async (event: FormEvent) => {
    event.preventDefault();
    if (!progressTopic) return;
    const success = await updateProgress(progressTopic.topic.id, progressForm.completed, progressForm.mastery);
    if (success) setProgressTopic(null);
  };

  return (
    <div className="subjects-page">
      <div className="section-toolbar"><div><span className="section-count">{state.subjects.length} môn học</span><p>Theo dõi mức thành thạo để Planner xếp đúng ưu tiên.</p></div><button className="button button-primary" onClick={openAdd}><Plus size={17} /> Thêm môn học</button></div>
      {state.subjects.length ? <div className="subject-grid">{state.subjects.map((subject) => {
        const mastery = getSubjectMastery(subject);
        const completed = subject.topics.filter((topic) => topic.completed).length;
        return (
          <article className="subject-card panel" key={subject.id}>
            <div className="subject-card-accent" style={{ background: subject.color }} />
            <div className="subject-card-header"><span className="subject-large-icon" style={{ background: `${subject.color}18`, color: subject.color }}><BookOpen size={23} /></span><div className="subject-card-actions"><button className="icon-button" onClick={() => openEdit(subject)} aria-label={`Sửa ${subject.name}`}><Edit3 size={16} /></button><button className="icon-button danger" onClick={() => setDeleteTarget(subject)} aria-label={`Xóa ${subject.name}`}><Trash2 size={16} /></button></div></div>
            <h3>{subject.name}</h3><p className="subject-deadline"><CalendarClock size={14} /> {relativeDeadline(subject.deadline)}{subject.deadline && ` · ${formatDate(subject.deadline)}`}</p>
            <div className="subject-mastery"><ProgressRing value={mastery} size={82} stroke={7} color={subject.color} /><div><span>MỨC THÀNH THẠO</span><strong>{mastery >= 75 ? 'Vững vàng' : mastery >= 40 ? 'Đang tiến bộ' : 'Cần ưu tiên'}</strong><small>{completed}/{subject.topics.length} chủ đề hoàn thành</small></div></div>
            <div className="subject-attributes"><div><Gauge size={15} /><span>Độ khó</span><strong>{subject.difficulty}/5</strong></div><div><Target size={15} /><span>Ưu tiên</span><strong>{subject.priority}/5</strong></div><div><Sparkles size={15} /><span>Mục tiêu</span><strong>{subject.targetHours}h</strong></div></div>
            <div className="topic-section-heading"><strong>Chủ đề học tập</strong><button className="text-button" onClick={() => { setTopicSubject(subject); setTopicForm({ name: '', estimatedMinutes: 60 }); }}><Plus size={14} /> Thêm</button></div>
            <div className="topic-list">{subject.topics.length ? subject.topics.map((topic) => <button className="topic-row" key={topic.id} onClick={() => openProgress(subject, topic)}><span className={`topic-check ${topic.completed ? 'completed' : ''}`}>{topic.completed && <Check size={12} />}</span><div><strong>{topic.name}</strong><div className="topic-progress"><i style={{ width: `${topic.mastery}%`, background: subject.color }} /></div></div><span>{topic.mastery}%</span><ChevronRight size={14} /></button>) : <p className="muted-copy">Chưa có chủ đề. Thêm chủ đề để AI lập lịch chính xác hơn.</p>}</div>
          </article>
        );
      })}</div> : <section className="panel"><EmptyState icon={BookOpen} title="Chưa có môn học nào" description="Thêm môn học đầu tiên và các chủ đề cần ôn tập." action={<button className="button button-primary" onClick={openAdd}><Plus size={16} /> Thêm môn học</button>} /></section>}

      <Modal open={subjectModal} onClose={() => setSubjectModal(false)} title={editingSubject ? 'Chỉnh sửa môn học' : 'Thêm môn học mới'} description="Thông tin này giúp AI hiểu mức ưu tiên và thời lượng cần chuẩn bị.">
        <form className="form-stack" onSubmit={submitSubject}>
          <label className="field"><span>Tên môn học</span><input value={subjectForm.name} onChange={(event) => setSubjectForm({ ...subjectForm, name: event.target.value })} placeholder="Ví dụ: Lập trình Web" maxLength={80} required autoFocus /></label>
          <div className="field"><span>Màu nhận diện</span><div className="color-picker">{colors.map((color) => <button type="button" key={color} className={subjectForm.color === color ? 'selected' : ''} style={{ background: color }} onClick={() => setSubjectForm({ ...subjectForm, color })} aria-label={`Chọn màu ${color}`}>{subjectForm.color === color && <Check size={15} />}</button>)}</div></div>
          <div className="form-grid two-columns"><label className="field"><span>Độ khó (1–5)</span><input type="number" min={1} max={5} value={subjectForm.difficulty} onChange={(event) => setSubjectForm({ ...subjectForm, difficulty: Number(event.target.value) })} required /></label><label className="field"><span>Mức ưu tiên (1–5)</span><input type="number" min={1} max={5} value={subjectForm.priority} onChange={(event) => setSubjectForm({ ...subjectForm, priority: Number(event.target.value) })} required /></label></div>
          <div className="form-grid two-columns"><label className="field"><span>Deadline</span><input type="date" value={subjectForm.deadline || ''} onChange={(event) => setSubjectForm({ ...subjectForm, deadline: event.target.value || null })} /></label><label className="field"><span>Ngày thi</span><input type="date" value={subjectForm.examDate || ''} onChange={(event) => setSubjectForm({ ...subjectForm, examDate: event.target.value || null })} /></label></div>
          <label className="field"><span>Mục tiêu tổng (giờ)</span><input type="number" min={0.5} max={300} step={0.5} value={subjectForm.targetHours} onChange={(event) => setSubjectForm({ ...subjectForm, targetHours: Number(event.target.value) })} required /></label>
          <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setSubjectModal(false)}>Hủy</button><button className="button button-primary" disabled={busy}><Save size={16} /> {editingSubject ? 'Lưu thay đổi' : 'Thêm môn học'}</button></div>
        </form>
      </Modal>

      <Modal open={Boolean(topicSubject)} onClose={() => setTopicSubject(null)} title="Thêm chủ đề học tập" description={topicSubject ? `Thuộc môn ${topicSubject.name}` : undefined} size="small">
        <form className="form-stack" onSubmit={submitTopic}><label className="field"><span>Tên chủ đề</span><input value={topicForm.name} onChange={(event) => setTopicForm({ ...topicForm, name: event.target.value })} placeholder="Ví dụ: Context Engineering" required autoFocus /></label><label className="field"><span>Thời gian ước tính (phút)</span><input type="number" min={15} max={600} step={15} value={topicForm.estimatedMinutes} onChange={(event) => setTopicForm({ ...topicForm, estimatedMinutes: Number(event.target.value) })} required /></label><div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setTopicSubject(null)}>Hủy</button><button className="button button-primary" disabled={busy}><CirclePlus size={16} /> Thêm chủ đề</button></div></form>
      </Modal>

      <Modal open={Boolean(progressTopic)} onClose={() => setProgressTopic(null)} title="Cập nhật tiến độ" description={progressTopic?.topic.name} size="small">
        <form className="form-stack" onSubmit={submitProgress}><div className="progress-editor"><ProgressRing value={progressForm.mastery} size={108} stroke={9} color={progressTopic?.subject.color} /><label className="field"><span>Mức độ thành thạo</span><input type="range" min={0} max={100} step={5} value={progressForm.mastery} onChange={(event) => setProgressForm({ ...progressForm, mastery: Number(event.target.value) })} /><strong>{progressForm.mastery}%</strong></label></div><label className="checkbox-field"><input type="checkbox" checked={progressForm.completed} onChange={(event) => setProgressForm({ ...progressForm, completed: event.target.checked })} /><span>Đã hoàn thành chủ đề này</span></label><div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setProgressTopic(null)}>Hủy</button><button className="button button-primary" disabled={busy}><Save size={16} /> Lưu tiến độ</button></div></form>
      </Modal>

      <Modal open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} title="Xóa môn học?" description={deleteTarget ? `Môn ${deleteTarget.name} và toàn bộ phiên học liên quan sẽ bị xóa.` : undefined} size="small">
        <div className="confirm-content"><div className="confirm-icon"><Trash2 size={24} /></div><p>Thao tác này không thể hoàn tác. Bạn có thể xuất dữ liệu trước khi tiếp tục.</p></div><div className="modal-actions"><button className="button button-secondary" onClick={() => setDeleteTarget(null)}>Giữ lại</button><button className="button button-danger" disabled={busy} onClick={async () => { if (deleteTarget && await deleteSubject(deleteTarget.id)) setDeleteTarget(null); }}>Xóa môn học</button></div>
      </Modal>
    </div>
  );
}
