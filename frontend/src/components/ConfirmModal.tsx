import React from 'react';
import { AlertTriangle, X } from 'lucide-react';

export interface ConfirmDialogState {
  title: string;
  message: string;
  confirmLabel?: string;
  variant?: 'primary' | 'danger';
  onConfirm: () => void | Promise<void>;
}

interface ConfirmModalProps {
  dialog: ConfirmDialogState | null;
  onClose: () => void;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({ dialog, onClose }) => {
  if (!dialog) return null;

  const isDanger = dialog.variant === 'danger';

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm bg-terminal-panel border border-terminal-border rounded-xl p-5 space-y-4 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                isDanger
                  ? 'bg-red-500/15 text-terminal-down'
                  : 'bg-terminal-accent/15 text-terminal-accent'
              }`}
            >
              <AlertTriangle className="w-4 h-4" />
            </div>
            <h3 className="text-sm font-bold text-white">{dialog.title}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            title="Đóng"
            className="text-slate-400 hover:text-white p-1"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-slate-300 leading-relaxed">{dialog.message}</p>

        <div className="flex justify-end gap-2 pt-2 border-t border-terminal-border">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg text-xs text-slate-300 hover:bg-terminal-hover transition"
          >
            Hủy
          </button>
          <button
            type="button"
            onClick={async () => {
              const fn = dialog.onConfirm;
              onClose();
              await fn();
            }}
            className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition ${
              isDanger
                ? 'bg-terminal-down hover:bg-red-500 text-white'
                : 'bg-terminal-accent hover:bg-yellow-400 text-black'
            }`}
          >
            {dialog.confirmLabel || 'Xác nhận'}
          </button>
        </div>
      </div>
    </div>
  );
};
