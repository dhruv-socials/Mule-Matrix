/**
 * Case identity strip above every case view: case ref, title, status, origin amount. Not a heading:
 * the view's PageHeader holds the page h1.
 */
import React from 'react';
import { FileText } from 'lucide-react';
import type { Case, CaseStatus } from '../../types';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Money } from '../ui/Money';
import { caseStatusLabel, formatDateTime, sumMoney } from '../ui/format';
import { cn } from '../ui/cn';

const statusTone: Record<CaseStatus, BadgeTone> = {
  OPEN: 'outline',
  TRACING: 'neutral',
  TRACED: 'inverse',
  CLOSED: 'neutral',
  RETRACTED: 'dashed',
};

export const CaseStatusBadge: React.FC<{ status: CaseStatus; className?: string }> = ({ status, className }) => (
  <Badge tone={statusTone[status] ?? 'neutral'} className={className}>
    {caseStatusLabel(status)}
  </Badge>
);

export const CaseHeader: React.FC<{
  activeCase: Case | null;
  loading?: boolean;
  onOpenReport?: () => void;
  className?: string;
}> = ({ activeCase, loading, onOpenReport, className }) => {
  if (!activeCase) {
    return (
      <div className={cn('flex min-h-case-header items-center border-b border-line bg-surface px-4 lg:px-6', className)}>
        <span className="text-body text-ink-muted">{loading ? 'Loading case' : 'No case selected'}</span>
      </div>
    );
  }
  const origin = sumMoney(activeCase.origins.map((o) => o.origin_amount));
  return (
    <div
      className={cn(
        'flex min-h-case-header flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-line bg-surface px-4 py-3 lg:px-6',
        className
      )}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-mono text-dense text-ink-secondary">{activeCase.case_ref}</span>
        <span className="min-w-0 truncate text-title font-medium text-ink" title={activeCase.title}>
          {activeCase.title}
        </span>
        <CaseStatusBadge status={activeCase.status} />
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <div className="text-right">
          <div className="text-meta text-ink-muted">Reported origin</div>
          <Money value={activeCase.origins.length ? origin : null} className="text-body font-medium" />
        </div>
        <div className="hidden text-right xl:block">
          <div className="text-meta text-ink-muted">Last activity</div>
          <div className="num text-dense text-ink-secondary">{formatDateTime(activeCase.updated_at, { seconds: false })}</div>
        </div>
        {onOpenReport && (
          <Button size="sm" variant="secondary" icon={FileText} onClick={onOpenReport} className="no-print">
            Export dossier
          </Button>
        )}
      </div>
    </div>
  );
};
