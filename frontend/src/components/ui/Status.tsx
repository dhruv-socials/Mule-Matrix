import React from 'react';
import { CircleCheck, CircleDashed, CircleX, LoaderCircle } from 'lucide-react';
import { cn } from './cn';

export type VerifyState = 'verified' | 'broken' | 'unverified' | 'checking';

/**
 * Verification verdict: always icon + word. Verified is ink with a check (no green fill: green means
 * merchant). Broken is danger red. Unverified is muted with a dashed circle.
 */
export const VerifyBadge: React.FC<{ state: VerifyState; label?: string; className?: string }> = ({ state, label, className }) => {
  const meta = {
    verified: { icon: CircleCheck, text: 'Verified', cls: 'bg-surface text-ink border-n-900' },
    broken: { icon: CircleX, text: 'Broken link', cls: 'bg-danger-tint text-danger border-danger' },
    unverified: { icon: CircleDashed, text: 'Not verified', cls: 'bg-surface text-ink-secondary border-control border-dashed' },
    checking: { icon: LoaderCircle, text: 'Checking', cls: 'bg-raised text-ink-secondary border-transparent' },
  }[state];
  const Icon = meta.icon;
  return (
    <span
      className={cn(
        'inline-flex h-[22px] items-center gap-1 rounded-tag border px-1.5 text-dense font-medium whitespace-nowrap',
        meta.cls,
        className
      )}
    >
      <Icon
        className={cn('h-3.5 w-3.5', state === 'checking' && 'animate-spin motion-reduce:animate-none')}
        strokeWidth={1.75}
        aria-hidden="true"
      />
      {label ?? meta.text}
    </span>
  );
};

/** Static status dot (no pulse) plus text. tone: ok (ink), offline (danger), pending (muted). */
export const StatusDot: React.FC<{ tone: 'ok' | 'offline' | 'pending'; children: React.ReactNode; onDark?: boolean; className?: string }> = ({
  tone,
  children,
  onDark,
  className,
}) => (
  <span className={cn('inline-flex items-center gap-2 text-body', className)}>
    <span
      aria-hidden="true"
      className={cn(
        'h-2 w-2 shrink-0 rounded-full',
        tone === 'ok' ? (onDark ? 'bg-n-0' : 'bg-n-900') : tone === 'offline' ? 'bg-danger' : 'border border-control bg-transparent'
      )}
    />
    {children}
  </span>
);
