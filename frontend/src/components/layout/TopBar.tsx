/**
 * 56px top bar: menu button (below 1024px), breadcrumb, connection status and the role switch.
 */
import React, { useEffect, useState } from 'react';
import { Menu } from 'lucide-react';
import { api } from '../../api/client';
import { hrefFor, ROUTES, type NavState, type NavTarget } from '../../app/routes';
import type { Case, UserRole } from '../../types';
import { IconButton } from '../ui/Button';
import { SegmentedControl } from '../ui/Tabs';
import { StatusDot } from '../ui/Status';
import { cn } from '../ui/cn';

export interface TopBarProps {
  nav: NavState;
  onNavigate: (to: NavTarget) => void;
  activeCase: Case | null;
  role: UserRole;
  onRoleChange: (role: UserRole) => void;
  onOpenMenu: () => void;
  menuOpen: boolean;
  menuId: string;
  menuButtonRef?: React.Ref<HTMLButtonElement>;
}

const REFRESH_MS = 30_000;

export const TopBar: React.FC<TopBarProps> = ({
  nav,
  onNavigate,
  activeCase,
  role,
  onRoleChange,
  onOpenMenu,
  menuOpen,
  menuId,
  menuButtonRef,
}) => {
  const [bankCount, setBankCount] = useState<number | null>(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    let alive = true;
    const check = () =>
      api
        .getBanks()
        .then((banks) => {
          if (!alive) return;
          setBankCount(banks.length);
          setOffline(false);
        })
        .catch(() => alive && setOffline(true));
    check();
    const t = setInterval(check, REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  const route = ROUTES[nav.view];
  const link = (to: NavTarget, children: React.ReactNode, className?: string) => (
    <a
      href={hrefFor(nav, to)}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        onNavigate(to);
      }}
      className={cn('rounded-tag text-ink-secondary transition-colors duration-120 hover:text-ink hover:underline', className)}
    >
      {children}
    </a>
  );

  const crumbs: React.ReactNode[] = [];
  if (route.caseScoped) {
    crumbs.push(link({ view: 'cases' }, 'Cases'));
    if (activeCase) {
      crumbs.push(
        link(
          { view: 'summary' },
          <span className="inline-flex min-w-0 items-baseline gap-2">
            <span className="font-mono text-dense">{activeCase.case_ref}</span>
            <span className="hidden truncate md:inline">{activeCase.title}</span>
          </span>,
          'min-w-0'
        )
      );
    }
  }

  return (
    <header className="no-print flex h-topbar shrink-0 items-center gap-3 border-b border-line bg-surface px-4 lg:px-6">
      <IconButton
        ref={menuButtonRef}
        className="lg:hidden"
        icon={Menu}
        label="Open navigation"
        aria-expanded={menuOpen}
        aria-controls={menuId}
        onClick={onOpenMenu}
      />

      <nav aria-label="Breadcrumb" className="min-w-0 flex-1">
        <ol className="flex min-w-0 items-center gap-2 text-body">
          {crumbs.map((c, i) => (
            <li key={i} className="flex min-w-0 items-center gap-2">
              {c}
              <span aria-hidden="true" className="text-ink-muted">
                /
              </span>
            </li>
          ))}
          <li className="min-w-0 truncate">
            <span aria-current="page" className="font-medium text-ink">
              {route.label}
            </span>
          </li>
        </ol>
      </nav>

      <div className="flex shrink-0 items-center gap-4">
        <span className="hidden items-center gap-3 md:flex">
          <StatusDot tone={offline ? 'offline' : bankCount === null ? 'pending' : 'ok'}>
            <span className={cn('whitespace-nowrap', offline ? 'text-danger' : 'text-ink')}>
              {offline ? 'Backend offline' : bankCount === null ? 'Connecting' : `${bankCount} banks connected`}
            </span>
          </StatusDot>
          <span className="whitespace-nowrap text-dense text-ink-muted">Synthetic data</span>
        </span>
        <SegmentedControl
          label="Role"
          size="sm"
          value={role}
          onChange={onRoleChange}
          options={[
            { value: 'investigator', label: 'Investigator' },
            { value: 'reviewer', label: 'Compliance reviewer' },
          ]}
        />
      </div>
    </header>
  );
};
