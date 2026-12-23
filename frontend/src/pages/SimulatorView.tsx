/**
 * Bank simulator (sandbox): send synthetic transfers between the simulated banks, watch them
 * arrive on the live feed, and run the tamper demo against a trace run's hash-linked blocks.
 * Test tool only; nothing here touches a real bank.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, Radio, RotateCcw, Send } from 'lucide-react';
import { ApiError, api, errorMessage } from '../api/client';
import type { PageProps } from '../app/routes';
import type { Account, Bank, Case, PaymentChannel, SimulatorStatus, SimulatorTransferResponse } from '../types';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  InlineMessage,
  Input,
  LoadingBlock,
  Money,
  PageHeader,
  Select,
  StatStrip,
  Table,
  TableContainer,
  TableMessageRow,
  Td,
  Th,
  Tr,
  channelLabel,
  formatTime,
  inr,
  sumMoney,
  useToast,
} from '../components/ui';
import { useWebSocket } from '../hooks/useWebSocket';
import { ConnectionStatus } from '../components/governance/ConnectionStatus';
import { TamperDemoCard } from '../components/governance/TamperDemoCard';

const CHANNELS: PaymentChannel[] = ['UPI', 'IMPS', 'NEFT', 'RTGS', 'ATM', 'MERCHANT_POS', 'WALLET'];
const FEED_MAX = 50;
const AMOUNT_RE = /^\d+(\.\d{1,2})?$/;

interface FeedItem {
  key: string;
  receivedAt: Date;
  type: string;
  payload: Record<string, unknown>;
}

export const SimulatorView: React.FC<PageProps> = ({ caseId, onNavigate, onRequestReset }) => {
  const toast = useToast();
  const [status, setStatus] = useState<SimulatorStatus | null>(null);
  const [banks, setBanks] = useState<Bank[] | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [cases, setCases] = useState<Case[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);


  const load = useCallback(async () => {
    try {
      const [s, b, a, c] = await Promise.all([
        api.getSimulatorStatus(),
        api.getBanks(),
        api.getAccounts(undefined, { limit: 500 }),
        api.getCases(),
      ]);
      setStatus(s);
      setBanks(b);
      setAccounts(a);
      setCases(c);
      setLoadError(null);
    } catch (err) {
      setLoadError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Live feed from the global room
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const { status: wsStatus } = useWebSocket<{ type: string; payload?: Record<string, unknown> }>('/ws/global', (event) => {
    if (!event?.type) return;
    setFeed((prev) =>
      [
        {
          key: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          receivedAt: new Date(),
          type: event.type,
          payload: event.payload ?? {},
        },
        ...prev,
      ].slice(0, FEED_MAX)
    );
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Bank simulator"
        subtitle="Move synthetic money between the simulated banks to test edge cases, then trace it. Test tool only; nothing here reaches a real bank."
        meta={
          <Badge tone="warning" size="sm">
            Sandbox
          </Badge>
        }
        actions={
          <Button
            icon={RotateCcw}
            size="sm"
            onClick={onRequestReset}
          >
            Reset demo
          </Button>
        }
      />

      {loadError && (
        <InlineMessage
          tone="danger"
          title="Could not load the simulator"
          action={
            <Button size="sm" onClick={load}>
              Try again
            </Button>
          }
        >
          {loadError}
        </InlineMessage>
      )}

      {status ? (
        <StatStrip
          items={[
            { label: 'Banks', value: status.banks_count.toLocaleString('en-IN') },
            { label: 'Accounts', value: status.accounts_count.toLocaleString('en-IN') },
            { label: 'Transactions', value: status.transactions_count.toLocaleString('en-IN') },
            { label: 'Simulated liquidity', value: inr(status.total_simulated_liquidity, 0) },
          ]}
        />
      ) : (
        !loadError && <LoadingBlock label="Loading simulator status" rows={1} />
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,400px)_minmax(0,1fr)]">
        <TransferForm accounts={accounts} loaded={banks !== null} onSent={load} />

        <Card as="section" aria-labelledby="feed-heading" padding="lg">
          <CardHeader
            titleId="feed-heading"
            title="Live feed"
            description="Transfers fired by anyone on this simulator, newest first."
            actions={<ConnectionStatus status={wsStatus} />}
          />
          <div className="mt-4">
            {feed.length === 0 ? (
              <EmptyState
                bare
                icon={Radio}
                title="Nothing yet"
                description="Send a transfer and it appears here as the bank posts it."
              />
            ) : (
              <ol role="log" aria-label="Live simulator events" className="max-h-[420px] divide-y divide-line overflow-auto">
                {feed.map((f) => (
                  <FeedRow key={f.key} item={f} />
                ))}
              </ol>
            )}
          </div>
        </Card>
      </div>

      <Card as="section" aria-labelledby="banks-heading" padding="lg">
        <CardHeader
          titleId="banks-heading"
          title="Institutions"
          description={banks ? `${banks.length} simulated banks. Holdings are the sum of current balances of their accounts.` : undefined}
        />
        <div className="mt-4">
          <TableContainer label="Simulated banks">
            <Table>
              <thead>
                <tr>
                  <Th>Bank</Th>
                  <Th>Code</Th>
                  <Th numeric>Accounts</Th>
                  <Th numeric>Holdings</Th>
                  <Th>Network</Th>
                </tr>
              </thead>
              <tbody>
                {!banks ? (
                  <TableMessageRow colSpan={5}>{loadError ? 'Banks could not be loaded.' : 'Loading banks'}</TableMessageRow>
                ) : banks.length === 0 ? (
                  <TableMessageRow colSpan={5}>No banks. Reset the demo to seed the standard data.</TableMessageRow>
                ) : (
                  banks.map((b) => {
                    const own = accounts.filter((a) => a.bank_id === b.id);
                    return (
                      <Tr key={b.id}>
                        <Td className="font-medium">{b.name}</Td>
                        <Td mono>{b.code}</Td>
                        <Td numeric>{own.length}</Td>
                        <Td numeric>
                          <Money value={sumMoney(own.map((a) => a.current_balance))} />
                        </Td>
                        <Td>
                          <Badge tone={b.is_participating ? 'outline' : 'dashed'} size="sm">
                            {b.is_participating ? 'Participating' : 'External'}
                          </Badge>
                        </Td>
                      </Tr>
                    );
                  })
                )}
              </tbody>
            </Table>
          </TableContainer>
        </div>
      </Card>

      <TamperDemoCard cases={cases} defaultCaseId={caseId} onNavigate={(to) => onNavigate(to)} />
    </div>
  );
};

// ------------------------------------------------------------------ transfer form

const TransferForm: React.FC<{ accounts: Account[]; loaded: boolean; onSent: () => void | Promise<void> }> = ({
  accounts,
  loaded,
  onSent,
}) => {
  const toast = useToast();
  const [sender, setSender] = useState('');
  const [receiver, setReceiver] = useState('');
  const [amount, setAmount] = useState('5000');
  const [channel, setChannel] = useState<PaymentChannel>('UPI');
  const [description, setDescription] = useState('Simulated transfer');
  const [submitting, setSubmitting] = useState(false);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<(SimulatorTransferResponse & { sender: string; receiver: string; amount: string }) | null>(null);

  useEffect(() => {
    if (accounts.length >= 2 && !sender) {
      setSender(accounts[0].pseudo_id);
      setReceiver(accounts[1].pseudo_id);
    }
  }, [accounts, sender]);

  const balance = useMemo(() => accounts.find((a) => a.pseudo_id === sender)?.current_balance, [accounts, sender]);

  const amountError = !touched
    ? undefined
    : !AMOUNT_RE.test(amount.trim())
      ? 'Enter an amount in rupees with up to two decimal places, for example 5000 or 1250.50.'
      : Number(amount) <= 0
        ? 'Enter an amount above zero.'
        : undefined;
  const receiverError = touched && sender && sender === receiver ? 'Choose a different account from the sender.' : undefined;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    setError(null);
    const a = amount.trim();
    if (!sender || !receiver || sender === receiver || !AMOUNT_RE.test(a) || Number(a) <= 0) return;
    setSubmitting(true);
    setResult(null);
    try {
      const res = await api.executeTransfer({
        sender_pseudo_id: sender,
        receiver_pseudo_id: receiver,
        amount: a,
        channel,
        description: description.trim() || undefined,
      });
      setResult({ ...res, sender, receiver, amount: a });
      toast.success('Transfer posted', `${inr(a)} from ${sender} to ${receiver}, ${res.transaction_ref}.`);
      await onSent();
    } catch (err) {
      setError(err instanceof ApiError && err.status === 403 ? 'Demo reset is disabled on this deployment' : errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  const options = accounts.map((acc) => (
    <option key={acc.id} value={acc.pseudo_id}>
      {acc.pseudo_id} ({acc.bank_code ?? 'bank'}), {inr(acc.current_balance, 0)}
    </option>
  ));

  return (
    <Card as="section" aria-labelledby="transfer-heading" padding="lg">
      <CardHeader titleId="transfer-heading" title="Send a transfer" description="Posts immediately at the current time." />
      {!loaded ? (
        <div className="mt-4">
          <LoadingBlock label="Loading accounts" rows={3} />
        </div>
      ) : accounts.length < 2 ? (
        <p className="mt-4 text-body text-ink-secondary">At least two accounts are needed. Reset the demo to seed the standard data.</p>
      ) : (
        <form onSubmit={submit} noValidate className="mt-4 space-y-4">
          <Field label="From" hint={balance !== undefined ? `Current balance ${inr(balance)}` : undefined}>
            {(p) => (
              <Select {...p} value={sender} onChange={(e) => setSender(e.target.value)}>
                {options}
              </Select>
            )}
          </Field>
          <Field label="To" error={receiverError}>
            {(p) => (
              <Select {...p} value={receiver} onChange={(e) => setReceiver(e.target.value)}>
                {options}
              </Select>
            )}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Amount in rupees" error={amountError}>
              {(p) => (
                <Input
                  {...p}
                  className="num"
                  inputMode="decimal"
                  autoComplete="off"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  required
                />
              )}
            </Field>
            <Field label="Channel">
              {(p) => (
                <Select {...p} value={channel} onChange={(e) => setChannel(e.target.value as PaymentChannel)}>
                  {CHANNELS.map((c) => (
                    <option key={c} value={c}>
                      {channelLabel(c)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
          <Field label="Description" optional>
            {(p) => <Input {...p} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200} />}
          </Field>

          {error && (
            <InlineMessage tone="danger" title="The transfer was not posted">
              {error}
            </InlineMessage>
          )}
          {result && (
            <InlineMessage tone="success" title="Transfer posted">
              <span className="font-mono">{result.transaction_ref}</span>: <Money value={result.amount} /> from{' '}
              <span className="font-mono">{result.sender}</span> (now {inr(result.sender_balance_after)}) to{' '}
              <span className="font-mono">{result.receiver}</span> (now {inr(result.receiver_balance_after)}).
            </InlineMessage>
          )}

          <Button type="submit" variant="primary" icon={Send} loading={submitting} className="w-full">
            Send transfer
          </Button>
        </form>
      )}
    </Card>
  );
};

// ------------------------------------------------------------------ feed row

const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

const FeedRow: React.FC<{ item: FeedItem }> = ({ item }) => {
  const p = item.payload;
  if (item.type === 'TRANSACTION_FIRED') {
    return (
      <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-2.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 text-body text-ink">
            <span className="font-mono">{str(p.sender)}</span>
            <ArrowRight className="h-4 w-4 shrink-0 text-ink-muted" strokeWidth={1.5} aria-label="to" />
            <span className="font-mono">{str(p.receiver)}</span>
          </div>
          <div className="text-meta text-ink-muted">
            <span className="font-mono">{str(p.transaction_ref)}</span>, {channelLabel(str(p.channel))}
            {str(p.description) ? `, ${str(p.description)}` : ''}
          </div>
        </div>
        <div className="text-right">
          <div className="num text-body font-medium text-ink">{inr(str(p.amount))}</div>
          <div className="text-meta text-ink-muted">{formatTime(item.receivedAt, true)}</div>
        </div>
      </li>
    );
  }
  return (
    <li className="flex items-start justify-between gap-4 py-2.5 text-dense">
      <span className="text-ink-secondary">
        {item.type.charAt(0) + item.type.slice(1).toLowerCase().replace(/_/g, ' ')}
        {str(p.case_ref) ? `, ${str(p.case_ref)}` : ''}
      </span>
      <span className="text-meta text-ink-muted">{formatTime(item.receivedAt, true)}</span>
    </li>
  );
};

export default SimulatorView;
