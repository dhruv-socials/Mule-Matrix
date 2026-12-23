import React from 'react';
import { cn } from './cn';

/** Static loading placeholder (no pulse). Pair with a visually hidden "Loading ..." status. */
export const Skeleton: React.FC<{ className?: string; style?: React.CSSProperties }> = ({ className, style }) => (
  <span aria-hidden="true" className={cn('block rounded-tag bg-raised', className)} style={style} />
);

/** Loading block for a page section: skeleton rows plus a polite status for screen readers. */
export const LoadingBlock: React.FC<{ label?: string; rows?: number; className?: string }> = ({
  label = 'Loading',
  rows = 4,
  className,
}) => (
  <div className={cn('space-y-2', className)}>
    <span role="status" className="sr-only">
      {label}
    </span>
    {Array.from({ length: rows }, (_, i) => (
      <Skeleton key={i} className="h-9" style={{ width: `${100 - (i % 3) * 12}%` }} />
    ))}
  </div>
);

export const VisuallyHidden: React.FC<{ children: React.ReactNode; as?: 'span' | 'div' }> = ({ children, as: Tag = 'span' }) => (
  <Tag className="sr-only">{children}</Tag>
);
