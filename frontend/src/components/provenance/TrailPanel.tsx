/**
 * Trail panel: the root-to-leaf chain of the selected off-ramp, with hash verification and the
 * Merkle inclusion proof. Region labelled "Trail".
 */
import React, { useEffect, useState } from 'react';
import { CircleCheck, CircleDashed, CircleX, Copy, Download, Link2, ShieldCheck, X } from 'lucide-react';
import type { BlockBase, MethodStatement, TrailResponse, VerifyResponse } from '../../types';
import {
  Button,
  categoryMeta,
  channelLabel,
  cn,
  color,
  copyText,
  formatDateTime,
  formatDuration,
  formatTime,
  Hash,
  IconButton,
  InlineMessage,
  inr,
  parseDate,
  pct,
  Skeleton,
  truncateMiddle,
  useToast,
  CategorySwatch,
} from '../ui';
import { api, saveDownload } from '../../api/client';
import { midSentence, type FlatBlock } from './layout';
import { stopReasonLabel } from './BlocksTable';

export type TrailLoad = 'idle' | 'loading' | 'ready' | 'legacy' | 'error';
type LinkState = 'unchecked' | 'verified' | 'broken' | 'unverified';

export interface TrailPanelProps {
  runId?: string | null;
  leaf: FlatBlock | null;
  /** Blocks root to leaf; from the trail endpoint, or from the tree while it loads */
  blocks: BlockBase[];
  trail: TrailResponse | null;
  load: TrailLoad;
  loadError: string | null;
  verify: VerifyResponse | null;
  verifying: boolean;
  verifyError: string | null;
  onVerify: () => void;
  onClear: () => void;
  onHoverBlock: (lotId: string | null) => void;
  /** Largest off-ramps, for the empty panel */
  suggestions: FlatBlock[];
  onSelectLeaf: (lotId: string) => void;
  originAmount: number;
  className?: string;
}

function linkStates(blocks: BlockBase[], verify: VerifyResponse | null): Map<string, LinkState> {
  const out = new Map<string, LinkState>();
  if (!verify) {
    blocks.forEach((b) => out.set(b.lot_id, 'unchecked'));
    return out;
  }
  const byId = new Map(verify.links.map((l) => [l.lot_id, l]));
  let broken = false;
  for (const b of blocks) {
    if (broken) {
      out.set(b.lot_id, 'unverified');
      continue;
    }
    const l = byId.get(b.lot_id);
    if (!l) out.set(b.lot_id, 'unchecked');
    else if (l.hash_ok && l.parent_ok) out.set(b.lot_id, 'verified');
    else {
      out.set(b.lot_id, 'broken');
      broken = true;
    }
  }
  return out;
}

const stateMeta: Record<LinkState, { icon: React.ElementType; text: string; cls: string }> = {
  unchecked: { icon: CircleDashed, text: 'Not checked', cls: 'text-ink-muted' },
  verified: { icon: CircleCheck, text: 'Verified', cls: 'text-ink' },
  broken: { icon: CircleX, text: 'Broken', cls: 'text-danger' },
  unverified: { icon: CircleDashed, text: 'Unverified, after a broken link', cls: 'text-ink-muted' },
};

const Check: React.FC<{ ok: boolean | null | undefined; children: React.ReactNode }> = ({ ok, children }) => {
  const Icon = ok ? CircleCheck : ok === false ? CircleX : CircleDashed;
  return (
    <li className="flex items-start gap-2">
      <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', ok === false ? 'text-danger' : 'text-ink')} strokeWidth={1.75} aria-hidden="true" />
      <span>
        <span className="sr-only">{ok ? 'Passed: ' : ok === false ? 'Failed: ' : 'Not checked: '}</span>
        {children}
      </span>
    </li>
  );
};

const AccountLine: React.FC<{ bank?: string | null; pseudo?: string | null }> = ({ bank, pseudo }) => (
  <span className="inline-flex min-w-0 items-center gap-1">
    {bank && <span className="shrink-0 rounded-tag bg-n-100 px-1 font-mono text-meta text-ink">{bank}</span>}
    <span className="truncate font-mono text-meta text-ink" title={pseudo ?? undefined}>
      {pseudo ?? 'Unknown'}
    </span>
  </span>
);

