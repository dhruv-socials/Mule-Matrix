import React, { useEffect, useState } from 'react';
import { api, errorMessage } from '../../api/client';
import { ALLOCATION_POLICIES, type AllocationPolicy, type TraceRunResponse } from '../../types';
import { Button, Dialog, Field, InlineMessage, Input, SegmentedControl, policyLabel, policyShort } from '../ui';

const POLICY_HELP: Record<AllocationPolicy, string> = {
  FIFO: 'The oldest money in an account leaves first.',
  LIFO: 'The newest money in an account leaves first.',
  PROPORTIONAL: 'Every debit carries traced and other money in proportion to the balance.',
  LIBR: 'Traced money is only reduced when the balance falls below it (lowest intermediate balance rule).',
};

interface TraceRunDialogProps {
  open: boolean;
  caseId: string;
  onClose: () => void;
  /** Called with the finished run (completed or failed) */
  onDone: (run: TraceRunResponse) => void;
}

/** Form for a new trace run: allocation policy, maximum hops and minimum amount. */
export const TraceRunDialog: React.FC<TraceRunDialogProps> = ({ open, caseId, onClose, onDone }) => {
  const [policy, setPolicy] = useState<AllocationPolicy>('FIFO');
  const [maxHops, setMaxHops] = useState('10');
  const [minAmount, setMinAmount] = useState('0');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) setError(null);
  }, [open]);

  const hops = Number(maxHops);
  const hopsError = !Number.isInteger(hops) || hops < 1 || hops > 20 ? 'Enter a whole number from 1 to 20.' : undefined;
  const minOk = /^\d+(\.\d{1,2})?$/.test(minAmount.trim());
  const minError = minOk ? undefined : 'Enter an amount in rupees, for example 500 or 500.50.';

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (hopsError || minError) return;
    setBusy(true);
    setError(null);
    try {
      const run = await api.runTrace(caseId, {
        allocation_policy: policy,
        direction: 'FORWARD',
        max_hops: hops,
        min_amount: minAmount.trim(),
      });
      onDone(run);
    } catch (err) {
      setError(`The trace did not run: ${errorMessage(err)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={() => !busy && onClose()}
      dismissible={!busy}
      closeOnBackdrop={!busy}
      title="New trace run"
      description="Follows the origin amount forward through the ledger and records a new run. Earlier runs are kept."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="trace-run-form" loading={busy} disabled={!!hopsError || !!minError}>
            {busy ? 'Tracing' : 'Run trace'}
          </Button>
        </>
      }
    >
      <form id="trace-run-form" onSubmit={submit} className="space-y-4">
        <div>
          <div className="mb-1.5 text-body font-medium text-ink">
            Allocation policy
          </div>
          <SegmentedControl
            label="Allocation policy"
            options={ALLOCATION_POLICIES.map((p) => ({ value: p, label: policyShort(p) }))}
            value={policy}
            onChange={(v) => setPolicy(v as AllocationPolicy)}
          />
          <p className="mt-1.5 text-dense text-ink-secondary">
            <span className="font-medium text-ink">{policyLabel(policy)}.</span> {POLICY_HELP[policy]}
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Maximum hops" hint="1 to 20" error={hopsError}>
            {(p) => (
              <Input {...p} type="number" inputMode="numeric" min={1} max={20} value={maxHops} onChange={(e) => setMaxHops(e.target.value)} className="num" />
            )}
          </Field>
          <Field label="Minimum amount (₹)" hint="Smaller debits are not followed; their share stays retained." error={minError}>
            {(p) => (
              <Input {...p} type="text" inputMode="decimal" value={minAmount} onChange={(e) => setMinAmount(e.target.value)} className="num" />
            )}
          </Field>
        </div>
        {error && <InlineMessage tone="danger">{error}</InlineMessage>}
      </form>
    </Dialog>
  );
};
