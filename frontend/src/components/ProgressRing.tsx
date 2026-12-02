interface ProgressRingProps {
  value: number;
  size?: number;
  stroke?: number;
  color?: string;
  label?: string;
}

export function ProgressRing({ value, size = 84, stroke = 8, color = '#7567f8', label }: ProgressRingProps) {
  const safeValue = Math.max(0, Math.min(100, value));
  return (
    <div className="progress-ring" style={{
      width: size,
      height: size,
      background: `conic-gradient(${color} ${safeValue * 3.6}deg, #e9eaf2 0deg)`,
    }} role="img" aria-label={label || `${safeValue}%`}>
      <div className="progress-ring-inner" style={{
        width: size - stroke * 2,
        height: size - stroke * 2,
      }}>
        <span>{safeValue}<small>%</small></span>
      </div>
    </div>
  );
}
