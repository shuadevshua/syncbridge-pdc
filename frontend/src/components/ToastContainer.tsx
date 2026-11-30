import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import type { ToastMessage } from '../types/pdc';

interface ToastContainerProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

export const ToastContainer: React.FC<ToastContainerProps> = ({ toasts, onDismiss }) => {
  return (
    <div className="pointer-events-none fixed bottom-5 right-5 z-50 flex w-full max-w-sm flex-col gap-2.5">
      <AnimatePresence initial={false}>
        {toasts.map((toast) => {
          const Icon =
            toast.variant === 'success'
              ? CheckCircle2
              : toast.variant === 'warning'
                ? AlertTriangle
                : toast.variant === 'error'
                  ? XCircle
                  : Info;

          const accent =
            toast.variant === 'success'
              ? 'border-emerald-600/40 text-emerald-700 dark:border-emerald-400/45 dark:text-emerald-300'
              : toast.variant === 'warning'
                ? 'border-[#BE123C]/40 text-[#BE123C] dark:border-[#F43F5E]/45 dark:text-[#FB7185]'
                : toast.variant === 'error'
                  ? 'border-[#BE123C]/60 text-[#BE123C] dark:border-[#E11D48]/60 dark:text-[#FB7185]'
                  : 'border-[#C89B2B]/45 text-[#9A7218] dark:border-[#D4AF37]/45 dark:text-[#F5D67B]';

          return (
            <motion.div
              key={toast.id}
              initial={{ opacity: 0, y: 18, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, x: 24, scale: 0.96 }}
              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
              className={`pointer-events-auto glass-panel flex items-start gap-3 rounded-xl border px-4 py-3 ${accent}`}
            >
              <Icon className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="font-mono text-xs font-semibold tracking-wide text-zinc-900 dark:text-white">
                  {toast.title}
                </p>
                {toast.description && (
                  <p className="mt-0.5 text-xs text-zinc-600 dark:text-zinc-300">
                    {toast.description}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => onDismiss(toast.id)}
                className="rounded-md p-0.5 text-zinc-500 transition hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
};
