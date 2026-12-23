/**
 * App shell: black sidebar (240px, a drawer below 1024px), 56px top bar, case header for case views,
 * and the routed page. Routing is state based with the state mirrored in the URL query
 * (?view=&case=&run=&leaf=), see src/app/routes.ts.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Briefcase } from 'lucide-react';
import { api, errorMessage, isNotFound } from './api/client';
import { ROUTES, type PageProps, type RouteKey } from './app/routes';
import { useNavigation } from './app/useNavigation';
import { Sidebar } from './components/layout/Sidebar';
import { TopBar } from './components/layout/TopBar';
import { MobileNav } from './components/layout/MobileNav';
import { CaseHeader } from './components/layout/CaseHeader';
import { Button, ConfirmDialog, EmptyState, ToastProvider, cn, useToast } from './components/ui';
import type { Case, UserRole } from './types';

import { CasesPage } from './pages/CasesPage';
import { AlertsPage } from './pages/AlertsPage';
import { CaseSummaryPage } from './pages/CaseSummaryPage';
import { FlowGraphPage } from './pages/FlowGraphPage';
import { ProvenancePage } from './pages/ProvenancePage';
import { TimelineView } from './pages/TimelineView';
import { AccountsPage } from './pages/AccountsPage';
import { CaseReportPage } from './pages/CaseReportPage';
import { DisclosuresPage } from './pages/DisclosuresPage';
import { AuditPage } from './pages/AuditPage';
import { SimulatorView } from './pages/SimulatorView';

/** Route key to page component. Every page takes PageProps. */
export const PAGES: Record<RouteKey, React.ComponentType<PageProps>> = {
  cases: CasesPage,
  alerts: AlertsPage,
  summary: CaseSummaryPage,
  flow: FlowGraphPage,
  provenance: ProvenancePage,
  timeline: TimelineView,
  accounts: AccountsPage,
  report: CaseReportPage,
  disclosures: DisclosuresPage,
  audit: AuditPage,
  simulator: SimulatorView,
};

const PENDING_POLL_MS = 10_000;
const MOBILE_NAV_ID = 'mobile-nav';

