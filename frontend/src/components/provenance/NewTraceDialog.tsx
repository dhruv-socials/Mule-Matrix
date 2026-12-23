/**
 * "New trace run" dialog: policy, maximum hops, optional time window and minimum amount.
 * Posts the trace and hands the new run id back.
 */
import React, { useEffect, useState } from 'react';
import { api, errorMessage } from '../../api/client';
import type { AllocationPolicy, TraceRunSummary } from '../../types';
import { ALLOCATION_POLICIES } from '../../types';
import { Button, Dialog, Field, InlineMessage, Input, policyLabel, policyShort, SegmentedControl } from '../ui';

export interface NewTraceDialogProps {
  open: boolean;
  caseId: string;
  /** Prefill from this run's settings */
  base: TraceRunSummary | null;
  onClose: () => void;
  onCreated: (runId: string) => void;
}

/** ISO to the value a datetime-local input expects, in the browser's zone. */
function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(/[zZ]$|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export const NewTraceDialog: React.FC<NewTraceDialogProps> = ({ open, caseId, base, onClose, onCreated }) => {
  const [policy, setPolicy] = useState<AllocationPolicy>('FIFO');
  const [hops, setHops] = useState('10');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [minAmount, setMinAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (!open) return;
    setPolicy(base?.allocation_policy ?? 'FIFO');
    setHops(String(base?.max_hops ?? 10));
    setStart(toLocalInput(base?.window_start));
    setEnd(toLocalInput(base?.window_end));
    const m = Number(base?.min_amount ?? 0);
    setMinAmount(m > 0 ? String(base?.min_amount) : '');
    setError(null);
    setTouched(false);
    setBusy(false);
  }, [open, base]);

  const hopsN = Number(hops);
  const hopsError = !/^\d+$/.test(hops) || hopsN < 0 || hopsN > 20 ? 'Enter a whole number from 0 to 20.' : null;
  const minError = minAmount !== '' && !/^\d+(\.\d{1,2})?$/.test(minAmount) ? 'Enter an amount in rupees, with up to 2 decimal places.' : null;
  const windowError = start && end && new Date(start) >= new Date(end) ? 'The end must be after the start.' : null;
  const invalid = !!(hopsError || minError || windowError);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (invalid) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.runTrace(caseId, {
        allocation_policy: policy,
        direction: 'FORWARD',
        max_hops: hopsN,
        window_start: start ? new Date(start).toISOString() : null,
        window_end: end ? new Date(end).toISOString() : null,
        min_amount: minAmount === '' ? '0.00' : Number(minAmount).toFixed(2),
      });
      onCreated(res.id);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  const formId = 'new-trace-form';

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="New trace run"
      description="Traces the reported transfer forward through the participating banks and builds a new hash-linked lot tree. Earlier runs are kept."
      dismissible={!busy}
      closeOnBackdrop={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form={formId} loading={busy} disabled={busy}>
            Run trace
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} className="space-y-4" noValidate>
        <div role="group" aria-labelledby="ntd-policy-label">
          <div id="ntd-policy-label" className="mb-1.5 text-body font-medium text-ink">
            Allocation policy
          </div>
          <SegmentedControl<AllocationPolicy>
            label="Allocation policy"
            value={policy}
            onChange={setPolicy}
            options={ALLOCATION_POLICIES.map((p) => ({ value: p, label: policyShort(p) }))}
          />
          <p className="mt-1 text-meta text-ink-muted">{policyLabel(policy)}. Decides which incoming money each outgoing transfer carries.</p>
        </div>
        <Field label="Maximum hops" hint="0 to 20. Tracing stops at this depth." error={touched ? hopsError : null}>
          {(p) => <Input {...p} type="number" inputMode="numeric" min={0} max={20} value={hops} onChange={(e) => setHops(e.target.value)} />}
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Window start" optional hint="Your local time">
            {(p) => <Input {...p} type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />}
          </Field>
          <Field label="Window end" optional error={touched ? windowError : null}>
            {(p) => <Input {...p} type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />}
          </Field>
        </div>
        <Field
          label="Minimum amount (₹)"
          optional
          hint="Transfers carrying less traced money than this are not followed; that money stays as retained."
          error={touched ? minError : null}
        >
          {(p) => (
            <Input {...p} inputMode="decimal" placeholder="0.00" value={minAmount} onChange={(e) => setMinAmount(e.target.value.trim())} />
          )}
        </Field>
        {error && (
          <InlineMessage tone="danger" title="The trace did not run">
            {error}
          </InlineMessage>
        )}
      </form>
    </Dialog>
  );
};