export const TrailPanel: React.FC<TrailPanelProps> = ({
  runId,
  leaf,
  blocks,
  trail,
  load,
  loadError,
  verify,
  verifying,
  verifyError,
  onVerify,
  onClear,
  onHoverBlock,
  suggestions,
  onSelectLeaf,
  originAmount,
  className,
}) => {
  const toast = useToast();
  const [method, setMethod] = useState<MethodStatement | null>(null);
  useEffect(() => {
    setMethod(null);
    if (!runId) return;
    let live = true;
    api
      .getMethodStatement(runId)
      .then((m) => live && setMethod(m))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [runId]);
  const regionClass = cn(
    'flex w-panel max-w-full shrink-0 flex-col overflow-hidden border-l border-line bg-surface',
    className
  );

  if (!leaf) {
    return (
      <aside role="region" aria-label="Trail" className={regionClass}>
        <div className="border-b border-line px-4 py-3">
          <h2 className="text-title font-medium text-ink">Trail</h2>
        </div>
        <div className="flex-1 overflow-auto px-4 py-4">
          <p className="text-body text-ink-secondary">
            Select an off-ramp on the right edge of the tree to see its trail and verify its hashes.
          </p>
          {suggestions.length > 0 && (
            <>
              <h3 className="mb-2 mt-4 text-dense font-medium text-ink">Largest off-ramps</h3>
              <ul className="space-y-1.5">
                {suggestions.map((s) => {
                  const m = categoryMeta(s.endpoint?.category);
                  return (
                    <li key={s.lot_id}>
                      <button
                        type="button"
                        onClick={() => onSelectLeaf(s.lot_id)}
                        className="flex w-full items-center gap-2 rounded-control border border-line px-2.5 py-2 text-left transition-colors duration-120 hover:border-control"
                      >
                        <CategorySwatch category={s.endpoint?.category} />
                        <span className="min-w-0 flex-1">
                          <span className="block text-dense font-medium text-ink">{s.endpoint ? m.label : 'Not classified'}</span>
                          <span className="block truncate font-mono text-meta text-ink-muted">
                            {s.lot_ref}, {s.account_pseudo_id ?? 'unknown account'}
                          </span>
                        </span>
                        <span className="num text-dense text-ink">{inr(s.amount)}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      </aside>
    );
  }

  const meta = categoryMeta(leaf.endpoint?.category);
  const states = linkStates(blocks, verify);
  const n = blocks.length;
  const seedTime = parseDate(blocks[0]?.timestamp);
  const leafTime = parseDate(leaf.timestamp);
  const elapsed = seedTime && leafTime ? (leafTime.getTime() - seedTime.getTime()) / 1000 : null;
  const share = originAmount > 0 ? (Number(leaf.amount) / originAmount) * 100 : Number(leaf.pct_of_origin);
  const firstBrokenIdx = verify?.first_broken ? blocks.findIndex((b) => b.lot_id === verify.first_broken!.lot_id) : -1;
  const brokenLink = verify?.first_broken ? verify.links.find((l) => l.lot_id === verify.first_broken!.lot_id) : undefined;
  const allHash = verify ? verify.links.every((l) => l.hash_ok) : null;
  const allParent = verify ? verify.links.every((l) => l.parent_ok) : null;
  const merkleRoot = trail?.merkle_root ?? verify?.merkle.stored_root ?? null;
  const trailRefs = new Set(blocks.map((b) => b.lot_ref));
  const caveats = (method?.caveats ?? []).filter((c) => (c.lot_refs ?? []).some((r) => trailRefs.has(r)));
  const canVerify = load === 'ready' && !!trail;

  const copyAll = async () => {
    const text = blocks.map((b) => `${b.lot_ref}\t${b.block_hash ?? 'no hash'}`).join('\n');
    const ok = await copyText(text);
    if (ok) toast.success('Hashes copied', `${n} block hashes, root to leaf.`);
    else toast.error('Could not copy the hashes', 'Export the trail as JSON instead.');
  };

  const exportJson = () => {
    const payload = {
      exported_at: new Date().toISOString(),
      leaf_lot_ref: leaf.lot_ref,
      off_ramp: leaf.endpoint?.category ?? null,
      merkle_root: merkleRoot,
      leaf_index: trail?.leaf_index ?? null,
      blocks,
      proof: trail?.proof ?? [],
      verification: verify,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    saveDownload({ blob, filename: `trail-${leaf.lot_ref}.json` });
  };

  const copyProof = async () => {
    const ok = await copyText(
      JSON.stringify(
        { leaf_hash: leaf.block_hash, leaf_index: trail?.leaf_index, proof: trail?.proof ?? [], merkle_root: merkleRoot },
        null,
        2
      )
    );
    if (ok) toast.announce('Proof JSON copied');
    else toast.error('Could not copy the proof');
  };

  return (
    <aside role="region" aria-label="Trail" className={regionClass}>
      {/* Header */}
      <div className="border-b border-line px-4 py-3">
        <div className="flex items-start justify-between gap-2">
          <h2 className="text-title font-medium text-ink">Trail to {leaf.endpoint ? midSentence(meta.label) : 'this leaf'}</h2>
          <IconButton label="Clear trail" icon={X} size="sm" onClick={onClear} />
        </div>
        <p className="num mt-0.5 text-dense text-ink-secondary">
          {n} {n === 1 ? 'block' : 'blocks'}, {inr(leaf.amount)} attributed, {pct(share)} of origin
          {elapsed !== null && elapsed > 0 ? `, ${formatDuration(elapsed)} from seed` : ''}
        </p>
        {(leaf.stop_reason || leaf.chain_status) && (
          <p className="mt-1 text-dense text-ink-secondary">
            {leaf.stop_reason ? `Stopped: ${stopReasonLabel(leaf.stop_reason)}.` : ''}
            {leaf.chain_status === 'documentary_chain_broken' && (
              <span className="text-warn">
                {' '}
                Documentary chain broken after a cash withdrawal. Further tracing needs other evidence.
              </span>
            )}
          </p>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            size="sm"
            icon={ShieldCheck}
            onClick={onVerify}
            loading={verifying}
            disabled={!canVerify || verifying}
          >
            Verify trail
          </Button>
          <Button size="sm" icon={Copy} onClick={copyAll} disabled={!blocks.length}>
            Copy all hashes
          </Button>
          <Button size="sm" icon={Download} onClick={exportJson} disabled={!blocks.length}>
            Export trail
          </Button>
        </div>
      </div>

      <div className="flex-1 overflow-auto px-4 py-3">
        {load === 'legacy' && (
          <InlineMessage tone="warning" title="Nothing to verify" className="mb-3">
            This trace run predates hash-linked blocks, so it has no block hashes or Merkle root. Run a new trace to get a
            verifiable trail.
          </InlineMessage>
        )}
        {load === 'error' && (
          <InlineMessage tone="danger" title="Could not load the trail" className="mb-3">
            {loadError}
          </InlineMessage>
        )}

        {/* Verify result. The status region exists before any verify so it announces. */}
        <div role="status" aria-live="polite" className="empty:hidden">
          {verifying && <p className="mb-3 text-body text-ink-secondary">Verifying {n} links</p>}
          {!verifying && verify?.verified && (
            <div className="mb-3 flex items-start gap-2 rounded-control border border-line px-3 py-2.5 text-body text-ink">
              <CircleCheck className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span>
                Trail verified. {verify.checked_blocks} of {verify.checked_blocks} links match and the endpoint is included in run
                Merkle root <span className="font-mono text-dense">{truncateMiddle(verify.merkle.stored_root)}</span>.
              </span>
            </div>
          )}
        </div>
        {!verifying && verify && !verify.verified && (
          <div role="alert" className="mb-3 flex items-start gap-2 rounded-control border border-danger bg-danger-tint px-3 py-2.5 text-body text-ink">
            <CircleX className="mt-0.5 h-4 w-4 shrink-0 text-danger" strokeWidth={1.75} aria-hidden="true" />
            <span>
              {verify.first_broken ? (
                <>
                  Link {firstBrokenIdx >= 0 ? firstBrokenIdx + 1 : ''} is broken. Block{' '}
                  <span className="id">{verify.first_broken.lot_ref}</span>: {verify.first_broken.reason}
                  {brokenLink && !brokenLink.hash_ok && brokenLink.recomputed_hash
                    ? ` Recomputed ${truncateMiddle(brokenLink.recomputed_hash, 4, 4)}.`
                    : ''}{' '}
                  Blocks after it are unverified.
                </>
              ) : (
                'The trail did not verify.'
              )}
            </span>
          </div>
        )}
        {verifyError && (
          <InlineMessage tone="danger" title="Verification did not run" className="mb-3">
            {verifyError}
          </InlineMessage>
        )}
        {verify && !verifying && (
          <details className="mb-4 rounded-control border border-line px-3 py-2 text-dense">
            <summary className="cursor-pointer font-medium text-ink">What was checked</summary>
            <ul className="mt-2 space-y-1.5 text-ink">
              <Check ok={allHash}>Recomputed each block hash from parent hash, transfer ref, from, to, amount, hop and time</Check>
              <Check ok={allParent}>Checked each parent link</Check>
              <Check ok={verify.merkle.included}>Checked Merkle inclusion against the stored run root</Check>
              {(verify.checks ?? []).map((c) => (
                <Check key={c.name} ok={c.ok}>
                  <span className="font-mono text-meta">{c.name}</span>: {c.message}
                </Check>
              ))}
            </ul>
            <p className="mt-2 text-meta text-ink-muted">
              Checked {formatDateTime(verify.verified_at)}. Recorded in the audit log.
            </p>
          </details>
        )}

        {/* Block chain */}
        <h3 className="mb-2 text-dense font-medium text-ink">Blocks, root to leaf</h3>
        {load === 'loading' && blocks.length === 0 ? (
          <div className="space-y-2">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-20 w-full" />
            ))}
          </div>
        ) : (
          <ol className="relative">
            {blocks.map((b, i) => {
              const st = states.get(b.lot_id) ?? 'unchecked';
              const sm = stateMeta[st];
              const Icon = sm.icon;
              const prev = i > 0 ? blocks[i - 1] : null;
              const next = blocks[i + 1];
              const nextState = next ? states.get(next.lot_id) : undefined;
              const connector =
                nextState === 'verified'
                  ? { background: color.trail }
                  : nextState === 'broken'
                    ? { backgroundImage: `repeating-linear-gradient(to bottom, ${color.broken} 0 4px, transparent 4px 7px)` }
                    : { background: color.n300 };
              const parentMatches = prev ? b.parent_hash === prev.block_hash : null;
              const vLink = verify?.links.find((l) => l.lot_id === b.lot_id);
              const parentBroken = vLink ? !vLink.parent_ok : parentMatches === false;
              return (
                <li
                  key={b.lot_id}
                  className="relative pb-3 pl-7"
                  onMouseEnter={() => onHoverBlock(b.lot_id)}
                  onMouseLeave={() => onHoverBlock(null)}
                  onFocus={() => onHoverBlock(b.lot_id)}
                  onBlur={() => onHoverBlock(null)}
                >
                  {next && <span aria-hidden="true" className="absolute bottom-0 left-[9px] top-6 w-0.5" style={connector} />}
                  <span className={cn('absolute left-0 top-1', sm.cls)}>
                    <Icon className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
                    <span className="sr-only">{sm.text}. </span>
                  </span>
                  <div className="rounded-control border border-line px-3 py-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-dense text-ink">
                        <span className="text-ink-muted">Hop {b.hop}</span> <span className="id">{b.lot_ref}</span>
                      </span>
                      <span className="num text-body font-medium text-ink">{inr(b.amount)}</span>
                    </div>
                    <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1 text-meta text-ink-secondary">
                      {b.kind === 'ROOT' ? (
                        <span>Seed receiver</span>
                      ) : b.from_pseudo_id ? (
                        <>
                          <AccountLine bank={b.from_bank_code} pseudo={b.from_pseudo_id} />
                          <span>to</span>
                        </>
                      ) : (
                        <span>Held by</span>
                      )}
                      <AccountLine bank={b.account_bank_code} pseudo={b.account_pseudo_id} />
                    </div>
                    <div className="mt-1 flex flex-wrap gap-x-3 text-meta text-ink-muted">
                      {b.timestamp && <span className="num">{formatTime(b.timestamp, true)} IST</span>}
                      {b.transfer_ref && <span className="font-mono">{b.transfer_ref}</span>}
                      {b.channel && <span>{channelLabel(b.channel)}</span>}
                      {b.endpoint && <span>{categoryMeta(b.endpoint.category).label}</span>}
                    </div>
                    <div className="mt-1.5 flex items-center gap-1.5 text-meta">
                      <span className="w-12 shrink-0 text-ink-muted">Hash</span>
                      <Hash
                        value={b.block_hash}
                        label={`block ${b.lot_ref}`}
                        head={8}
                        tail={8}
                        expandable
                        tone={st === 'broken' && vLink && !vLink.hash_ok ? 'danger' : 'default'}
                      />
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-meta">
                      <span className="w-12 shrink-0 text-ink-muted">Parent</span>
                      <Hash value={b.parent_hash} label={`parent of block ${b.lot_ref}`} kind="parent hash" head={6} tail={6} copyable={false} />
                      <span className={cn('inline-flex items-center gap-1', parentBroken ? 'text-danger' : 'text-ink-secondary')}>
                        {parentBroken ? (
                          <CircleX className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {prev
                          ? parentBroken
                            ? `does not match block ${prev.lot_ref}`
                            : `matches block ${prev.lot_ref}`
                          : parentBroken
                            ? 'does not match the seed event'
                            : 'seed event hash'}
                      </span>
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        )}

        {/* Method */}
        {method && (
          <details className="mt-2 rounded-control border border-line px-3 py-2 text-dense">
            <summary className="cursor-pointer font-medium text-ink">
              Method{caveats.length > 0 ? `, ${caveats.length} ${caveats.length === 1 ? 'caveat' : 'caveats'} on this trail` : ''}
            </summary>
            <div className="mt-2 space-y-2 text-ink">
              <p>
                <span className="text-ink-muted">Legal basis: </span>
                {method.legal_basis}
              </p>
              {caveats.length > 0 && (
                <ul className="list-disc space-y-1 pl-4">
                  {caveats.map((c, i) => (
                    <li key={`${c.code}-${i}`}>{c.text}</li>
                  ))}
                </ul>
              )}
            </div>
          </details>
        )}

        {/* Merkle proof */}
        {trail && (
          <details className="mt-2 rounded-control border border-line px-3 py-2 text-dense">
            <summary className="cursor-pointer font-medium text-ink">Merkle proof</summary>
            <div className="mt-2 space-y-2">
              <div className="flex items-center gap-2 text-meta">
                <span className="w-20 shrink-0 text-ink-muted">Leaf {trail.leaf_index}</span>
                <Hash value={leaf.block_hash} label={`leaf block ${leaf.lot_ref}`} head={6} tail={6} />
              </div>
              {trail.proof.length === 0 ? (
                <p className="text-meta text-ink-muted">This leaf is the only leaf, so it is the root itself.</p>
              ) : (
                <ol className="space-y-1">
                  {trail.proof.map((s, i) => (
                    <li key={`${s.hash}-${i}`} className="flex items-center gap-2 text-meta">
                      <span className="w-20 shrink-0 text-ink-muted">
                        Sibling {i + 1}, {s.position === 'L' ? 'left' : 'right'}
                      </span>
                      <Hash value={s.hash} label={`proof sibling ${i + 1}`} head={6} tail={6} />
                    </li>
                  ))}
                </ol>
              )}
              <div className="flex items-center gap-2 text-meta">
                <span className="w-20 shrink-0 text-ink-muted">Stored root</span>
                <Hash value={trail.merkle_root} kind="Merkle root" label="this trace run" head={6} tail={6} />
              </div>
              <div className="flex items-center gap-2 text-meta">
                <span className="w-20 shrink-0 text-ink-muted">Computed</span>
                {verify ? (
                  <>
                    <Hash value={verify.merkle.recomputed_root} kind="Merkle root" label="the recomputed root" head={6} tail={6} />
                    {verify.merkle.included ? (
                      <span className="inline-flex items-center gap-1 text-ink">
                        <CircleCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        Match
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-danger">
                        <CircleX className="h-3.5 w-3.5" aria-hidden="true" />
                        Mismatch
                      </span>
                    )}
                  </>
                ) : (
                  <span className="text-ink-muted">Verify the trail to recompute the root.</span>
                )}
              </div>
              <Button size="xs" icon={Copy} onClick={copyProof}>
                Copy proof JSON
              </Button>
            </div>
          </details>
        )}
      </div>
    </aside>
  );
};
