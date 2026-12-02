import { useEffect, useState, type FormEvent } from 'react';
import {
  Bot, Check, Database, Download, HardDrive, KeyRound, LoaderCircle, RotateCcw, Save, Server, ShieldCheck, Sparkles,
} from 'lucide-react';
import { useApp } from '../lib/AppContext';
import { Modal } from '../components/Modal';
import type { FocusMode, Profile } from '../types';

const dayLabels = ['Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'Chủ nhật'];

export function SettingsPage() {
  const { state, system, busy, updateProfile, exportData, reset } = useApp();
  const [form, setForm] = useState<Profile | null>(state?.profile || null);
  const [resetOpen, setResetOpen] = useState(false);
  useEffect(() => { if (state) setForm(state.profile); }, [state?.profile]);

  if (!state || !form) return null;
  const toggleDay = (day: number) => {
    setForm({ ...form, studyDays: form.studyDays.includes(day) ? form.studyDays.filter((value) => value !== day) : [...form.studyDays, day].sort() });
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!form.studyDays.length) return;
    await updateProfile(form);
  };

  return (
    <div className="settings-page">
      <form className="settings-form" onSubmit={submit}>
        <section className="panel settings-card"><div className="settings-card-header"><span className="settings-icon violet"><Sparkles size={20} /></span><div><h3>Hồ sơ học tập</h3><p>Thiết lập nhịp học và mục tiêu cá nhân.</p></div></div><div className="form-grid two-columns"><label className="field"><span>Tên hiển thị</span><input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} maxLength={60} required /></label><label className="field"><span>Trình độ</span><input value={form.educationLevel} onChange={(event) => setForm({ ...form, educationLevel: event.target.value })} placeholder="Sinh viên, học sinh..." maxLength={80} /></label></div><div className="form-grid three-columns"><label className="field"><span>Mục tiêu tuần (giờ)</span><input type="number" min={1} max={60} step={0.5} value={form.weeklyGoalHours} onChange={(event) => setForm({ ...form, weeklyGoalHours: Number(event.target.value) })} required /></label><label className="field"><span>Tối đa mỗi ngày (giờ)</span><input type="number" min={0.5} max={8} step={0.5} value={form.dailyMaxHours} onChange={(event) => setForm({ ...form, dailyMaxHours: Number(event.target.value) })} required /></label><label className="field"><span>Ngày thi chính</span><input type="date" value={form.examDate || ''} onChange={(event) => setForm({ ...form, examDate: event.target.value || null })} /></label></div></section>

        <section className="panel settings-card"><div className="settings-card-header"><span className="settings-icon blue"><ShieldCheck size={20} /></span><div><h3>Ràng buộc lập lịch</h3><p>Planner sẽ không tạo phiên học vượt quá các giới hạn này.</p></div></div><div className="form-grid three-columns"><label className="field"><span>Độ dài phiên (phút)</span><input type="number" min={15} max={120} step={5} value={form.sessionMinutes} onChange={(event) => setForm({ ...form, sessionMinutes: Number(event.target.value) })} required /></label><label className="field"><span>Nghỉ giữa phiên (phút)</span><input type="number" min={5} max={30} step={5} value={form.breakMinutes} onChange={(event) => setForm({ ...form, breakMinutes: Number(event.target.value) })} required /></label><label className="field"><span>Chiến lược mặc định</span><select value={form.focusMode} onChange={(event) => setForm({ ...form, focusMode: event.target.value as FocusMode })}><option value="BALANCED">Cân bằng</option><option value="EXAM">Tập trung thi cử</option><option value="STEADY">Ổn định nhịp học</option></select></label></div><div className="form-grid two-columns"><label className="field"><span>Bắt đầu từ</span><input type="time" value={form.preferredStart} onChange={(event) => setForm({ ...form, preferredStart: event.target.value })} required /></label><label className="field"><span>Kết thúc lúc</span><input type="time" value={form.preferredEnd} onChange={(event) => setForm({ ...form, preferredEnd: event.target.value })} required /></label></div><div className="field"><span>Ngày học trong tuần</span><div className="day-picker">{dayLabels.map((label, index) => <button type="button" key={label} className={form.studyDays.includes(index + 1) ? 'selected' : ''} onClick={() => toggleDay(index + 1)}><span>{label}</span>{form.studyDays.includes(index + 1) && <Check size={14} />}</button>)}</div>{!form.studyDays.length && <small className="field-error">Cần chọn ít nhất một ngày học.</small>}</div><div className="settings-save"><button className="button button-primary" disabled={busy || !form.studyDays.length}>{busy ? <LoaderCircle className="spin" size={16} /> : <Save size={16} />} Lưu cài đặt</button></div></section>
      </form>

      <div className="settings-side">
        <section className="panel settings-card ai-settings-card"><div className="settings-card-header"><span className="settings-icon violet"><Bot size={20} /></span><div><h3>AI Coach</h3><p>Provider AI và chế độ hoạt động.</p></div></div><div className={`provider-status ${system?.aiConfigured ? 'connected' : ''}`}><span className="provider-dot" /><div><strong>{system?.aiConfigured ? `${system.aiProvider} đã kết nối` : 'Local AI đang hoạt động'}</strong><span>{system?.aiConfigured ? system.aiModel : 'Không cần API key, phản hồi theo quy tắc và dữ liệu học tập'}</span></div></div><label className="toggle-field"><div><strong>Cho phép AI Coach dùng provider bên ngoài</strong><span>Khi tắt, Coach chỉ sử dụng Local AI trên máy.</span></div><input type="checkbox" checked={form.aiEnabled} onChange={(event) => setForm({ ...form, aiEnabled: event.target.checked })} /><i /></label><div className="config-hint"><KeyRound size={16} /><p>Cấu hình biến môi trường <code>AI_PROVIDER</code>, <code>AI_MODEL</code>, <code>AI_BASE_URL</code> và <code>AI_API_KEY</code> trong backend. API key không bao giờ được gửi ra frontend.</p></div><button className="button button-secondary full-width" disabled={busy} onClick={() => void updateProfile(form)}>Lưu tùy chọn AI</button></section>

        <section className="panel settings-card"><div className="settings-card-header"><span className="settings-icon green"><Database size={20} /></span><div><h3>Dữ liệu & hệ thống</h3><p>Sao lưu và khôi phục không gian học tập.</p></div></div><div className="system-details"><div><Server size={15} /><span>Backend</span><strong>Spring Boot 3.5</strong></div><div><Database size={15} /><span>Cơ sở dữ liệu</span><strong>{system?.database || 'H2'}</strong></div><div><HardDrive size={15} /><span>Lưu trữ</span><strong>{system?.planningHorizon || '60 ngày'}</strong></div><div><ShieldCheck size={15} /><span>Bảo mật</span><strong>CORS + Rate limit</strong></div></div><button className="button button-secondary full-width" onClick={() => void exportData()}><Download size={16} /> Xuất dữ liệu JSON</button><button className="button button-ghost-danger full-width" onClick={() => setResetOpen(true)}><RotateCcw size={16} /> Khôi phục dữ liệu mẫu</button></section>
      </div>

      <Modal open={resetOpen} onClose={() => setResetOpen(false)} title="Khôi phục dữ liệu mẫu?" description="Toàn bộ môn học, tiến độ, lịch học và hội thoại hiện tại sẽ được thay thế." size="small"><div className="confirm-content"><div className="confirm-icon warning"><RotateCcw size={24} /></div><p>Bạn nên xuất dữ liệu trước khi khôi phục. Thao tác này không thể hoàn tác.</p></div><div className="modal-actions"><button className="button button-secondary" onClick={() => setResetOpen(false)}>Hủy</button><button className="button button-danger" disabled={busy} onClick={async () => { if (await reset()) setResetOpen(false); }}>Khôi phục</button></div></Modal>
    </div>
  );
}
