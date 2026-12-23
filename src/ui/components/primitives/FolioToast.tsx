import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export type ToastTone = 'default' | 'success' | 'warning';

export interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

interface ToastContextValue {
  showToast: (message: string, tone?: ToastTone, durationMs?: number) => void;
  dismissToast: () => void;
}

const ToastContext = createContext<ToastContextValue>({
  showToast: () => {},
  dismissToast: () => {},
});

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toast, setToast] = useState<ToastItem | null>(null);
  const timerRef = useRef<number | null>(null);
  const seqRef = useRef(0);

  const dismissToast = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setToast(null);
  }, []);

  const showToast = useCallback(
    (message: string, tone: ToastTone = 'default', durationMs = 2800) => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      const id = ++seqRef.current;
      setToast({ id, message, tone });
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setToast((prev) => (prev?.id === id ? null : prev));
      }, durationMs);
    },
    [],
  );

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const value = useMemo(() => ({ showToast, dismissToast }), [dismissToast, showToast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      {toast &&
        createPortal(
          <div
            key={toast.id}
            role="status"
            aria-live="polite"
            data-testid="ub-toast"
            data-tone={toast.tone}
            className="ub-toast"
          >
            <span className="ub-toast-dot" aria-hidden="true" />
            <span className="ub-toast-text">{toast.message}</span>
          </div>,
          document.body,
        )}
    </ToastContext.Provider>
  );
};

export function useToast(): ToastContextValue {
  return useContext(ToastContext);
}
