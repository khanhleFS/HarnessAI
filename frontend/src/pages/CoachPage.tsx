import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ArrowUp, Bot, BrainCircuit, CalendarDays, CheckCheck, LockKeyhole, MessageCircle, Sparkles, User } from 'lucide-react';
import { useApp } from '../lib/AppContext';
import { formatDate, getSubject, getSubjectMastery, toISODate } from '../lib/utils';

const suggestions = [
  'Lập kế hoạch học cho hôm nay',
  'Tôi đang học quá tải, phải làm gì?',
  'Môn nào nên được ưu tiên nhất?',
  'Gợi ý cách ôn tập để nhớ lâu',
];

export function CoachPage() {
  const { state, system, chatBusy, sendMessage } = useApp();
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  if (!state) return null;
  const upcoming = state.tasks.filter((task) => task.status === 'PLANNED' && task.date >= toISODate(new Date()))
    .sort((a, b) => `${a.date}${a.startTime}`.localeCompare(`${b.date}${b.startTime}`)).slice(0, 3);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [state.chatMessages.length, pending, chatBusy]);

  const submit = async (message: string) => {
    const content = message.trim();
    if (!content || chatBusy) return;
    setDraft('');
    setPending(content);
    const response = await sendMessage(content);
    setPending(null);
    if (!response) setDraft(content);
  };
  const handleKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void submit(draft); }
  };

  return (
    <div className="coach-page">
      <section className="chat-panel panel">
        <div className="chat-header"><div className="coach-avatar"><BrainCircuit size={24} /><i /></div><div><h3>Harness Coach</h3><p><span className="online-dot" /> {system?.aiConfigured ? `${system.aiProvider} · ${system.aiModel}` : 'Local AI · Hoạt động không cần API key'}</p></div><span className="context-badge"><Sparkles size={13} /> Context-aware</span></div>
        <div className="chat-messages">
          <div className="chat-date"><span>Hội thoại học tập</span></div>
          {state.chatMessages.map((message) => <div className={`chat-message ${message.role === 'USER' ? 'message-user' : 'message-assistant'}`} key={message.id}><div className="message-avatar">{message.role === 'USER' ? <User size={17} /> : <Bot size={18} />}</div><div className="message-bubble"><div className="message-content">{message.content}</div><div className="message-meta"><span>{new Date(message.createdAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}</span>{message.role === 'ASSISTANT' && <span className="message-source">{message.source === 'LOCAL' ? 'Local AI' : message.source}</span>}{message.role === 'ASSISTANT' && <CheckCheck size={13} />}</div></div></div>)}
          {pending && <div className="chat-message message-user"><div className="message-avatar"><User size={17} /></div><div className="message-bubble"><div className="message-content">{pending}</div><div className="message-meta"><span>Đang gửi...</span></div></div></div>}
          {chatBusy && <div className="chat-message message-assistant"><div className="message-avatar"><Bot size={18} /></div><div className="message-bubble typing-bubble"><i /><i /><i /></div></div>}
          <div ref={endRef} />
        </div>
        <div className="chat-composer">
          <div className="suggestion-chips">{suggestions.map((suggestion) => <button key={suggestion} onClick={() => void submit(suggestion)} disabled={chatBusy}>{suggestion}</button>)}</div>
          <form className="composer-box" onSubmit={(event: FormEvent) => { event.preventDefault(); void submit(draft); }}><textarea value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={handleKey} placeholder="Hỏi AI Coach về kế hoạch, môn học hoặc cách ôn tập..." rows={2} maxLength={2000} disabled={chatBusy} /><button className="send-button" type="submit" disabled={!draft.trim() || chatBusy} aria-label="Gửi tin nhắn"><ArrowUp size={20} /></button></form>
          <div className="composer-note"><LockKeyhole size={12} /> AI chỉ nhận ngữ cảnh học tập cần thiết. Không chia sẻ mật khẩu hoặc thông tin nhạy cảm.</div>
        </div>
      </section>

      <aside className="coach-context">
        <section className="panel context-card"><div className="panel-header"><div><span className="panel-kicker">CONTEXT ENGINE</span><h3>Coach đang biết gì?</h3></div><span className="live-badge"><i /> LIVE</span></div><div className="context-profile"><div className="context-profile-icon"><User size={20} /></div><div><strong>{state.profile.name}</strong><span>{state.profile.educationLevel} · {state.profile.weeklyGoalHours} giờ/tuần</span></div></div><div className="context-subjects">{state.subjects.slice(0, 4).map((subject) => <div key={subject.id}><span className="subject-dot" style={{ background: subject.color }} /><span>{subject.name}</span><strong>{getSubjectMastery(subject)}%</strong></div>)}</div></section>
        <section className="panel context-card"><div className="panel-header"><div><span className="panel-kicker">NEXT UP</span><h3>Lịch sắp tới</h3></div><CalendarDays size={18} /></div><div className="context-schedule">{upcoming.length ? upcoming.map((task) => <div key={task.id}><span className="schedule-date">{formatDate(task.date, { day: '2-digit', month: '2-digit' })}<small>{task.startTime}</small></span><div><strong>{task.title}</strong><span>{getSubject(state, task.subjectId)?.name}</span></div></div>) : <p className="muted-copy">Chưa có lịch sắp tới.</p>}</div></section>
        <section className="coach-privacy"><MessageCircle size={20} /><div><strong>Trả lời có căn cứ</strong><p>Coach ưu tiên dữ liệu thật trong Study Planner. Nếu provider AI gặp lỗi, Local AI sẽ tiếp tục hỗ trợ.</p></div></section>
      </aside>
    </div>
  );
}
