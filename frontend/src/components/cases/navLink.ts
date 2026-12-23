/**
 * Helpers shared by the Cases, Summary and Alerts views.
 */
import type React from 'react';
import { applyNav, serializeNav, type NavState, type NavTarget } from '../../app/routes';
import type { Block } from '../../types';

/**
 * Props for a real <a> that navigates in-app on a plain click and still opens in a new tab with
 * Ctrl, Cmd, Shift or a middle click.
 */
export function navLinkProps(
  current: NavState,
  to: NavTarget,
  onNavigate: (to: NavTarget) => void
): { href: string; onClick: (e: React.MouseEvent<HTMLAnchorElement>) => void } {
  return {
    href: serializeNav(applyNav(current, to)),
    onClick: (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      onNavigate(to);
    },
  };
}

/** NavState for the current page from its props. */
export const navStateOf = (view: NavState['view'], p: { caseId: string | null; runId: string | null; leafId: string | null }): NavState => ({
  view,
  caseId: p.caseId,
  runId: p.runId,
  leafId: p.leafId,
});

/**
 * The leaf whose root-to-leaf trail passes through an account, preferring the largest amount.
 * Used to hand an account over to the Flow graph and Provenance views as the selected trail.
 */
export function leafThroughAccount(root: Block, pseudoId: string): Block | null {
  let best: Block | null = null;
  const walk = (b: Block, onPath: boolean) => {
    const through = onPath || b.account_pseudo_id === pseudoId;
    if (!b.children || b.children.length === 0) {
      if (through && (!best || Number(b.amount) > Number(best.amount))) best = b;
      return;
    }
    for (const c of b.children) walk(c, through);
  };
  walk(root, false);
  return best;
}

/** Link styled as a secondary sm Button (same values as components/ui/Button). */
export const linkButtonSecondary =
  'inline-flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-control border border-control bg-surface px-2.5 text-dense font-medium text-ink transition-colors duration-120 ease-out hover:bg-raised';
/** Link styled as a ghost sm Button. */
export const linkButtonGhost =
  'inline-flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-control border border-transparent px-2.5 text-dense font-medium text-ink transition-colors duration-120 ease-out hover:bg-raised';
/** Inline text link: ink with an underline, never colour alone. */
export const textLink = 'font-medium text-ink underline decoration-n-400 underline-offset-2 hover:decoration-n-900';
