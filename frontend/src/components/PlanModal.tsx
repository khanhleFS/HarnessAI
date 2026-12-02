import { useState, type FormEvent } from 'react';
import { CalendarRange, LoaderCircle, ShieldCheck, Sparkles } from 'lucide-react';
import { Modal } from './Modal';
import { useApp } from '../lib/AppContext';
import { addDays, formatDate, toISODate } from '../lib/utils';

export function PlanModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { state, busy, generatePlan } = useApp();
  const [startDate, setStartDate] = useState(toISODate(new Date()));
  const [days, setDays] = useState(14);
  const [focusMode, setFocusMode] = useState<'BALANCED' | 'EXAM' | 'STEADY'>(state?.profile.focusMode || 'BALANCED');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const result = await generatePlan(startDate, days, focusMode);
    if (result) onClose();
  };

  if (!state) return null;
  return (
    <Modal open={open} onClose={onClose} title="Tạo kế hoạch học tập mới" description="AI Planner sẽ xếp lịch và tự kiểm tra các ràng buộc trước khi lưu.">
      <form className="form-stack" onSubmit={submit}>
        <div className="form-grid two-columns">
          <label className="field"><span>Ngày bắt đầu</span><input type="date" min={toISODate(new Date())} value={startDate} onChange={(event) => setStartDate(event.target.value)} required /></label>
          <label className="field"><span>Chu kỳ lập kế hoạch</span><select value={days} onChange={(event) => setDays(Number(event.target.value))}>
            <option value={7}>7 ngày</option><option value={14}>14 ngày</option><option value={21}>21 ngày</option><option value={30}>30 ngày</option><option value={60}>60 ngày</option>
          </select></label>
        </div>
        <label className="field"><span>Chiến lược</span><select value={focusMode} onChange={(event) => setFocusMode(event.target.value as typeof focusMode)}>
          <option value="BALANCED">Cân bằng – phân bổ đều các môn</option>
          <option value="EXAM">Tập trung thi cử – ưu tiên deadline gần</option>
          <option value="STEADY">Ổn định nhịp học – hạn chế quá tải mỗi ngày</option>
        </select></label>
        <div className="plan-preview-card">
          <div className="plan-preview-icon"><CalendarRange size={22} /></div>
          <div><strong>{formatDate(startDate)} – {formatDate(addDays(startDate, days - 1))}</strong><p>{state.profile.weeklyGoalHours} giờ/tuần · tối đa {state.profile.dailyMaxHours} giờ/ngày · {state.profile.studyDays.length} ngày học/tuần</p></div>
        </div>
        <div className="safety-note"><ShieldCheck size={18} /><span>Kế hoạch cũ ở tương lai sẽ được thay thế; các phiên đã hoàn thành được giữ lại.</span></div>
        <div className="modal-actions"><button type="button" className="button button-secondary" onClick={onClose}>Hủy</button><button className="button button-primary" disabled={busy}>{busy ? <LoaderCircle className="spin" size={17} /> : <Sparkles size={17} />} Tạo kế hoạch</button></div>
      </form>
    </Modal>
  );
}
