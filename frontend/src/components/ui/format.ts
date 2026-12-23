/**
 * Formatting helpers. One INR format everywhere: en-IN grouping with paise, for example ₹1,20,000.00.
 * Dates render in IST: "12 Mar 2026, 14:07:32 IST".
 */
import type { MoneyLike } from '../../types';

/**
 * Parses a decimal string or number. Absent input (null, undefined, '' or whitespace) is 0, so
 * sums over optional fields still work. Malformed input ("abc", NaN, Infinity) returns NaN, never 0,
 * so it cannot pass for a real zero amount. Use isMoneyValue() to test, inr() and <Money> show a dash.
 */
export function toNumber(v: MoneyLike | null | undefined): number {
  if (v === null || v === undefined) return 0;
  if (typeof v === 'string' && v.trim() === '') return 0;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : NaN;
}

/** True when the value is a parseable amount (absent values are not). */
export function isMoneyValue(v: MoneyLike | null | undefined): boolean {
  if (v === null || v === undefined) return false;
  if (typeof v === 'string' && v.trim() === '') return false;
  return Number.isFinite(typeof v === 'number' ? v : Number(v));
}

/** Placeholder shown for an unparseable amount. */
export const MONEY_EMPTY = '–';

/** Sums decimal strings in paise to avoid float drift, returns rupees as a number. */
export function sumMoney(values: Array<MoneyLike | null | undefined>): number {
  const paise = values.reduce<number>((acc, v) => acc + Math.round(toNumber(v) * 100), 0);
  return paise / 100;
}

/** ₹1,20,000.00. Pass digits=0 only where whole rupees are explicitly wanted. */
export const inr = (n: MoneyLike | null | undefined, digits = 2) => {
  const v = toNumber(n);
  if (Number.isNaN(v)) return MONEY_EMPTY;
  const s = Math.abs(v).toLocaleString('en-IN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return (v < 0 ? '-₹' : '₹') + s;
};

/** Compact lakh / crore form (₹1.2 L, ₹3.4 Cr). Allowed only in legends such as the edge-width key. */
export function inrCompact(n: MoneyLike | null | undefined): string {
  const v = toNumber(n);
  if (Number.isNaN(v)) return MONEY_EMPTY;
  const a = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (a >= 1e7) return `${sign}₹${trim(a / 1e7)} Cr`;
  if (a >= 1e5) return `${sign}₹${trim(a / 1e5)} L`;
  if (a >= 1e3) return `${sign}₹${trim(a / 1e3)} K`;
  return `${sign}₹${Math.round(a)}`;
}
const trim = (x: number) => (Math.round(x * 10) / 10).toLocaleString('en-IN', { maximumFractionDigits: 1 });

/** "37.50%" from a 2dp string or a number. */
export const pct = (v: MoneyLike | null | undefined, digits = 1) =>
  Number.isNaN(toNumber(v)) ? MONEY_EMPTY : `${toNumber(v).toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`;

/** "0.42" -> "42%" for 0..1 fractions. */
export const fractionPct = (v: number | null | undefined, digits = 0) => pct((v ?? 0) * 100, digits);

const IST = 'Asia/Kolkata';

/** Treats a timestamp without a zone as UTC (SQLite returns naive datetimes). */
export function parseDate(v: string | Date | null | undefined): Date | null {
  if (!v) return null;
  if (v instanceof Date) return v;
  const hasZone = /[zZ]$|[+-]\d\d:?\d\d$/.test(v);
  const s = hasZone || !v.includes('T') ? v : `${v}Z`;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "12 Mar 2026, 14:07:32 IST" */
export function formatDateTime(v: string | Date | null | undefined, opts: { seconds?: boolean } = {}): string {
  const d = parseDate(v);
  if (!d) return '';
  const date = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: IST });
  const time = d.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: opts.seconds === false ? undefined : '2-digit',
    hour12: false,
    timeZone: IST,
  });
  return `${date}, ${time} IST`;
}

/** "12 Mar 2026" */
export function formatDate(v: string | Date | null | undefined): string {
  const d = parseDate(v);
  if (!d) return '';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: IST });
}

/** "14:07" (IST), for hop column headers and dense rows. */
export function formatTime(v: string | Date | null | undefined, seconds = false): string {
  const d = parseDate(v);
  if (!d) return '';
  return d.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: seconds ? '2-digit' : undefined,
    hour12: false,
    timeZone: IST,
  });
}

/** Dwell or gap: "45 s", "12 min", "3 h 05 min", "2 d 4 h". */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '';
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} h ${String(m % 60).padStart(2, '0')} min`;
  return `${Math.floor(h / 24)} d ${h % 24} h`;
}

/** "9f3a2c1b…77e0c21e" (first 8 + ellipsis + last 8). Never truncate hashes with CSS alone. */
export function truncateMiddle(value: string | null | undefined, head = 8, tail = 8): string {
  if (!value) return '';
  if (value.length <= head + tail + 1) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

export const categoryLabel = (c: string | null | undefined) =>
  (
    ({
      LIKELY_MULE: 'Likely mule',
      MERCHANT: 'Merchant',
      LEGITIMATE_COUNTERPARTY: 'Legitimate counterparty',
      SEED_ACCOUNT: 'Seed account',
      UNRESOLVED: 'Unresolved',
    }) as Record<string, string>
  )[c ?? ''] ||
  c ||
  '';

export const endpointLabel = (c: string | null | undefined) =>
  (
    ({
      ATM_WITHDRAWAL: 'ATM withdrawal',
      MERCHANT_PAYMENT: 'Merchant settlement',
      EXTERNAL_BANK: 'External bank',
      RETAINED_BALANCE: 'Retained balance',
      WALLET_TRANSFER: 'Wallet transfer',
      CROSS_BORDER: 'Cross-border',
      NO_FURTHER_RECORD: 'No further record',
    }) as Record<string, string>
  )[c ?? ''] ||
  c ||
  '';

export const policyLabel = (p: string | null | undefined) =>
  (
    ({
      FIFO: 'FIFO, first in first out',
      LIFO: 'LIFO, last in first out',
      PROPORTIONAL: 'Proportional, pro rata',
      LIBR: 'LIBR, lowest intermediate balance',
    }) as Record<string, string>
  )[p ?? ''] ||
  p ||
  '';

/** Short policy name for chips and table cells. */
export const policyShort = (p: string | null | undefined) =>
  ((({ FIFO: 'FIFO', LIFO: 'LIFO', PROPORTIONAL: 'Proportional', LIBR: 'LIBR' }) as Record<string, string>)[p ?? ''] ||
    p ||
    '');

export const caseStatusLabel = (s: string | null | undefined) =>
  ((
    { OPEN: 'Open', TRACING: 'Tracing', TRACED: 'Traced', CLOSED: 'Closed', RETRACTED: 'Retracted' } as Record<string, string>
  )[s ?? ''] ||
    s ||
    '');

export const channelLabel = (c: string | null | undefined) =>
  ((
    {
      UPI: 'UPI',
      IMPS: 'IMPS',
      NEFT: 'NEFT',
      RTGS: 'RTGS',
      INTERNAL: 'Internal',
      ATM: 'ATM',
      MERCHANT_POS: 'Merchant POS',
      WALLET: 'Wallet',
    } as Record<string, string>
  )[c ?? ''] ||
    c ||
    '');
