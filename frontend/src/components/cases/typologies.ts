/**
 * Plain-language copy for the red-flag typologies. Codes match backend services/pattern_detector.py.
 * Every typology names the innocent behaviour it can be confused with, so an alert is read as a
 * reason to look, not a finding.
 */
import { INDICATOR_LABELS, PATTERN_CODES } from '../ui';

export interface TypologyCopy {
  code: string;
  label: string;
  /** What the pattern looks like in the ledger */
  meaning: string;
  /** The innocent behaviour it can be confused with */
  lookalike: string;
}

export const TYPOLOGIES: Record<string, TypologyCopy> = {
  'MM-PASS': {
    code: 'MM-PASS',
    label: 'Rapid pass-through',
    meaning: 'Receives money and forwards most of it within minutes or hours.',
    lookalike: 'A retailer or payment aggregator with fast settlement.',
  },
  'MM-FANIN': {
    code: 'MM-FANIN',
    label: 'Fan-in',
    meaning: 'Many different accounts send money into one receiving account.',
    lookalike: 'A merchant, a charity fundraiser or a shared household account.',
  },
  'MM-FANOUT': {
    code: 'MM-FANOUT',
    label: 'Fan-out',
    meaning: 'One account pays out to many different recipients.',
    lookalike: 'Corporate payroll or a supplier payout run.',
  },
  'MM-LAYER': {
    code: 'MM-LAYER',
    label: 'Layering chain',
    meaning: 'Money hops through several intermediaries across banks in quick succession.',
    lookalike: 'A legitimate remittance or a multi-tier vendor settlement.',
  },
  'MM-CYCLE': {
    code: 'MM-CYCLE',
    label: 'Round-tripping',
    meaning: 'Money passes through several accounts and returns to an earlier one.',
    lookalike: 'A refund sequence or a treasury sweep.',
  },
  'MM-DWELL': {
    code: 'MM-DWELL',
    label: 'Short dwell time',
    meaning: 'Funds are forwarded or withdrawn within minutes of arriving.',
    lookalike: 'Someone moving a salary credit to their own savings or paying a card bill on payday.',
  },
  'MM-NEWACC': {
    code: 'MM-NEWACC',
    label: 'New account with high activity',
    meaning: 'Heavy activity soon after the account was opened.',
    lookalike: 'A newly opened salary or business account with its expected first rush of payments.',
  },
  'MM-STRUCT': {
    code: 'MM-STRUCT',
    label: 'Structuring near reporting thresholds',
    meaning: 'Repeated amounts just below a reporting threshold, as if split to avoid it.',
    lookalike: 'A regular fixed payment such as rent or an instalment that happens to sit near the limit.',
  },
  'MM-ROUND': {
    code: 'MM-ROUND',
    label: 'Round-amount transfers',
    meaning: 'Most transfers are exact round figures such as 10,000 or 50,000.',
    lookalike: 'Rent, salary advances or family transfers, which are often round by habit.',
  },
};

/** Fixed order for filters and lists. */
export const TYPOLOGY_ORDER = ['MM-PASS', 'MM-FANIN', 'MM-FANOUT', 'MM-LAYER', 'MM-CYCLE', 'MM-DWELL', 'MM-NEWACC', 'MM-STRUCT', 'MM-ROUND'];

/** Code for a pattern id or code ("PATTERN_1_RAPID_PASSTHROUGH" or "MM-PASS"). */
export const toCode = (idOrCode: string | null | undefined) => (idOrCode ? PATTERN_CODES[idOrCode] ?? idOrCode : '');

export function typology(idOrCode: string | null | undefined): TypologyCopy {
  const code = toCode(idOrCode);
  return (
    TYPOLOGIES[code] ?? {
      code,
      label: INDICATOR_LABELS[code] ?? code,
      meaning: '',
      lookalike: '',
    }
  );
}
