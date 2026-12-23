import React from 'react';
import type { TraceRunSummary } from '../../types';
import { Field, Select, formatDateTime, policyLabel } from '../ui';

const statusWord: Record<string, string> = {
  COMPLETED: '',
  RUNNING: ' (running)',
  FAILED: ' (failed)',
  CANCELLED: ' (cancelled)',
};

export function runOptionLabel(r: TraceRunSummary): string {
  return `${policyLabel(r.allocation_policy)}, ${formatDateTime(r.started_at)}${statusWord[r.status] ?? ''}`;
}

/** Picker for the trace run a case view shows. */
export const RunSelect: React.FC<{
  runs: TraceRunSummary[];
  value: string | null;
  onChange: (runId: string) => void;
  className?: string;
}> = ({ runs, value, onChange, className }) => (
  <Field label="Trace run" hideLabel className={className}>
    {(p) => (
      <Select {...p} value={value ?? ''} onChange={(e) => onChange(e.target.value)} className="h-8 max-w-[22rem] text-dense">
        {runs.map((r, i) => (
          <option key={r.id} value={r.id}>
            {i === 0 ? 'Latest: ' : ''}
            {runOptionLabel(r)}
          </option>
        ))}
      </Select>
    )}
  </Field>
);
