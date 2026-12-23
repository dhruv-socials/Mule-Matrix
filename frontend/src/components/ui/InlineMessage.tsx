import React from 'react';
import { CircleCheck, CircleX, Info, TriangleAlert, X } from 'lucide-react';
import { cn } from './cn';

export type MessageTone = 'info' | 'success' | 'warning' | 'danger';

const toneMeta: Record<MessageTone, { icon: React.ElementType; box: string; icon_: string }> = {
  // info is neutral: blue is a category colour
  info: { icon: Info, box: 'bg-raised border-transparent text-ink', icon_: 'text-ink-secondary' },
  // success is ink plus a check, never a green fill (green means merchant)
  success: { icon: CircleCheck, box: 'bg-surface border-line text-ink', icon_: 'text-ink' },
  warning: { icon: TriangleAlert, box: 'bg-warning-tint border-transparent text-ink', icon_: 'text-warning' },
  danger: { icon: CircleX, box: 'bg-danger-tint border-danger text-ink', icon_: 'text-danger' },
};

export interface InlineMessageProps {
  tone?: MessageTone;
  title?: React.ReactNode;
  children?: React.ReactNode;
  /** Recovery action, for example a Retry button */
  action?: React.ReactNode;
  onDismiss?: () => void;
  /**
   * Live region role. Defaults to "alert" for danger and "status" otherwise. Pass "none" for static
   * messages present on first render, which should not be announced.
   */
  live?: 'status' | 'alert' | 'none';
  className?: string;
}

/**
 * In-page message next to the thing it is about. Every error names a recovery.
 * Note: a live region announces changes only if it exists before its text changes; when you mount
 * this conditionally for an error that just happened, role="alert" still announces in current
 * screen readers. For repeated polite updates keep it mounted and change its children.
 */
export const InlineMessage: React.FC<InlineMessageProps> = ({ tone = 'info', title, children, action, onDismiss, live, className }) => {
  const meta = toneMeta[tone];
  const Icon = meta.icon;
  const role = live === 'none' ? undefined : live ?? (tone === 'danger' ? 'alert' : 'status');
  return (
    <div role={role} className={cn('flex items-start gap-3 rounded-control border p-3', meta.box, className)}>
      <Icon className={cn('mt-0.5 h-[18px] w-[18px] shrink-0', meta.icon_)} strokeWidth={1.5} aria-hidden="true" />
      <div className="min-w-0 flex-1 text-body">
        {title && <p className="font-medium">{title}</p>}
        {children && <div className={cn('text-ink-secondary', title && 'mt-0.5')}>{children}</div>}
        {action && <div className="mt-2 flex flex-wrap gap-2">{action}</div>}
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss message"
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-tag text-ink-secondary transition-colors duration-120 hover:bg-n-0/60 hover:text-ink"
        >
          <X className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
        </button>
      )}
    </div>
  );
};
