/**
 * Toasts and screen-reader announcements. Replaces alert().
 *
 * <ToastProvider> is mounted once in App. In any component:
 *   const toast = useToast();
 *   toast.success('Trace complete', 'FIFO run finished with 7 endpoints.');
 *   toast.error('Trace failed', errorMessage(err));   // stays until dismissed, announced as an alert
 *   toast.announce('Hash copied');                      // screen-reader only, polite
 *
 * The live regions are rendered empty on mount and only their text changes, so every announcement
 * is read. Errors and warnings persist until dismissed; info and success clear after 6 seconds.
 * For an error tied to a page section, prefer <InlineMessage tone="danger"> next to it.
 */
import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { CircleCheck, CircleX, Info, TriangleAlert, X } from 'lucide-react';
import { cn } from './cn';

export type ToastTone = 'info' | 'success' | 'warning' | 'danger';

export interface ToastInput {
  tone?: ToastTone;
  title: string;
  description?: string;
  /** Milliseconds before auto-dismiss. null keeps it until dismissed. Defaults: 6000, or null for warning and danger. */
  durationMs?: number | null;
}

interface ToastItem extends Required<Pick<ToastInput, 'tone' | 'title'>> {
  id: number;
  description?: string;
}

export interface ToastApi {
  notify: (t: ToastInput) => number;
  success: (title: string, description?: string) => number;
  info: (title: string, description?: string) => number;
  warning: (title: string, description?: string) => number;
  error: (title: string, description?: string) => number;
  dismiss: (id: number) => void;
  /** Screen-reader only polite announcement (role="status"), for example "Hash copied". */
  announce: (message: string) => void;
}

const noop: ToastApi = {
  notify: () => 0,
  success: () => 0,
  info: () => 0,
  warning: () => 0,
  error: () => 0,
  dismiss: () => undefined,
  announce: () => undefined,
};

const ToastContext = createContext<ToastApi>(noop);

export const useToast = () => useContext(ToastContext);

const toneMeta: Record<ToastTone, { icon: React.ElementType; iconClass: string; frame: string }> = {
  info: { icon: Info, iconClass: 'text-ink-secondary', frame: 'border-line' },
  success: { icon: CircleCheck, iconClass: 'text-ink', frame: 'border-line' },
  warning: { icon: TriangleAlert, iconClass: 'text-warning', frame: 'border-warning-marker' },
  danger: { icon: CircleX, iconClass: 'text-danger', frame: 'border-danger' },
};

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [items, setItems] = useState<ToastItem[]>([]);
  const [politeText, setPoliteText] = useState('');
  const [alertText, setAlertText] = useState('');
  const nextId = useRef(1);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number) => {
    setItems((list) => list.filter((t) => t.id !== id));
    const timer = timers.current.get(id);
    if (timer) clearTimeout(timer);
    timers.current.delete(id);
  }, []);

  // Re-setting identical text does not re-announce, so clear first and set on the next frame.
  const speak = useCallback((setter: (s: string) => void, message: string) => {
    setter('');
    window.setTimeout(() => setter(message), 60);
  }, []);

  const announce = useCallback((message: string) => speak(setPoliteText, message), [speak]);

  const notify = useCallback(
    ({ tone = 'info', title, description, durationMs }: ToastInput) => {
      const id = nextId.current++;
      setItems((list) => [...list.slice(-3), { id, tone, title, description }]);
      const text = description ? `${title}. ${description}` : title;
      if (tone === 'danger') speak(setAlertText, text);
      else speak(setPoliteText, text);
      const ms = durationMs === undefined ? (tone === 'danger' || tone === 'warning' ? null : 6000) : durationMs;
      if (ms !== null) timers.current.set(id, setTimeout(() => dismiss(id), ms));
      return id;
    },
    [dismiss, speak]
  );

  const api = useMemo<ToastApi>(
    () => ({
      notify,
      dismiss,
      announce,
      success: (title, description) => notify({ tone: 'success', title, description }),
      info: (title, description) => notify({ tone: 'info', title, description }),
      warning: (title, description) => notify({ tone: 'warning', title, description }),
      error: (title, description) => notify({ tone: 'danger', title, description }),
    }),
    [notify, dismiss, announce]
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {politeText}
      </div>
      <div className="sr-only" role="alert" aria-atomic="true">
        {alertText}
      </div>
      <div className="no-print fixed bottom-4 right-4 z-toast flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2">
        {items.map((t) => {
          const meta = toneMeta[t.tone];
          const Icon = meta.icon;
          return (
            <div
              key={t.id}
              className={cn('flex items-start gap-3 rounded-card border bg-surface p-3 pr-2 shadow-float', meta.frame)}
            >
              <Icon className={cn('mt-0.5 h-[18px] w-[18px] shrink-0', meta.iconClass)} strokeWidth={1.5} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="text-body font-medium text-ink">{t.title}</p>
                {t.description && <p className="mt-0.5 text-dense text-ink-secondary break-words">{t.description}</p>}
              </div>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                aria-label={`Dismiss message: ${t.title}`}
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-tag text-ink-secondary transition-colors duration-120 hover:bg-raised hover:text-ink"
              >
                <X className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
};
