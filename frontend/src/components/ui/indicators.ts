import type { RedFlagIndicator } from '../../types';

/** Legacy pattern ids (screening, older runs) to indicator codes. Mirrors backend PATTERN_CODES. */
export const PATTERN_CODES: Record<string, string> = {
  PATTERN_1_RAPID_PASSTHROUGH: 'MM-PASS',
  PATTERN_2_FAN_IN: 'MM-FANIN',
  PATTERN_3_FAN_OUT: 'MM-FANOUT',
  PATTERN_4_LAYERING: 'MM-LAYER',
  PATTERN_5_CIRCULAR_FLOW: 'MM-CYCLE',
  PATTERN_6_SHORT_DWELL: 'MM-DWELL',
  PATTERN_7_NEW_ACCOUNT: 'MM-NEWACC',
  PATTERN_8_STRUCTURING: 'MM-STRUCT',
  PATTERN_9_ROUND_AMOUNTS: 'MM-ROUND',
};

/** Short labels per code, used when the API sent only a code. */
export const INDICATOR_LABELS: Record<string, string> = {
  'MM-PASS': 'Rapid pass-through',
  'MM-FANIN': 'Fan-in',
  'MM-FANOUT': 'Fan-out',
  'MM-LAYER': 'Layering chain',
  'MM-CYCLE': 'Round-tripping',
  'MM-DWELL': 'Short dwell time',
  'MM-NEWACC': 'New account with high activity',
  'MM-STRUCT': 'Structuring near reporting thresholds',
  'MM-ROUND': 'Round-amount transfers',
};

/** Rule families used by the risk breakdown. */
export const FAMILY_LABELS: Record<string, string> = {
  flow: 'Flow',
  behaviour: 'Behaviour',
  linkage: 'Linkage',
  profile: 'Profile',
};

/** Normalises patterns_detected (plain ids, codes or indicator objects) to indicator objects. */
export function indicatorList(patterns: Array<string | RedFlagIndicator> | null | undefined): RedFlagIndicator[] {
  const out: RedFlagIndicator[] = [];
  const seen = new Set<string>();
  for (const p of patterns ?? []) {
    let item: RedFlagIndicator;
    if (typeof p === 'string') {
      const code = PATTERN_CODES[p] ?? p;
      item = { code, label: INDICATOR_LABELS[code] ?? code, source: '', evidence: [] };
    } else if (p && typeof p === 'object' && p.code) {
      item = { ...p, label: p.label || INDICATOR_LABELS[p.code] || p.code, evidence: p.evidence ?? [] };
    } else continue;
    if (seen.has(item.code)) continue;
    seen.add(item.code);
    out.push(item);
  }
  return out;
}
