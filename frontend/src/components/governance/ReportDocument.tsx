/**
 * The case dossier as a document: built from the real /cases/{id}/report JSON
 * (backend/app/services/str_report.py). Reads well on screen and prints as A4 pages.
 */
import React from 'react';
import { CircleCheck, CircleX, FileWarning, ShieldAlert } from 'lucide-react';
import type { AuditEvent, CaseReport } from '../../types';
import {
  Badge,
  CategoryTag,
  Hash,
  INDICATOR_LABELS,
  KeyValueList,
  Money,
  RiskBadge,
  Table,
  TableContainer,
  TableMessageRow,
  Td,
  Th,
  Tr,
  VerifyBadge,
  caseStatusLabel,
  categoryLabel,
  channelLabel,
  cn,
  formatDate,
  formatDateTime,
  pct,
  policyLabel,
} from '../ui';
import type { EndpointCategory } from '../../types';
import { AuditAction, AuditResult, AuditSummary } from './auditMeta';
import { fieldLabel } from './actors';

const Section: React.FC<{ id: string; title: string; description?: React.ReactNode; children: React.ReactNode; breakBefore?: boolean }> = ({
  id,
  title,
  description,
  children,
  breakBefore,
}) => (
  <section aria-labelledby={id} className={cn('border-t border-line pt-6 print:pt-4', breakBefore && 'print-break-before')}>
    <h2 id={id} className="text-section font-medium text-ink">
      {title}
    </h2>
    {description && <p className="mt-1 max-w-3xl text-dense text-ink-secondary">{description}</p>}
    <div className="mt-4">{children}</div>
  </section>
);

const ReportTable: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <TableContainer label={label} className="print:overflow-visible print:rounded-none">
    <Table compact>{children}</Table>
  </TableContainer>
);

/** Full hash for print, truncated with copy and expand on screen. */
const PrintableHash: React.FC<{ value?: string | null; kind: string; label: string }> = ({ value, kind, label }) =>
  value ? (
    <>
      <span className="print:hidden">
        <Hash value={value} kind={kind} label={label} expandable />
      </span>
      <span className="hidden break-all font-mono text-meta print:inline">{value}</span>
    </>
  ) : (
    <span className="text-ink-muted">Not available</span>
  );

const acc = (r?: { pseudo_id: string; bank_code?: string | null } | null) =>
  r ? (
    <span>
      <span className="font-mono">{r.pseudo_id}</span>
      {r.bank_code && <span className="text-ink-secondary"> ({r.bank_code})</span>}
    </span>
  ) : (
    <span className="text-ink-muted">–</span>
  );

