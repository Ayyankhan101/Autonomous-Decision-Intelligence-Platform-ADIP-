import type React from 'react';
import type { Toast } from '../hooks/useActionToast';

interface ToastBannerProps {
  message: Toast | null;
  onDismiss: () => void;
}

export const ToastBanner: React.FC<ToastBannerProps> = ({ message, onDismiss }) => {
  if (!message) return null;
  return (
    <div
      role={message.type === 'error' ? 'alert' : 'status'}
      className={`p-2.5 rounded-lg text-xs font-mono border flex items-center justify-between transition-all ${
        message.type === 'success'
          ? 'bg-emerald-950/80 text-emerald-300 border-emerald-500/50'
          : 'bg-red-950/80 text-red-300 border-red-500/50'
      }`}
    >
      <span>{message.text}</span>
      <button
        onClick={onDismiss}
        aria-label="Dismiss"
        className="text-slate-400 hover:text-bright"
      >
        ×
      </button>
    </div>
  );
};
