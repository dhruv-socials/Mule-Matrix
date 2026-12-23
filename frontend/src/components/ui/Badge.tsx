import React from 'react';
import { cn } from './cn';

export type BadgeTone =
  | 'neutral'
  | 'outline'
  | 'inverse'
  | 'accent'
  | 'selected'
  | 'danger'
  | 'warning'
  | 'dashed';

const toneClass: Record<BadgeTone, string> = {
  /** Default quiet tag */
  neutral: 'bg-raised text-ink-secondary border-transparent',
  /** White with a control-strength edge */
  outline: 'bg-surface text-ink border-control',
  /** Ink fill, for the seed account */
  inverse: 'bg-n-900 text-n-0 border-n-900',
  /** Flame fill with ink text: counts that need action (pending disclosures) */
  accent: 'bg-flame-500 text-n-1000 border-flame-500',
  /** Current selection, accent text on flame-50 */
  selected: 'bg-flame-50 text-flame-700 border-flame-100',
  danger: 'bg-danger-tint text-danger border-danger',
  warning: 'bg-warning-tint text-warning border-transparent',
  /** Unknown / no further record */
  dashed: 'bg-surface text-ink-secondary border-control border-dashed',
};

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  icon?: React.ElementType;
  size?: 'sm' | 'md';
}

/** Badge / Tag. Radius 4, 13px text. Not a pill. Pair any status tone with words, never colour alone. */
export const Badge: React.FC<BadgeProps> = ({ tone = 'neutral', icon: Icon, size = 'md', className, children, ...rest }) => (
  <span
    className={cn(
      'inline-flex items-center gap-1 rounded-tag border font-medium whitespace-nowrap align-middle',
      size === 'sm' ? 'h-5 px-1 text-meta' : 'h-[22px] px-1.5 text-dense',
      toneClass[tone],
      className
    )}
    {...rest}
  >
    {Icon ? <Icon className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" /> : null}
    {children}
  </span>
);

/** Alias: a Tag is a Badge. */
export const Tag = Badge;
