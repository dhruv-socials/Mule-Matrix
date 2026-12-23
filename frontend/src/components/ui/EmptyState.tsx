import React from 'react';
import { cn } from './cn';

export interface EmptyStateProps {
  icon?: React.ElementType;
  title: string;
  /** Say what is missing and what to do next */
  description?: React.ReactNode;
  /** One action, usually a Button */
  action?: React.ReactNode;
  /** Render without the card frame (inside an existing card or table cell) */
  bare?: boolean;
  className?: string;
}

/** Empty, not-yet-available or first-run state. Plain words, one next step. */
export const EmptyState: React.FC<EmptyStateProps> = ({ icon: Icon, title, description, action, bare = false, className }) => (
  <div
    className={cn(
      'flex flex-col items-center text-center px-6 py-12',
      !bare && 'bg-surface border border-line rounded-card',
      className
    )}
  >
    {Icon && (
      <span className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-control bg-raised text-ink-secondary">
        <Icon className="h-5 w-5" strokeWidth={1.5} aria-hidden="true" />
      </span>
    )}
    <p className="text-title font-medium text-ink">{title}</p>
    {description && <div className="mt-1 max-w-md text-body text-ink-secondary">{description}</div>}
    {action && <div className="mt-4">{action}</div>}
  </div>
);
