/**
 * Tamper demo: lists the hash-linked blocks of a case's latest trace run and alters one stored
 * block (+₹1.00, not re-hashed) so that Verify trail on Provenance reports the broken link.
 * Demo tool only.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FlaskConical, GitFork, RefreshCw } from 'lucide-react';
import { ApiError, api, errorMessage, isConflict } from '../../api/client';
import type { NavTarget } from '../../app/routes';
import type { Block, Case, TamperResponse, TraceRunSummary } from '../../types';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  Field,
  Hash,
  InlineMessage,
  LoadingBlock,
  Money,
  Select,
  Table,
  TableContainer,
  TableMessageRow,
  Td,
  Th,
  Tr,
  endpointLabel,
  formatDateTime,
  inr,
  policyShort,
  useToast,
} from '../ui';

const flatten = (root: Block): Block[] => {
  const out: Block[] = [];
  const walk = (b: Block) => {
    out.push(b);
    b.children?.forEach(walk);
  };
  walk(root);
  return out;
};

const kindLabel = (b: Block) =>
  b.kind === 'ROOT' ? 'Origin' : b.kind === 'ENDPOINT' ? endpointLabel(b.endpoint?.category) || 'Endpoint' : 'Transfer';

const DEMO_DISABLED = 'Demo reset is disabled on this deployment';

export const TamperDemoCard: React.FC<{
  cases: Case[];
  defaultCaseId: string | null;
  onNavigate: (to: NavTarget) => void;
}> = ({ cases, defaultCaseId, onNavigate }) => {
  const toast = useToast();
  const [caseId, setCaseId] = useState('');
  const [run, setRun] = useState<TraceRunSummary | null>(null);
  const [blocks, setBlocks] = useState<Block[] | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'no-run' | 'unhashed' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<Block | null>(null);
  const [tampering, setTampering] = useState(false);
  const [tamperError, setTamperError] = useState<string | null>(null);
  const [results, setResults] = useState<TamperResponse[]>([]);

  useEffect(() => {
    if (caseId || cases.length === 0) return;
    setCaseId(defaultCaseId && cases.some((c) => c.id === defaultCaseId) ? defaultCaseId : cases[0].id);
  }, [cases, defaultCaseId, caseId]);

  const load = useCallback(async (id: string) => {
    setState('loading');
    setError(null);
    setBlocks(null);
    try {
      const runs = await api.listTraceRuns(id);
      const latest = runs.find((r) => r.status === 'COMPLETED') ?? null;
      setRun(latest);
      if (!latest) {
        setState('no-run');
        return;
      }
      if (!latest.merkle_root) {
        setState('unhashed');
        return;
      }
      const tree = await api.getTraceTree(latest.id);
      setBlocks(flatten(tree.root));
      setState('idle');
    } catch (err) {
      if (isConflict(err)) setState('unhashed');
      else {
        setError(errorMessage(err));
        setState('error');
      }
    }
  }, []);

  useEffect(() => {
    if (!caseId) return;
    setResults([]);
    load(caseId);
  }, [caseId, load]);

  const tamperedIds = useMemo(() => new Set(results.map((r) => r.lot_id)), [results]);
  const latestResult = results[results.length - 1] ?? null;

  async function confirmTamper() {
    if (!target) return;
    setTampering(true);
    setTamperError(null);
    try {
      const res = await api.tamperLot(target.lot_id);
      setResults((p) => [...p, res]);
      setTarget(null);
      toast.warning(`Block ${res.lot_ref} altered`, 'Verify trail on Provenance will now report the broken link.');
      if (caseId) await load(caseId);
    } catch (err) {
      setTamperError(err instanceof ApiError && err.status === 403 ? DEMO_DISABLED : errorMessage(err));
    } finally {
      setTampering(false);
    }
  }

  return (
    <Card as="section" aria-labelledby="tamper-heading" padding="lg">
      <CardHeader
        titleId="tamper-heading"
        title={
          <span className="inline-flex flex-wrap items-center gap-2">
            Tamper demo
            <Badge tone="warning" icon={FlaskConical} size="sm">
              Demo tool only
            </Badge>
          </span>
        }
        description="Shows that the hash-linked blocks catch a direct database edit. Pick a block of the latest trace run: its stored amount goes up by ₹1.00 without re-hashing. Verify trail on Provenance will then report the broken link at that block."
        actions={
          caseId ? (
            <Button size="sm" variant="ghost" icon={RefreshCw} onClick={() => load(caseId)} loading={state === 'loading'}>
              Reload blocks
            </Button>
          ) : undefined
        }
      />

      <div className="mt-4 grid gap-4 md:grid-cols-[minmax(0,360px)_minmax(0,1fr)] md:items-end">
        <Field label="Case">
          {(p) => (
            <Select {...p} value={caseId} onChange={(e) => setCaseId(e.target.value)} disabled={cases.length === 0}>
              {cases.length === 0 && <option value="">No cases yet</option>}
              {cases.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.case_ref}: {c.title}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {run && (
          <p className="text-dense text-ink-secondary md:pb-2">
            Latest run: {policyShort(run.allocation_policy)}, completed {formatDateTime(run.completed_at)}.{' '}
            <span className="whitespace-nowrap">
              Merkle root <Hash value={run.merkle_root} kind="Merkle root" label="the latest run" head={6} tail={6} />
            </span>
          </p>
        )}
      </div>

      {latestResult && (
        <div className="mt-4">
          <InlineMessage
            tone="warning"
            title={`Block ${latestResult.lot_ref} no longer matches its hash`}
            action={
              <Button
                size="sm"
                variant="dark"
                icon={GitFork}
                onClick={() =>
                  onNavigate({ view: 'provenance', caseId, runId: latestResult.trace_run_id ?? run?.id ?? null })
                }
              >
                Verify on Provenance
              </Button>
            }
          >
            Stored amount changed from {inr(latestResult.previous_amount)} to {inr(latestResult.tampered_amount)}. Open Provenance and
            choose Verify trail on a trail through this block: it will report the broken link at {latestResult.lot_ref}. Re-run the
            trace or reset the demo to get clean blocks back.
          </InlineMessage>
        </div>
      )}

      <div className="mt-4">
        {state === 'loading' && <LoadingBlock label="Loading blocks" rows={4} />}
        {state === 'no-run' && (
          <EmptyState
            bare
            icon={GitFork}
            title="This case has no completed trace run"
            description="Run a trace from the case summary first, then come back to tamper with one of its blocks."
            action={
              <Button onClick={() => onNavigate({ view: 'summary', caseId })} size="sm">
                Open case summary
              </Button>
            }
          />
        )}
        {state === 'unhashed' && (
          <InlineMessage tone="info" live="none">
            The latest run predates hash-linked blocks, so there is nothing to verify. Re-run the trace to get hashed blocks.
          </InlineMessage>
        )}
        {state === 'error' && (
          <InlineMessage
            tone="danger"
            title="Could not load the blocks"
            action={
              <Button size="sm" onClick={() => caseId && load(caseId)}>
                Try again
              </Button>
            }
          >
            {error}
          </InlineMessage>
        )}
        {state === 'idle' && blocks && (
          <TableContainer label="Blocks of the latest trace run" maxHeight={420}>
            <Table compact>
              <thead>
                <tr>
                  <Th>Block</Th>
                  <Th>Kind</Th>
                  <Th numeric>Hop</Th>
                  <Th>Account</Th>
                  <Th numeric>Stored amount</Th>
                  <Th>Block hash</Th>
                  <Th>
                    <span className="sr-only">Action</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {blocks.length === 0 ? (
                  <TableMessageRow colSpan={7}>This run has no blocks.</TableMessageRow>
                ) : (
                  blocks.map((b) => (
                    <Tr key={b.lot_id}>
                      <Td mono>
                        {b.lot_ref}
                        {tamperedIds.has(b.lot_id) && (
                          <Badge tone="danger" size="sm" className="ml-2">
                            Altered
                          </Badge>
                        )}
                      </Td>
                      <Td className="text-dense">{kindLabel(b)}</Td>
                      <Td numeric>{b.hop}</Td>
                      <Td mono className="text-dense">
                        {b.account_pseudo_id ?? '–'}
                      </Td>
                      <Td numeric>
                        <Money value={b.amount} />
                      </Td>
                      <Td>
                        <Hash value={b.block_hash} label={`block ${b.lot_ref}`} head={6} tail={6} tone={tamperedIds.has(b.lot_id) ? 'danger' : 'default'} />
                      </Td>
                      <Td className="text-right">
                        <Button
                          size="xs"
                          variant="danger"
                          onClick={() => {
                            setTamperError(null);
                            setTarget(b);
                          }}
                          aria-label={`Tamper with block ${b.lot_ref}`}
                        >
                          Tamper
                        </Button>
                      </Td>
                    </Tr>
                  ))
                )}
              </tbody>
            </Table>
          </TableContainer>
        )}
      </div>

      <ConfirmDialog
        open={!!target}
        tone="danger"
        title={target ? `Tamper with block ${target.lot_ref}?` : 'Tamper with block?'}
        description={
          target ? (
            <>
              This adds ₹1.00 to the stored amount ({inr(target.amount)}) without re-hashing the block, as a direct database edit would.
              Verification of this run will then fail at {target.lot_ref}. The change is logged as a tamper demo. Re-run the trace or
              reset the demo to undo it.
            </>
          ) : undefined
        }
        confirmLabel="Tamper with block"
        busy={tampering}
        error={tamperError}
        onConfirm={confirmTamper}
        onCancel={() => setTarget(null)}
      />
    </Card>
  );
};
