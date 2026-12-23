/**
 * Route keys, navigation state and the props every page receives.
 *
 * Routing is state based (no router dependency). App holds NavState and mirrors it in the URL query:
 *   ?view=provenance&case=<case uuid>&run=<trace run uuid>&leaf=<leaf lot uuid>
 * View or case changes push a history entry (Back works); run and leaf changes replace it.
 */
import {
  Bell,
  Briefcase,
  FileText,
  FlaskConical,
  GitFork,
  History,
  KeyRound,
  LayoutDashboard,
  Network,
  ScrollText,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { Case, UserRole } from '../types';

export type RouteKey =
  // Work
  | 'cases'
  | 'alerts'
  // Case views (need a case)
  | 'summary'
  | 'flow'
  | 'provenance'
  | 'timeline'
  | 'accounts'
  | 'report'
  // Governance
  | 'disclosures'
  | 'audit'
  // Sandbox
  | 'simulator';

export type RouteGroup = 'work' | 'case' | 'governance' | 'sandbox';

export interface RouteMeta {
  key: RouteKey;
  /** Nav label and document.title part */
  label: string;
  group: RouteGroup;
  icon: LucideIcon;
  /** Needs a selected case */
  caseScoped: boolean;
  /** Canvas views fill the content width (no 1600px cap, no page padding on the sides) */
  fullBleed?: boolean;
}

export const ROUTES: Record<RouteKey, RouteMeta> = {
  cases: { key: 'cases', label: 'Cases', group: 'work', icon: Briefcase, caseScoped: false },
  alerts: { key: 'alerts', label: 'Alerts', group: 'work', icon: Bell, caseScoped: false },
  summary: { key: 'summary', label: 'Summary', group: 'case', icon: LayoutDashboard, caseScoped: true },
  flow: { key: 'flow', label: 'Flow graph', group: 'case', icon: Network, caseScoped: true, fullBleed: true },
  provenance: { key: 'provenance', label: 'Provenance', group: 'case', icon: GitFork, caseScoped: true, fullBleed: true },
  timeline: { key: 'timeline', label: 'Timeline', group: 'case', icon: History, caseScoped: true },
  accounts: { key: 'accounts', label: 'Accounts', group: 'case', icon: Users, caseScoped: true },
  report: { key: 'report', label: 'Report', group: 'case', icon: FileText, caseScoped: true },
  disclosures: { key: 'disclosures', label: 'Disclosures', group: 'governance', icon: KeyRound, caseScoped: false },
  audit: { key: 'audit', label: 'Audit log', group: 'governance', icon: ScrollText, caseScoped: false },
  simulator: { key: 'simulator', label: 'Bank simulator', group: 'sandbox', icon: FlaskConical, caseScoped: false },
};

export const ROUTE_KEYS = Object.keys(ROUTES) as RouteKey[];
export const CASE_VIEWS: RouteKey[] = ['summary', 'flow', 'provenance', 'timeline', 'accounts', 'report'];
export const DEFAULT_ROUTE: RouteKey = 'cases';

export const isRouteKey = (v: unknown): v is RouteKey => typeof v === 'string' && v in ROUTES;

export interface NavState {
  view: RouteKey;
  caseId: string | null;
  runId: string | null;
  /** Selected leaf lot (the flame trail) */
  leafId: string | null;
}

/**
 * A navigation request. Omitted fields keep their value, with two resets: a new caseId clears runId
 * and leafId, and a new runId clears leafId, unless the request sets them too. Pass null to clear.
 */
export type NavTarget = Partial<NavState>;

export interface NavOptions {
  /** Replace the history entry instead of pushing one */
  replace?: boolean;
}

/** Props every page component receives from the shell. */
export interface PageProps {
  /** Selected case id (UUID), or null when none is selected */
  caseId: string | null;
  /** Selected trace run id, or null for "latest". Resolve the latest with api.listTraceRuns(caseId)[0]. */
  runId: string | null;
  /** Selected leaf lot id (trail), or null */
  leafId: string | null;
  /** The selected case, loaded by the shell (null while loading or when none) */
  activeCase: Case | null;
  role: UserRole;
  onNavigate: (to: NavTarget, opts?: NavOptions) => void;
  /** Select a trace run (replaces the URL entry; clears the leaf) */
  onSelectRun: (runId: string | null) => void;
  /** Select a leaf / trail (replaces the URL entry) */
  onSelectLeaf: (leafId: string | null) => void;
  /** Ask the shell to reload activeCase (status changes after a trace) */
  onCaseChanged: () => void;
  /** Ask the shell to refresh the pending disclosure count in the sidebar */
  onPendingRequestsChanged: () => void;
  /** Increments after "Reset demo"; refetch when it changes */
  dataVersion: number;
  /** Open the shell's "Reset demo data" confirmation (the shell owns the reset) */
  onRequestReset: () => void;
}

export function parseNav(search: string): NavState {
  const q = new URLSearchParams(search);
  const view = q.get('view');
  return {
    view: isRouteKey(view) ? view : DEFAULT_ROUTE,
    caseId: q.get('case') || null,
    runId: q.get('run') || null,
    leafId: q.get('leaf') || null,
  };
}

/** "?view=...&case=...&run=...&leaf=..." for a full state. */
export function serializeNav(s: NavState): string {
  const q = new URLSearchParams();
  q.set('view', s.view);
  if (s.caseId) q.set('case', s.caseId);
  if (s.runId) q.set('run', s.runId);
  if (s.leafId) q.set('leaf', s.leafId);
  return `?${q.toString()}`;
}

/** Applies a NavTarget to a state with the reset rules above. */
export function applyNav(current: NavState, to: NavTarget): NavState {
  const next: NavState = { ...current, ...to } as NavState;
  if (to.caseId !== undefined && to.caseId !== current.caseId) {
    if (to.runId === undefined) next.runId = null;
    if (to.leafId === undefined) next.leafId = null;
  }
  if (to.runId !== undefined && to.runId !== current.runId && to.leafId === undefined) next.leafId = null;
  return next;
}

/** href for a link to a target, relative to the current state. Use with <a href> for real links. */
export const hrefFor = (current: NavState, to: NavTarget) => serializeNav(applyNav(current, to));