export const ReportDocument: React.FC<{ report: CaseReport; audit: AuditEvent[] | null; auditError?: string | null }> = ({
  report,
  audit,
  auditError,
}) => {
  const { case: c, origin, trace, grounds_of_suspicion: gos } = report;
  const recon = trace.reconciliation;
  const integrity = trace.integrity ?? null;
  const seed = origin.seed_transaction ?? null;
  const subjects = report.subject_accounts ?? [];
  const flags = report.red_flag_indicators ?? [];
  const holds = report.holds ?? [];
  const txs = report.transactions ?? [];
  const endpoints = report.endpoints ?? [];
  const disclosure = report.identity_disclosure;

  return (
    <article aria-label={`Dossier for ${c.case_ref}`} className="space-y-6 rounded-card border border-line bg-surface p-6 print:space-y-4 print:border-0 print:p-0 lg:p-8">
      {/* Masthead */}
      <header className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="text-meta text-ink-muted">Suspicious transaction report, {report.status === 'DRAFT' ? 'draft' : report.status}</div>
            <div className="mt-1 font-mono text-heading text-ink">{c.case_ref}</div>
            <div className="mt-1 text-title text-ink">{c.title}</div>
          </div>
          <Badge tone="warning" icon={FileWarning}>
            {report.label || 'Draft for review, not a filed report'}
          </Badge>
        </div>
        <p className="text-dense text-ink-secondary">
          Generated {formatDateTime(report.generated_at)}
          {report.requested_by ? <> for {report.requested_by}</> : null}. {report.format_basis}
        </p>
      </header>

      <Section id="rep-case" title="Case facts">
        <div className="grid gap-x-8 md:grid-cols-2">
          <KeyValueList
            items={[
              { label: 'Case reference', value: <span className="font-mono">{c.case_ref}</span> },
              { label: 'Status', value: caseStatusLabel(c.status) },
              { label: 'Opened by', value: <span className="font-mono">{c.created_by}</span> },
              { label: 'Opened', value: formatDateTime(c.opened_at) },
              { label: 'Origin reference', value: <span className="font-mono">{origin.origin_ref}</span> },
              { label: 'Reported loss', value: <Money value={origin.origin_amount} /> },
            ]}
          />
          <KeyValueList
            items={[
              { label: 'Complainant account', value: acc(origin.complainant_account) },
              { label: 'Seed transaction', value: seed ? <span className="font-mono">{seed.transaction_ref}</span> : '–' },
              { label: 'Payment reference', value: seed?.payment_reference ? <span className="font-mono">{seed.payment_reference}</span> : '–' },
              { label: 'Channel', value: seed?.channel ? channelLabel(seed.channel) : '–' },
              { label: 'Seed time', value: formatDateTime(seed?.timestamp) },
              { label: 'First receiver', value: acc(seed?.to) },
            ]}
          />
        </div>
        {c.description && <p className="mt-4 max-w-3xl text-body text-ink">{c.description}</p>}
      </Section>

      <Section id="rep-trace" title="Trace and reconciliation" description="Every rupee of the origin amount is accounted for across off-ramps and retained balances.">
        <div className="grid gap-x-8 md:grid-cols-2">
          <KeyValueList
            items={[
              { label: 'Allocation policy', value: policyLabel(trace.allocation_policy) },
              { label: 'Maximum hops', value: trace.max_hops ?? '–' },
              {
                label: 'Time window',
                value:
                  trace.window_start || trace.window_end
                    ? `${formatDateTime(trace.window_start)} to ${formatDateTime(trace.window_end)}`
                    : 'Open',
              },
              { label: 'Minimum amount', value: <Money value={trace.min_amount} /> },
              { label: 'Completed', value: formatDateTime(trace.completed_at) },
              { label: 'Trace run', value: <Hash value={trace.run_id} kind="run id" label="this trace run" head={8} tail={4} /> },
            ]}
          />
          <KeyValueList
            items={[
              { label: 'Origin amount', value: <Money value={recon.origin_amount} /> },
              { label: 'Total accounted', value: <Money value={recon.total_accounted} /> },
              { label: 'Discrepancy', value: <Money value={recon.discrepancy} /> },
              {
                label: 'Reconciliation',
                value: recon.is_balanced ? (
                  <span className="inline-flex items-center gap-1.5">
                    <CircleCheck className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                    Balanced
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-danger">
                    <CircleX className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                    Not balanced
                  </span>
                ),
              },
              {
                label: 'Accounts, endpoints, cycles',
                value: `${trace.accounts_discovered ?? 0} accounts, ${trace.endpoints ?? 0} endpoints, ${trace.cycles_detected ?? 0} cycles`,
              },
            ]}
          />
        </div>

        <div className="mt-5">
          <h3 className="mb-2 text-title font-medium text-ink">Where the money went</h3>
          <ReportTable label="Endpoint exposure by category">
            <thead>
              <tr>
                <Th>Endpoint</Th>
                <Th numeric>Direct (hop 0 to 1)</Th>
                <Th numeric>Indirect (hop 2 and later)</Th>
                <Th numeric>Total</Th>
                <Th numeric>Share of origin</Th>
              </tr>
            </thead>
            <tbody>
              {endpoints.length === 0 ? (
                <TableMessageRow colSpan={5}>No endpoints recorded for this run.</TableMessageRow>
              ) : (
                endpoints.map((e) => (
                  <Tr key={e.category}>
                    <Td>
                      <CategoryTag category={e.category as EndpointCategory} size="sm" />
                    </Td>
                    <Td numeric>
                      <Money value={e.direct} />
                    </Td>
                    <Td numeric>
                      <Money value={e.indirect} />
                    </Td>
                    <Td numeric className="font-medium">
                      <Money value={e.total} />
                    </Td>
                    <Td numeric>{pct(e.pct)}</Td>
                  </Tr>
                ))
              )}
            </tbody>
          </ReportTable>
        </div>
      </Section>

      <Section
        id="rep-integrity"
        title="Verified trails"
        description="Each fund lot is a SHA-256 block linked to its parent. The Merkle root commits to every trail leaf, so a change to any block is detected."
      >
        {integrity ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <VerifyBadge state={integrity.verified ? 'verified' : 'broken'} label={integrity.verified ? 'All blocks verified' : 'Broken link found'} />
              <span className="text-dense text-ink-secondary">
                {integrity.checked_blocks} blocks checked with {integrity.algorithm}
                {integrity.verified_at ? `, ${formatDateTime(integrity.verified_at)}` : ''}
              </span>
            </div>
            <KeyValueList
              labelWidth="200px"
              items={[
                { label: 'Merkle root', value: <PrintableHash value={integrity.merkle_root ?? report.merkle_root} kind="Merkle root" label="this trace run" /> },
                { label: 'Hash version', value: integrity.hash_version ?? '–' },
                ...(integrity.first_broken
                  ? [
                      {
                        label: 'First broken block',
                        value: (
                          <span className="text-danger">
                            <span className="font-mono">{integrity.first_broken.lot_ref ?? 'unknown'}</span>
                            {integrity.first_broken.reason ? `: ${integrity.first_broken.reason}` : ''}
                          </span>
                        ),
                      },
                    ]
                  : []),
              ]}
            />
            {!integrity.verified && (
              <p className="flex items-start gap-2 text-dense text-danger">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                A stored block no longer matches its hash. Do not rely on this run as evidence; re-run the trace.
              </p>
            )}
          </div>
        ) : (
          <p className="text-body text-ink-secondary">This run predates hash-linked blocks, so it has no Merkle root. Re-run the trace to get verifiable trails.</p>
        )}
      </Section>

      <Section id="rep-grounds" title="Grounds of suspicion" breakBefore>
        <ul className="list-disc space-y-1 pl-5 text-body text-ink">
          {(gos?.suspicion_due_to ?? []).map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
        {gos?.narrative && <p className="mt-3 max-w-3xl whitespace-pre-wrap text-body text-ink">{gos.narrative}</p>}
        {gos?.caveat && <p className="mt-3 text-dense text-ink-secondary">{gos.caveat}</p>}
      </Section>

      <Section id="rep-flags" title="Red-flag indicators" description="Indicator codes follow the Mule Matrix typology. Evidence lines name the account they came from.">
        <ReportTable label="Red-flag indicators">
          <thead>
            <tr>
              <Th className="w-[110px]">Code</Th>
              <Th className="w-[200px]">Indicator</Th>
              <Th className="w-[200px]">Accounts</Th>
              <Th>Evidence</Th>
            </tr>
          </thead>
          <tbody>
            {flags.length === 0 ? (
              <TableMessageRow colSpan={4}>No red-flag indicators were raised on this run.</TableMessageRow>
            ) : (
              flags.map((f) => (
                <Tr key={f.code}>
                  <Td mono className="align-top">
                    {f.code}
                  </Td>
                  <Td className="align-top">
                    {f.label}
                    {f.source && <div className="text-meta text-ink-muted">{f.source}</div>}
                  </Td>
                  <Td mono className="align-top text-dense">
                    {f.accounts.join(', ')}
                  </Td>
                  <Td className="align-top text-dense">
                    <ul className="space-y-0.5">
                      {f.evidence.slice(0, 6).map((e, i) => (
                        <li key={i}>{e}</li>
                      ))}
                      {f.evidence.length > 6 && <li className="text-ink-muted">{f.evidence.length - 6} more lines in the JSON draft</li>}
                    </ul>
                  </Td>
                </Tr>
              ))
            )}
          </tbody>
        </ReportTable>
      </Section>

      <Section
        id="rep-accounts"
        title="Account findings"
        description="Subject accounts in layer order. Scores organise evidence for an investigator; they are not a finding of guilt."
      >
        <ReportTable label="Account findings">
          <thead>
            <tr>
              <Th>Account</Th>
              <Th numeric>Layer</Th>
              <Th>Assessment</Th>
              <Th>Risk</Th>
              <Th numeric>Received</Th>
              <Th numeric>Forwarded</Th>
              <Th numeric>Retained</Th>
              <Th>Indicators</Th>
              <Th>KYC</Th>
            </tr>
          </thead>
          <tbody>
            {subjects.length === 0 ? (
              <TableMessageRow colSpan={9}>No subject accounts on this run.</TableMessageRow>
            ) : (
              subjects.map((s) => (
                <Tr key={s.pseudo_id}>
                  <Td className="align-top">
                    <div className="font-mono text-dense">{s.pseudo_id}</div>
                    <div className="text-meta text-ink-muted">
                      {[s.bank_code, s.account_type?.toLowerCase(), s.opened_on ? `opened ${formatDate(s.opened_on)}` : null]
                        .filter(Boolean)
                        .join(', ')}
                    </div>
                  </Td>
                  <Td numeric className="align-top">
                    {s.layer ?? '–'}
                  </Td>
                  <Td className="align-top">{categoryLabel(s.assessment)}</Td>
                  <Td className="align-top">{s.risk ? <RiskBadge risk={s.risk} size="sm" /> : '–'}</Td>
                  <Td numeric className="align-top">
                    <Money value={s.traced_received} />
                  </Td>
                  <Td numeric className="align-top">
                    <Money value={s.traced_forwarded} />
                  </Td>
                  <Td numeric className="align-top">
                    <Money value={s.traced_retained} />
                  </Td>
                  <Td className="align-top">
                    {s.indicators.length ? (
                      <ul className="flex flex-wrap gap-1">
                        {s.indicators.map((code) => (
                          <li key={code}>
                            <Badge size="sm" tone="outline" title={INDICATOR_LABELS[code] ?? code}>
                              <span className="font-mono">{code}</span>
                              <span className="sr-only">, {INDICATOR_LABELS[code] ?? code}</span>
                            </Badge>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <span className="text-ink-muted">None</span>
                    )}
                  </Td>
                  <Td className="align-top text-dense">
                    {s.kyc.status === 'DISCLOSED' && s.kyc.fields ? (
                      <dl>
                        {Object.entries(s.kyc.fields).map(([k, v]) => (
                          <div key={k}>
                            <dt className="inline text-ink-muted">{fieldLabel(k)}: </dt>
                            <dd className="inline">{v || '–'}</dd>
                          </div>
                        ))}
                      </dl>
                    ) : (
                      <span className="text-ink-secondary">Pseudonymous</span>
                    )}
                  </Td>
                </Tr>
              ))
            )}
          </tbody>
        </ReportTable>
        {disclosure && (
          <p className="mt-2 text-meta text-ink-muted">
            Identity: {disclosure.mode === 'PSEUDONYMOUS' ? 'pseudonymous' : `disclosed for ${disclosure.accounts_disclosed.join(', ')}`}. {disclosure.note}
          </p>
        )}
      </Section>

      <Section id="rep-holds" title="Recommended holds" description="Traced money still sitting in an account, capped by its current balance. Ask the holding bank to freeze these amounts.">
        <ReportTable label="Recommended holds">
          <thead>
            <tr>
              <Th>Account</Th>
              <Th>Bank</Th>
              <Th numeric>Amount to hold</Th>
              <Th numeric>Current balance</Th>
            </tr>
          </thead>
          <tbody>
            {holds.length === 0 ? (
              <TableMessageRow colSpan={4}>No traced money is retained in any account.</TableMessageRow>
            ) : (
              holds.map((h) => (
                <Tr key={h.pseudo_id}>
                  <Td mono>{h.pseudo_id}</Td>
                  <Td>{h.bank_code ?? '–'}</Td>
                  <Td numeric className="font-medium">
                    <Money value={h.amount_to_hold} />
                  </Td>
                  <Td numeric>
                    <Money value={h.current_balance} />
                  </Td>
                </Tr>
              ))
            )}
          </tbody>
        </ReportTable>
      </Section>

      <Section id="rep-tx" title="Transactions on the trail" description="Traced amount is the share of each transfer attributed to the origin under the chosen policy." breakBefore>
        <ReportTable label="Transactions on the trail">
          <thead>
            <tr>
              <Th>Reference</Th>
              <Th>Time</Th>
              <Th>Channel</Th>
              <Th>From</Th>
              <Th>To</Th>
              <Th numeric>Amount</Th>
              <Th numeric>Traced</Th>
            </tr>
          </thead>
          <tbody>
            {txs.length === 0 ? (
              <TableMessageRow colSpan={7}>No transactions on this run.</TableMessageRow>
            ) : (
              txs.map((t) => (
                <Tr key={t.transaction_ref}>
                  <Td mono className="text-dense">
                    {t.transaction_ref}
                    {t.is_seed && (
                      <Badge size="sm" tone="inverse" className="ml-1.5">
                        Seed
                      </Badge>
                    )}
                  </Td>
                  <Td className="whitespace-nowrap text-dense" muted>
                    {formatDateTime(t.timestamp)}
                  </Td>
                  <Td className="text-dense">{channelLabel(t.channel)}</Td>
                  <Td className="text-dense">{acc(t.from ?? (t.from_pseudo_id ? { pseudo_id: t.from_pseudo_id } : null))}</Td>
                  <Td className="text-dense">
                    {t.cash_withdrawal ? 'Cash withdrawal' : acc(t.to ?? (t.to_pseudo_id ? { pseudo_id: t.to_pseudo_id } : null))}
                  </Td>
                  <Td numeric>
                    <Money value={t.amount} />
                  </Td>
                  <Td numeric className="font-medium">
                    <Money value={t.traced_amount} />
                  </Td>
                </Tr>
              ))
            )}
          </tbody>
        </ReportTable>
      </Section>

      {report.method_statement && (
        <Section
          id="rep-method"
          title="Method and limitations"
          description="How the money was attributed to the origin, and what that attribution cannot show."
        >
          <div className="grid gap-x-8 md:grid-cols-2">
            <KeyValueList
              items={[
                { label: 'Allocation policy', value: policyLabel(report.method_statement.policy) },
                { label: 'Legal basis', value: report.method_statement.legal_basis },
                { label: 'When appropriate', value: report.method_statement.when_appropriate },
              ]}
            />
            <div className="space-y-4">
              {report.method_statement.alternatives.length > 0 && (
                <div>
                  <h3 className="text-body font-medium text-ink">Alternative policies</h3>
                  <ul className="mt-1 space-y-1 text-dense text-ink">
                    {report.method_statement.alternatives.map((a) => (
                      <li key={a.policy}>
                        <span className="font-medium">{policyLabel(a.policy)}.</span> <span className="text-ink-secondary">{a.note}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {report.method_statement.caveats.length > 0 && (
                <div>
                  <h3 className="text-body font-medium text-ink">Caveats</h3>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-dense text-ink">
                    {report.method_statement.caveats.map((cv, i) => (
                      <li key={`${cv.code}-${i}`}>{cv.text}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        </Section>
      )}

      <Section id="rep-audit" title="Audit excerpt" description="Most recent logged actions on this case, its trace runs and its disclosure requests.">
        {auditError ? (
          <p className="text-body text-ink-secondary">The audit excerpt could not be loaded: {auditError}</p>
        ) : !audit ? (
          <p className="text-body text-ink-secondary">Loading the audit excerpt</p>
        ) : (
          <ReportTable label="Audit excerpt">
            <thead>
              <tr>
                <Th>Time</Th>
                <Th>Actor</Th>
                <Th>Action</Th>
                <Th>Result</Th>
                <Th>Summary</Th>
              </tr>
            </thead>
            <tbody>
              {audit.length === 0 ? (
                <TableMessageRow colSpan={5}>No logged actions for this case yet.</TableMessageRow>
              ) : (
                audit.map((e) => (
                  <Tr key={e.id}>
                    <Td className="whitespace-nowrap align-top text-dense" muted>
                      {formatDateTime(e.timestamp)}
                    </Td>
                    <Td mono className="align-top text-dense">
                      {e.actor}
                    </Td>
                    <Td className="align-top">
                      <AuditAction event={e} showCode={false} />
                    </Td>
                    <Td className="align-top">
                      <AuditResult result={e.result} />
                    </Td>
                    <Td className="align-top text-dense">
                      <AuditSummary event={e} />
                    </Td>
                  </Tr>
                ))
              )}
            </tbody>
          </ReportTable>
        )}
      </Section>

      <Section id="rep-entity" title="Reporting entity and limits">
        <div className="grid gap-x-8 md:grid-cols-2">
          <KeyValueList
            items={[
              { label: 'Entity', value: report.reporting_entity?.name ?? '–' },
              { label: 'Entity id', value: <span className="font-mono">{report.reporting_entity?.rentity_id ?? '–'}</span> },
              { label: 'FIU registration', value: <span className="font-mono">{report.reporting_entity?.fiu_registration ?? '–'}</span> },
              {
                label: 'Principal officer',
                value: report.reporting_entity?.principal_officer?.name ?? '–',
              },
            ]}
          />
          <div className="space-y-2 rounded-control border border-dashed border-control p-4 text-dense text-ink">
            <p className="font-medium">Scope and limits</p>
            <p>All banks, accounts and transactions are synthetic. Nothing here connects to FIU-IND, RBI or live bank systems.</p>
            <p>This is a draft for review by the principal officer. It has not been filed.</p>
            {report.reporting_entity?.note && <p className="text-ink-secondary">{report.reporting_entity.note}</p>}
          </div>
        </div>
      </Section>
    </article>
  );
};
