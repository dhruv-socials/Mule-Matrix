import React from 'react';
import { cn } from './cn';

export interface PageHeaderProps {
  title: string;
  subtitle?: React.ReactNode;
  /** Right-aligned actions. At most one primary button. */
  actions?: React.ReactNode;
  /** Extra row under the subtitle (badges, run metadata) */
  meta?: React.ReactNode;
  /** Smaller title for views inside a case (18px instead of 22px) */
  compact?: boolean;
  className?: string;
}

/**
 * Page header with the view's single h1. The shell moves focus to `main h1` after every route
 * change, so every page renders exactly one PageHeader (or its own h1 with tabIndex={-1}).
 */
export const PageHeader: React.FC<PageHeaderProps> = ({ title, subtitle, actions, meta, compact = false, className }) => (
  <div className={cn('flex flex-wrap items-end justify-between gap-4 pb-5', className)}>
    <div className="min-w-0 max-w-3xl">
      <h1 tabIndex={-1} className={cn('font-medium text-ink outline-none', compact ? 'text-section' : 'text-heading')}>
        {title}
      </h1>
      {subtitle && <p className="mt-1 text-body text-ink-secondary">{subtitle}</p>}
      {meta && <div className="mt-2 flex flex-wrap items-center gap-2">{meta}</div>}
    </div>
    {actions && <div className="no-print flex flex-wrap items-center gap-2">{actions}</div>}
  </div>
);
