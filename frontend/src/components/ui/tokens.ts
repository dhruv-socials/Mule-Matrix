/**
 * Token values for code that cannot use Tailwind classes (SVG strokes, React Flow edges, inline
 * styles), plus the shared category and risk maps. Same values as tailwind.config.js.
 *
 * Rules:
 * - flame-600 (color.trail) marks exactly one selected root-to-leaf path / the current selection.
 *   Never decoration, never risk, never a category.
 * - Category hues are fills only. Text next to a swatch uses text tokens (text-ink...).
 * - Risk is always icon + band word + score, never colour alone.
 */
import {
  Banknote,
  CircleDashed,
  Globe,
  Landmark,
  Lock,
  OctagonAlert,
  Shield,
  ShieldAlert,
  Store,
  TriangleAlert,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import type { EndpointCategory, RiskBand } from '../../types';

export const color = {
  n0: '#FFFFFF',
  n25: '#FAFAF9',
  n50: '#F4F4F2',
  n100: '#EDEDEA',
  n200: '#E3E3E0',
  n300: '#C9C9C4',
  n400: '#8F8F89',
  n500: '#6B6B66',
  n600: '#5C5C58',
  n700: '#3F3F3B',
  n800: '#262624',
  n900: '#171716',
  n1000: '#000000',
  page: '#F4F4F2',
  surface: '#FFFFFF',
  canvas: '#FAFAF9',
  raised: '#EDEDEA',
  hairline: '#E3E3E0',
  control: '#8F8F89',
  textPrimary: '#171716',
  textSecondary: '#5C5C58',
  textMuted: '#6B6B66',
  flame50: '#FFF4EC',
  flame100: '#FFE3D0',
  flame400: '#FF8B3D',
  flame500: '#FF6A13',
  flame600: '#EB5600',
  flame700: '#B84300',
  danger: '#B42318',
  dangerTint: '#FEF3F2',
  warningText: '#8A5A00',
  warningTint: '#FFF7E6',
  warningMarker: '#FBB315',
  /** Default edge */
  edge: '#8F8F89',
  /** Non-trail edges while a trail is active */
  edgeDim: '#C9C9C4',
  /** The flame trail */
  trail: '#EB5600',
  /** Broken hash link, 1.5px dashed */
  broken: '#B42318',
} as const;

export const motion = {
  ease: 'cubic-bezier(0.22, 1, 0.36, 1)',
  hover: 120,
  popover: 160,
  trail: 200,
  panel: 240,
  fitView: 300,
  verifyRowStagger: 80,
} as const;

/** True when the user asked for reduced motion. Use for React Flow fitView duration (0) etc. */
export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

// ------------------------------------------------------------------ off-ramp groups

export type CategoryGroup = 'left-network' | 'cashed-out' | 'merchant' | 'retained' | 'no-record';

export interface GroupMeta {
  group: CategoryGroup;
  label: string;
  /** What the investigator does next */
  meaning: string;
  /** Fill for swatches, leaf tiles, bar segments, terminal edges */
  fill: string;
  /** Darker step if the group colour must be text */
  text: string;
  /** Hollow dashed treatment (no further record) */
  hollow: boolean;
}

export const GROUPS: Record<CategoryGroup, GroupMeta> = {
  'left-network': {
    group: 'left-network',
    label: 'Left the network',
    meaning: 'Can be followed with a request to the receiving institution.',
    fill: '#257DE0',
    text: '#1757AC',
    hollow: false,
  },
  'cashed-out': {
    group: 'cashed-out',
    label: 'Cashed out or offshore',
    meaning: 'Cash or cross-border, effectively irrecoverable.',
    fill: '#EE7FAC',
    text: '#A3306A',
    hollow: false,
  },
  merchant: {
    group: 'merchant',
    label: 'Spent at a merchant',
    meaning: 'Treat the merchant as a counterparty, not a mule.',
    fill: '#008A17',
    text: '#006C10',
    hollow: false,
  },
  retained: {
    group: 'retained',
    label: 'Still in the account',
    meaning: 'Freezable.',
    fill: '#3F3F3B',
    text: '#3F3F3B',
    hollow: false,
  },
  'no-record': {
    group: 'no-record',
    label: 'Trail goes cold',
    meaning: 'No further record in the participating banks.',
    fill: '#8F8F89',
    text: '#5C5C58',
    hollow: true,
  },
};

/** Fixed group order for legends, bars and sorting. */
export const GROUP_ORDER: CategoryGroup[] = ['retained', 'left-network', 'cashed-out', 'merchant', 'no-record'];

export interface CategoryMeta {
  category: EndpointCategory;
  label: string;
  icon: LucideIcon;
  group: CategoryGroup;
}

export const CATEGORY_META: Record<EndpointCategory, CategoryMeta> = {
  EXTERNAL_BANK: { category: 'EXTERNAL_BANK', label: 'External bank', icon: Landmark, group: 'left-network' },
  WALLET_TRANSFER: { category: 'WALLET_TRANSFER', label: 'Wallet transfer', icon: Wallet, group: 'left-network' },
  ATM_WITHDRAWAL: { category: 'ATM_WITHDRAWAL', label: 'ATM withdrawal', icon: Banknote, group: 'cashed-out' },
  CROSS_BORDER: { category: 'CROSS_BORDER', label: 'Cross-border', icon: Globe, group: 'cashed-out' },
  MERCHANT_PAYMENT: { category: 'MERCHANT_PAYMENT', label: 'Merchant settlement', icon: Store, group: 'merchant' },
  RETAINED_BALANCE: { category: 'RETAINED_BALANCE', label: 'Retained balance', icon: Lock, group: 'retained' },
  NO_FURTHER_RECORD: { category: 'NO_FURTHER_RECORD', label: 'No further record', icon: CircleDashed, group: 'no-record' },
};

/** Fixed category order: retained first (freezable), then by group. */
export const CATEGORY_ORDER: EndpointCategory[] = [
  'RETAINED_BALANCE',
  'EXTERNAL_BANK',
  'WALLET_TRANSFER',
  'ATM_WITHDRAWAL',
  'CROSS_BORDER',
  'MERCHANT_PAYMENT',
  'NO_FURTHER_RECORD',
];

/** Meta for any category string; unknown values fall back to "no further record" styling. */
export function categoryMeta(category: string | null | undefined): CategoryMeta & { groupMeta: GroupMeta } {
  const meta =
    CATEGORY_META[(category ?? '') as EndpointCategory] ??
    ({ category: category as EndpointCategory, label: category || 'Unknown', icon: CircleDashed, group: 'no-record' } as CategoryMeta);
  return { ...meta, groupMeta: GROUPS[meta.group] };
}

/** Fill colour of a category's group (terminal edges, leaf tiles, bar segments). */
export const categoryFill = (category: string | null | undefined) => categoryMeta(category).groupMeta.fill;

// ------------------------------------------------------------------ risk bands

export interface RiskMeta {
  band: RiskBand;
  label: string;
  icon: LucideIcon;
  /** Tailwind classes for the badge */
  className: string;
  bg: string;
  fg: string;
}

export const RISK_META: Record<RiskBand, RiskMeta> = {
  LOW: { band: 'LOW', label: 'Low', icon: Shield, className: 'bg-risk-low-bg text-risk-low-fg border-transparent', bg: '#EDEDEA', fg: '#5C5C58' },
  MEDIUM: {
    band: 'MEDIUM',
    label: 'Medium',
    icon: TriangleAlert,
    className: 'bg-risk-medium-bg text-risk-medium-fg border-transparent',
    bg: '#FFF7E6',
    fg: '#8A5A00',
  },
  HIGH: { band: 'HIGH', label: 'High', icon: ShieldAlert, className: 'bg-risk-high-bg text-risk-high-fg border-risk-high-fg', bg: '#FEF3F2', fg: '#B42318' },
  CRITICAL: {
    band: 'CRITICAL',
    label: 'Critical',
    icon: OctagonAlert,
    className: 'bg-risk-critical-bg text-risk-critical-fg border-risk-critical-bg',
    bg: '#B42318',
    fg: '#FFFFFF',
  },
};

/** Fixed band order, lowest first. */
export const RISK_ORDER: RiskBand[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

/**
 * Score (0 to 100) to band: Low 0-29, Medium 30-54, High 55-79, Critical 80-100.
 * High at 55 matches the backend LIKELY_MULE gate (composite >= 0.55). Prefer the band the API sends.
 */
export function riskBand(score: number): RiskBand {
  if (score >= 80) return 'CRITICAL';
  if (score >= 55) return 'HIGH';
  if (score >= 30) return 'MEDIUM';
  return 'LOW';
}

/** 0..1 confidence to a 0..100 integer score. */
export const toScore = (fraction: number | null | undefined) => Math.round(Math.max(0, Math.min(1, fraction ?? 0)) * 100);
