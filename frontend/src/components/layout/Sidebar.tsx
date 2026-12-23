/**
 * Black brand sidebar, 240px. Groups: Work, the selected case's views, Governance, and a Sandbox
 * footer with the bank simulator and Reset demo. Items are real links (?view=...) so Cmd/Ctrl-click
 * opens a new tab; a plain click navigates in place.
 *
 * The active item is a surface step plus a flame icon (no side bar). Focus rings on this black
 * chrome are flame-500 via the .chrome class.
 */
import React from 'react';
import { RotateCcw } from 'lucide-react';
import logoImg from '../../assets/logo.jpg';
import { cn } from '../ui/cn';
import { hrefFor, ROUTES, CASE_VIEWS, type NavState, type NavTarget, type RouteKey } from '../../app/routes';
import type { Case } from '../../types';

export interface SidebarProps {
  nav: NavState;
  onNavigate: (to: NavTarget) => void;
  activeCase: Case | null;
  pendingRequestsCount?: number;
  onRequestReset: () => void;
  isResetting?: boolean;
  /** Prefix for heading ids; the sidebar renders twice (desktop rail and mobile drawer) */
  idPrefix?: string;
  className?: string;
}

const WORK: RouteKey[] = ['cases', 'alerts'];
const GOVERNANCE: RouteKey[] = ['disclosures', 'audit'];

export const Sidebar: React.FC<SidebarProps> = ({
  nav,
  onNavigate,
  activeCase,
  pendingRequestsCount = 0,
  onRequestReset,
  isResetting = false,
  idPrefix = 'nav',
  className,
}) => {
  const item = (key: RouteKey, badge?: number) => {
    const meta = ROUTES[key];
    const Icon = meta.icon;
    const active = nav.view === key;
    const target: NavTarget = { view: key };
    return (
      <li key={key}>
        <a
          href={hrefFor(nav, target)}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
            e.preventDefault();
            onNavigate(target);
          }}
          aria-current={active ? 'page' : undefined}
          className={cn(
            'flex h-9 items-center justify-between gap-3 rounded-control px-3 text-body transition-colors duration-120',
            active ? 'bg-chrome-row text-chrome-fg font-medium' : 'text-chrome-secondary hover:bg-white/5 hover:text-chrome-fg'
          )}
        >
          <span className="flex min-w-0 items-center gap-3">
            <Icon
              className={cn('h-[18px] w-[18px] shrink-0', active ? 'text-flame-500' : 'text-chrome-secondary')}
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <span className="truncate">{meta.label}</span>
          </span>
          {badge ? (
            <span className="num inline-flex h-5 min-w-[20px] items-center justify-center rounded-tag bg-flame-500 px-1 text-meta font-medium text-n-1000">
              {badge}
              <span className="sr-only"> pending</span>
            </span>
          ) : null}
        </a>
      </li>
    );
  };

  const groupLabel = (text: React.ReactNode, id: string, first = false) => (
    <h2 id={`${idPrefix}-${id}`} className={cn('px-3 pb-2 text-meta font-normal text-chrome-label', first ? 'pt-4' : 'pt-6')}>
      {text}
    </h2>
  );

  return (
    <div className={cn('chrome flex h-full w-sidebar shrink-0 flex-col bg-chrome text-chrome-fg', className)}>
      <div className="flex h-topbar shrink-0 items-center border-b border-white/10 px-4">
        <a
          href={hrefFor(nav, { view: 'cases' })}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
            e.preventDefault();
            onNavigate({ view: 'cases' });
          }}
          className="inline-flex rounded-tag"
        >
          <img src={logoImg} alt="Mule Matrix, go to cases" className="h-10 w-auto object-contain object-left" />
        </a>
      </div>

      <nav aria-label="Main" className="chrome-scroll flex-1 overflow-y-auto px-3 pb-4">
        <section aria-labelledby={`${idPrefix}-work`}>
          {groupLabel('Work', 'work', true)}
          <ul className="space-y-0.5">{WORK.map((k) => item(k))}</ul>
        </section>

        <section aria-labelledby={`${idPrefix}-case`}>
          {groupLabel(
            activeCase ? (
              <>
                <span className="sr-only">Case </span>
                <span className="font-mono text-chrome-secondary">{activeCase.case_ref}</span>
              </>
            ) : (
              'Case'
            ),
            'case'
          )}
          {nav.caseId ? (
            <ul className="space-y-0.5">{CASE_VIEWS.map((k) => item(k))}</ul>
          ) : (
            <p className="px-3 text-dense text-chrome-secondary">Open a case to see its summary, flow graph and provenance.</p>
          )}
        </section>

        <section aria-labelledby={`${idPrefix}-governance`}>
          {groupLabel('Governance', 'governance')}
          <ul className="space-y-0.5">
            {GOVERNANCE.map((k) => item(k, k === 'disclosures' ? pendingRequestsCount : undefined))}
          </ul>
        </section>
      </nav>

      <div className="shrink-0 border-t border-white/10 px-3 pb-3">
        <section aria-labelledby={`${idPrefix}-sandbox`}>
          {groupLabel('Sandbox', 'sandbox', true)}
          <ul className="space-y-0.5">
            {item('simulator')}
            <li>
              <button
                type="button"
                onClick={onRequestReset}
                disabled={isResetting}
                className="flex h-9 w-full items-center gap-3 rounded-control px-3 text-left text-body text-chrome-secondary transition-colors duration-120 hover:bg-white/5 hover:text-chrome-fg disabled:opacity-60"
              >
                <RotateCcw
                  className={cn('h-[18px] w-[18px] shrink-0', isResetting && 'animate-spin motion-reduce:animate-none')}
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                {isResetting ? 'Resetting demo' : 'Reset demo'}
              </button>
            </li>
          </ul>
        </section>
        <p className="mt-3 px-3 text-meta text-chrome-label">Identities stay masked until a reviewer approves a request.</p>
      </div>
    </div>
  );
};
