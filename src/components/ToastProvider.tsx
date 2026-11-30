import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export type ToastVariant = 'success' | 'error' | 'info';

export interface ToastInput {
  type: ToastVariant;
  title: string;
  message?: string;
  durationMs?: number;
}

interface ToastItem extends ToastInput {
  id: string;
  createdAt: number;
}

interface ToastContextValue {
  clearToasts: () => void;
  showToast: (input: ToastInput) => void;
  dismissToast: (id: string) => void;
  toast: {
    success: (title: string, message?: string) => void;
    error: (title: string, message?: string) => void;
    info: (title: string, message?: string) => void;
  };
}

const ToastContext = createContext<ToastContextValue | null>(null);

const VARIANT_STYLES: Record<
  ToastVariant,
  {
    container: string;
    iconColor: string;
    titleColor: string;
    messageColor: string;
    Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  success: {
    container: 'bg-selected border-rule',
    iconColor: 'text-teal-ink',
    titleColor: 'text-ink',
    messageColor: 'text-muted',
    Icon: CheckCircle2,
  },
  error: {
    container: 'bg-danger-tint border-rule',
    iconColor: 'text-danger',
    titleColor: 'text-danger',
    messageColor: 'text-danger',
    Icon: AlertCircle,
  },
  info: {
    container: 'dm-gradient-soft bg-surface border-rule',
    iconColor: 'text-ai-ink',
    titleColor: 'text-ink',
    messageColor: 'text-muted',
    Icon: Info,
  },
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const activeScope = useRef(0);
  const [scope, setScope] = useState(0);
  const clearToasts = useCallback(() => {
    timersRef.current.forEach(clearTimeout);
    timersRef.current.clear();
    setToasts([]);
    setScope(++activeScope.current);
  }, []);

  const dismissToast = useCallback((id: string) => {
    const existingTimer = timersRef.current.get(id);
    if (existingTimer) {
      clearTimeout(existingTimer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const scheduleDismiss = useCallback(
    (id: string, durationMs: number) => {
      const existingTimer = timersRef.current.get(id);
      if (existingTimer) {
        clearTimeout(existingTimer);
      }
      const timer = setTimeout(() => {
        dismissToast(id);
      }, durationMs);
      timersRef.current.set(id, timer);
    },
    [dismissToast]
  );

  const showToast = useCallback(
    (input: ToastInput) => {
      if (scope !== activeScope.current) return;
      const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const durationMs =
        input.durationMs ?? (input.type === 'error' ? 6000 : 4500);
      const next: ToastItem = {
        ...input,
        id,
        durationMs,
        createdAt: Date.now(),
      };

      setToasts((prev) => {
        const updated = [...prev, next];
        if (updated.length > 4) {
          const evicted = updated.shift();
          if (evicted) {
            const t = timersRef.current.get(evicted.id);
            if (t) {
              clearTimeout(t);
              timersRef.current.delete(evicted.id);
            }
          }
        }
        return updated;
      });

      scheduleDismiss(id, durationMs);
    },
    [scheduleDismiss, scope]
  );

  useEffect(() => {
    const currentTimers = timersRef.current;
    return () => {
      currentTimers.forEach((timer) => clearTimeout(timer));
      currentTimers.clear();
    };
  }, []);

  const value = useMemo<ToastContextValue>(
    () => ({
      clearToasts,
      showToast,
      dismissToast,
      toast: {
        success: (title: string, message?: string) =>
          showToast({ type: 'success', title, message }),
        error: (title: string, message?: string) =>
          showToast({ type: 'error', title, message }),
        info: (title: string, message?: string) =>
          showToast({ type: 'info', title, message }),
      },
    }),
    [showToast, dismissToast, clearToasts]
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        role="region"
        aria-live="polite"
        aria-label="Notifications"
        className="fixed bottom-[72px] right-4 z-50 flex flex-col gap-3 w-[calc(100vw-2rem)] max-w-sm pointer-events-none"
      >
        {toasts.map((item) => {
          const style = VARIANT_STYLES[item.type];
          const Icon = style.Icon;
          return (
            <div
              key={item.id}
              role={item.type === 'error' ? 'alert' : 'status'}
              onMouseEnter={() => {
                const t = timersRef.current.get(item.id);
                if (t) {
                  clearTimeout(t);
                  timersRef.current.delete(item.id);
                }
              }}
              onMouseLeave={() => {
                scheduleDismiss(
                  item.id,
                  item.durationMs ?? (item.type === 'error' ? 6000 : 4500)
                );
              }}
              className={`dm-toast pointer-events-auto rounded-xl border p-4 flex items-start gap-3 ${style.container}`}
            >
              <Icon className={`w-5 h-5 shrink-0 mt-0.5 ${style.iconColor}`} />
              <div className="flex-1 min-w-0">
                <p
                  className={`font-display font-extrabold text-sm leading-snug ${style.titleColor}`}
                >
                  {item.title}
                </p>
                {item.message && (
                  <p
                    className={`text-xs mt-1 leading-relaxed break-words ${style.messageColor}`}
                  >
                    {item.message}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismissToast(item.id)}
                aria-label="Dismiss notification"
                className="p-1 rounded-lg border-2 border-transparent hover:border-rule hover:bg-white/70 text-ink shrink-0 cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return ctx;
}
