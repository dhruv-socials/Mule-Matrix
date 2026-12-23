import React, { useRef } from 'react';
import { cn } from './cn';

export interface TabItem<K extends string = string> {
  key: K;
  label: string;
  icon?: React.ElementType;
  /** Small count after the label */
  count?: number;
  disabled?: boolean;
}

export interface TabsProps<K extends string = string> {
  items: TabItem<K>[];
  value: K;
  onChange: (key: K) => void;
  /** Accessible name of the tab list */
  label: string;
  /**
   * Prefix for ids. Tab i gets id `${idPrefix}-tab-${key}` and controls `${idPrefix}-panel-${key}`.
   * Render the panel with <TabPanel idPrefix=... tabKey=...>.
   */
  idPrefix: string;
  className?: string;
}

/**
 * ARIA tabs (APG): one Tab stop, Left/Right arrows move and activate, Home/End jump.
 * The selected tab has an ink underline; flame is reserved for the trail.
 */
export function Tabs<K extends string>({ items, value, onChange, label, idPrefix, className }: TabsProps<K>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const enabled = items.map((it, i) => (it.disabled ? -1 : i)).filter((i) => i >= 0);

  const onKeyDown = (e: React.KeyboardEvent, index: number) => {
    const pos = enabled.indexOf(index);
    let next: number | null = null;
    if (e.key === 'ArrowRight') next = enabled[(pos + 1) % enabled.length];
    else if (e.key === 'ArrowLeft') next = enabled[(pos - 1 + enabled.length) % enabled.length];
    else if (e.key === 'Home') next = enabled[0];
    else if (e.key === 'End') next = enabled[enabled.length - 1];
    if (next === null || next === undefined) return;
    e.preventDefault();
    refs.current[next]?.focus();
    onChange(items[next].key);
  };

  return (
    <div role="tablist" aria-label={label} className={cn('flex items-end gap-1 border-b border-line overflow-x-auto overflow-y-hidden', className)}>
      {items.map((it, i) => {
        const selected = it.key === value;
        const Icon = it.icon;
        return (
          <button
            key={it.key}
            ref={(el) => (refs.current[i] = el)}
            type="button"
            role="tab"
            id={`${idPrefix}-tab-${it.key}`}
            aria-selected={selected}
            aria-controls={`${idPrefix}-panel-${it.key}`}
            tabIndex={selected ? 0 : -1}
            disabled={it.disabled}
            onClick={() => onChange(it.key)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={cn(
              'relative -mb-px inline-flex h-11 items-center gap-2 whitespace-nowrap border-b-2 px-3 text-body transition-colors duration-120',
              selected ? 'border-n-900 font-medium text-ink' : 'border-transparent text-ink-secondary hover:text-ink',
              'disabled:cursor-not-allowed disabled:opacity-50'
            )}
          >
            {Icon && <Icon className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />}
            {it.label}
            {it.count !== undefined && <span className="num text-meta text-ink-muted">{it.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** Panel for <Tabs>. Render only the selected one, or all with hidden. */
export const TabPanel: React.FC<{
  idPrefix: string;
  tabKey: string;
  hidden?: boolean;
  className?: string;
  children: React.ReactNode;
}> = ({ idPrefix, tabKey, hidden, className, children }) => (
  <div
    role="tabpanel"
    id={`${idPrefix}-panel-${tabKey}`}
    aria-labelledby={`${idPrefix}-tab-${tabKey}`}
    hidden={hidden}
    tabIndex={0}
    className={cn('outline-none focus-visible:outline-2', className)}
  >
    {children}
  </div>
);

export interface SegmentOption<V extends string = string> {
  value: V;
  label: string;
  icon?: React.ElementType;
  disabled?: boolean;
}

export interface SegmentedControlProps<V extends string = string> {
  options: SegmentOption<V>[];
  value: V;
  onChange: (value: V) => void;
  /** Accessible name of the group, for example "View" or "Role" */
  label: string;
  size?: 'sm' | 'md';
  /** Dark variant for the black chrome */
  onDark?: boolean;
  className?: string;
}

/**
 * Segmented control: a group of toggle buttons with aria-pressed (one pressed at a time).
 * Use for view switches (Tree, Table, Off-ramps), the role switch and policy pickers.
 */
export function SegmentedControl<V extends string>({
  options,
  value,
  onChange,
  label,
  size = 'md',
  onDark = false,
  className,
}: SegmentedControlProps<V>) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        'inline-flex items-center gap-0.5 rounded-control p-0.5',
        onDark ? 'bg-chrome-row' : 'bg-raised',
        className
      )}
    >
      {options.map((o) => {
        const pressed = o.value === value;
        const Icon = o.icon;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={pressed}
            disabled={o.disabled}
            onClick={() => onChange(o.value)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-[6px] font-medium whitespace-nowrap transition-colors duration-120',
              size === 'sm' ? 'h-7 px-2 text-dense' : 'h-8 px-3 text-body',
              pressed
                ? onDark
                  ? 'bg-n-0 text-ink'
                  : 'bg-surface text-ink shadow-subtle'
                : onDark
                  ? 'text-chrome-secondary hover:text-chrome-fg'
                  : 'text-ink-secondary hover:text-ink',
              'disabled:cursor-not-allowed disabled:opacity-50'
            )}
          >
            {Icon && <Icon className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
