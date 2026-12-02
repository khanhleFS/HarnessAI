import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useApp } from '../lib/AppContext';

export function Toast() {
  const { toast, dismissToast } = useApp();
  if (!toast) return null;
  const Icon = toast.tone === 'success' ? CheckCircle2 : toast.tone === 'error' ? AlertCircle : Info;
  return (
    <div className={`toast toast-${toast.tone}`} role="status">
      <Icon size={19} />
      <span>{toast.message}</span>
      <button onClick={dismissToast} aria-label="Đóng thông báo"><X size={16} /></button>
    </div>
  );
}
