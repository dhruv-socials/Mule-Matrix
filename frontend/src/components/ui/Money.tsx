import React from 'react';
import { cn } from './cn';
import { inr, inrCompact, toNumber } from './format';
import type { MoneyLike } from '../../types';

export interface MoneyProps extends React.HTMLAttributes<HTMLSpanElement> {
  value: MoneyLike | null | undefined;
  /** Decimal places, default 2 (paise). */
  digits?: number;
  /** Lakh / crore form. Only for legends. */
  compact?: boolean;
  /** Prefix + for positive values */
  signed?: boolean;
  /** Text shown when value is null or undefined (default an en dash) */
  empty?: string;
}

/** INR amount with paise and tabular figures. Accepts decimal strings from the API. */
export const Money: React.FC<MoneyProps> = ({ value, digits = 2, compact = false, signed = false, empty = '–', className, ...rest }) => {
  if (value === null || value === undefined || value === '') {
    return (
      <span className={cn('num text-ink-muted', className)} {...rest}>
        {empty}
      </span>
    );
  }
  const n = toNumber(value);
  const text = compact ? inrCompact(n) : inr(n, digits);
  return (
    <span className={cn('num whitespace-nowrap', className)} title={compact ? inr(n) : undefined} {...rest}>
      {signed && n > 0 ? '+' : ''}
      {text}
    </span>
  );
};