function Shell() {
  const toast = useToast();
  const { nav, navigate } = useNavigation();
  const [role, setRole] = useState<UserRole>('investigator');
  const [pendingCount, setPendingCount] = useState(0);
  const [activeCase, setActiveCase] = useState<Case | null>(null);
  const [caseLoading, setCaseLoading] = useState(false);
  const [caseVersion, setCaseVersion] = useState(0);
  const [dataVersion, setDataVersion] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const mainRef = useRef<HTMLElement>(null);
  const lastFocusKey = useRef<string | null>(null);

  const route = ROUTES[nav.view];

  // ------------------------------------------------------------ pending disclosures badge
  const loadPending = useCallback(async () => {
    try {
      const reqs = await api.getIdentityRequests();
      setPendingCount(reqs.filter((r) => r.status === 'PENDING').length);
    } catch {
      // backend may not be up yet; the top bar shows the connection state
    }
  }, []);

  useEffect(() => {
    loadPending();
    const t = setInterval(loadPending, PENDING_POLL_MS);
    return () => clearInterval(t);
  }, [loadPending]);

  // ------------------------------------------------------------ selected case
  // With no case in the URL, select the newest case so the case views are one click away.
  useEffect(() => {
    if (nav.caseId) return;
    let alive = true;
    api
      .getCases()
      .then((cases) => {
        if (alive && cases.length > 0) navigate({ caseId: cases[0].id }, { replace: true });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [nav.caseId, dataVersion, navigate]);

  useEffect(() => {
    if (!nav.caseId) {
      setActiveCase(null);
      return;
    }
    let alive = true;
    setCaseLoading(true);
    api
      .getCase(nav.caseId)
      .then((c) => alive && setActiveCase(c))
      .catch((err) => {
        if (!alive) return;
        setActiveCase(null);
        if (isNotFound(err)) {
          toast.warning('That case no longer exists', 'It may have been removed by a demo reset. Choose another case.');
          navigate({ caseId: null, view: route.caseScoped ? 'cases' : nav.view }, { replace: true });
        }
      })
      .finally(() => alive && setCaseLoading(false));
    return () => {
      alive = false;
    };
    // route and toast are read at call time; refetch only when the case or versions change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nav.caseId, caseVersion, dataVersion]);

  // ------------------------------------------------------------ title and focus on route change
  useEffect(() => {
    const parts = [route.label];
    if (route.caseScoped && activeCase) parts.push(activeCase.case_ref);
    parts.push('Mule Matrix');
    document.title = parts.join(', ');
  }, [route, activeCase]);

  // Focus the new view's h1 when the view (or the case behind a case view) changes, not on first load.
  const focusKey = `${nav.view}|${route.caseScoped ? nav.caseId ?? '' : ''}`;
  useEffect(() => {
    if (lastFocusKey.current === null || lastFocusKey.current === focusKey) {
      lastFocusKey.current = focusKey;
      return;
    }
    lastFocusKey.current = focusKey;
    mainRef.current?.scrollTo({ top: 0 });
    // Wait a frame so the new page has rendered its heading
    const id = requestAnimationFrame(() => {
      const h1 = mainRef.current?.querySelector<HTMLElement>('h1');
      (h1 ?? mainRef.current)?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(id);
  }, [focusKey]);

  // ------------------------------------------------------------ reset demo
  const confirmReset = async () => {
    setResetting(true);
    setResetError(null);
    try {
      await api.resetSimulator();
      setResetOpen(false);
      navigate({ caseId: null, view: route.caseScoped ? 'cases' : nav.view }, { replace: true });
      setDataVersion((v) => v + 1);
      await loadPending();
      toast.success('Demo data reset', 'The standard synthetic banks, accounts and cases are back. Earlier trace runs were removed.');
    } catch (err) {
      setResetError(`Reset failed: ${errorMessage(err)}`);
    } finally {
      setResetting(false);
    }
  };

  const onNavigateFromNav = useCallback(
    (to: Parameters<typeof navigate>[0]) => {
      setMenuOpen(false);
      navigate(to);
    },
    [navigate]
  );
  const closeMenu = useCallback(() => setMenuOpen(false), []);

  const sidebarProps = {
    nav,
    onNavigate: onNavigateFromNav,
    activeCase,
    pendingRequestsCount: pendingCount,
    onRequestReset: () => {
      setMenuOpen(false);
      setResetError(null);
      setResetOpen(true);
    },
    isResetting: resetting,
  };

  const pageProps: PageProps = {
    caseId: nav.caseId,
    runId: nav.runId,
    leafId: nav.leafId,
    activeCase,
    role,
    onNavigate: navigate,
    onSelectRun: (runId) => navigate({ runId }, { replace: true }),
    onSelectLeaf: (leafId) => navigate({ leafId }, { replace: true }),
    onCaseChanged: () => setCaseVersion((v) => v + 1),
    onPendingRequestsChanged: loadPending,
    dataVersion,
    onRequestReset: () => {
      setResetError(null);
      setResetOpen(true);
    },
  };

  const Page = PAGES[nav.view];
  const needsCase = route.caseScoped && !nav.caseId;

  return (
    <div className="app-shell flex h-screen bg-page text-ink">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-toast focus:rounded-control focus:bg-surface focus:px-3 focus:py-2 focus:text-body focus:font-medium focus:text-ink focus:shadow-float"
      >
        Skip to content
      </a>

      <aside className="no-print hidden lg:flex" aria-label="Sidebar">
        <Sidebar {...sidebarProps} idPrefix="nav" />
      </aside>
      <MobileNav id={MOBILE_NAV_ID} open={menuOpen} onClose={closeMenu}>
        <Sidebar {...sidebarProps} idPrefix="mnav" />
      </MobileNav>

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          nav={nav}
          onNavigate={navigate}
          activeCase={activeCase}
          role={role}
          onRoleChange={setRole}
          onOpenMenu={() => setMenuOpen(true)}
          menuOpen={menuOpen}
          menuId={MOBILE_NAV_ID}
        />

        <main id="main" ref={mainRef} tabIndex={-1} className="app-main flex min-h-0 flex-1 flex-col overflow-y-auto outline-none">
          {route.caseScoped && nav.caseId && (
            <CaseHeader
              activeCase={activeCase}
              loading={caseLoading}
              onOpenReport={nav.view === 'report' ? undefined : () => navigate({ view: 'report' })}
              className="no-print"
            />
          )}
          <div
            className={cn(
              'app-content w-full flex-1',
              route.fullBleed ? 'flex flex-col px-4 py-4 lg:px-6' : 'mx-auto max-w-content px-4 py-6 lg:px-6'
            )}
          >
            {needsCase ? (
              <div>
                <h1 tabIndex={-1} className="pb-5 text-heading font-medium outline-none">
                  {route.label}
                </h1>
                <EmptyState
                  icon={Briefcase}
                  title="Choose a case first"
                  description="This view belongs to a case. Open one from the case list."
                  action={
                    <Button variant="primary" onClick={() => navigate({ view: 'cases' })}>
                      Go to cases
                    </Button>
                  }
                />
              </div>
            ) : (
              <Page key={`${nav.view}:${dataVersion}`} {...pageProps} />
            )}
          </div>
        </main>
      </div>

      <ConfirmDialog
        open={resetOpen}
        tone="danger"
        title="Reset demo data?"
        description="This deletes every case, trace run, disclosure request and audit event, then loads the standard synthetic data again. It cannot be undone."
        confirmLabel="Reset demo data"
        cancelLabel="Keep current data"
        busy={resetting}
        error={resetError}
        onConfirm={confirmReset}
        onCancel={() => setResetOpen(false)}
      />
    </div>
  );
}

export function App() {
  return (
    <ToastProvider>
      <Shell />
    </ToastProvider>
  );
}

export default App;
