import React from 'react';
import { cn } from './cn';
import { categoryMeta, GROUPS, type CategoryGroup } from './tokens';
import { inr } from './format';
import type { MoneyLike } from '../../types';

/** Square group swatch. Hollow dashed for "no further record". Decorative: pair with a text label. */
export const CategorySwatch: React.FC<{ category?: string | null; group?: CategoryGroup; size?: number; className?: string }> = ({
  category,
  group,
  size = 10,
  className,
}) => {
  const g = group ? GROUPS[group] : categoryMeta(category).groupMeta;
  return (
    <span
      aria-hidden="true"
      className={cn('inline-block shrink-0 rounded-[2px]', className)}
      style={{
        width: size,
        height: size,
        background: g.hollow ? 'transparent' : g.fill,
        border: g.hollow ? `1.5px dashed ${g.fill}` : undefined,
      }}
    />
  );
};

export interface CategoryTagProps {
  /** EndpointCategory such as ATM_WITHDRAWAL */
  category: string;
  /** Optional amount shown after the label */
  amount?: MoneyLike | null;
  /** Hide the icon (keep swatch and label) */
  hideIcon?: boolean;
  size?: 'sm' | 'md';
  className?: string;
}

/** Off-ramp category tag: group swatch + category icon + text label. Text always in text tokens. */
export const CategoryTag: React.FC<CategoryTagProps> = ({ category, amount, hideIcon = false, size = 'md', className }) => {
  const meta = categoryMeta(category);
  const Icon = meta.icon;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-tag border border-line bg-surface text-ink whitespace-nowrap align-middle',
        size === 'sm' ? 'h-5 px-1 text-meta' : 'h-[22px] px-1.5 text-dense',
        className
      )}
      title={`${meta.label}. ${meta.groupMeta.label}.`}
    >
      <CategorySwatch category={category} size={size === 'sm' ? 8 : 10} />
      {!hideIcon && <Icon className="w-3.5 h-3.5 text-ink-secondary shrink-0" strokeWidth={1.5} aria-hidden="true" />}
      <span className="font-medium">{meta.label}</span>
      {amount !== undefined && amount !== null ? <span className="num text-ink-secondary">{inr(amount)}</span> : null}
    </span>
  );
};
