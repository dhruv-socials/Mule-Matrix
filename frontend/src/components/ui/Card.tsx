import React from 'react';
import { cn } from './cn';

export interface CardProps extends React.HTMLAttributes<HTMLElement> {
  /** Render as section (default div) */
  as?: 'div' | 'section' | 'article' | 'aside';
  /** Inner padding: none, sm 12px, md 16px, lg 20px (default md) */
  padding?: 'none' | 'sm' | 'md' | 'lg';
}

const padClass = { none: '', sm: 'p-3', md: 'p-4', lg: 'p-5' } as const;

/** Flat white surface, 1px hairline, radius 12. No shadow. */
export const Card: React.FC<CardProps> = ({ as: Tag = 'div', padding = 'md', className, children, ...rest }) => (
  <Tag className={cn('bg-surface border border-line rounded-card', padClass[padding], className)} {...rest}>
    {children}
  </Tag>
);

export interface CardHeaderProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  /** Heading level for the title (default 2) */
  level?: 2 | 3 | 4;
  /** id for the heading, to label the section with aria-labelledby */
  titleId?: string;
  className?: string;
}

/** Card / panel heading row: 16px title, optional description and right-aligned actions. */
export const CardHeader: React.FC<CardHeaderProps> = ({ title, description, actions, level = 2, titleId, className }) => {
  const H = `h${level}` as 'h2' | 'h3' | 'h4';
  return (
    <div className={cn('flex flex-wrap items-start justify-between gap-3 mb-4', className)}>
      <div className="min-w-0">
        <H id={titleId} className="text-title font-medium text-ink">
          {title}
        </H>
        {description && <p className="mt-0.5 text-body text-ink-secondary max-w-prose">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
};

export interface PanelProps extends Omit<CardProps, 'title'> {
  title?: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  level?: 2 | 3 | 4;
}

/** Card with a heading row. The section is labelled by its title. */
export const Panel: React.FC<PanelProps> = ({ title, description, actions, level = 2, padding = 'lg', children, ...rest }) => {
  const titleId = React.useId();
  return (
    <Card as="section" padding={padding} aria-labelledby={title ? titleId : undefined} {...rest}>
      {title && <CardHeader title={title} description={description} actions={actions} level={level} titleId={titleId} />}
      {children}
    </Card>
  );
};

/** Label / value rows, for detail panels. */
export const KeyValueList: React.FC<{
  items: { label: React.ReactNode; value: React.ReactNode; key?: string }[];
  className?: string;
  /** Label column width (default 40%) */
  labelWidth?: string;
}> = ({ items, className, labelWidth = '40%' }) => (
  <dl className={cn('divide-y divide-line', className)}>
    {items.map((it, i) => (
      <div key={it.key ?? i} className="flex items-start gap-3 py-2">
        <dt className="shrink-0 text-dense text-ink-secondary" style={{ width: labelWidth }}>
          {it.label}
        </dt>
        <dd className="min-w-0 flex-1 text-body text-ink break-words">{it.value}</dd>
      </div>
    ))}
  </dl>
);
